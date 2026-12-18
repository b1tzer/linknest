/**
 * 书签服务。
 *
 * 浏览器原生书签是唯一事实数据源；这里做读取、归一化、统计与标题更新，
 * 不维护任何书签副本。重命名（update）以浏览器 API 执行结果为准，
 * 失败必须 reject（调用方回滚画布）。其余写操作（create/move/remove）随阶段三接入。
 */

import { getBookmarkApi } from '../../platform/browser'
import type { BookmarkNode } from '../../types/bookmarks'
import { bookmarkKind } from '../../types/bookmarks'

export interface BookmarkTreeStats {
  roots: number
  folders: number
  bookmarks: number
}

/** 读取整棵书签树。 */
export async function loadBookmarkTree(): Promise<BookmarkNode[]> {
  const api = getBookmarkApi()
  const roots = await api.getTree()
  return normalizeBookmarkTree(roots)
}

/**
 * 重命名书签/文件夹标题（同步浏览器原生书签）。
 *
 * 浏览器 API 执行结果为准：成功 resolve 更新后的节点，失败 reject
 * （调用方必须回滚画布，不允许 UI 假装成功）。
 */
export async function updateBookmarkTitle(id: string, title: string): Promise<BookmarkNode> {
  const trimmed = title.trim()
  if (!trimmed) throw new Error('Bookmark title must not be empty')
  const api = getBookmarkApi()
  return api.update(id, { title: trimmed })
}

/** 单条书签移动指令（parentId 为 null 表示移动到顶层）。 */
export interface BookmarkMoveSpec {
  id: string
  parentId: string | null
  index: number
}

/**
 * 批量移动书签（同步浏览器原生书签）。
 *
 * ids 必须按「目标父中的最终顺序」传入（adapter 已保证）。移动策略：
 *  - 单节点：直接 move；
 *  - 全部节点源父 === 目标父（同级重排）：按最终 index 降序逐个 move
 *    （chrome 语义先移除后插入，降序可避免前序插入干扰后续位置）；
 *  - 全部节点源父 !== 目标父（跨父）：按最终 index 升序逐个 move；
 *  - 混合（部分同父部分跨父）：拒绝执行（浏览器逐条 move 无法同时
 *    保持两组 index 语义），抛错由调用方回滚画布。
 */
export async function moveBookmarks(specs: BookmarkMoveSpec[]): Promise<void> {
  if (specs.length === 0) return
  const api = getBookmarkApi()

  if (specs.length === 1) {
    const spec = specs[0]
    await api.move(spec.id, { parentId: spec.parentId ?? undefined, index: spec.index })
    return
  }

  // 查源父：同父判定。
  const tree = await api.getTree()
  const sourceParent = new Map<string, string | null>()
  for (const node of flattenBookmarks(tree)) {
    sourceParent.set(node.id, node.parentId ?? null)
  }
  const targetParent = specs[0].parentId
  const sameParentCount = specs.filter((s) => sourceParent.get(s.id) === targetParent).length

  if (sameParentCount !== 0 && sameParentCount !== specs.length) {
    throw new Error('Mixed same-parent and cross-parent batch moves are not supported')
  }

  const ordered = sameParentCount === specs.length ? [...specs].reverse() : [...specs]
  for (const spec of ordered) {
    await api.move(spec.id, { parentId: spec.parentId ?? undefined, index: spec.index })
  }
}

/** 归一化：确保文件夹节点携带 children 数组、补齐 parentId/index。 */
export function normalizeBookmarkTree(
  nodes: BookmarkNode[],
  parentId?: string,
): BookmarkNode[] {
  return nodes.map((node, index) => {
    const children =
      bookmarkKind(node) === 'folder'
        ? normalizeBookmarkTree(node.children ?? [], node.id)
        : undefined
    return { ...node, parentId, index, children }
  })
}

/** 统计整棵树的根/文件夹/书签数量。 */
export function countBookmarkStats(roots: BookmarkNode[]): BookmarkTreeStats {
  let folders = 0
  let bookmarks = 0
  const walk = (nodes: BookmarkNode[]) => {
    for (const node of nodes) {
      if (bookmarkKind(node) === 'folder') {
        folders += 1
        if (node.children) walk(node.children)
      } else {
        bookmarks += 1
      }
    }
  }
  walk(roots)
  return { roots: roots.length, folders, bookmarks }
}

/** 按 ID 查找节点（广度优先，书签 ID 全局唯一）。 */
export function findBookmarkById(roots: BookmarkNode[], id: string): BookmarkNode | undefined {
  for (const root of roots) {
    if (root.id === id) return root
    if (root.children) {
      const hit = findBookmarkById(root.children, id)
      if (hit) return hit
    }
  }
  return undefined
}

/** 扁平化整棵树（保持先序）。 */
export function flattenBookmarks(roots: BookmarkNode[]): BookmarkNode[] {
  const out: BookmarkNode[] = []
  const walk = (nodes: BookmarkNode[]) => {
    for (const node of nodes) {
      out.push(node)
      if (node.children) walk(node.children)
    }
  }
  walk(roots)
  return out
}

/** 计算文件夹子树中的书签总数（用于节点角标）。 */
export function countDescendantBookmarks(node: BookmarkNode): number {
  if (bookmarkKind(node) === 'bookmark') return 1
  return (node.children ?? []).reduce((sum, child) => sum + countDescendantBookmarks(child), 0)
}
