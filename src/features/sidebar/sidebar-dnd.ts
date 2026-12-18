/**
 * 侧栏拖拽落点计算（能力 M，纯函数可单测）。
 *
 * 落点三态：目标行上 1/3 = before、下 1/3 = after、中间 = in
 * （仅文件夹；书签行只接受 before/after，中间按 after 处理）。
 *
 * 语义：
 *  - 拖动集合中一项 = 全集合移动（祖先过滤：只移最顶层项）；
 *  - 目标在集合中 → 忽略（拖到自身/集合成员）；
 *  - 移入自身后代 → error 'descendant'（提示）；
 *  - 落点换算为 BookmarkMoveSpec[]（按目标父中的最终顺序），
 *    供 moveBookmarks 批量执行（同父重排降序 / 跨父升序语义复用阶段一）。
 */

import { bookmarkKind, type BookmarkNode } from '../../types/bookmarks'
import { findBookmarkById, flattenBookmarks } from '../bookmarks/bookmark-service'
import type { BookmarkMoveSpec } from '../bookmarks/bookmark-service'

export type SidebarDropPosition = 'before' | 'after' | 'in'

export type SidebarDropResult =
  | { specs: BookmarkMoveSpec[] }
  | { error: 'descendant' | 'noop' }

/**
 * 落点三态计算（按指针相对目标行的高度比例）：
 * 文件夹行：<1/3 before、>2/3 after、中间 in；
 * 书签行：<1/2 before，其余 after（叶子不可移入）。
 */
export function resolveDropPosition(
  targetKind: 'folder' | 'bookmark',
  ratioY: number,
): SidebarDropPosition {
  if (targetKind === 'folder') {
    if (ratioY < 1 / 3) return 'before'
    if (ratioY > 2 / 3) return 'after'
    return 'in'
  }
  return ratioY < 0.5 ? 'before' : 'after'
}

/**
 * 计算侧栏拖拽落点的批量移动指令。
 *
 * @param roots 当前内存书签树（落点计算的事实快照）。
 * @param draggedIds 拖拽集合（按任意顺序，内部做祖先过滤与最终顺序整理）。
 * @param targetId 目标行节点 id。
 * @param position 落点三态。
 */
export function resolveSidebarDrop(
  roots: BookmarkNode[],
  draggedIds: string[],
  targetId: string,
  position: SidebarDropPosition,
): SidebarDropResult {
  if (draggedIds.length === 0) return { error: 'noop' }

  // 祖先过滤：其祖先也在集合中的节点不参与（移动父即带动整棵子树）。
  const idSet = new Set(draggedIds)
  const parentOf = new Map<string, string | undefined>()
  const kindOf = new Map<string, 'folder' | 'bookmark'>()
  for (const node of flattenBookmarks(roots)) {
    parentOf.set(node.id, node.parentId)
    kindOf.set(node.id, bookmarkKind(node))
  }
  const topIds = draggedIds.filter((id) => {
    let ancestor = parentOf.get(id)
    while (ancestor !== undefined) {
      if (idSet.has(ancestor)) return false
      ancestor = parentOf.get(ancestor)
    }
    return true
  })
  if (topIds.length === 0) return { error: 'noop' }
  // 目标在集合中（含被过滤项）→ 忽略。
  if (idSet.has(targetId)) return { error: 'noop' }

  const target = findBookmarkById(roots, targetId)
  if (!target) return { error: 'noop' }

  // 移入：目标必须是文件夹；目标为被拖项后代 → descendant 错误。
  if (position === 'in') {
    if (kindOf.get(targetId) !== 'folder') return { error: 'noop' }
    for (const id of topIds) {
      const draggedNode = findBookmarkById(roots, id)
      if (draggedNode && isDescendantOf(draggedNode, targetId)) return { error: 'descendant' }
    }
    const index = target.children?.length ?? 0
    return {
      specs: topIds.map((id, k) => ({ id, parentId: targetId, index: index + k })),
    }
  }

  // before/after：与目标同级。
  const parentId = target.parentId ?? null
  const siblings =
    parentId === null
      ? roots
      : (findBookmarkById(roots, parentId)?.children ?? [])
  if (siblings.length === 0) return { error: 'noop' }

  // 移除同父被拖项后的兄弟列表 → 目标的新下标（同父项被移走会导致前移）。
  const remaining = siblings.filter((s) => !idSet.has(s.id))
  const targetIdx = remaining.findIndex((s) => s.id === targetId)
  if (targetIdx < 0) return { error: 'noop' }
  const index = position === 'before' ? targetIdx : targetIdx + 1

  // 集合内同父项目按原相对顺序排在前面，跨父项目跟在后面。
  const sameParentIds = siblings.filter((s) => idSet.has(s.id)).map((s) => s.id)
  const otherIds = topIds.filter((id) => !siblings.some((s) => s.id === id))
  const ordered = [...sameParentIds, ...otherIds]
  return {
    specs: ordered.map((id, k) => ({ id, parentId, index: index + k })),
  }
}

/** node 的子树（含自身）是否包含 id（用于拒绝「移入自身后代」）。 */
function isDescendantOf(node: BookmarkNode, id: string): boolean {
  if (node.id === id) return true
  return (node.children ?? []).some((child) => isDescendantOf(child, id))
}
