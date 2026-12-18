import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('bookmark-events（事件订阅 / 合并节流）', () => {
  it('批量事件在防抖窗口内只触发一次回调', async () => {
    const { subscribeBookmarkEvents } = await import('./bookmark-events')
    const { getMockBookmarkApi } = await import('../../platform/browser')

    const onChanged = vi.fn()
    const unsubscribe = subscribeBookmarkEvents({ debounceMs: 300, onChanged })

    const mock = getMockBookmarkApi()
    expect(mock).toBeDefined()
    mock!.emitCreated('a', { id: 'a', title: 'A', url: 'https://a' })
    mock!.emitCreated('b', { id: 'b', title: 'B', url: 'https://b' })
    mock!.emitMoved('b', { parentId: 'a', index: 0, oldParentId: '', oldIndex: 0 })
    mock!.emitChanged('a', { title: 'A2' })

    expect(onChanged).not.toHaveBeenCalled()
    vi.advanceTimersByTime(300)
    expect(onChanged).toHaveBeenCalledTimes(1)

    unsubscribe()
    mock!.emitCreated('c', { id: 'c', title: 'C', url: 'https://c' })
    vi.advanceTimersByTime(300)
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('导入期间不触发，导入结束后统一触发一次', async () => {
    const { subscribeBookmarkEvents } = await import('./bookmark-events')
    const { getMockBookmarkApi } = await import('../../platform/browser')

    const onChanged = vi.fn()
    subscribeBookmarkEvents({ debounceMs: 300, onChanged })
    const mock = getMockBookmarkApi()

    mock!.emitImportBegan()
    mock!.emitCreated('a', { id: 'a', title: 'A', url: 'https://a' })
    mock!.emitChanged('a', { title: 'A2' })
    vi.advanceTimersByTime(1000)
    expect(onChanged).not.toHaveBeenCalled()

    mock!.emitImportEnded()
    vi.advanceTimersByTime(300)
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('未导入时单个事件按防抖窗口触发', async () => {
    const { subscribeBookmarkEvents } = await import('./bookmark-events')
    const { getMockBookmarkApi } = await import('../../platform/browser')

    const onChanged = vi.fn()
    subscribeBookmarkEvents({ debounceMs: 300, onChanged })
    const mock = getMockBookmarkApi()

    mock!.emitCreated('a', { id: 'a', title: 'A', url: 'https://a' })
    vi.advanceTimersByTime(300)
    expect(onChanged).toHaveBeenCalledTimes(1)
  })
})
