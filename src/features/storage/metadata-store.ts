/**
 * 书签自定义元数据存储（能力 D / E 的数据面）。
 *
 * 键：书签 ID；值：BookmarkMetadata（description/tags/appearance 等）。
 * 文档结构沿用 types/bookmarks.ts 的 MetadataDocument { version, items }，
 * schema 版本 = METADATA_SCHEMA_VERSION（迁移时换存储键后缀）。
 *
 * 阶段二只建存储与对账（GC 清理孤儿条目），不提供编辑 UI（属性面板
 * 编辑是阶段四）。外部删除清理与启动对账统一经 deleteMany 批量移除。
 */

import { DocumentStore, defaultStorageLike, mockStorageLike } from './document-store'
import type { StorageLike } from './document-store'
import type { BookmarkMetadata, MetadataDocument } from '../../types/bookmarks'
import { METADATA_SCHEMA_VERSION } from '../../types/bookmarks'

export const METADATA_STORAGE_KEY = 'linknest:meta:v1'

export interface MetadataStoreOptions {
  storage?: StorageLike
  debounceMs?: number
  debouncePersist?: boolean
}

export class MetadataStore {
  private readonly document: DocumentStore<MetadataDocument>

  constructor(options: MetadataStoreOptions = {}) {
    this.document = new DocumentStore<MetadataDocument>({
      key: METADATA_STORAGE_KEY,
      version: METADATA_SCHEMA_VERSION,
      defaultDoc: () => ({ version: METADATA_SCHEMA_VERSION, items: {} }),
      storage: options.storage,
      debounceMs: options.debounceMs,
      debouncePersist: options.debouncePersist,
    })
  }

  /** 从存储水合内存缓存（幂等）。 */
  init(): Promise<void> {
    return this.document.init()
  }

  /** 读取单条元数据（无自定义记录返回 undefined）。 */
  get(id: string): BookmarkMetadata | undefined {
    return this.document.get().items[id]
  }

  /** 写入 / 部分更新（patch 合并到已有条目；全空条目删除）。 */
  set(id: string, patch: Partial<BookmarkMetadata>): void {
    this.document.update((doc) => {
      const items = { ...doc.items }
      const merged = { ...items[id], ...patch, bookmarkId: id }
      if (isEmptyMetadata(merged)) {
        delete items[id]
      } else {
        items[id] = merged
      }
      return { ...doc, items }
    })
  }

  /** 批量删除（外部删除清理 / 孤儿 GC）。 */
  deleteMany(ids: string[]): void {
    if (ids.length === 0) return
    const idSet = new Set(ids)
    this.document.update((doc) => {
      const items: Record<string, BookmarkMetadata> = {}
      for (const [id, meta] of Object.entries(doc.items)) {
        if (!idSet.has(id)) items[id] = meta
      }
      return { ...doc, items }
    })
  }

  /** 全部条目（GC 遍历用；元数据稀疏，遍历开销可忽略）。 */
  entries(): Array<[string, BookmarkMetadata]> {
    return Object.entries(this.document.get().items)
  }

  /** 立即持久化。 */
  flush(): Promise<void> {
    return this.document.flush()
  }

  /** 配额满等持久化失败回调。 */
  set onPersistError(handler: ((error: unknown) => void) | undefined) {
    this.document.onPersistError = handler
  }
}

/** 全部自定义字段为空 → 条目可删除（避免只存一个 bookmarkId 的空壳）。 */
function isEmptyMetadata(meta: BookmarkMetadata): boolean {
  return (
    meta.description === undefined &&
    meta.tags === undefined &&
    meta.notes === undefined &&
    meta.appearance === undefined &&
    meta.customProperties === undefined
  )
}

// ---------------------------------------------------------------------
// 应用级单例（编辑器页面初始化时配置；测试经工厂函数注入 fake storage）
// ---------------------------------------------------------------------

let metadataSingleton: MetadataStore | undefined

/** 编辑器页面初始化入口：按环境选择 chrome.storage.local 或 mock localStorage。 */
export function initMetadataStore(isExtension: boolean): MetadataStore {
  metadataSingleton = new MetadataStore({
    storage: isExtension ? defaultStorageLike() : mockStorageLike(),
  })
  return metadataSingleton
}

export function getMetadataStore(): MetadataStore {
  metadataSingleton ??= new MetadataStore()
  return metadataSingleton
}

/** 仅测试用：重置单例。 */
export function resetMetadataStoreForTest(): void {
  metadataSingleton = undefined
}
