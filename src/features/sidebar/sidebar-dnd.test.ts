import { describe, expect, it } from 'vitest'
import { resolveDropPosition, resolveSidebarDrop } from './sidebar-dnd'
import type { BookmarkNode } from '../../types/bookmarks'

describe('resolveDropPosition（落点三态：上 1/3 before / 下 1/3 after / 中间 in）', () => {
  it('文件夹行：三段分界', () => {
    expect(resolveDropPosition('folder', 0)).toBe('before')
    expect(resolveDropPosition('folder', 0.3)).toBe('before')
    expect(resolveDropPosition('folder', 0.5)).toBe('in')
    expect(resolveDropPosition('folder', 0.7)).toBe('after')
    expect(resolveDropPosition('folder', 1)).toBe('after')
  })

  it('书签行：叶子只接受 before/after（中间按 after）', () => {
    expect(resolveDropPosition('bookmark', 0.2)).toBe('before')
    expect(resolveDropPosition('bookmark', 0.5)).toBe('after')
    expect(resolveDropPosition('bookmark', 0.9)).toBe('after')
  })
})

/** 构造带 parentId/index 的归一化测试树（与 store.roots 形状一致）。 */
function buildTree(): BookmarkNode[] {
  const folder = (
    id: string,
    title: string,
    children: BookmarkNode[],
    parentId?: string,
    index = 0,
  ): BookmarkNode => ({
    id,
    title,
    parentId,
    index,
    children: children.map((child, i) => ({ ...child, parentId: id, index: i })),
  })
  const bookmark = (
    id: string,
    title: string,
    url: string,
    parentId: string | undefined,
    index: number,
  ): BookmarkNode => ({ id, title, url, parentId, index })

  const fSub = folder('f-sub', '子文件夹', [])
  const fDev = folder('f-dev', '开发', [
    bookmark('bm-react', 'React', 'https://react.dev', undefined, 0),
    bookmark('bm-vite', 'Vite', 'https://vite.dev', undefined, 1),
    bookmark('bm-mdn', 'MDN', 'https://mdn.dev', undefined, 2),
    fSub,
  ])
  const bar = folder('bar', '书签栏', [
    fDev,
    bookmark('bm-github', 'GitHub', 'https://github.com', undefined, 1),
    bookmark('bm-so', 'SO', 'https://so.com', undefined, 2),
  ])
  const other = folder('other', '其他', [
    bookmark('bm-wiki', 'Wiki', 'https://wiki.org', undefined, 0),
  ])
  return [bar, other].map((root, i) => ({ ...root, parentId: undefined, index: i }))
}

describe('resolveSidebarDrop（拖拽落点 → moveBookmarks 指令）', () => {
  it('before：同父重排（单节点插到目标前）', () => {
    const tree = buildTree()
    const result = resolveSidebarDrop(tree, ['bm-mdn'], 'bm-react', 'before')
    expect(result).toEqual({
      specs: [{ id: 'bm-mdn', parentId: 'f-dev', index: 0 }],
    })
  })

  it('after：同父重排（集合保持相对顺序，目标 index 移除重算）', () => {
    const tree = buildTree()
    // 拖 [bm-react, bm-vite] 到 bm-mdn 之后。
    const result = resolveSidebarDrop(tree, ['bm-react', 'bm-vite'], 'bm-mdn', 'after')
    expect(result).toEqual({
      specs: [
        { id: 'bm-react', parentId: 'f-dev', index: 1 },
        { id: 'bm-vite', parentId: 'f-dev', index: 2 },
      ],
    })
  })

  it('in：移入文件夹末尾（跨父）', () => {
    const tree = buildTree()
    const result = resolveSidebarDrop(tree, ['bm-wiki'], 'f-dev', 'in')
    expect(result).toEqual({
      specs: [{ id: 'bm-wiki', parentId: 'f-dev', index: 4 }],
    })
  })

  it('多选含父子 → 祖先过滤（只移最顶层项）', () => {
    const tree = buildTree()
    const result = resolveSidebarDrop(tree, ['f-dev', 'bm-react'], 'bm-so', 'after')
    expect(result).toEqual({
      specs: [{ id: 'f-dev', parentId: 'bar', index: 2 }],
    })
  })

  it('目标在集合中（拖到自身/集合成员）→ noop', () => {
    const tree = buildTree()
    expect(resolveSidebarDrop(tree, ['bm-react'], 'bm-react', 'before')).toEqual({ error: 'noop' })
    expect(resolveSidebarDrop(tree, ['bm-react', 'bm-vite'], 'bm-vite', 'after')).toEqual({ error: 'noop' })
  })

  it('拖入自身后代 → descendant（提示）', () => {
    const tree = buildTree()
    const result = resolveSidebarDrop(tree, ['f-dev'], 'f-sub', 'in')
    expect(result).toEqual({ error: 'descendant' })
  })

  it('书签行只接受 before/after（position=in 对书签 → noop）', () => {
    const tree = buildTree()
    expect(resolveSidebarDrop(tree, ['bm-mdn'], 'bm-github', 'in')).toEqual({ error: 'noop' })
  })

  it('空集合 / 目标不存在 → noop', () => {
    const tree = buildTree()
    expect(resolveSidebarDrop(tree, [], 'bm-mdn', 'before')).toEqual({ error: 'noop' })
    expect(resolveSidebarDrop(tree, ['bm-mdn'], 'nope', 'before')).toEqual({ error: 'noop' })
  })

  it('顶层 before/after：parentId = null', () => {
    const tree = buildTree()
    const result = resolveSidebarDrop(tree, ['other'], 'bar', 'after')
    expect(result).toEqual({
      specs: [{ id: 'other', parentId: null, index: 1 }],
    })
  })

  it('同父 + 跨父混合集合：同父项按原顺序在前，跨父项在后', () => {
    const tree = buildTree()
    const result = resolveSidebarDrop(tree, ['bm-wiki', 'bm-vite'], 'bm-mdn', 'after')
    expect(result).toEqual({
      specs: [
        { id: 'bm-vite', parentId: 'f-dev', index: 2 },
        { id: 'bm-wiki', parentId: 'f-dev', index: 3 },
      ],
    })
  })
})
