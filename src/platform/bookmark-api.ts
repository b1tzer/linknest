/**
 * 浏览器书签 API 兼容层接口。
 *
 * 只声明 Linknest 实际使用到的 chrome.bookmarks 子集（MV3 Promise 风格），
 * 业务代码一律通过本接口访问浏览器，不直接依赖 chrome.* 具体实现。
 */

import type { BookmarkNode } from '../types/bookmarks'

/** chrome.events.Event 的最小结构子集。 */
export interface BookmarkEventLike<Args extends unknown[]> {
  addListener(callback: (...args: Args) => void): void
  removeListener(callback: (...args: Args) => void): void
}

export interface BookmarkRemovedInfo {
  parentId: string
  index: number
  node: BookmarkNode
}

export interface BookmarkChangedInfo {
  title?: string
  url?: string
}

export interface BookmarkMovedInfo {
  parentId: string
  index: number
  oldParentId: string
  oldIndex: number
}

export interface BookmarkReorderInfo {
  childIds: string[]
}

/** chrome.bookmarks.create 的入参子集。 */
export interface BookmarkCreateArg {
  /** 父节点 ID；省略 = 顶层（与各根目录并列）。 */
  parentId?: string
  /** 插入下标；省略 = 追加末尾。 */
  index?: number
  title: string
  /** 有 url = 书签；无 = 文件夹。 */
  url?: string
}

/** chrome.bookmarks 的子集抽象。 */
export interface BrowserBookmarkApi {
  /** 读取整棵书签树（多个根节点数组）。 */
  getTree(): Promise<BookmarkNode[]>

  /**
   * 更新书签/文件夹属性（标题 / 书签 URL；失败时 reject）。
   * 阶段四起支持 url（能力 K：属性面板 URL 编辑）。
   */
  update(id: string, changes: { title?: string; url?: string }): Promise<BookmarkNode>

  /**
   * 移动书签/文件夹到指定父节点的指定下标。
   * parentId 省略表示移动到顶层（与各根目录并列）。失败时 reject。
   */
  move(id: string, destination: { parentId?: string; index?: number }): Promise<BookmarkNode>

  /**
   * 创建书签/文件夹（能力 A）。ID 由浏览器生成。
   * parentId 省略 = 顶层；index 省略 = 追加末尾。
   * 校验通过仍可能被浏览器拒（如 parentId 已删、托管节点下新建）→ reject 透传。
   */
  create(input: BookmarkCreateArg): Promise<BookmarkNode>

  /**
   * 删除书签或空文件夹（能力 B）。
   * Chrome 语义：非空文件夹必须走 removeTree，remove 会拒绝。
   * 不存在或已被删 → reject（含 not found 信息）。
   */
  remove(id: string): Promise<void>

  /**
   * 递归删除书签文件夹（含全部后代）。
   * 不存在或已被删 → reject（含 not found 信息）。
   */
  removeTree(id: string): Promise<void>

  onCreated: BookmarkEventLike<[id: string, node: BookmarkNode]>
  onRemoved: BookmarkEventLike<[id: string, removeInfo: BookmarkRemovedInfo]>
  onChanged: BookmarkEventLike<[id: string, changeInfo: BookmarkChangedInfo]>
  onMoved: BookmarkEventLike<[id: string, moveInfo: BookmarkMovedInfo]>
  onChildrenReordered: BookmarkEventLike<[id: string, reorderInfo: BookmarkReorderInfo]>
  onImportBegan: BookmarkEventLike<[]>
  onImportEnded: BookmarkEventLike<[]>
}

/** chrome.bookmarks.BookmarkArea 到 BrowserBookmarkApi 的结构断言。 */
export function assertBrowserBookmarkApi(value: unknown): BrowserBookmarkApi {
  const api = value as BrowserBookmarkApi
  if (!api || typeof api.getTree !== 'function') {
    throw new Error('Invalid browser bookmarks API')
  }
  return api
}
