/**
 * Linknest 数据模型定义。
 *
 * 数据分层（与产品规格一致）：
 *  - BookmarkNode       浏览器原生书签数据（chrome.bookmarks 为唯一事实来源）
 *  - BookmarkMetadata   应用自定义元数据（chrome.storage.local）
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

/** 应用自定义元数据（不覆盖浏览器原生属性）。 */
export interface BookmarkMetadata {
  bookmarkId: string

  description?: string
  tags?: string[]
  notes?: string

  appearance?: {
    /** 节点模板：default | card | compact | info */
    variant?: string
    /** 自定义颜色（CSS 颜色值）。 */
    color?: string
    /** 自定义图标 URL（favicon 或任意图片）。 */
    icon?: string
  }

  customProperties?: Record<string, unknown>
}

/**
 * 元数据存储文档（带版本号，便于未来迁移）。
 * 键：书签 ID；值：BookmarkMetadata。
 */
export interface MetadataDocument {
  version: number
  items: Record<string, BookmarkMetadata>
}

/** 当前元数据 schema 版本。 */
export const METADATA_SCHEMA_VERSION = 1

/** 应用配置。 */
export interface AppSettings {
  theme: 'light' | 'dark' | 'system'
  defaultNodeVariant: string
  showFavicon: boolean
  defaultLayout: string
  panelState: {
    leftCollapsed: boolean
    rightCollapsed: boolean
  }
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  defaultNodeVariant: 'default',
  showFavicon: true,
  defaultLayout: 'side',
  panelState: {
    leftCollapsed: false,
    rightCollapsed: true,
  },
}

/** 视图状态（与书签数据分离，仅影响视图）。 */
export interface ViewState {
  expandedNodeIds: string[]
  selectedNodeId?: string
  zoom: number
  viewport: {
    x: number
    y: number
  }
}
