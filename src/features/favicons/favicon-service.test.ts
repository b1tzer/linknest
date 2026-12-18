import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_BOOKMARK_ICON } from '../../adapters/node-templates'
import {
  FAVICON_CACHE_KEY,
  FaviconStore,
  buildChromeFaviconUrl,
  buildS2FaviconUrl,
  defaultFaviconFetcher,
  defaultFaviconStorage,
  extractFaviconHost,
  type FaviconCacheEntry,
  type FaviconStorage,
} from './favicon-service'

const NOW = 1_700_000_000_000

function fakeStorage(initial?: Record<string, FaviconCacheEntry>) {
  // data 即「host → 条目」的记录（对应缓存 key 的值）。
  const data: Record<string, unknown> = { ...(initial ?? {}) }
  const storage: FaviconStorage = {
    get: vi.fn(async () => data as Record<string, FaviconCacheEntry> | undefined),
    set: vi.fn(async (_key: string, value: unknown) => {
      for (const [host, entry] of Object.entries(
        value as Record<string, FaviconCacheEntry>,
      )) {
        data[host] = entry
      }
    }),
  }
  return { data, storage }
}

function fakeImg(host: string, candidates: string[] = []): HTMLImageElement {
  return {
    dataset: {
      faviconHost: host,
      faviconStep: '0',
      faviconCandidates: JSON.stringify(candidates),
    },
    src: candidates[0] ?? '',
  } as unknown as HTMLImageElement
}

function scopeOf(imgs: HTMLImageElement[]): ParentNode {
  return { querySelectorAll: () => imgs } as unknown as ParentNode
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  vi.stubGlobal('chrome', undefined)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('URL 工具', () => {
  it('extractFaviconHost：仅 http/https 返回小写 host', () => {
    expect(extractFaviconHost('https://GitHub.com/a/b')).toBe('github.com')
    expect(extractFaviconHost('http://example.com')).toBe('example.com')
    expect(extractFaviconHost('https://example.com:8080/x')).toBe('example.com:8080')
  })

  it('extractFaviconHost：非 http(s) 与非法 URL 返回 null', () => {
    expect(extractFaviconHost('chrome://settings')).toBeNull()
    expect(extractFaviconHost('ftp://x.com')).toBeNull()
    expect(extractFaviconHost('file:///tmp/a')).toBeNull()
    expect(extractFaviconHost('not a url')).toBeNull()
    expect(extractFaviconHost('')).toBeNull()
    expect(extractFaviconHost(undefined)).toBeNull()
  })

  it('favicon 服务 URL 构造', () => {
    expect(buildS2FaviconUrl('https://github.com/a')).toBe(
      'https://www.google.com/s2/favicons?sz=64&domain_url=https%3A%2F%2Fgithub.com%2Fa',
    )
    expect(buildChromeFaviconUrl('https://github.com/a')).toBe(
      'chrome://favicon/size/32@2x/https://github.com/a',
    )
  })
})

describe('FaviconStore.templateData（初始 src 与候选链）', () => {
  it('非 http(s) 书签不生成 favicon 数据', () => {
    const store = new FaviconStore({ isExtension: true })
    expect(store.templateData('chrome://settings')).toBeUndefined()
    expect(store.templateData(undefined)).toBeUndefined()
  })

  it('扩展环境未命中缓存：chrome://favicon 优先，s2 兜底', () => {
    const store = new FaviconStore({ isExtension: true })
    const data = store.templateData('https://github.com/a')
    expect(data?.src).toBe('chrome://favicon/size/32@2x/https://github.com/a')
    expect(data?.host).toBe('github.com')
    expect(data?.candidates).toEqual([
      'chrome://favicon/size/32@2x/https://github.com/a',
      'https://www.google.com/s2/favicons?sz=64&domain_url=https%3A%2F%2Fgithub.com%2Fa',
    ])
  })

  it('非扩展环境（演示模式）：s2 作为初始 src', () => {
    const store = new FaviconStore({ isExtension: false })
    const data = store.templateData('https://github.com/a')
    expect(data?.src).toContain('https://www.google.com/s2/favicons')
    expect(data?.candidates).toHaveLength(1)
  })

  it('缓存命中：data URL 优先于远程候选', async () => {
    const { storage } = fakeStorage({
      'github.com': { dataUrl: 'data:image/png;base64,AAAA', ts: NOW - 1000 },
    })
    const store = new FaviconStore({ storage, isExtension: true, now: () => NOW })
    await store.init()
    const data = store.templateData('https://github.com/a')
    expect(data?.src).toBe('data:image/png;base64,AAAA')
    expect(data?.candidates?.[0]).toBe('data:image/png;base64,AAAA')
    expect(data?.candidates?.slice(1)).toEqual([
      'chrome://favicon/size/32@2x/https://github.com/a',
      'https://www.google.com/s2/favicons?sz=64&domain_url=https%3A%2F%2Fgithub.com%2Fa',
    ])
  })

  it('过期缓存条目在初始化时被忽略', async () => {
    const TTL = 30 * 24 * 60 * 60 * 1000
    const { storage } = fakeStorage({
      'github.com': { dataUrl: 'data:image/png;base64,AAAA', ts: NOW - TTL - 1 },
    })
    const store = new FaviconStore({ storage, isExtension: true, now: () => NOW })
    await store.init()
    const data = store.templateData('https://github.com/a')
    expect(data?.src).toContain('chrome://favicon')
  })
})

describe('FaviconStore 错误链与成功记录', () => {
  it('error：候选按序推进，全部失败 → 默认图标（终止不回卷）', () => {
    const store = new FaviconStore({ isExtension: true })
    const img = fakeImg('github.com', ['https://a/1.png', 'https://a/2.png'])

    store.handleImgError(img)
    expect(img.src).toBe('https://a/2.png')
    expect(img.dataset.faviconStep).toBe('1')

    store.handleImgError(img)
    expect(img.src).toBe(DEFAULT_BOOKMARK_ICON)
    expect(img.dataset.faviconStep).toBe('-1')
    expect(img.dataset.faviconFallbackApplied).toBe('1')

    // 默认图标后再次失败：保持默认图标，不回卷重试候选。
    store.handleImgError(img)
    expect(img.src).toBe(DEFAULT_BOOKMARK_ICON)
    expect(img.dataset.faviconStep).toBe('-1')
  })

  it('load：远端候选成功 → 记录 host 可用 URL 并写入存储', async () => {
    const { storage } = fakeStorage()
    const store = new FaviconStore({ storage, isExtension: true, debouncePersist: false })
    const s2 = buildS2FaviconUrl('https://github.com/a')
    const img = fakeImg('github.com', ['chrome://x', s2])
    img.dataset.faviconStep = '1' // 第二个候选（s2）加载成功
    img.src = s2

    store.handleImgLoad(img)
    await flushMicrotasks()

    // 后续渲染直接使用记录过的远端 URL（优先于 chrome://favicon）。
    const data = store.templateData('https://github.com/b')
    const recordedIndex = data?.candidates?.indexOf(s2) ?? -1
    const chromeIndex =
      data?.candidates?.indexOf('chrome://favicon/size/32@2x/https://github.com/b') ?? -1
    expect(recordedIndex).toBeGreaterThanOrEqual(0)
    expect(recordedIndex).toBeLessThan(chromeIndex)

    // 持久化写入了缓存 key（urlFallback 不写字节缓存，只写存储兜底）。
    expect(storage.set).toHaveBeenCalled()
  })

  it('load：本地 data URL 候选不记录远端 URL', async () => {
    const { storage } = fakeStorage()
    const store = new FaviconStore({ storage, isExtension: true, debouncePersist: false })
    const img = fakeImg('github.com', ['data:image/png;base64,AAAA'])
    store.handleImgLoad(img)
    await flushMicrotasks()
    expect(storage.set).not.toHaveBeenCalled()
  })
})

describe('FaviconStore 后台填充与本地字节缓存', () => {
  it('scanAndFill：未命中缓存 host 触发 SW 拉取并写入字节缓存', async () => {
    const { storage } = fakeStorage()
    const fetcher = vi.fn(async (url: string) => {
      expect(url).toBe('https://github.com')
      return 'data:image/png;base64,BBBB'
    })
    const store = new FaviconStore({
      storage,
      isExtension: true,
      fetcher,
      debouncePersist: false,
    })

    const img = fakeImg('github.com', ['chrome://favicon/size/32@2x/https://github.com'])
    store.scanAndFill(scopeOf([img]))
    await flushMicrotasks()
    await flushMicrotasks()

    // 字节写入内存缓存，模板优先使用本地缓存（离线可用）。
    const data = store.templateData('https://github.com/any')
    expect(data?.src).toBe('data:image/png;base64,BBBB')
    expect(storage.set).toHaveBeenCalledWith(FAVICON_CACHE_KEY, expect.objectContaining({
      'github.com': expect.objectContaining({ dataUrl: 'data:image/png;base64,BBBB' }),
    }))
  })

  it('单飞：同一 host 在途请求去重', async () => {
    const fetcher = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 5))
      return 'data:image/png;base64,CCCC'
    })
    const store = new FaviconStore({ isExtension: true, fetcher, debouncePersist: false })
    const img = fakeImg('github.com', ['https://s2/x'])
    store.scanAndFill(scopeOf([img]))
    store.scanAndFill(scopeOf([img])) // 在途去重
    await new Promise((r) => setTimeout(r, 20))
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('容量上限：持久化时淘汰最旧条目', async () => {
    const { storage } = fakeStorage()
    const fetcher = vi.fn(async (url: string) => {
      const host = new URL(url).host
      return `data:image/png;base64,${host}`
    })
    const store = new FaviconStore({
      storage,
      isExtension: true,
      fetcher,
      debouncePersist: false,
      maxEntries: 2,
      now: () => NOW,
    })

    const imgs = ['a.com', 'b.com', 'c.com'].map((host) =>
      fakeImg(host, [`https://s2/${host}`]),
    )
    store.scanAndFill(scopeOf(imgs))
    await new Promise((r) => setTimeout(r, 10))
    await flushMicrotasks()

    const written = (storage.set as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[1] as
      | Record<string, FaviconCacheEntry>
      | undefined
    expect(written).toBeDefined()
    expect(Object.keys(written ?? {})).toHaveLength(2)
    expect(Object.keys(written ?? {})).not.toContain('a.com')
  })

  it('默认 fetcher/storage：无扩展环境时安全降级', async () => {
    expect(defaultFaviconFetcher()).toBeDefined()
    expect(defaultFaviconStorage()).toBeUndefined()
    await expect(defaultFaviconFetcher()('https://x.com')).resolves.toBeNull()
  })
})
