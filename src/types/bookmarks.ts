/**
 * Linknest 数据模型定义。
 *
 * 数据分层（与产品规格一致）：
 *  - BookmarkNode       浏览器原生书签数据（chrome.bookmarks 为唯一事实来源）
 *  - AppSettings        应用配置（chrome.storage.local）
 *  - ViewState          视图状态（chrome.storage.local）
 *
 * 浏览器书签 ID 是唯一关联标识；不允许自行生成 ID 替代浏览器 ID。
 */

/** 浏览器原生书签节点（chrome.bookmarks.BookmarkTreeNode 的最小结构子集）。 */
export interface BookmarkNode {
  id: string
  parentId?: string
  index?: number
  title: string
  /** 存在即书签；不存在即文件夹。 */
  url?: string
  dateAdded?: number
  dateGroupModified?: number
  unmodifiable?: 'managed'
  children?: BookmarkNode[]
}

export type BookmarkKind = 'folder' | 'bookmark'

export function bookmarkKind(node: BookmarkNode): BookmarkKind {
  return node.url === undefined ? 'folder' : 'bookmark'
}

/** 应用配置。 */
export interface AppSettings {
  theme: 'light' | 'dark' | 'system'
  /** 界面语言（即存即生效，多标签页同步）。 */
  locale: 'zh-CN' | 'en'
  /** 全局显示模式：compact（精简，不显示 URL）/ detail（详细）。 */
  defaultNodeVariant: string
  showFavicon: boolean
  defaultLayout: string
  panelState: {
    leftCollapsed: boolean
    rightCollapsed: boolean
  }
  /** 「不再询问」删除单书签确认（能力 B）。 */
  confirmDeleteBookmark: boolean
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  locale: 'zh-CN',
  defaultNodeVariant: 'detail',
  showFavicon: true,
  defaultLayout: 'side',
  panelState: {
    leftCollapsed: false,
    rightCollapsed: true,
  },
  confirmDeleteBookmark: true,
}

/** 视图状态（与书签数据分离，仅影响视图）。 */
export interface ViewState {
  /**
   * 展开集合（完整快照语义）：保存时写入「当前所有展开节点的 id」。
   * 恢复时若 expandedCaptured 为 true，则全部文件夹按本集合展开/收起
   * （集合外的文件夹收起），从而保留「默认展开但被用户收起」的状态。
   */
  expandedNodeIds: string[]
  /** 是否保存过展开快照（false = 从未保存 → 恢复用默认展开深度）。 */
  expandedCaptured: boolean
  selectedNodeId?: string
  zoom: number
  viewport: {
    x: number
    y: number
  }
}

export const DEFAULT_VIEW_STATE: ViewState = {
  expandedNodeIds: [],
  expandedCaptured: false,
  selectedNodeId: undefined,
  zoom: 1,
  viewport: { x: 0, y: 0 },
}
