import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BookmarkNode } from '../../types/bookmarks'

// 每次测试前重置模块状态（browser.ts 内部缓存 getBookmarkApi 结果）。
beforeEach(() => {
  vi.resetModules()
  vi.unstubAllGlobals()
})

function stubChromeBookmarks(getTree: () => Promise<BookmarkNode[]>) {
  const event = {
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }
  vi.stubGlobal('chrome', {
    bookmarks: { getTree, onCreated: event, onRemoved: event },
  })
}

describe('bookmark-service（chrome.bookmarks 读取）', () => {
  it('loadBookmarkTree 返回归一化后的树（补全 children/parentId/index）', async () => {
    stubChromeBookmarks(() =>
      Promise.resolve([
        {
          id: 'bar',
          title: '书签栏',
          children: [{ id: 'bm-1', title: 'GitHub', url: 'https://github.com' }],
        },
      ]),
    )
    const { loadBookmarkTree, countBookmarkStats, findBookmarkById, flattenBookmarks } =
      await import('./bookmark-service')

    const roots = await loadBookmarkTree()
    expect(roots).toHaveLength(1)
    expect(roots[0]).toMatchObject({ id: 'bar', parentId: undefined, index: 0 })
    expect(roots[0].children?.[0]).toMatchObject({
      id: 'bm-1',
      parentId: 'bar',
      index: 0,
      url: 'https://github.com',
    })

    expect(countBookmarkStats(roots)).toEqual({ roots: 1, folders: 1, bookmarks: 1 })
    expect(findBookmarkById(roots, 'bm-1')?.title).toBe('GitHub')
    expect(findBookmarkById(roots, 'nope')).toBeUndefined()
    expect(flattenBookmarks(roots).map((n) => n.id)).toEqual(['bar', 'bm-1'])
  })

  it('读取失败时向上抛出错误（不吞错）', async () => {
    stubChromeBookmarks(() => Promise.reject(new Error('boom')))
    const { loadBookmarkTree } = await import('./bookmark-service')
    await expect(loadBookmarkTree()).rejects.toThrow('boom')
  })

  it('countDescendantBookmarks 统计子树书签数（不含文件夹）', async () => {
    const { countDescendantBookmarks } = await import('./bookmark-service')
    const folder: BookmarkNode = {
      id: 'f',
      title: 'F',
      children: [
        { id: 'a', title: 'A', url: 'https://a' },
        { id: 'sub', title: 'S', children: [{ id: 'b', title: 'B', url: 'https://b' }] },
      ],
    }
    expect(countDescendantBookmarks(folder)).toBe(2)
  })
})

describe('bookmark-service（重命名同步浏览器书签）', () => {
  it('扩展环境：调用 chrome.bookmarks.update，标题 trim 后写入', async () => {
    const update = vi.fn(async (id: string, changes: { title?: string }) => ({
      id,
      title: changes.title,
    }))
    vi.stubGlobal('chrome', {
      bookmarks: { getTree: vi.fn(), update },
    })
    const { updateBookmarkTitle } = await import('./bookmark-service')
    await updateBookmarkTitle('bm-1', '  新标题  ')
    expect(update).toHaveBeenCalledWith('bm-1', { title: '新标题' })
  })

  it('空标题拒绝提交（不调用浏览器 API）', async () => {
    const update = vi.fn()
    vi.stubGlobal('chrome', {
      bookmarks: { getTree: vi.fn(), update },
    })
    const { updateBookmarkTitle } = await import('./bookmark-service')
    await expect(updateBookmarkTitle('bm-1', '   ')).rejects.toThrow('must not be empty')
    expect(update).not.toHaveBeenCalled()
  })

  it('mock 环境：更新内存树并派发 onChanged（模拟真实广播链路）', async () => {
    const { updateBookmarkTitle, loadBookmarkTree } = await import('./bookmark-service')
    const { getMockBookmarkApi } = await import('../../platform/browser')

    const api = getMockBookmarkApi()
    const changed = vi.fn()
    api?.onChanged.addListener(changed)

    await updateBookmarkTitle('bm-github', 'GitHub 新版')
    expect(changed).toHaveBeenCalledWith('bm-github', { title: 'GitHub 新版' })

    const roots = await loadBookmarkTree()
    const { findBookmarkById } = await import('./bookmark-service')
    expect(findBookmarkById(roots, 'bm-github')?.title).toBe('GitHub 新版')
  })

  it('不存在的 ID：reject（调用方必须回滚）', async () => {
    const { updateBookmarkTitle } = await import('./bookmark-service')
    await expect(updateBookmarkTitle('nope', 'x')).rejects.toThrow('No bookmark node')
  })
})

describe('bookmark-service（拖拽移动同步浏览器书签）', () => {
  async function loadTree(): Promise<ReturnType<typeof import('./bookmark-service').loadBookmarkTree>> {
    const { loadBookmarkTree } = await import('./bookmark-service')
    return loadBookmarkTree()
  }

  it('单节点跨父移动：move 到目标父指定下标', async () => {
    const { moveBookmarks } = await import('./bookmark-service')
    await moveBookmarks([{ id: 'bm-github', parentId: 'bar-daily', index: 0 }])
    const tree = await loadTree()
    const { findBookmarkById } = await import('./bookmark-service')
    const daily = findBookmarkById(tree, 'bar-daily')
    expect(daily?.children?.map((c) => c.id)).toEqual(['bm-github', 'bm-hn', 'bm-zhihu', 'bm-bilibili'])
  })

  it('同父批量重排：按最终 index 降序执行，顺序正确', async () => {
    const { moveBookmarks } = await import('./bookmark-service')
    // 最终顺序 [bilibili, hn, zhihu]：hn@1, zhihu@2。
    await moveBookmarks([
      { id: 'bm-hn', parentId: 'bar-daily', index: 1 },
      { id: 'bm-zhihu', parentId: 'bar-daily', index: 2 },
    ])
    const tree = await loadTree()
    const { findBookmarkById } = await import('./bookmark-service')
    const daily = findBookmarkById(tree, 'bar-daily')
    expect(daily?.children?.map((c) => c.id)).toEqual(['bm-bilibili', 'bm-hn', 'bm-zhihu'])
  })

  it('跨父批量移动：按最终 index 升序执行，顺序正确', async () => {
    const { moveBookmarks } = await import('./bookmark-service')
    // bar-dev 原 [frontend, backend, github, stackoverflow]，插入末尾 index 4、5。
    await moveBookmarks([
      { id: 'bm-hn', parentId: 'bar-dev', index: 4 },
      { id: 'bm-zhihu', parentId: 'bar-dev', index: 5 },
    ])
    const tree = await loadTree()
    const { findBookmarkById } = await import('./bookmark-service')
    const dev = findBookmarkById(tree, 'bar-dev')
    expect(dev?.children?.slice(4).map((c) => c.id)).toEqual(['bm-hn', 'bm-zhihu'])
    const daily = findBookmarkById(tree, 'bar-daily')
    expect(daily?.children?.map((c) => c.id)).toEqual(['bm-bilibili'])
  })

  it('混合（部分同父部分跨父）：拒绝执行且不产生任何移动', async () => {
    const { moveBookmarks } = await import('./bookmark-service')
    const before = await loadTree()
    await expect(
      moveBookmarks([
        { id: 'bm-hn', parentId: 'bar-daily', index: 0 }, // 源父 = 目标父（同父）
        { id: 'bm-github', parentId: 'bar-daily', index: 1 }, // 源父 ≠ 目标父（跨父）
      ]),
    ).rejects.toThrow('Mixed same-parent')
    const after = await loadTree()
    expect(after).toEqual(before)
  })

  it('移入自身后代：mock 拒绝（浏览器同样拒绝）', async () => {
    const { moveBookmarks } = await import('./bookmark-service')
    await expect(
      moveBookmarks([{ id: 'bar', parentId: 'bar-dev', index: 0 }]),
    ).rejects.toThrow('itself or its descendants')
  })
})
