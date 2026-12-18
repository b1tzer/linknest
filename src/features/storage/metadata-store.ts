/**
 * 书签元数据存储（阶段五：标签；能力 N 标签检索的数据来源）。
 *
 *  - meta:v1：{ version, items: Record<bookmarkId, BookmarkMetadata> }，
 *    稀疏文档（仅用户打过标签的节点有条目）；
 *  - 基于 DocumentStore（版本化 + 迁移 + 损坏备份 + 防抖持久化 +
 *    onChanged 多标签页同步 + 配额满内存保留）；
 *  - 能力 E 清理：onRemoved 快照 deleteMany + 加载后 GC 对账（孤儿条目）；
 *  - mock 模式降级 localStorage（键带 mock- 前缀）。
 */

import { DocumentStore, defaultStorageLike, mockStorageLike } from './document-store'
import type { StorageLike } from './document-store'
import type { BookmarkMetadata, MetadataDocument } from '../../types/bookmarks'
import { METADATA_SCHEMA_VERSION, normalizeTags } from '../../types/bookmarks'

export const METADATA_STORAGE_KEY = 'linknest:meta:v1'

export class MetadataStore {
  private readonly document: DocumentStore<MetadataDocument>

  constructor(storage?: StorageLike, debounceMs?: number) {
    this.document = new DocumentStore<MetadataDocument>({
      key: METADATA_STORAGE_KEY,
      version: METADATA_SCHEMA_VERSION,
      defaultDoc: () => ({ version: METADATA_SCHEMA_VERSION, items: {} }),
      storage,
      debounceMs,
    })
  }

  init(): Promise<void> {
    return this.document.init()
  }

  /** 单节点元数据（无条目返回 undefined）。 */
  get(bookmarkId: string): BookmarkMetadata | undefined {
    return this.document.get().items[bookmarkId]
  }

  /** 全部条目（浅拷贝；GC 对账与标签全集遍历用）。 */
  entries(): Array<[string, BookmarkMetadata]> {
    return Object.entries(this.document.get().items).map(([id, meta]) => [
      id,
      { ...meta, tags: meta.tags ? [...meta.tags] : undefined },
    ])
  }

  /** 更新单节点标签（normalizeTags 归一化；空数组 = 清除条目）。 */
  setTags(bookmarkId: string, tags: string[]): void {
    const normalized = normalizeTags(tags)
    this.document.update((doc) => {
      const items = { ...doc.items }
      if (normalized.length === 0) {
        delete items[bookmarkId]
      } else {
        items[bookmarkId] = { bookmarkId, tags: normalized }
      }
      return { version: METADATA_SCHEMA_VERSION, items }
    })
  }

  /** 批量删除（能力 E：onRemoved 快照 / GC 对账）。 */
  deleteMany(ids: Iterable<string>): void {
    const removed = new Set(ids)
    this.document.update((doc) => {
      const items = { ...doc.items }
      for (const id of removed) delete items[id]
      return { version: METADATA_SCHEMA_VERSION, items }
    })
  }

  /** 标签全集与使用频次（# 联想按频次排序）。 */
  allTags(): Array<{ tag: string; count: number }> {
    const counts = new Map<string, number>()
    for (const [, meta] of this.entries()) {
      for (const tag of meta.tags ?? []) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1)
      }
    }
    return [...counts.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
  }

  flush(): Promise<void> {
    return this.document.flush()
  }

  subscribe(listener: (doc: MetadataDocument) => void): () => void {
    return this.document.subscribe(listener)
  }

  set onPersistError(handler: ((error: unknown) => void) | undefined) {
    this.document.onPersistError = handler
  }
}

// ---------------------------------------------------------------------
// 应用级单例（编辑器页面初始化时配置；测试经工厂函数注入 fake storage）
// ---------------------------------------------------------------------

let metadataSingleton: MetadataStore | undefined

/** 编辑器页面初始化入口：按环境选择 chrome.storage.local 或 mock localStorage。 */
export function initMetadataStore(isExtension: boolean): MetadataStore {
  const storage = isExtension ? defaultStorageLike() : mockStorageLike()
  metadataSingleton = new MetadataStore(storage)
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
