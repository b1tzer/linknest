import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BookmarkNode } from '../../types/bookmarks'

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function folder(id: string, title: string, children: BookmarkNode[] = []): BookmarkNode {
  return { id, title, children }
}

function bookmark(id: string, title: string, url: string): BookmarkNode {
  return { id, title, url }
}

describe('mergeDeltas（防抖窗口合并规则）', () => {
  it('同 id 多次 changed：字段合并（后值覆盖）', async () => {
    const { mergeDeltas } = await import('./bookmark-events')
    const deltas = mergeDeltas([
      { type: 'changed', id: 'a', title: 'A1' },
      { type: 'changed', id: 'a', url: 'https://a' },
      { type: 'changed', id: 'a', title: 'A2' },
    ])
    expect(deltas).toEqual([{ type: 'changed', id: 'a', title: 'A2', url: 'https://a' }])
  })

  it('create → move 合并为带位置的新建', async () => {
    const { mergeDeltas } = await import('./bookmark-events')
    const node = bookmark('a', 'A', 'https://a')
    const deltas = mergeDeltas([
      { type: 'created', id: 'a', node },
      { type: 'moved', id: 'a', parentId: 'f', index: 2 },
    ])
    expect(deltas).toHaveLength(1)
    expect(deltas[0]).toMatchObject({
      type: 'created',
      id: 'a',
      node: { id: 'a' },
    })
    expect((deltas[0] as { node: BookmarkNode }).node.parentId).toBe('f')
    expect((deltas[0] as { node: BookmarkNode }).node.index).toBe(2)
  })

  it('父被删：窗口内子树事件全部丢弃，仅保留 removed', async () => {
    const { mergeDeltas } = await import('./bookmark-events')
    const removedFolder = folder('f', 'F', [bookmark('c1', 'C1', 'https://c1')])
    const deltas = mergeDeltas([
      { type: 'changed', id: 'c1', title: 'C1 改' },
      { type: 'removed', id: 'f', node: removedFolder },
      { type: 'moved', id: 'c1', parentId: 'other', index: 0 },
      { type: 'changed', id: 'f', title: 'F 改' },
    ])
    expect(deltas).toEqual([{ type: 'removed', id: 'f', node: removedFolder }])
  })

  it('事件风暴（>30 条）→ 单个 invalidate', async () => {
    const { mergeDeltas } = await import('./bookmark-events')
    const events = Array.from({ length: 31 }, (_, i) => ({
      type: 'changed' as const,
      id: `n${i}`,
      title: `T${i}`,
    }))
    expect(mergeDeltas(events)).toEqual([{ type: 'invalidate' }])
  })

  it('窗口跨越 import → 单个 invalidate', async () => {
    const { mergeDeltas } = await import('./bookmark-events')
    const deltas = mergeDeltas(
      [{ type: 'changed', id: 'a', title: 'A' }],
      30,
      true,
    )
    expect(deltas).toEqual([{ type: 'invalidate' }])
  })

  it('moved / reordered 多次取最后一次；输出按首次出现顺序', async () => {
    const { mergeDeltas } = await import('./bookmark-events')
    const deltas = mergeDeltas([
      { type: 'moved', id: 'a', parentId: 'f2', index: 0 },
      { type: 'moved', id: 'a', parentId: 'f2', index: 1 },
      { type: 'reordered', id: 'f1', childIds: ['a', 'b'] },
      { type: 'reordered', id: 'f1', childIds: ['b', 'a'] },
    ])
    expect(deltas).toEqual([
      { type: 'moved', id: 'a', parentId: 'f2', index: 1 },
      { type: 'reordered', id: 'f1', childIds: ['b', 'a'] },
    ])
  })

  it('H1：reordered(id=P) 覆盖同窗口内所有 moved 且新父为 P', async () => {
    const { mergeDeltas } = await import('./bookmark-events')
    const deltas = mergeDeltas([
      { type: 'moved', id: 'a', parentId: 'f1', index: 0 },
      { type: 'moved', id: 'b', parentId: 'f1', index: 1 },
      { type: 'moved', id: 'c', parentId: 'f2', index: 0 },
      { type: 'reordered', id: 'f1', childIds: ['b', 'a'] },
    ])
    // f1 的 moved（a/b）被 reordered 覆盖丢弃；f2 的 moved 保留。
    expect(deltas).toEqual([
      { type: 'moved', id: 'c', parentId: 'f2', index: 0 },
      { type: 'reordered', id: 'f1', childIds: ['b', 'a'] },
    ])
  })

  it('H1：reordered 与 create/moved 同窗口 → moved 被覆盖丢弃，create 单独保留', async () => {
    const { mergeDeltas } = await import('./bookmark-events')
    const node = bookmark('new', 'New', 'https://new')
    const deltas = mergeDeltas([
      { type: 'created', id: 'new', node },
      { type: 'moved', id: 'new', parentId: 'f1', index: 0 },
      { type: 'reordered', id: 'f1', childIds: ['new', 'x'] },
    ])
    // moved 被 reordered 覆盖 → create 保留原事件（位置以浏览器 create 为准）。
    expect(deltas).toEqual([
      { type: 'created', id: 'new', node },
      { type: 'reordered', id: 'f1', childIds: ['new', 'x'] },
    ])
  })

  it('空窗口 → 空输出', async () => {
    const { mergeDeltas } = await import('./bookmark-events')
    expect(mergeDeltas([])).toEqual([])
  })
})

describe('subscribeBookmarkEvents（事件解析 → delta 回调）', () => {
  it('批量事件在防抖窗口内合并后一次性回调', async () => {
    const { subscribeBookmarkEvents } = await import('./bookmark-events')
    const { getMockBookmarkApi } = await import('../../platform/browser')

    const onDeltas = vi.fn()
    const unsubscribe = subscribeBookmarkEvents({ debounceMs: 300, onDeltas })

    const mock = getMockBookmarkApi()
    expect(mock).toBeDefined()
    mock!.emitCreated('a', { id: 'a', title: 'A', url: 'https://a' })
    mock!.emitChanged('a', { title: 'A2' })
    mock!.emitMoved('a', { parentId: 'bar', index: 0, oldParentId: '', oldIndex: 0 })

    expect(onDeltas).not.toHaveBeenCalled()
    vi.advanceTimersByTime(300)
    expect(onDeltas).toHaveBeenCalledTimes(1)
    // created + moved 合并为带位置的新建；changed 与 create 合并字段
    // （同 id：created 吸收位置；changed 单独成条）。
    const deltas = onDeltas.mock.calls[0][0]
    expect(deltas).toHaveLength(2)
    expect(deltas[0]).toMatchObject({ type: 'created', id: 'a' })
    expect(deltas[1]).toMatchObject({ type: 'changed', id: 'a', title: 'A2' })

    unsubscribe()
    mock!.emitCreated('b', { id: 'b', title: 'B', url: 'https://b' })
    vi.advanceTimersByTime(300)
    expect(onDeltas).toHaveBeenCalledTimes(1)
  })

  it('import：期间事件抑制，结束后产出 invalidate', async () => {
    const { subscribeBookmarkEvents } = await import('./bookmark-events')
    const { getMockBookmarkApi } = await import('../../platform/browser')

    const onDeltas = vi.fn()
    subscribeBookmarkEvents({ debounceMs: 300, onDeltas })
    const mock = getMockBookmarkApi()

    mock!.emitImportBegan()
    mock!.emitCreated('a', { id: 'a', title: 'A', url: 'https://a' })
    mock!.emitChanged('a', { title: 'A2' })
    vi.advanceTimersByTime(1000)
    expect(onDeltas).not.toHaveBeenCalled()

    mock!.emitImportEnded()
    expect(onDeltas).toHaveBeenCalledTimes(1)
    expect(onDeltas.mock.calls[0][0]).toEqual([{ type: 'invalidate' }])
  })

  it('删除事件：removed delta 携带完整子树快照', async () => {
    const { subscribeBookmarkEvents } = await import('./bookmark-events')
    const { getMockBookmarkApi } = await import('../../platform/browser')

    const onDeltas = vi.fn()
    subscribeBookmarkEvents({ debounceMs: 300, onDeltas })
    const mock = getMockBookmarkApi()

    const subtree = folder('f', 'F', [bookmark('c', 'C', 'https://c')])
    mock!.emitRemoved('f', { parentId: 'bar', index: 0, node: subtree })
    vi.advanceTimersByTime(300)

    expect(onDeltas).toHaveBeenCalledTimes(1)
    const deltas = onDeltas.mock.calls[0][0]
    expect(deltas).toHaveLength(1)
    expect(deltas[0].type).toBe('removed')
    expect((deltas[0] as { node: BookmarkNode }).node.children?.[0].id).toBe('c')
  })
})
