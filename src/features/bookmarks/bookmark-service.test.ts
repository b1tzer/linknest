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

describe('bookmark-service（updateBookmark：能力 K 标题 / URL 编辑）', () => {
  it('标题更新：trim 后写入 chrome.bookmarks.update', async () => {
    const update = vi.fn(async (id: string, changes: { title?: string; url?: string }) => ({
      id,
      ...changes,
    }))
    vi.stubGlobal('chrome', { bookmarks: { getTree: vi.fn(), update } })
    const { updateBookmark } = await import('./bookmark-service')
    await updateBookmark('bm-1', { title: '  新标题  ' })
    expect(update).toHaveBeenCalledWith('bm-1', { title: '新标题' })
  })

  it('URL 更新：协议白名单校验（复用能力 A）', async () => {
    const update = vi.fn(async (id: string, changes: { title?: string; url?: string }) => ({
      id,
      ...changes,
    }))
    vi.stubGlobal('chrome', { bookmarks: { getTree: vi.fn(), update } })
    const { updateBookmark, validateBookmarkUrl } = await import('./bookmark-service')

    await updateBookmark('bm-1', { url: '  https://example.com/x  ' })
    expect(update).toHaveBeenCalledWith('bm-1', { url: 'https://example.com/x' })

    await expect(updateBookmark('bm-1', { url: 'not a url' })).rejects.toThrow('Invalid bookmark URL')
    await expect(updateBookmark('bm-1', { url: 'ftp://x' })).resolves.toBeDefined() // ftp 在白名单。
    await expect(updateBookmark('bm-1', { url: 'ws://x' })).rejects.toThrow('Invalid bookmark URL')
    expect(validateBookmarkUrl('  ')).toBe('invalid')
  })

  it('空 URL / 空标题 / 空 patch：拒绝', async () => {
    const update = vi.fn()
    vi.stubGlobal('chrome', { bookmarks: { getTree: vi.fn(), update } })
    const { updateBookmark } = await import('./bookmark-service')
    await expect(updateBookmark('bm-1', { url: '   ' })).rejects.toThrow('must not be empty')
    await expect(updateBookmark('bm-1', { title: '  ' })).rejects.toThrow('must not be empty')
    await expect(updateBookmark('bm-1', {})).rejects.toThrow('Nothing to update')
    expect(update).not.toHaveBeenCalled()
  })

  it('mock 环境：URL 更新生效并派发 onChanged', async () => {
    const { updateBookmark, loadBookmarkTree } = await import('./bookmark-service')
    const { getMockBookmarkApi } = await import('../../platform/browser')
    const api = getMockBookmarkApi()
    const changed = vi.fn()
    api?.onChanged.addListener(changed)

    await updateBookmark('bm-github', { url: 'https://github.com/new' })
    expect(changed).toHaveBeenCalledWith('bm-github', { url: 'https://github.com/new' })
    const roots = await loadBookmarkTree()
    expect(roots[0].children?.[0].children?.find((n) => n.id === 'bm-github')?.url).toBe(
      'https://github.com/new',
    )
  })

  it('不存在的 ID：reject（面板回显原值 + notice）', async () => {
    const { updateBookmark } = await import('./bookmark-service')
    await expect(updateBookmark('nope', { title: 'x' })).rejects.toThrow('No bookmark node')
  })
})

describe('bookmark-service（sortChildrenByName：能力 L 按名称排序）', () => {
  it('locale 感知排序（数字自然序 + 大小写不敏感）', async () => {
    const { sortChildrenByName } = await import('./bookmark-service')
    const en: BookmarkNode[] = [
      { id: 'b10', title: 'item 10' },
      { id: 'b2', title: 'item 2' },
      { id: 'ba', title: 'apple' },
      { id: 'bB', title: 'Banana' },
    ]
    expect(sortChildrenByName(en, 'en')).toEqual(['ba', 'bB', 'b2', 'b10'])

    const zh: BookmarkNode[] = [
      { id: 'a', title: '苹果' },
      { id: 'b', title: '香蕉' },
      { id: 'c', title: '橙子' },
    ]
    expect(sortChildrenByName(zh, 'zh')).toEqual(['c', 'a', 'b'])
  })

  it('输入不变性：不修改原数组', async () => {
    const { sortChildrenByName } = await import('./bookmark-service')
    const children: BookmarkNode[] = [
      { id: 'z', title: 'z' },
      { id: 'a', title: 'a' },
    ]
    sortChildrenByName(children)
    expect(children.map((c) => c.id)).toEqual(['z', 'a'])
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

describe('bookmark-service（创建书签/文件夹，能力 A）', () => {
  it('mock 创建文件夹到指定父：生成 mock- 前缀 ID 并派发 onCreated', async () => {
    const { createBookmark, loadBookmarkTree, findBookmarkById } = await import(
      './bookmark-service'
    )
    const { getMockBookmarkApi } = await import('../../platform/browser')
    const api = getMockBookmarkApi()
    const created = vi.fn()
    api?.onCreated.addListener(created)

    const node = await createBookmark({ parentId: 'bar-daily', title: '  新文件夹  ' })
    expect(node.id).toMatch(/^mock-\d+$/)
    expect(node.title).toBe('新文件夹')
    expect(node.children).toEqual([])
    expect(created).toHaveBeenCalledWith(node.id, expect.objectContaining({ title: '新文件夹' }))

    const roots = await loadBookmarkTree()
    expect(findBookmarkById(roots, node.id)?.parentId).toBe('bar-daily')
  })

  it('mock 创建书签到顶层（省略 parentId）：追加到根数组末尾', async () => {
    const { createBookmark, loadBookmarkTree } = await import('./bookmark-service')
    const node = await createBookmark({ title: '顶层书签', url: 'https://example.com' })
    const roots = await loadBookmarkTree()
    expect(roots[roots.length - 1].id).toBe(node.id)
  })

  it('标题全空白 → reject（不调用浏览器 API）', async () => {
    const create = vi.fn()
    vi.stubGlobal('chrome', { bookmarks: { getTree: vi.fn(), create } })
    const { createBookmark } = await import('./bookmark-service')
    await expect(createBookmark({ title: '   ' })).rejects.toThrow('must not be empty')
    expect(create).not.toHaveBeenCalled()
  })

  it('URL 非法（不可解析 / 不支持协议）→ reject', async () => {
    const create = vi.fn()
    vi.stubGlobal('chrome', { bookmarks: { getTree: vi.fn(), create } })
    const { createBookmark } = await import('./bookmark-service')
    await expect(createBookmark({ title: 'x', url: '不是网址' })).rejects.toThrow('Invalid bookmark URL')
    await expect(createBookmark({ title: 'x', url: 'ftp2://oops' })).rejects.toThrow('Invalid bookmark URL')
    await expect(createBookmark({ title: 'x', url: 'mailto:a@b.c' })).rejects.toThrow('Invalid bookmark URL')
    expect(create).not.toHaveBeenCalled()
  })

  it('chrome:// 与 edge:// 是合法书签 URL', async () => {
    const create = vi.fn(async (input: { title: string; url: string }) => ({
      id: 'x',
      title: input.title,
      url: input.url,
    }))
    vi.stubGlobal('chrome', { bookmarks: { getTree: vi.fn(), create } })
    const { createBookmark } = await import('./bookmark-service')
    await createBookmark({ title: '设置', url: 'chrome://settings' })
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ title: '设置', url: 'chrome://settings' }),
    )
  })

  it('parentId 失效（已被删）→ reject 透传', async () => {
    const { createBookmark } = await import('./bookmark-service')
    await expect(
      createBookmark({ parentId: 'nope', title: 'x' }),
    ).rejects.toThrow('No bookmark node with id: nope')
  })
})

describe('bookmark-service（删除书签/文件夹，能力 B）', () => {
  async function loadTree(): Promise<
    ReturnType<typeof import('./bookmark-service').loadBookmarkTree>
  > {
    const { loadBookmarkTree } = await import('./bookmark-service')
    return loadBookmarkTree()
  }

  it('删除单书签：返回 removedIds 且树中移除', async () => {
    const { removeBookmarks } = await import('./bookmark-service')
    const { removedIds } = await removeBookmarks(['bm-github'])
    expect(removedIds).toEqual(['bm-github'])
    const tree = await loadTree()
    const { findBookmarkById } = await import('./bookmark-service')
    expect(findBookmarkById(tree, 'bm-github')).toBeUndefined()
  })

  it('删除含子树文件夹：onRemoved 携带完整子树快照', async () => {
    const { removeBookmarks } = await import('./bookmark-service')
    const { getMockBookmarkApi } = await import('../../platform/browser')
    const removed = vi.fn()
    getMockBookmarkApi()?.onRemoved.addListener(removed)

    await removeBookmarks(['bar-dev'])
    expect(removed).toHaveBeenCalledTimes(1)
    const [, info] = removed.mock.calls[0]
    const snapshot = info.node
    const childIds = (snapshot.children ?? []).flatMap((c: BookmarkNode) => [
      c.id,
      ...(c.children ?? []).map((g: BookmarkNode) => g.id),
    ])
    expect(childIds).toContain('bar-dev-frontend')
    expect(childIds).toContain('bm-react')
  })

  it('祖先过滤：同时选中父文件夹与其后代 → 只删父，后代 not-found 不报错', async () => {
    const { removeBookmarks } = await import('./bookmark-service')
    const { removedIds } = await removeBookmarks(['bar-dev', 'bar-dev-frontend', 'bm-react'])
    expect(removedIds).toEqual(['bar-dev'])
    const tree = await loadTree()
    const { findBookmarkById } = await import('./bookmark-service')
    expect(findBookmarkById(tree, 'bar-dev')).toBeUndefined()
  })

  it('not-found 容错：删除瞬间被外部先删 → 跳过不报错', async () => {
    const { removeBookmarks } = await import('./bookmark-service')
    const { removedIds } = await removeBookmarks(['bm-github', 'already-gone'])
    expect(removedIds).toEqual(['bm-github'])
  })

  it('删除根目录：整根移除', async () => {
    const { removeBookmarks } = await import('./bookmark-service')
    const { removedIds } = await removeBookmarks(['work'])
    expect(removedIds).toEqual(['work'])
    const tree = await loadTree()
    const { findBookmarkById } = await import('./bookmark-service')
    expect(findBookmarkById(tree, 'work')).toBeUndefined()
  })

  it('Chrome 语义对齐：mock remove 拒绝非空文件夹，removeTree 递归删除', async () => {
    const { getMockBookmarkApi } = await import('../../platform/browser')
    const api = getMockBookmarkApi()!
    await expect(api.remove('bar-dev')).rejects.toThrow('non-empty folder')
    await api.removeTree('bar-dev')
    const tree = await loadTree()
    const { findBookmarkById } = await import('./bookmark-service')
    expect(findBookmarkById(tree, 'bar-dev')).toBeUndefined()
  })

  it('服务层路由：非空文件夹 → removeTree；书签 → remove；空文件夹 → remove', async () => {
    const { getMockBookmarkApi } = await import('../../platform/browser')
    const api = getMockBookmarkApi()!
    const remove = vi.spyOn(api, 'remove')
    const removeTree = vi.spyOn(api, 'removeTree')
    const { removeBookmarks } = await import('./bookmark-service')

    await removeBookmarks(['bm-github']) // 书签
    expect(remove).toHaveBeenCalledWith('bm-github')
    expect(removeTree).not.toHaveBeenCalled()
    remove.mockClear()

    await removeBookmarks(['bar-empty']) // 空文件夹
    expect(remove).toHaveBeenCalledWith('bar-empty')
    expect(removeTree).not.toHaveBeenCalled()
    remove.mockClear()

    await removeBookmarks(['bar-dev']) // 非空文件夹
    expect(removeTree).toHaveBeenCalledWith('bar-dev')
    expect(remove).not.toHaveBeenCalled()
  })
})

describe('applyDeltaToTree（增量树应用：纯函数 + 幂等，能力 C）', () => {
  function buildRoots(): BookmarkNode[] {
    return [
      {
        id: 'bar',
        title: '书签栏',
        parentId: undefined,
        index: 0,
        children: [
          { id: 'bm-a', title: 'A', url: 'https://a', parentId: 'bar', index: 0 },
          { id: 'bm-b', title: 'B', url: 'https://b', parentId: 'bar', index: 1 },
        ],
      },
      { id: 'other', title: '其他', parentId: undefined, index: 1, children: [] },
    ]
  }

  it('created：插入到指定父；回声事件幂等（已存在 → noop）', async () => {
    const { applyDeltaToTree } = await import('./bookmark-service')
    const roots = buildRoots()
    const node: BookmarkNode = { id: 'bm-c', title: 'C', url: 'https://c', parentId: 'bar', index: 2 }
    const first = applyDeltaToTree(roots, { type: 'created', id: 'bm-c', node })
    expect(first.result).toBe('applied')
    const bar = first.roots[0]
    expect(bar.children?.map((c) => c.id)).toEqual(['bm-a', 'bm-b', 'bm-c'])

    // 回声：再次应用 → noop。
    const echo = applyDeltaToTree(first.roots, { type: 'created', id: 'bm-c', node })
    expect(echo.result).toBe('noop')
    expect(echo.roots).toBe(first.roots)
  })

  it('created：parentId 不在树中 → invalid（降级整树重读）', async () => {
    const { applyDeltaToTree } = await import('./bookmark-service')
    const roots = buildRoots()
    const outcome = applyDeltaToTree(roots, {
      type: 'created',
      id: 'x',
      node: { id: 'x', title: 'X', parentId: 'gone' },
    })
    expect(outcome.result).toBe('invalid')
  })

  it('removed：子树摘除；已不在树中 → noop', async () => {
    const { applyDeltaToTree } = await import('./bookmark-service')
    const roots = buildRoots()
    const outcome = applyDeltaToTree(roots, {
      type: 'removed',
      id: 'bm-a',
      node: { id: 'bm-a', title: 'A', url: 'https://a' },
    })
    expect(outcome.result).toBe('applied')
    expect(outcome.roots[0].children?.map((c) => c.id)).toEqual(['bm-b'])

    const echo = applyDeltaToTree(outcome.roots, {
      type: 'removed',
      id: 'bm-a',
      node: { id: 'bm-a', title: 'A', url: 'https://a' },
    })
    expect(echo.result).toBe('noop')
  })

  it('changed：更新字段；内容一致 → noop；id 不存在 → invalid', async () => {
    const { applyDeltaToTree } = await import('./bookmark-service')
    const roots = buildRoots()
    const outcome = applyDeltaToTree(roots, { type: 'changed', id: 'bm-a', title: 'A2' })
    expect(outcome.result).toBe('applied')
    expect(outcome.roots[0].children?.[0].title).toBe('A2')

    const echo = applyDeltaToTree(outcome.roots, { type: 'changed', id: 'bm-a', title: 'A2' })
    expect(echo.result).toBe('noop')

    const invalid = applyDeltaToTree(roots, { type: 'changed', id: 'nope', title: 'X' })
    expect(invalid.result).toBe('invalid')
  })

  it('moved：跨父移动；已在目标位置 → noop；目标父不存在 → invalid', async () => {
    const { applyDeltaToTree } = await import('./bookmark-service')
    const roots = buildRoots()
    const moved = applyDeltaToTree(roots, { type: 'moved', id: 'bm-a', parentId: 'other', index: 0 })
    expect(moved.result).toBe('applied')
    expect(moved.roots[0].children?.map((c) => c.id)).toEqual(['bm-b'])
    expect(moved.roots[1].children?.map((c) => c.id)).toEqual(['bm-a'])

    const echo = applyDeltaToTree(moved.roots, {
      type: 'moved',
      id: 'bm-a',
      parentId: 'other',
      index: 0,
    })
    expect(echo.result).toBe('noop')

    const invalid = applyDeltaToTree(roots, {
      type: 'moved',
      id: 'bm-a',
      parentId: 'gone',
      index: 0,
    })
    expect(invalid.result).toBe('invalid')
  })

  it('reordered：重排子节点顺序；顺序一致 → noop', async () => {
    const { applyDeltaToTree } = await import('./bookmark-service')
    const roots = buildRoots()
    const reordered = applyDeltaToTree(roots, {
      type: 'reordered',
      id: 'bar',
      childIds: ['bm-b', 'bm-a'],
    })
    expect(reordered.result).toBe('applied')
    expect(reordered.roots[0].children?.map((c) => c.id)).toEqual(['bm-b', 'bm-a'])

    const echo = applyDeltaToTree(reordered.roots, {
      type: 'reordered',
      id: 'bar',
      childIds: ['bm-b', 'bm-a'],
    })
    expect(echo.result).toBe('noop')
  })

  it('reordered（H9 陈旧防御）：childIds 与内存子集合不一致 → invalid', async () => {
    const { applyDeltaToTree } = await import('./bookmark-service')
    const roots = buildRoots()
    // 少一个子 id。
    const missing = applyDeltaToTree(roots, {
      type: 'reordered',
      id: 'bar',
      childIds: ['bm-a'],
    })
    expect(missing.result).toBe('invalid')
    // 多一个未知 id。
    const extra = applyDeltaToTree(roots, {
      type: 'reordered',
      id: 'bar',
      childIds: ['bm-a', 'bm-b', 'ghost'],
    })
    expect(extra.result).toBe('invalid')
    // 含未知 id（数量相同）。
    const swapped = applyDeltaToTree(roots, {
      type: 'reordered',
      id: 'bar',
      childIds: ['bm-a', 'ghost'],
    })
    expect(swapped.result).toBe('invalid')
  })

  it('invalidate → invalid（整树重读兜底）', async () => {
    const { applyDeltaToTree } = await import('./bookmark-service')
    const outcome = applyDeltaToTree(buildRoots(), { type: 'invalidate' })
    expect(outcome.result).toBe('invalid')
  })
})

describe('删除选中转移（能力 G1：纯函数规则）', () => {
  function tree(): BookmarkNode[] {
    return [
      {
        id: 'bar',
        title: '书签栏',
        parentId: undefined,
        index: 0,
        children: [
          { id: 'f', title: 'F', parentId: 'bar', index: 0, children: [
            { id: 'a', title: 'A', url: 'https://a', parentId: 'f', index: 0 },
            { id: 'b', title: 'B', url: 'https://b', parentId: 'f', index: 1 },
            { id: 'c', title: 'C', url: 'https://c', parentId: 'f', index: 2 },
          ] },
        ],
      },
      { id: 'other', title: '其他', parentId: undefined, index: 1, children: [] },
    ]
  }

  it('锚点：单选中非根目录 → 链首层为 (父, index)；多选/根目录/不存在 → null', async () => {
    const { buildDeleteFocusAnchor } = await import('./bookmark-service')
    expect(buildDeleteFocusAnchor(tree(), ['a'])?.chain[0]).toEqual({ id: 'f', index: 0 })
    expect(buildDeleteFocusAnchor(tree(), ['a', 'b'])).toBeNull()
    expect(buildDeleteFocusAnchor(tree(), ['bar'])).toBeNull() // 根目录
    expect(buildDeleteFocusAnchor(tree(), ['ghost'])).toBeNull()
  })

  it('规则 1：同下标兄弟（删除中间节点 → 原位置的节点）', async () => {
    const { buildDeleteFocusAnchor, resolveDeleteFocusTarget, applyDeltaToTree } =
      await import('./bookmark-service')
    const roots = tree()
    const anchor = buildDeleteFocusAnchor(roots, ['b'])!
    const after = applyDeltaToTree(roots, {
      type: 'removed',
      id: 'b',
      node: { id: 'b', title: 'B', url: 'https://b' },
    }).roots
    expect(resolveDeleteFocusTarget(after, anchor)).toBe('c')
  })

  it('规则 2：删的是末尾 → 原父最后一个孩子', async () => {
    const { buildDeleteFocusAnchor, resolveDeleteFocusTarget, applyDeltaToTree } =
      await import('./bookmark-service')
    const roots = tree()
    const anchor = buildDeleteFocusAnchor(roots, ['c'])!
    const after = applyDeltaToTree(roots, {
      type: 'removed',
      id: 'c',
      node: { id: 'c', title: 'C', url: 'https://c' },
    }).roots
    expect(resolveDeleteFocusTarget(after, anchor)).toBe('b')
  })

  it('规则 3：无兄弟（删光父的孩子）→ 父节点', async () => {
    const { buildDeleteFocusAnchor, resolveDeleteFocusTarget, applyDeltaToTree } =
      await import('./bookmark-service')
    const roots = [
      {
        id: 'bar',
        title: '书签栏',
        parentId: undefined,
        index: 0,
        children: [{ id: 'only', title: 'Only', url: 'https://only', parentId: 'bar', index: 0 }],
      },
    ]
    const anchor = buildDeleteFocusAnchor(roots, ['only'])!
    const after = applyDeltaToTree(roots, {
      type: 'removed',
      id: 'only',
      node: { id: 'only', title: 'Only', url: 'https://only' },
    }).roots
    expect(resolveDeleteFocusTarget(after, anchor)).toBe('bar')
  })

  it('规则 4：父也被删（并发/级联）→ 上溯到存活祖先的同位兄弟', async () => {
    const { buildDeleteFocusAnchor, resolveDeleteFocusTarget } = await import(
      './bookmark-service'
    )
    const roots = tree()
    // 锚点基于删除前树；删除后树中父 f 已不在（外部并发删除）。
    const anchor = buildDeleteFocusAnchor(roots, ['b'])!
    const after = [
      {
        id: 'bar',
        title: '书签栏',
        parentId: undefined,
        index: 0,
        children: [
          { id: 'x', title: 'X', parentId: 'bar', index: 0, children: [] },
          { id: 'y', title: 'Y', parentId: 'bar', index: 1, children: [] },
        ],
      },
      { id: 'other', title: '其他', parentId: undefined, index: 1, children: [] },
    ]
    // 链：b 在 f 中 index1；f 在 bar 中 index0。f 已删 → 上溯到 bar 的 index0 同位 → x。
    expect(resolveDeleteFocusTarget(after, anchor)).toBe('x')
  })

  it('规则 5：全部删光（顶层空）→ null', async () => {
    const { buildDeleteFocusAnchor, resolveDeleteFocusTarget } = await import(
      './bookmark-service'
    )
    const roots = tree()
    const anchor = buildDeleteFocusAnchor(roots, ['b'])!
    expect(resolveDeleteFocusTarget([], anchor)).toBeNull()
  })
})
