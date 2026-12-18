/**
 * 编辑器全局状态（zustand）。
 *
 * 只存放 UI 状态与派生数据；画布实例由 EditorController 命令式管理，
 * 避免把 Mind Elixir 实例塞进 React 状态。
 */

import { create } from 'zustand'
import type { OperationReport } from '../features/editor/editor-controller'
import type { BookmarkNode } from '../types/bookmarks'
import { bookmarkKind } from '../types/bookmarks'
import type { Locale, MessageKey } from '../i18n/messages'
import { DEFAULT_LOCALE } from '../i18n/messages'
import type { RuntimeEnvironment } from '../platform/browser'
import { countDescendantBookmarks } from '../features/bookmarks/bookmark-service'

export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface OutlineItem {
  id: string
  title: string
  kind: 'folder' | 'bookmark'
  childCount: number
  /** 子树书签总数（侧栏行 hover 计数提示）。 */
  bookmarkCount: number
  children?: OutlineItem[]
}

export interface SelectedNodeInfo {
  id: string
  kind: 'folder' | 'bookmark' | 'virtual-root'
  title: string
  url?: string
  childCount: number
  bookmarkCount: number
}

/** 临时提示（文案 key + 可选插值参数，能力 L 批量打开计数等）。 */
export interface NoticeInfo {
  key: MessageKey
  params?: Record<string, string | number>
}

/** 最近操作：画布操作（ME operation）、重命名或创建/删除（能力 A/B）。 */
export interface LastOperationInfo {
  at: number
  kind: 'mind' | 'rename' | 'create' | 'remove'
  report?: OperationReport
  renameTitle?: string
  /** 重命名是否已同步浏览器书签（演示模式为 false）。 */
  renameSynced?: boolean
  /** 拖拽移动的浏览器同步状态。 */
  moveSyncState?: 'pending' | 'synced' | 'mock' | 'failed'
  /** 创建/删除的节点标题与数量（能力 A/B）。 */
  createTitle?: string
  removedCount?: number
}

interface EditorState {
  environment: RuntimeEnvironment
  locale: Locale
  theme: 'light' | 'dark'
  status: LoadStatus
  errorMessage?: string
  roots: BookmarkNode[]
  outline: OutlineItem[]
  stats: { roots: number; folders: number; bookmarks: number }
  selectedNode: SelectedNodeInfo | null
  /**
   * 侧栏多选集合（能力 M）：驱动侧栏行高亮与批量操作。
   * 主选中（selectedNode）恒为集合内最后交互项；两个选择域并存互不干扰。
   */
  selectionIds: string[]
  zoom: number
  lastOperation: LastOperationInfo | null
  /** 临时提示（自动清除）。 */
  notice: NoticeInfo | null
  /**
   * 搜索状态（能力 N）：searchQuery 驱动结果列表；searchMode 为 true 时
   * 侧栏切换为结果模式（快捷键唤起 / 输入聚焦进入，Esc 或清空退出）。
   */
  searchQuery: string
  searchMode: boolean

  setEnvironment: (env: RuntimeEnvironment) => void
  setLocale: (locale: Locale) => void
  setTheme: (theme: 'light' | 'dark') => void
  setStatus: (status: LoadStatus, errorMessage?: string) => void
  setRoots: (roots: BookmarkNode[]) => void
  setSelectedNode: (node: SelectedNodeInfo | null) => void
  setSelectionIds: (ids: string[]) => void
  setZoom: (zoom: number) => void
  setLastOperation: (info: LastOperationInfo) => void
  setNotice: (notice: NoticeInfo | MessageKey | null) => void
  setSearchQuery: (query: string) => void
  setSearchMode: (active: boolean) => void
}

function buildOutline(nodes: BookmarkNode[]): OutlineItem[] {
  return nodes.map((node) => ({
    id: node.id,
    title: node.title,
    kind: bookmarkKind(node),
    childCount: node.children?.length ?? 0,
    bookmarkCount: countDescendantBookmarks(node),
    children: node.children ? buildOutline(node.children) : undefined,
  }))
}

export const useEditorStore = create<EditorState>()((set) => ({
  environment: 'mock',
  locale: DEFAULT_LOCALE,
  theme: 'light',
  status: 'idle',
  roots: [],
  outline: [],
  stats: { roots: 0, folders: 0, bookmarks: 0 },
  selectedNode: null,
  selectionIds: [],
  zoom: 1,
  lastOperation: null,
  notice: null,
  searchQuery: '',
  searchMode: false,

  setEnvironment: (environment) => set({ environment }),
  setLocale: (locale) => set({ locale }),
  setTheme: (theme) => set({ theme }),
  setStatus: (status, errorMessage) => set({ status, errorMessage }),
  setRoots: (roots) =>
    set({
      roots,
      outline: buildOutline(roots),
      stats: countStats(roots),
    }),
  setSelectedNode: (selectedNode) => set({ selectedNode }),
  setSelectionIds: (selectionIds) => set({ selectionIds }),
  setZoom: (zoom) => set({ zoom }),
  setLastOperation: (info) => set({ lastOperation: info }),
  setNotice: (notice) => set({ notice: typeof notice === 'string' ? { key: notice } : notice }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setSearchMode: (searchMode) => set({ searchMode }),
}))

function countStats(roots: BookmarkNode[]): { roots: number; folders: number; bookmarks: number } {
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
