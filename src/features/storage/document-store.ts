/**
 * 通用版本化文档存储（chrome.storage.local 封装，能力 D 的底层）。
 *
 * 参照 FaviconStore 模式：存储抽象注入 + 内存缓存 + 防抖持久化 + flush。
 * 每个实例对应一个版本化 JSON 文档（如 linknest:view-state:v1），职责：
 *
 *  - init：读一次进内存；版本迁移（MIGRATIONS 顺序执行到最新）；
 *    损坏 JSON → 备份到 `<key>.corrupt-<ts>` 后重置为默认文档；
 *  - get / update：内存读取与「读最新 + 合并 + 写回」更新（LWW 窗口尽量小）；
 *  - flush：立即持久化（页面卸载前调用）；
 *  - 多标签页并发：chrome.storage.onChanged → 更新内存缓存并通知订阅者；
 *  - 配额满：set 失败 → 内存态保留 + onPersistError 通知，不崩溃。
 *
 * mock 演示模式降级为 localStorage（键带 `mock-` 前缀，与 mock 书签同模式）。
 */

/** 存储抽象（默认包 chrome.storage.local；测试注入 fake）。 */
export interface StorageLike {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
  remove(key: string): Promise<void>
}

/** 默认实现：chrome.storage.local（键值读写语义）。扩展环境外返回 undefined。 */
export function defaultStorageLike(): StorageLike | undefined {
  const local = (globalThis as { chrome?: { storage?: { local?: unknown } } }).chrome?.storage?.local
  if (!local) return undefined
  const storage = local as {
    get(key: string): Promise<Record<string, unknown>>
    set(items: Record<string, unknown>): Promise<void>
    remove(key: string): Promise<void>
  }
  return {
    get: async (key) => (await storage.get(key))[key],
    set: async (key, value) => {
      await storage.set({ [key]: value })
    },
    remove: async (key) => {
      await storage.remove(key)
    },
  }
}

/** mock 实现：localStorage（键带 `mock-` 前缀，避免与扩展环境数据混淆）。 */
export function mockStorageLike(): StorageLike | undefined {
  const ls = (globalThis as { localStorage?: Storage }).localStorage
  if (!ls) return undefined
  return {
    get: async (key) => {
      const raw = ls.getItem(`mock-${key}`)
      if (raw === null) return undefined
      try {
        return JSON.parse(raw) as unknown
      } catch {
        return undefined
      }
    },
    set: async (key, value) => {
      ls.setItem(`mock-${key}`, JSON.stringify(value))
    },
    remove: async (key) => {
      ls.removeItem(`mock-${key}`)
    },
  }
}

/** 版本化文档（读写都会带上 schema 版本号）。 */
export interface VersionedDocument {
  version: number
}

export interface DocumentStoreOptions<T extends VersionedDocument> {
  /** 存储键（版本化，迁移时换后缀）。 */
  key: string
  /** 当前 schema 版本。 */
  version: number
  /** 默认（空）文档工厂。 */
  defaultDoc: () => T
  /** 存储实现（默认 chrome.storage.local；mock/localStorage 由调用方注入）。 */
  storage?: StorageLike
  /** 迁移表：从读到的版本顺序执行到最新（key 为源版本号）。 */
  migrations?: Record<number, (doc: T) => T>
  /** 持久化防抖窗口（毫秒）。 */
  debounceMs?: number
  /** 测试用：禁掉真实定时器（持久化防抖）。 */
  debouncePersist?: boolean
}

const DEFAULT_DEBOUNCE_MS = 500

export class DocumentStore<T extends VersionedDocument> {
  private doc: T | undefined
  private persistTimer: ReturnType<typeof setTimeout> | undefined
  private initPromise: Promise<void> | undefined
  private listeners = new Set<(doc: T) => void>()

  private readonly storage: StorageLike | undefined
  private readonly key: string
  private readonly version: number
  private readonly defaultDoc: () => T
  private readonly migrations: Record<number, (doc: T) => T>
  private readonly debounceMs: number
  private readonly debouncePersist: boolean
  private readonly onChangedHandler: (changes: Record<string, unknown>, area: string) => void

  constructor(options: DocumentStoreOptions<T>) {
    this.storage = options.storage
    this.key = options.key
    this.version = options.version
    this.defaultDoc = options.defaultDoc
    this.migrations = options.migrations ?? {}
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS
    this.debouncePersist = options.debouncePersist ?? true
    this.onChangedHandler = (changes, area) => {
      if (area !== 'local' || !(this.key in changes)) return
      const next = (changes[this.key] as { newValue?: T } | undefined)?.newValue
      if (!next) return
      this.doc = next
      for (const listener of [...this.listeners]) listener(next)
    }
  }

  /** 从存储水合内存缓存（幂等，可重复调用）。 */
  init(): Promise<void> {
    this.initPromise ??= (async () => {
      if (!this.storage) {
        this.doc = this.defaultDoc()
        return
      }
      try {
        const stored = await this.storage.get(this.key)
        this.doc = this.hydrate(stored)
      } catch (error) {
        console.warn(`[linknest] document store hydrate failed (${this.key}):`, error)
        this.doc = this.defaultDoc()
      }
      this.subscribeStorageChanges()
    })()
    return this.initPromise
  }

  /** 当前内存文档（init 未完成时为默认文档）。 */
  get(): T {
    return this.doc ?? this.defaultDoc()
  }

  /** 写内存 + 防抖持久化（合并语义由调用方 update 函数给出）。 */
  update(updater: (doc: T) => T): T {
    const next = updater(this.get())
    this.doc = next
    this.schedulePersist()
    return next
  }

  /** 立即持久化（页面卸载 / 关键时刻）。 */
  flush(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer)
      this.persistTimer = undefined
    }
    return this.persistNow()
  }

  /** 订阅文档变化（含其他标签页经 onChanged 同步来的外部变更）。 */
  subscribe(listener: (doc: T) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** 配额满等持久化失败回调（内存态保留，调用方提示）。 */
  onPersistError?: (error: unknown) => void

  // ---------------------------------------------------------------------

  /** 读到的原始值 → 迁移到最新版本（损坏则备份并重置）。 */
  private hydrate(raw: unknown): T {
    if (raw === undefined || raw === null) return this.defaultDoc()
    if (typeof raw !== 'object' || typeof (raw as { version?: unknown }).version !== 'number') {
      void this.backupCorrupt(raw)
      return this.defaultDoc()
    }
    let doc = raw as T
    let migrated = false
    while (doc.version < this.version) {
      const step = this.migrations[doc.version]
      if (!step) break // 无迁移函数：放弃（防御，正常不应发生）。
      doc = step(doc)
      doc = { ...doc, version: doc.version + 1 }
      migrated = true
    }
    if (migrated) this.schedulePersist()
    return doc
  }

  /** 损坏 JSON：备份到 `<key>.corrupt-<ts>` 后重置。 */
  private async backupCorrupt(raw: unknown): Promise<void> {
    if (!this.storage) return
    try {
      await this.storage.set(`${this.key}.corrupt-${Date.now()}`, raw)
    } catch {
      // 备份失败不阻塞重置。
    }
  }

  private subscribeStorageChanges(): void {
    const storage = (globalThis as { chrome?: { storage?: { onChanged?: unknown } } }).chrome?.storage
      ?.onChanged
    if (!storage) return
    const onChanged = storage as {
      addListener: (cb: (changes: Record<string, unknown>, area: string) => void) => void
      removeListener: (cb: (changes: Record<string, unknown>, area: string) => void) => void
    }
    onChanged.addListener(this.onChangedHandler)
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
    }, this.debounceMs)
  }

  private async persistNow(): Promise<void> {
    if (!this.storage || !this.doc) return
    try {
      await this.storage.set(this.key, this.doc)
    } catch (error) {
      console.warn(`[linknest] document store persist failed (${this.key}):`, error)
      this.onPersistError?.(error)
    }
  }
}
