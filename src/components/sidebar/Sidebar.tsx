import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useI18n } from '../../hooks/use-i18n'
import type { OutlineItem } from '../../stores/editor-store'
import { useEditorStore } from '../../stores/editor-store'
import {
  applySidebarClick,
  resolveClickModifier,
  type SelectionModifier,
} from '../../features/sidebar/sidebar-selection'
import {
  resolveDropPosition,
  type SidebarDropPosition,
} from '../../features/sidebar/sidebar-dnd'
import { SearchResults } from './SearchResults'
import type { SearchHit } from '../../features/search/search'

/**
 * 侧栏：目录树 + 多选 + 拖拽（能力 M）。
 *
 *  - 多选键位（文件管理器共识）：Ctrl/Cmd+单击切换、Shift+单击同级范围、
 *    普通单击单选；主选中恒为集合内最后交互项（画布高亮 + 属性面板）；
 *  - 拖拽：行内按下移动 > 5px 进入拖拽，拖动集合中一项 = 全集合移动；
 *    落点三态（上 1/3 before / 下 1/3 after / 中间 in，书签行只接受
 *    before/after），拖拽中目标行高亮 + 落点指示线，边缘 30px 自动滚动；
 *  - 右键：行右键出统一上下文菜单（按集合出项），空白区右键出顶层新建菜单；
 *  - 行尾计数：文件夹默认显示子项数，hover 显示子树书签数。
 */

const DRAG_THRESHOLD_PX = 5
const EDGE_SCROLL_PX = 30
const EDGE_SCROLL_STEP = 12

export interface SidebarProps {
  onFocusNode: (
    bookmarkId: string,
    options?: { expandAncestors?: boolean; expandTarget?: boolean; center?: boolean },
  ) => void
  /** 新建书签（落点由当前高亮决定：文件夹 → 子、书签 → 同级、无 → 顶层）。 */
  onCreateBookmark: () => void
  /** 新建文件夹（高亮为文件夹时只能创建子文件夹，否则按高亮/顶层）。 */
  onCreateFolder: () => void
  /** 行右键（上下文菜单编排在 EditorPage）。 */
  onRowContextMenu: (id: string, x: number, y: number) => void
  /** 空白区右键。 */
  onBlankContextMenu: (x: number, y: number) => void
  /** 拖拽落点（ids 为全集合，EditorPage 做祖先过滤与 moveBookmarks）。 */
  onDrop: (draggedIds: string[], targetId: string, position: SidebarDropPosition) => void
  /** 搜索结果（能力 N；null = 非搜索模式，EditorPage 计算）。 */
  searchHits: SearchHit[] | null
  searchTruncated: boolean
  searchKeywords: string[]
  /** 结果点击 → 定位画布（保持搜索状态）。 */
  onFocusResult: (id: string) => void
}

interface DragState {
  ids: string[]
  drop: { targetId: string; position: SidebarDropPosition } | null
}

interface OutlineRowProps {
  item: OutlineItem
  depth: number
  /** 同级 id 序列（Shift 范围选择的边界）。 */
  siblings: string[]
  dragState: DragState | null
  onPointerStart: (id: string, event: ReactPointerEvent) => void
  onPointerMove: (event: ReactPointerEvent) => void
  onPointerEnd: () => void
  onRowClick: (id: string, modifier: SelectionModifier, siblings: string[]) => void
  onRowContextMenu: (id: string, x: number, y: number) => void
}

function OutlineRow({
  item,
  depth,
  siblings,
  dragState,
  onPointerStart,
  onPointerMove,
  onPointerEnd,
  onRowClick,
  onRowContextMenu,
}: OutlineRowProps) {
  const t = useI18n()
  const selectedNodeId = useEditorStore((s) => s.selectedNode?.id)
  const selectionIds = useEditorStore((s) => s.selectionIds)
  const isFolder = item.kind === 'folder'
  const isSelected = selectionIds.includes(item.id)
  const isPrimary = selectedNodeId === item.id && selectionIds.length <= 1
  const isDragged = dragState?.ids.includes(item.id) ?? false
  const drop = dragState?.drop?.targetId === item.id ? dragState.drop.position : null

  return (
    <>
      <button
        type="button"
        data-sidebar-id={item.id}
        data-sidebar-kind={item.kind}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          onPointerStart(item.id, event)
        }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onClick={(event) => onRowClick(item.id, resolveClickModifier(event), siblings)}
        onContextMenu={(event) => {
          event.preventDefault()
          onRowContextMenu(item.id, event.clientX, event.clientY)
        }}
        title={`${t('sidebar.focus')}: ${item.title}`}
        style={{ paddingLeft: `${depth * 14 + 8}px` }}
        className={`group relative flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-xs transition-colors ${
          drop === 'in'
            ? 'bg-indigo-100 text-indigo-800 ring-2 ring-inset ring-indigo-400 dark:bg-indigo-500/25 dark:text-indigo-200 dark:ring-indigo-500'
            : isPrimary
              ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200'
              : isSelected
                ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300'
                : 'text-slate-600 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-700/60'
        } ${isDragged ? 'opacity-40' : ''}`}
      >
        {/* 落点指示线：before / after */}
        {drop === 'before' && (
          <span className="absolute inset-x-1 -top-[2px] h-[3px] rounded-full bg-indigo-500" />
        )}
        {drop === 'after' && (
          <span className="absolute inset-x-1 -bottom-[2px] h-[3px] rounded-full bg-indigo-500" />
        )}
        <span className="shrink-0">
          {isFolder ? (
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true">
              <path d="M3.5 5.5A2.5 2.5 0 0 1 6 3h4.2a2 2 0 0 1 1.6.8l1.1 1.4H18A2.5 2.5 0 0 1 20.5 7.7v9.3a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 17V5.5Z" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" />
            </svg>
          )}
        </span>
        <span className="truncate">{item.title}</span>
        {isFolder && (
          <span className="ml-auto shrink-0 text-[10px] text-slate-400 dark:text-slate-500">
            <span className="group-hover:hidden">{item.childCount}</span>
            <span className="hidden group-hover:inline">
              {item.bookmarkCount} {t('sidebar.bookmarks')}
            </span>
          </span>
        )}
      </button>
      {isFolder && item.children?.map((child) => (
        <OutlineRow
          key={child.id}
          item={child}
          depth={depth + 1}
          siblings={(item.children ?? []).map((c) => c.id)}
          dragState={dragState}
          onPointerStart={onPointerStart}
          onPointerMove={onPointerMove}
          onPointerEnd={onPointerEnd}
          onRowClick={onRowClick}
          onRowContextMenu={onRowContextMenu}
        />
      ))}
    </>
  )
}

export function Sidebar({
  onFocusNode,
  onCreateBookmark,
  onCreateFolder,
  onRowContextMenu,
  onBlankContextMenu,
  onDrop,
  searchHits,
  searchTruncated,
  searchKeywords,
  onFocusResult,
}: SidebarProps) {
  const t = useI18n()
  const outline = useEditorStore((s) => s.outline)
  const selectionIds = useEditorStore((s) => s.selectionIds)
  const setSelectionIds = useEditorStore((s) => s.setSelectionIds)
  const searchMode = useEditorStore((s) => s.searchMode)
  const searchQuery = useEditorStore((s) => s.searchQuery)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const [dragState, setDragState] = useState<DragState | null>(null)
  const pointerStartRef = useRef<{ id: string; x: number; y: number } | null>(null)
  const wasDraggingRef = useRef(false)
  const edgeScrollTimer = useRef<ReturnType<typeof setInterval> | undefined>(undefined)

  /** 行交互：按修饰键更新多选集合；主选中恒为最后交互项（画布高亮 + 面板）。 */
  const handleRowClick = (id: string, modifier: SelectionModifier, siblings: string[]) => {
    if (wasDraggingRef.current) return
    const state = useEditorStore.getState()
    const next = applySidebarClick(
      {
        selectionIds: state.selectionIds,
        anchorId: state.selectedNode?.kind !== 'virtual-root' ? state.selectedNode?.id : undefined,
      },
      modifier,
      id,
      siblings,
    )
    setSelectionIds(next.selectionIds)
    // 普通单击展开定位；Ctrl/Shift 只更新选择（轻量选中，不滚动）。
    onFocusNode(id, {
      expandAncestors: modifier === 'single',
      expandTarget: modifier === 'single',
      center: modifier === 'single',
    })
  }

  /** 按下：记录起点（移动 > 5px 才进入拖拽，与单击定位区分）。 */
  const handlePointerStart = (id: string, event: ReactPointerEvent) => {
    pointerStartRef.current = { id, x: event.clientX, y: event.clientY }
    wasDraggingRef.current = false
    // 捕获指针：拖动期间 move/up 持续派发到按下元素（即使移出该行）。
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 非浏览器环境兜底。
    }
  }

  /** 移动：进入拖拽后计算落点三态 + 边缘自动滚动。 */
  const handlePointerMove = (event: ReactPointerEvent) => {
    const start = pointerStartRef.current
    if (!start) return
    if (!dragState) {
      const dx = event.clientX - start.x
      const dy = event.clientY - start.y
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return
      // 拖动集合中一项 = 全集合移动；否则拖动该项并选中。
      const state = useEditorStore.getState()
      const ids =
        state.selectionIds.length > 1 && state.selectionIds.includes(start.id)
          ? state.selectionIds
          : [start.id]
      if (ids.length === 1 && !state.selectionIds.includes(start.id)) {
        setSelectionIds([start.id])
      }
      wasDraggingRef.current = true
      setDragState({ ids, drop: null })
    }
    if (!dragState) return

    // 落点目标行。
    const el = document.elementFromPoint(event.clientX, event.clientY)
    const row = el?.closest?.('[data-sidebar-id]') as HTMLElement | null
    let drop: DragState['drop'] = null
    if (row) {
      const targetId = row.dataset.sidebarId as string
      const kind = (row.dataset.sidebarKind === 'folder' ? 'folder' : 'bookmark') as
        | 'folder'
        | 'bookmark'
      if (!dragState.ids.includes(targetId)) {
        const rect = row.getBoundingClientRect()
        const ratioY = Math.min(Math.max((event.clientY - rect.top) / rect.height, 0), 1)
        drop = { targetId, position: resolveDropPosition(kind, ratioY) }
      }
    }
    setDragState((prev) => (prev ? { ...prev, drop } : prev))

    // 边缘自动滚动（阈值 30px）。
    const container = scrollRef.current
    if (container) {
      const rect = container.getBoundingClientRect()
      const nearTop = event.clientY - rect.top < EDGE_SCROLL_PX
      const nearBottom = rect.bottom - event.clientY < EDGE_SCROLL_PX
      const shouldScroll = (nearTop || nearBottom) && !edgeScrollTimer.current
      if (shouldScroll) {
        edgeScrollTimer.current = setInterval(() => {
          container.scrollTop += nearTop ? -EDGE_SCROLL_STEP : EDGE_SCROLL_STEP
        }, 16)
      } else if (!nearTop && !nearBottom && edgeScrollTimer.current) {
        clearInterval(edgeScrollTimer.current)
        edgeScrollTimer.current = undefined
      }
    }
  }

  /** 抬起：执行落点或取消拖拽。 */
  const handlePointerEnd = () => {
    if (edgeScrollTimer.current) {
      clearInterval(edgeScrollTimer.current)
      edgeScrollTimer.current = undefined
    }
    pointerStartRef.current = null
    if (dragState?.drop) {
      onDrop(dragState.ids, dragState.drop.targetId, dragState.drop.position)
    }
    setDragState(null)
    // click 事件在 pointerup 后立即触发：用 ref 抑制（拖拽不触发单击定位）。
    setTimeout(() => {
      wasDraggingRef.current = false
    }, 0)
  }

  const topLevelSiblingIds = outline.map((item) => item.id)

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r border-slate-200 bg-white/60 dark:border-slate-800 dark:bg-slate-900/60">
      <div className="flex items-center gap-1 border-b border-slate-200 py-1.5 pl-3 pr-1.5 dark:border-slate-800">
        <div className="flex-1 text-xs font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
          {searchMode
            ? t('search.mode')
            : selectionIds.length > 1
              ? t('sidebar.selectedCount', { count: selectionIds.length })
              : t('sidebar.title')}
        </div>
        {/* 新建书签 / 新建文件夹（VSCode action 风格：图标 + 悬浮提示，落点随高亮） */}
        <button
          type="button"
          title={t('toolbar.newBookmark')}
          aria-label={t('toolbar.newBookmark')}
          onClick={onCreateBookmark}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-700/60 dark:hover:text-slate-200"
        >
          <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
            <path d="M9.5 1.5h-6a1.5 1.5 0 0 0-1.5 1.5v10a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5V5.5l-4.5-4Z" />
            <path d="M9.5 1.5v4h4" />
            <path d="M6 5.5v3M4.5 7h3" />
          </svg>
        </button>
        <button
          type="button"
          title={t('toolbar.newFolder')}
          aria-label={t('toolbar.newFolder')}
          onClick={onCreateFolder}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-700/60 dark:hover:text-slate-200"
        >
          <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
            <path d="M1.5 3.5A1.5 1.5 0 0 1 3 2h3l1.5 1.5h5.5a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 12V3.5Z" />
            <path d="M6.75 8.25v3M5.25 9.75h3" />
          </svg>
        </button>
      </div>
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5"
        onContextMenu={(event) => {
          // 行内右键由行自身处理；空白区右键 → 顶层新建菜单。
          const row = (event.target as HTMLElement)?.closest?.('[data-sidebar-id]')
          if (row) return
          event.preventDefault()
          onBlankContextMenu(event.clientX, event.clientY)
        }}
      >
        {searchMode && searchHits !== null ? (
          <SearchResults
            hits={searchHits}
            truncated={searchTruncated}
            keywords={searchKeywords}
            hasQuery={searchQuery.trim().length > 0}
            onFocusResult={onFocusResult}
          />
        ) : outline.length === 0 ? (
          <p className="px-2 py-3 text-xs text-slate-400 dark:text-slate-500">{t('sidebar.empty')}</p>
        ) : (
          outline.map((item) => (
            <OutlineRow
              key={item.id}
              item={item}
              depth={0}
              siblings={topLevelSiblingIds}
              dragState={dragState}
              onPointerStart={handlePointerStart}
              onPointerMove={handlePointerMove}
              onPointerEnd={handlePointerEnd}
              onRowClick={handleRowClick}
              onRowContextMenu={onRowContextMenu}
            />
          ))
        )}
      </div>
    </aside>
  )
}
