import { beforeEach, describe, expect, it } from 'vitest'
import { MetadataStore, resetMetadataStoreForTest } from './metadata-store'
import type { StorageLike } from './document-store'

/** 内存 fake storage（测试注入，不经单例）。 */
function fakeStorage(): { storage: StorageLike; data: Map<string, unknown> } {
  const data = new Map<string, unknown>()
  const storage: StorageLike = {
    get: async (key) => data.get(key),
    set: async (key, value) => {
      data.set(key, value)
    },
    remove: async (key) => {
      data.delete(key)
    },
  }
  return { storage, data }
}

describe('MetadataStore', () => {
  beforeEach(() => {
    resetMetadataStoreForTest()
  })

  it('初始为空文档', async () => {
    const { storage } = fakeStorage()
    const store = new MetadataStore(storage)
    await store.init()
    expect(store.entries()).toEqual([])
    expect(store.allTags()).toEqual([])
  })

  it('setTags 写入并持久化（防抖关闭立即落盘）', async () => {
    const { storage } = fakeStorage()
    const store = new MetadataStore(storage, undefined)
    await store.init()
    store.setTags('bm-1', ['工作', '前端'])
    await store.flush()
    expect(store.get('bm-1')?.tags).toEqual(['工作', '前端'])

    // 新实例从同一存储水合。
    const again = new MetadataStore(storage, undefined)
    await again.init()
    expect(again.get('bm-1')?.tags).toEqual(['工作', '前端'])
  })

  it('setTags 归一化：trim / 去重（忽略大小写）/ 空过滤 / 截断', () => {
    const { storage } = fakeStorage()
    const store = new MetadataStore(storage)
    store.setTags('bm-1', ['  工作  ', '工作', 'WORK', '', 'x'.repeat(50)])
    expect(store.get('bm-1')?.tags).toEqual(['工作', 'WORK', 'x'.repeat(32)])
  })

  it('setTags 空数组清除条目', () => {
    const { storage } = fakeStorage()
    const store = new MetadataStore(storage)
    store.setTags('bm-1', ['a'])
    store.setTags('bm-1', [])
    expect(store.get('bm-1')).toBeUndefined()
  })

  it('deleteMany 批量删除（onRemoved 快照清理）', () => {
    const { storage } = fakeStorage()
    const store = new MetadataStore(storage)
    store.setTags('a', ['x'])
    store.setTags('b', ['y'])
    store.setTags('c', ['z'])
    store.deleteMany(['a', 'c'])
    expect(store.get('a')).toBeUndefined()
    expect(store.get('b')?.tags).toEqual(['y'])
    expect(store.get('c')).toBeUndefined()
  })

  it('allTags 按频次降序、同频按名称', () => {
    const { storage } = fakeStorage()
    const store = new MetadataStore(storage)
    store.setTags('a', ['beta'])
    store.setTags('b', ['beta', 'alpha'])
    store.setTags('c', ['beta'])
    expect(store.allTags().map((t) => t.tag)).toEqual(['beta', 'alpha'])
    expect(store.allTags()[0].count).toBe(3)
  })

  it('同频标签按名称升序', () => {
    const { storage } = fakeStorage()
    const store = new MetadataStore(storage)
    store.setTags('a', ['zeta'])
    store.setTags('b', ['alpha'])
    expect(store.allTags().map((t) => t.tag)).toEqual(['alpha', 'zeta'])
  })

  it('entries 返回浅拷贝（调用方修改不影响内存）', () => {
    const { storage } = fakeStorage()
    const store = new MetadataStore(storage)
    store.setTags('a', ['x'])
    const [id, meta] = store.entries()[0]
    meta.tags?.push('y')
    expect(store.get(id)?.tags).toEqual(['x'])
  })
})
