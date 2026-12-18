/**
 * 右键菜单决策表（能力 L，纯函数可单测）。
 *
 * 一个菜单组件、两类宿主（画布节点 + 侧栏行 / 侧栏空白），菜单项按
 * 「节点类型 × 选择范围」动态出项，分组与顺序遵循行业共识：
 * 高频操作置顶、编辑操作居中、危险操作置底红色、分隔线分组、
 * 快捷键提示右对齐（F2 / Delete）。
 *
 * 设计基准见 docs/phase4-design.md §3.2 菜单结构（六种上下文）。
 */

export type ContextMenuItemId =
  | 'open'
  | 'open-window'
  | 'open-all'
  | 'copy-url'
  | 'copy-title'
  | 'new-bookmark'
  | 'new-bookmark-top'
  | 'new-sub-folder'
  | 'new-sibling-folder'
  | 'new-folder-top'
  | 'sort-by-name'
  | 'rename'
  | 'delete'

export interface ContextMenuItemSpec {
  id: ContextMenuItemId
  label: string
  /** 危险操作：置底红色。 */
  danger?: boolean
  /** 当前上下文不可用（如空文件夹排序）：置灰。 */
  disabled?: boolean
  /** 默认项：加粗（如单选书签的「打开」）。 */
  bold?: boolean
  /** 快捷键提示（右对齐，仅展示）。 */
  shortcut?: string
  /** 本项前渲染分隔线。 */
  separatorBefore?: boolean
}

/** 菜单上下文（按节点类型与选择范围）。 */
export type MenuContext =
  | { kind: 'bookmark'; hasUrl: boolean }
  | { kind: 'folder'; isRoot: boolean; isEmpty: boolean }
  | { kind: 'virtual-root' }
  | { kind: 'multi'; count: number; allBookmarks: boolean }
  | { kind: 'blank' }

export interface TranslateFn {
  (key: string, params?: Record<string, string | number>): string
}

/**
 * 按上下文产出菜单项序列（决策表）：
 *  - ① 单选书签：打开/新窗口打开（URL 缺失隐藏）→ 复制链接/标题 →
 *    新建文件夹(同级后方) → 重命名 F2 → 删除；
 *  - ② 单选文件夹：新建书签(在文件夹中)/子文件夹/同级文件夹 →
 *    按名称排序(空文件夹禁用) → 重命名 → 删除；
 *  - ③ 根目录：新建书签(顶层)/新建文件夹(顶层) → 排序 + 重命名 → 删除(红)；
 *  - ④ 虚拟根：新建书签(顶层)/新建文件夹(顶层)；
 *  - ⑤ 多选：打开全部/复制链接(仅全为书签) → 删除 n 项(红)；
 *  - ⑥ 空白处：新建书签(顶层)/新建文件夹(顶层)。
 */
export function resolveContextMenuItems(
  context: MenuContext,
  t: TranslateFn,
): ContextMenuItemSpec[] {
  switch (context.kind) {
    case 'bookmark': {
      const items: ContextMenuItemSpec[] = []
      if (context.hasUrl) {
        items.push(
          { id: 'open', label: t('menu.open'), bold: true },
          { id: 'open-window', label: t('menu.openWindow') },
          { id: 'copy-url', label: t('menu.copyUrl'), separatorBefore: true },
        )
      }
      items.push(
        { id: 'copy-title', label: t('menu.copyTitle'), separatorBefore: context.hasUrl ? false : true },
        { id: 'new-sibling-folder', label: t('menu.newSiblingFolder'), separatorBefore: true },
        { id: 'rename', label: t('menu.rename'), shortcut: 'F2', separatorBefore: true },
        { id: 'delete', label: t('menu.delete'), danger: true, shortcut: 'Delete', separatorBefore: true },
      )
      return items
    }

    case 'folder': {
      if (context.isRoot) {
        return [
          { id: 'new-bookmark-top', label: t('menu.newBookmarkTop') },
          { id: 'new-folder-top', label: t('menu.newFolderTop') },
          {
            id: 'sort-by-name',
            label: t('menu.sortByName'),
            ...(context.isEmpty ? { disabled: true } : {}),
            separatorBefore: true,
          },
          { id: 'rename', label: t('menu.rename'), shortcut: 'F2' },
          { id: 'delete', label: t('menu.delete'), danger: true, separatorBefore: true },
        ]
      }
      return [
        { id: 'new-bookmark', label: t('menu.newBookmarkInFolder') },
        { id: 'new-sub-folder', label: t('menu.newSubFolder') },
        { id: 'new-sibling-folder', label: t('menu.newSiblingFolder') },
        {
          id: 'sort-by-name',
          label: t('menu.sortByName'),
          ...(context.isEmpty ? { disabled: true } : {}),
          separatorBefore: true,
        },
        { id: 'rename', label: t('menu.rename'), shortcut: 'F2', separatorBefore: true },
        { id: 'delete', label: t('menu.delete'), danger: true, shortcut: 'Delete', separatorBefore: true },
      ]
    }

    case 'virtual-root':
      return [
        { id: 'new-bookmark-top', label: t('menu.newBookmarkTop') },
        { id: 'new-folder-top', label: t('menu.newFolderTop') },
      ]

    case 'multi': {
      const items: ContextMenuItemSpec[] = []
      if (context.allBookmarks) {
        items.push(
          { id: 'open-all', label: t('menu.openAll', { count: context.count }), bold: true },
          { id: 'copy-url', label: t('menu.copyUrl') },
        )
      }
      items.push({
        id: 'delete',
        label: t('menu.deleteMulti', { count: context.count }),
        danger: true,
        separatorBefore: items.length > 0,
      })
      return items
    }

    case 'blank':
      return [
        { id: 'new-bookmark-top', label: t('menu.newBookmarkTop') },
        { id: 'new-folder-top', label: t('menu.newFolderTop') },
      ]
  }
}
