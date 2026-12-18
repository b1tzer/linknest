import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StorageLike } from './document-store'
import { MetadataStore } from './metadata-store'
import { ViewStateStore, SettingsStore } from './app-stores'
import { DEFAULT_SETTINGS } from '../../types/bookmarks'

/** 内存版 fake storage（测试注入）。 */
function fakeStorage(initial: Record<string, unknown> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    storage: {
      get: async (key: string) => data.get(key),
      set: async (key: string, value: unknown) => {
        data.set(key, JSON.parse(JSON.stringify(value)))
      },
      remove: async (key: string) => {
        data.delete(key)
      },
    } satisfies StorageLike,
  }
}

beforeEach(() => {
  vi.resetModules()
})

describe('MetadataStore（元数据读写 / 部分更新 / 批量删除 / flush）', () => {
  it('set 部分更新合并、get 读取、deleteMany 批量删除', async () => {
    const { storage } = fakeStorage()
    const store = new MetadataStore({ storage, debouncePersist: false })
    await store.init()

    expect(store.get('bm-1')).toBeUndefined()

    store.set('bm-1', { description: 'desc' })
    store.set('bm-1', { tags: ['a', 'b'] })
    expect(store.get('bm-1')).toMatchObject({
      bookmarkId: 'bm-1',
      description: 'desc',
      tags: ['a', 'b'],
    })

    store.set('bm-2', { notes: 'note' })
    expect(store.entries().map(([id]) => id).sort()).toEqual(['bm-1', 'bm-2'])

    store.deleteMany(['bm-1'])
    expect(store.get('bm-1')).toBeUndefined()
    expect(store.get('bm-2')?.notes).toBe('note')
  })

  it('持久化：flush 写回 storage；重新 init 恢复', async () => {
    const { storage, data } = fakeStorage()
    const store = new MetadataStore({ storage, debouncePersist: false })
    await store.init()
    store.set('bm-1', { description: '持久化我' })
    await store.flush()
    expect(data.get('linknest:meta:v1')).toMatchObject({
      version: 1,
      items: { 'bm-1': { description: '持久化我' } },
    })

    const store2 = new MetadataStore({ storage, debouncePersist: false })
    await store2.init()
    expect(store2.get('bm-1')?.description).toBe('持久化我')
  })

  it('全空 patch 合并结果 → 条目删除（不留 bookmarkId 空壳）', async () => {
    const { storage } = fakeStorage()
    const store = new MetadataStore({ storage, debouncePersist: false })
    await store.init()
    store.set('bm-1', { description: 'x' })
    store.set('bm-1', { description: undefined })
    expect(store.get('bm-1')).toBeUndefined()
  })

  it('迁移框架：读到旧版本 → 顺序执行迁移到最新', async () => {
    // v1 → v2：tags 数组转字符串；当前版本 2。
    const { storage } = fakeStorage({
      'linknest:meta:v1': {
        version: 1,
        items: { 'bm-1': { bookmarkId: 'bm-1', tags: ['a', 'b'] } },
      },
    })
    // 直接构造带迁移的底层文档（MetadataStore 当前版本为 1，无迁移路径），
    // 这里验证 DocumentStore 的迁移管线本身。
    const { DocumentStore } = await import('./document-store')
    type Doc = { version: number; items: Record<string, { tags?: string }> }
    const doc = new DocumentStore<Doc>({
      key: 'linknest:meta:v1',
      version: 2,
      defaultDoc: () => ({ version: 2, items: {} }),
      migrations: {
        1: (d) => {
          const items: Record<string, { tags?: string }> = {}
          for (const [id, meta] of Object.entries(d.items)) {
            items[id] = { tags: Array.isArray(meta.tags) ? meta.tags.join(',') : meta.tags }
          }
          return { ...d, items }
        },
      },
      storage,
      debouncePersist: false,
    })
    await doc.init()
    expect(doc.get().version).toBe(2)
    expect(doc.get().items['bm-1'].tags).toBe('a,b')
  })

  it('损坏 JSON：备份到 corrupt 键后重置为空文档', async () => {
    const { storage, data } = fakeStorage({ 'linknest:meta:v1': '{{{ 不是 JSON' })
    const store = new MetadataStore({ storage, debouncePersist: false })
    await store.init()
    expect(store.entries()).toEqual([])
    const keys = [...data.keys()]
    expect(keys.some((k) => k.startsWith('linknest:meta:v1.corrupt-'))).toBe(true)
  })

  it('无存储实现（mock 降级失败）：内存态可用', async () => {
    const store = new MetadataStore({ storage: undefined })
    await store.init()
    store.set('bm-1', { description: '仅内存' })
    expect(store.get('bm-1')?.description).toBe('仅内存')
  })
})

describe('MetadataStore（能力 E：外部删除清理 + 孤儿 GC 的数据面）', () => {
  it('删除子树：快照扁平化 → deleteMany 一次性清理全部后代', async () => {
    const { storage } = fakeStorage()
    const store = new MetadataStore({ storage, debouncePersist: false })
    await store.init()
    store.set('f', { description: 'folder' })
    store.set('c1', { notes: 'child1' })
    store.set('c2', { notes: 'child2' })
    store.set('keep', { notes: 'keep' })

    // 模拟 onRemoved 快照：f 含 c1/c2。
    const snapshotIds = ['f', 'c1', 'c2']
    store.deleteMany(snapshotIds)
    expect(store.get('f')).toBeUndefined()
    expect(store.get('c1')).toBeUndefined()
    expect(store.get('c2')).toBeUndefined()
    expect(store.get('keep')?.notes).toBe('keep')
  })

  it('GC 对账：不在现有 id 集合中的条目全部清除（书签树全空 → 清空）', async () => {
    const { storage } = fakeStorage()
    const store = new MetadataStore({ storage, debouncePersist: false })
    await store.init()
    store.set('gone-1', { description: 'orphan' })
    store.set('gone-2', { description: 'orphan' })
    const existingIds = new Set<string>() // 书签树为空。
    const orphans = store
      .entries()
      .filter(([id]) => !existingIds.has(id))
      .map(([id]) => id)
    store.deleteMany(orphans)
    expect(store.entries()).toEqual([])
  })

  it('清理幂等：重复对账不报错', async () => {
    const { storage } = fakeStorage()
    const store = new MetadataStore({ storage, debouncePersist: false })
    await store.init()
    store.deleteMany(['x', 'y'])
    store.deleteMany(['x'])
    expect(store.entries()).toEqual([])
  })
})

describe('ViewStateStore（视图状态持久化 + 幽灵 id 过滤）', () => {
  it('update 部分更新合并；filterDeleted 清理展开与选中', async () => {
    const { storage, data } = fakeStorage()
    const store = new ViewStateStore(storage)
    await store.init()

    store.update({ expandedNodeIds: ['a', 'b', 'c'], selectedNodeId: 'b' })
    store.update({ zoom: 1.5 })
    expect(store.get()).toMatchObject({
      expandedNodeIds: ['a', 'b', 'c'],
      selectedNodeId: 'b',
      zoom: 1.5,
    })

    store.filterDeleted(new Set(['b']))
    const state = store.get()
    expect(state.expandedNodeIds).toEqual(['a', 'c'])
    expect(state.selectedNodeId).toBeUndefined()

    await store.flush()
    expect(data.get('linknest:view-state:v1')).toMatchObject({
      version: 1,
      expandedNodeIds: ['a', 'c'],
    })
  })

  it('订阅：外部 onChanged 变更 → 通知订阅者', async () => {
    vi.resetModules()
    const { storage } = fakeStorage()
    // stub chrome.storage.onChanged（跨标签页同步链路）。
    let changedListener: ((changes: Record<string, unknown>, area: string) => void) | undefined
    vi.stubGlobal('chrome', {
      storage: {
        local: storage,
        onChanged: {
          addListener: (cb: (changes: Record<string, unknown>, area: string) => void) => {
            changedListener = cb
          },
          removeListener: vi.fn(),
        },
      },
    })
    const store = new ViewStateStore(storage)
    await store.init()
    const listener = vi.fn()
    store.subscribe(listener)

    changedListener?.(
      {
        'linknest:view-state:v1': {
          newValue: { version: 1, expandedNodeIds: ['x'], zoom: 2, viewport: { x: 1, y: 2 } },
        },
      },
      'local',
    )
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ expandedNodeIds: ['x'], zoom: 2, viewport: { x: 1, y: 2 } }),
    )
    expect(store.get().zoom).toBe(2)
  })
})

describe('SettingsStore（设置持久化：theme/locale/confirmDeleteBookmark）', () => {
  it('默认设置 + 部分更新合并 + 持久化恢复', async () => {
    const { storage } = fakeStorage()
    const store = new SettingsStore(storage)
    await store.init()
    expect(store.get()).toEqual(DEFAULT_SETTINGS)

    store.update({ theme: 'dark', confirmDeleteBookmark: false })
    expect(store.get()).toMatchObject({ theme: 'dark', confirmDeleteBookmark: false })
    expect(store.get().locale).toBe('zh-CN') // 未改字段保留默认。

    await store.flush()
    const store2 = new SettingsStore(storage)
    await store2.init()
    expect(store2.get()).toMatchObject({ theme: 'dark', confirmDeleteBookmark: false })
  })
})
