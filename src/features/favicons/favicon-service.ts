/**
 * favicon 服务：真实网站 favicon 的解析、加载与本地缓存。
 *
 * 缓存分层（"做好本地缓存"）：
 *  1. chrome.storage.local 字节缓存：由后台 SW 拉取的 favicon 字节（data URL），
 *     按 host 键控，schema 版本化 + TTL 30 天 + 容量上限（超限淘汰最旧条目）。
 *     命中后无需任何网络请求，离线可用。
 *  2. chrome://favicon：Chrome 本地 favicon 数据库（零网络、零权限），
 *     作为字节缓存未命中时的即时占位来源（仅扩展环境）。
 *  3. Google s2 favicons 服务兜底（远程图片，最终响应带 7 天 HTTP 缓存头），
 *     通过 <img> 直接加载，失败走错误链。
 *  4. 全部失败 → 内置默认图标（inline SVG data URI）。
 *
 * 后台填充：编辑器页经 chrome.runtime 消息让 SW 拉取字节（SW fetch 不受 CORS
 * 限制；实测 s2 响应无 ACAO 头，渲染进程无法 fetch 字节），成功后热替换画布中
 * 对应 host 的 <img> 并写本地缓存。
 *
 * 与画布解耦：本模块不依赖 Mind Elixir；模板只消费 templateData() 的纯输出。
 */

import { DEFAULT_BOOKMARK_ICON } from '../../adapters/node-templates'

/** 本地缓存存储键（版本化，未来迁移时更换 key 后缀）。 */
export const FAVICON_CACHE_KEY = 'linknest:favicon-cache:v1'

/** 缓存条目 TTL（30 天）。 */
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** 缓存容量上限（按 host 计，超限淘汰最旧条目）。 */
const DEFAULT_MAX_ENTRIES = 1500

/** 后台填充并发上限。 */
const FILL_CONCURRENCY = 6

/** 持久化去抖（避免高频写 chrome.storage）。 */
const PERSIST_DEBOUNCE_MS = 2000

const MAX_ICON_BYTES = 256 * 1024

/** 可持久化到存储的缓存条目。 */
export interface FaviconCacheEntry {
  /** 图片 data URL（本地字节缓存）。 */
  dataUrl: string
  /** 写入时间戳。 */
  ts: number
}

/** 存储抽象（默认 chrome.storage.local；测试注入 fake）。 */
export interface FaviconStorage {
  get(key: string): Promise<Record<string, FaviconCacheEntry> | undefined>
  set(key: string, value: Record<string, FaviconCacheEntry>): Promise<void>
}

/** SW 拉取通道抽象（默认 chrome.runtime.sendMessage；测试注入 fake）。 */
export type FaviconFetcher = (pageUrl: string) => Promise<string | null>

/** 渲染模板需要的 favicon 数据（由适配器透传给节点模板）。 */
export interface FaviconTemplateData {
  /** 初始 src（缓存命中 → data URL；否则 chrome://favicon / s2）。 */
  src: string
  /** 站点 host（用于错误链推进、成功记录与后台填充热替换）。 */
  host?: string
  /** 兜底候选链（含初始 src，错误时按序推进）。 */
  candidates?: string[]
}

export interface FaviconStoreOptions {
  storage?: FaviconStorage
  isExtension?: boolean
  fetcher?: FaviconFetcher
  now?: () => number
  maxEntries?: number
  /** 测试用：禁掉真实定时器（持久化去抖）。 */
  debouncePersist?: boolean
}

/** 提取 favicon 缓存键 host（仅 http/https 站点；其余协议无真实 favicon）。 */
export function extractFaviconHost(url: string | undefined): string | null {
  if (!url) return null
  try {
    const u = new URL(url.trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return u.host.toLowerCase()
  } catch {
    return null
  }
}

/** Google s2 favicons 服务（公共无 CORS 的 favicon CDN）。 */
export function buildS2FaviconUrl(pageUrl: string, size = 64): string {
  return `https://www.google.com/s2/favicons?sz=${size}&domain_url=${encodeURIComponent(pageUrl)}`
}

/** Chrome 本地 favicon 数据库（仅扩展页面可用）。 */
export function buildChromeFaviconUrl(pageUrl: string, size = 32): string {
  return `chrome://favicon/size/${size}@2x/${pageUrl}`
}

function isImageDataUrl(dataUrl: string): boolean {
  return dataUrl.startsWith('data:image/') && dataUrl.length <= MAX_ICON_BYTES
}

export class FaviconStore {
  private memory = new Map<string, FaviconCacheEntry>()
  private urlFallback = new Map<string, string>()
  private inflight = new Set<string>()
  private persistTimer: ReturnType<typeof setTimeout> | undefined
  private initPromise: Promise<void> | undefined

  private readonly storage: FaviconStorage | undefined
  private readonly isExtension: boolean
  private readonly fetcher: FaviconFetcher | undefined
  private readonly now: () => number
  private readonly maxEntries: number
  private readonly debouncePersist: boolean

  constructor(options: FaviconStoreOptions = {}) {
    this.storage = options.storage
    this.isExtension = options.isExtension ?? true
    this.fetcher = options.fetcher
    this.now = options.now ?? Date.now
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES
    this.debouncePersist = options.debouncePersist ?? true
  }

  /** 从存储水合内存缓存（幂等，可重复调用）。 */
  init(): Promise<void> {
    this.initPromise ??= (async () => {
      if (!this.storage) return
      try {
        const stored = await this.storage.get(FAVICON_CACHE_KEY)
        if (!stored) return
        const now = this.now()
        for (const [host, entry] of Object.entries(stored)) {
          if (entry && isImageDataUrl(entry.dataUrl) && now - entry.ts < CACHE_TTL_MS) {
            this.memory.set(host, entry)
          }
        }
      } catch (error) {
        console.warn('[linknest] favicon cache hydrate failed:', error)
      }
    })()
    return this.initPromise
  }

  /** 生成节点模板需要的 favicon 数据（同步，供模板渲染调用）。 */
  templateData(pageUrl: string | undefined): FaviconTemplateData | undefined {
    if (!pageUrl) return undefined
    const host = extractFaviconHost(pageUrl)
    if (!host) return undefined
    const cached = this.memory.get(host)
    const chromeUrl = this.isExtension ? buildChromeFaviconUrl(pageUrl) : null
    const s2Url = buildS2FaviconUrl(pageUrl)
    const urlFallback = this.urlFallback.get(host)

    const candidates: string[] = []
    if (cached) candidates.push(cached.dataUrl)
    if (urlFallback && urlFallback !== candidates[0]) candidates.push(urlFallback)
    if (chromeUrl) candidates.push(chromeUrl)
    candidates.push(s2Url)

    return { src: candidates[0], host, candidates }
  }

  /**
   * 扫描容器内所有书签 favicon <img>，对未命中字节缓存的 host 触发后台填充
   * （SW 拉取 → 本地缓存 → 热替换）。
   */
  scanAndFill(scope: ParentNode): void {
    if (!this.fetcher) return
    const hosts = new Set<string>()
    scope.querySelectorAll<HTMLImageElement>('img.ln-favicon[data-favicon-host]').forEach((img) => {
      const host = img.dataset.faviconHost
      if (host) hosts.add(host)
    })
    for (const host of hosts) this.requestFillByHost(host)
  }

  /** 错误链推进：候选依次替换，全部失败 → 默认图标（终止，不回卷）。 */
  handleImgError(img: HTMLImageElement): void {
    const host = img.dataset.faviconHost
    if (!host) return
    // 已到达默认图标（fallbackApplied）：终止链条，避免失败回卷死循环。
    if (img.dataset.faviconFallbackApplied === '1') return
    const candidates = readCandidates(img)
    const step = Number(img.dataset.faviconStep ?? '0')
    if (Number.isFinite(step) && step >= 0 && step + 1 < candidates.length) {
      img.dataset.faviconStep = String(step + 1)
      img.src = candidates[step + 1]
    } else {
      img.dataset.faviconStep = '-1'
      img.dataset.faviconFallbackApplied = '1'
      img.src = DEFAULT_BOOKMARK_ICON
    }
  }

  /** 成功加载记录：远端 URL 成功 → 记录 host 的可用 URL（内存 + 持久化）。 */
  handleImgLoad(img: HTMLImageElement): void {
    const host = img.dataset.faviconHost
    const step = Number(img.dataset.faviconStep ?? '0')
    if (!host || !Number.isFinite(step) || step < 0) return
    const candidates = readCandidates(img)
    const src = candidates[step]
    if (src && /^https?:\/\//.test(src) && this.urlFallback.get(host) !== src) {
      this.urlFallback.set(host, src)
      this.schedulePersist()
    }
  }

  // ---------------------------------------------------------------------

  private queue: string[] = []
  private active = 0

  private requestFillByHost(host: string): void {
    if (this.memory.has(host) || this.inflight.has(host) || this.queue.includes(host)) return
    this.queue.push(host)
    this.pump()
  }

  private pump(): void {
    while (this.active < FILL_CONCURRENCY && this.queue.length > 0) {
      const host = this.queue.shift()
      if (!host) break
      this.active += 1
      this.inflight.add(host)
      void this.doFill(host).finally(() => {
        this.active -= 1
        this.inflight.delete(host)
        this.pump()
      })
    }
  }

  private async doFill(host: string): Promise<void> {
    try {
      const pageUrl = this.hostToUrl(host)
      const dataUrl = pageUrl ? await this.fetcher?.(pageUrl) : null
      if (dataUrl && isImageDataUrl(dataUrl)) {
        const entry: FaviconCacheEntry = { dataUrl, ts: this.now() }
        this.memory.set(host, entry)
        this.schedulePersist()
        this.applyToImages(host, entry)
      }
    } catch (error) {
      console.debug('[linknest] favicon fetch failed:', host, error)
    }
  }

  /** 热替换 DOM 中该 host 的所有 favicon <img>（缓存字节替换占位来源）。 */
  private applyToImages(host: string, entry: FaviconCacheEntry): void {
    document
      .querySelectorAll<HTMLImageElement>(`img.ln-favicon[data-favicon-host="${cssEscape(host)}"]`)
      .forEach((img) => {
        const rest = readCandidates(img).filter((c) => c !== entry.dataUrl)
        img.dataset.faviconCandidates = JSON.stringify([entry.dataUrl, ...rest])
        img.dataset.faviconStep = '0'
        img.src = entry.dataUrl
      })
  }

  private schedulePersist(): void {
    if (!this.storage) return
    if (!this.debouncePersist) {
      void this.persistNow()
      return
    }
    if (this.persistTimer) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = undefined
      void this.persistNow()
    }, PERSIST_DEBOUNCE_MS)
  }

  private async persistNow(): Promise<void> {
    if (!this.storage) return
    const snapshot: Record<string, FaviconCacheEntry> = {}
    let entries = [...this.memory.entries()]
    if (entries.length > this.maxEntries) {
      entries = entries.sort((a, b) => a[1].ts - b[1].ts).slice(entries.length - this.maxEntries)
    }
    for (const [host, entry] of entries) snapshot[host] = entry
    try {
      await this.storage.set(FAVICON_CACHE_KEY, snapshot)
    } catch (error) {
      console.warn('[linknest] favicon cache persist failed:', error)
    }
  }

  /** 后台填充需要一个完整 URL 才能交给 SW；仅内存中的 host 兜底为 https://host。 */
  private hostToUrl(host: string): string {
    return host.startsWith('http') ? host : `https://${host}`
  }
}

function readCandidates(img: HTMLImageElement): string[] {
  try {
    const raw = img.dataset.faviconCandidates
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((c): c is string => typeof c === 'string') : []
  } catch {
    return []
  }
}

function cssEscape(value: string): string {
  // host 形如 example.com（无引号/反斜杠），直接返回；防御性替换。
  return value.replace(/["'\\]/g, '')
}

/** 扩展环境默认 fetcher：经 chrome.runtime 消息让后台 SW 拉取字节。 */
export function defaultFaviconFetcher(): FaviconFetcher {
  const sendMessage = (
    globalThis as { chrome?: { runtime?: { sendMessage?: (msg: unknown) => Promise<unknown> } } }
  ).chrome?.runtime?.sendMessage
  if (!sendMessage) return async () => null
  return async (pageUrl) => {
    try {
      const response = (await sendMessage({
        type: 'linknest:fetch-favicon',
        url: pageUrl,
      })) as { ok?: boolean; dataUrl?: string } | undefined
      return response?.ok && response.dataUrl ? response.dataUrl : null
    } catch {
      return null
    }
  }
}

/** 扩展环境默认存储：chrome.storage.local（包装成键值读写语义）。 */
export function defaultFaviconStorage(): FaviconStorage | undefined {
  const local = (globalThis as { chrome?: { storage?: { local?: unknown } } }).chrome?.storage?.local
  if (!local) return undefined
  const storage = local as {
    get(key: string): Promise<Record<string, unknown>>
    set(items: Record<string, unknown>): Promise<void>
  }
  return {
    get: async (key) =>
      (await storage.get(key))[key] as Record<string, FaviconCacheEntry> | undefined,
    set: async (key, value) => {
      await storage.set({ [key]: value })
    },
  }
}

/** 应用级单例（编辑器页面初始化时配置）。 */
let singleton: FaviconStore | undefined

export function initFaviconStore(isExtension: boolean): FaviconStore {
  singleton = new FaviconStore({
    storage: isExtension ? defaultFaviconStorage() : undefined,
    isExtension,
    fetcher: isExtension ? defaultFaviconFetcher() : undefined,
  })
  return singleton
}

export function getFaviconStore(): FaviconStore {
  singleton ??= new FaviconStore({ isExtension: false, storage: undefined, fetcher: undefined })
  return singleton
}
