import { describe, expect, it } from 'vitest'
import { resolveContextMenuItems, type MenuContext } from './context-menu'

/** 恒等翻译：测试只断言菜单结构（id 序列），不依赖具体文案。 */
const t = ((key: string) => key) as (key: string, params?: Record<string, string | number>) => string

function idsOf(context: MenuContext): string[] {
  return resolveContextMenuItems(context, t).map((item) => item.id)
}

describe('resolveContextMenuItems（能力 L 菜单决策表）', () => {
  it('① 单选书签（有 URL）：打开组 + 复制组 + 新建文件夹 + 重命名 + 删除', () => {
    const items = resolveContextMenuItems({ kind: 'bookmark', hasUrl: true }, t)
    expect(items.map((i) => i.id)).toEqual([
      'open',
      'open-window',
      'copy-url',
      'copy-title',
      'new-sibling-folder',
      'rename',
      'delete',
    ])
    // 默认项加粗；快捷键右对齐；危险操作红色。
    expect(items[0].bold).toBe(true)
    expect(items.find((i) => i.id === 'rename')?.shortcut).toBe('F2')
    expect(items.find((i) => i.id === 'delete')?.danger).toBe(true)
    expect(items.find((i) => i.id === 'delete')?.shortcut).toBe('Delete')
    // 分组分隔线。
    expect(items.find((i) => i.id === 'copy-url')?.separatorBefore).toBe(true)
    expect(items.find((i) => i.id === 'new-sibling-folder')?.separatorBefore).toBe(true)
    expect(items.find((i) => i.id === 'rename')?.separatorBefore).toBe(true)
  })

  it('① 单选书签（URL 缺失）：打开/复制链接隐藏', () => {
    const items = resolveContextMenuItems({ kind: 'bookmark', hasUrl: false }, t)
    expect(items.map((i) => i.id)).toEqual([
      'copy-title',
      'new-sibling-folder',
      'rename',
      'delete',
    ])
  })

  it('② 单选文件夹：新建三件套 + 排序 + 重命名 + 删除；空文件夹排序禁用', () => {
    const items = resolveContextMenuItems({ kind: 'folder', isRoot: false, isEmpty: false }, t)
    expect(items.map((i) => i.id)).toEqual([
      'new-bookmark',
      'new-sub-folder',
      'new-sibling-folder',
      'sort-by-name',
      'rename',
      'delete',
    ])
    expect(items.find((i) => i.id === 'sort-by-name')?.disabled).toBeUndefined()

    const empty = resolveContextMenuItems({ kind: 'folder', isRoot: false, isEmpty: true }, t)
    expect(empty.find((i) => i.id === 'sort-by-name')?.disabled).toBe(true)
  })

  it('③ 根目录：顶层新建 + 排序/重命名 + 删除（红色）', () => {
    const items = resolveContextMenuItems({ kind: 'folder', isRoot: true, isEmpty: false }, t)
    expect(items.map((i) => i.id)).toEqual([
      'new-bookmark-top',
      'new-folder-top',
      'sort-by-name',
      'rename',
      'delete',
    ])
    expect(items.find((i) => i.id === 'delete')?.danger).toBe(true)
  })

  it('④ 虚拟根：只出顶层新建两项', () => {
    expect(idsOf({ kind: 'virtual-root' })).toEqual(['new-bookmark-top', 'new-folder-top'])
  })

  it('⑤ 多选（全书签）：打开全部 + 复制链接 + 删除 n 项（红色）', () => {
    const items = resolveContextMenuItems({ kind: 'multi', count: 3, allBookmarks: true }, t)
    expect(items.map((i) => i.id)).toEqual(['open-all', 'copy-url', 'delete'])
    expect(items[0].bold).toBe(true)
    expect(items.find((i) => i.id === 'delete')?.danger).toBe(true)
    expect(items.find((i) => i.id === 'delete')?.separatorBefore).toBe(true)
  })

  it('⑤ 多选（含文件夹）：打开全部/复制链接不出项', () => {
    expect(idsOf({ kind: 'multi', count: 3, allBookmarks: false })).toEqual(['delete'])
  })

  it('⑥ 空白处：顶层新建两项', () => {
    expect(idsOf({ kind: 'blank' })).toEqual(['new-bookmark-top', 'new-folder-top'])
  })
})
