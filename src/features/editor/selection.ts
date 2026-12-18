/**
 * 选中信息构建（属性面板 / 多选共用）：
 * 把 SelectionTarget（画布/侧栏选中）解析为 SelectedNodeInfo。
 * 画布选中变化、标题/URL 编辑后刷新、changed delta 后刷新统一经此入口，
 * 保证面板数据与画布一致。
 */

import type { SelectionTarget } from './editor-controller'
import { VIRTUAL_ROOT_ID } from '../../adapters/mind-elixir-adapter'
import { bookmarkKind, type BookmarkNode } from '../../types/bookmarks'
import {
  countDescendantBookmarks,
  findBookmarkById,
} from '../bookmarks/bookmark-service'
import type { SelectedNodeInfo } from '../../stores/editor-store'

/** 由选中目标构建面板展示信息（虚拟根 / 书签 / 文件夹）。 */
export function buildSelectedNodeInfo(
  roots: BookmarkNode[],
  target: SelectionTarget,
): SelectedNodeInfo | null {
  if ('virtualRoot' in target) {
    return {
      id: VIRTUAL_ROOT_ID,
      kind: 'virtual-root',
      title: '/',
      childCount: roots.length,
      bookmarkCount: roots.reduce((sum, root) => sum + countDescendantBookmarks(root), 0),
    }
  }

  const node = findBookmarkById(roots, target.bookmarkId)
  if (!node) return null

  // 与画布一致：仅单根模式下，空标题的画布根目录在面板以 "/" 展示。
  const showRootSlash =
    roots.length === 1 && roots[0].id === node.id && !node.title.trim()

  return {
    id: node.id,
    kind: bookmarkKind(node),
    title: showRootSlash ? '/' : node.title,
    url: node.url,
    childCount: node.children?.length ?? 0,
    bookmarkCount: countDescendantBookmarks(node),
  }
}

/** 当前选中的 id（虚拟根除外），供 changed/removed 后判断是否刷新面板。 */
export function selectedBookmarkId(target: SelectionTarget | undefined): string | undefined {
  if (!target) return undefined
  return 'virtualRoot' in target ? undefined : target.bookmarkId
}
