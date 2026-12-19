import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CanvasHost, type CanvasHostHandle } from '../../components/editor/CanvasHost'
import { Toolbar } from '../../components/toolbar/Toolbar'
import { Sidebar } from '../../components/sidebar/Sidebar'
import { Inspector } from '../../components/inspector/Inspector'
import { CreateDialog } from '../../components/dialogs/CreateDialog'
import { ConfirmDialog } from '../../components/dialogs/ConfirmDialog'
import { ContextMenu } from '../../components/editor/ContextMenu'
import { SettingsDrawer } from '../../components/settings/SettingsDrawer'
import {
  resolveContextMenuItems,
  type ContextMenuItemId,
  type MenuContext,
} from '../../features/menus/context-menu'
import {
  copyText,
  openBookmarkInTab,
  openBookmarkInWindow,
  openBookmarksInTabs,
} from '../../features/menus/open-bookmark'
import { useI18n } from '../../hooks/use-i18n'
import type { MessageKey } from '../../i18n/messages'
import {
  EditorController,
  type CanvasTheme,
  type InlineCreatePosition,
  type SelectionTarget,
} from '../../features/editor/editor-controller'
import {
  applyDeltaToTree,
  buildDeleteFocusAnchor,
  createBookmark,
  findBookmarkById,
  flattenBookmarks,
  isBookmarkNotFoundError,
  loadBookmarkTree,
  moveBookmarks,
  removeBookmarks,
  resolveDeleteFocusTarget,
  sortChildrenByName,
  updateBookmark,
  updateBookmarkTitle,
  type BookmarkMoveSpec,
} from '../../features/bookmarks/bookmark-service'
import { readClipboardUrl, urlToHost } from '../../features/bookmarks/clipboard'
import { subscribeBookmarkEvents } from '../../features/bookmarks/bookmark-events'
import type { BookmarkDelta } from '../../features/bookmarks/bookmark-events'
import { detectEnvironment, isMockEnvironment } from '../../platform/browser'
import { useEditorStore, type LastOperationInfo } from '../../stores/editor-store'
import {
  bookmarkKind,
  DEFAULT_SETTINGS,
  type AppSettings,
  type BookmarkMetadata,
  type BookmarkNode,
} from '../../types/bookmarks'
import { initFaviconStore, getFaviconStore } from '../../features/favicons/favicon-service'
import {
  initAppStores,
  getSettingsStore,
  getViewStateStore,
} from '../../features/storage/app-stores'
import { initMetadataStore, getMetadataStore } from '../../features/storage/metadata-store'
import { buildSelectedNodeInfo } from '../../features/editor/selection'
import { filterSelectionDeleted } from '../../features/sidebar/sidebar-selection'
import {
  resolveSidebarDrop,
  type SidebarDropPosition,
} from '../../features/sidebar/sidebar-dnd'
import { resolveDisplayMode } from '../../adapters/node-templates'
import {
  parseSearchQuery,
  searchBookmarks,
  type SearchHit,
} from '../../features/search/search'
import {
  hasExtensionPermission,
  requestExtensionPermission,
} from '../../platform/quick-sources'
import { CommandStack } from '../../features/undo/command-stack'
import {
  buildCreateCommand,
  buildMoveCommand,
  buildRemoveCommand,
  buildUpdateCommand,
} from '../../features/undo/command-factory'

/** 新建对话框状态（能力 A）。 */
interface CreateDialogState {
  kind: 'bookmark' | 'folder'
  parentId?: string
  index?: number
  parentTitle?: string
}

/** 删除确认会话（能力 B，分级确认）。 */
interface DeleteSessionState {
  ids: string[]
  message: string
  danger: boolean
  showNeverAsk: boolean
  neverAsk: boolean
}

/** 右键菜单会话（能力 L：统一上下文菜单，画布 + 侧栏共用）。 */
interface ContextMenuState {
  x: number
  y: number
  /** 菜单出项上下文（决策表输入）。 */
  context: MenuContext
  /** 单选目标节点（虚拟根/空白无）。 */
  bookmarkId?: string
  /** 多选目标集合（单选为空）。 */
  selectionIds?: string[]
}

const VIEW_STATE_SAVE_MS = 500

/** 按深度构建展开覆盖（能力 P：默认展开深度变更时一次性应用）。 */
function buildExpandDepthOverride(
  roots: BookmarkNode[],
  depth: number,
): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  const walk = (nodes: BookmarkNode[], d: number) => {
    for (const node of nodes) {
      if (bookmarkKind(node) === 'folder') {
        out[node.id] = d < depth
        if (node.children) walk(node.children, d + 1)
      }
    }
  }
  walk(roots, 0)
  return out
}

export function EditorPage() {
  const t = useI18n()
  const controllerRef = useRef<EditorController | null>(null)
  const canvasRef = useRef<CanvasHostHandle | null>(null)
  const [createDialog, setCreateDialog] = useState<CreateDialogState | null>(null)
  const [deleteSession, setDeleteSession] = useState<DeleteSessionState | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  /** 快捷来源权限（能力 Q：打开创建对话框时探测）。 */
  const [tabsGranted, setTabsGranted] = useState(false)
  const [historyGranted, setHistoryGranted] = useState(false)
  /** 搜索框 ref（页内快捷键 / 浏览器级快捷键唤起聚焦）。 */
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  /** 设置面板开关（能力 P）。 */
  const [settingsOpen, setSettingsOpen] = useState(false)
  /** 设置文档响应式镜像（跨页 onChanged 同步 → 面板即改即新）。 */
  const [settingsDoc, setSettingsDoc] = useState<AppSettings>(() => getSettingsStore().get())
  /** 默认展开深度变更的一次性覆盖（reload 时消费并清空）。 */
  const expandDepthOverrideRef = useRef<Record<string, boolean> | undefined>(undefined)
  /** 命令栈（能力 O：结构操作撤销/重做，惰性单例）。 */
  const [commandStack] = useState(() => new CommandStack())
  const [canUndo, setCanUndo] = useState(() => commandStack.canUndo())
  const [canRedo, setCanRedo] = useState(() => commandStack.canRedo())
  const viewStateTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** deleteSession 镜像（G2：事件链路无闭包访问 React state，用 ref 读取最新值）。 */
  const deleteSessionRef = useRef<DeleteSessionState | null>(null)
  const setDeleteSessionSynced = useCallback((updater: DeleteSessionState | null | ((prev: DeleteSessionState | null) => DeleteSessionState | null)) => {
    setDeleteSession((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      deleteSessionRef.current = next
      return next
    })
  }, [])
  /** 初始化基线：theme/locale 恢复到该值后不写回 settings（避免覆盖 system 语义）。 */
  const initTheme = useRef<'light' | 'dark' | null>(null)
  const initLocale = useRef<'zh-CN' | 'en' | null>(null)

  // ---- 存储初始化（能力 D：view-state / settings / metadata） -------------
  useEffect(() => {
    const isExtension = !isMockEnvironment()
    const { viewState, settings } = initAppStores(isExtension)
    const metadata = initMetadataStore(isExtension)
    void viewState.init()
    void metadata.init()

    const onPersistError = () => {
      useEditorStore.getState().setNotice('storage.quota')
    }
    viewState.onPersistError = onPersistError
    settings.onPersistError = onPersistError
    metadata.onPersistError = onPersistError

    // 恢复持久化设置（theme / locale / 显示模式）；多标签页 onChanged 同步复用同一路径。
    const applySettings = () => {
      const store = useEditorStore.getState()
      const doc = getSettingsStore().get()
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
      const resolved = doc.theme === 'system' ? (prefersDark ? 'dark' : 'light') : doc.theme
      initTheme.current = resolved
      initLocale.current = doc.locale
      if (store.theme !== resolved) store.setTheme(resolved)
      if (store.locale !== doc.locale) store.setLocale(doc.locale)
      setSettingsDoc(doc)
    }
    void settings.init().then(applySettings)
    // 多标签页并发：其他标签页写入 → onChanged → 同步本页。
    settings.subscribe(() => applySettings())

    // 页面卸载前 flush（防抖窗口内未持久化的状态不丢）。
    const onBeforeUnload = () => {
      void getViewStateStore().flush()
      void getSettingsStore().flush()
      void getMetadataStore().flush()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  // ---- 视图状态持久化（防抖保存：展开/选中/缩放/平移） -------------------
  const saveViewStateNow = useCallback(() => {
    const controller = controllerRef.current
    const store = useEditorStore.getState()
    const viewState = getViewStateStore()
    const viewport = controller ? controller.getViewport() : { x: 0, y: 0, zoom: store.zoom }
    const expanded = controller ? controller.getExpandedState() : {}
    viewState.update({
      expandedNodeIds: Object.keys(expanded).filter((id) => expanded[id]),
      expandedCaptured: true, // 完整快照语义（保留显式折叠）。
      selectedNodeId: store.selectedNode?.id,
      zoom: viewport.zoom,
      viewport: { x: viewport.x, y: viewport.y },
    })
  }, [])

  const saveViewStateSoon = useCallback(() => {
    if (viewStateTimer.current) return
    viewStateTimer.current = setTimeout(() => {
      viewStateTimer.current = undefined
      saveViewStateNow()
    }, VIEW_STATE_SAVE_MS)
  }, [saveViewStateNow])

  // ---- GC 对账（能力 E 兜底路径：孤儿元数据 / 幽灵展开与选中） -----------
  const reconcileStorage = useCallback((roots: BookmarkNode[]) => {
    const ids = new Set(flattenBookmarks(roots).map((n) => n.id))
    // 孤儿元数据：页面关闭期间被外部删除的节点（能力 E / N 标签数据）。
    const orphans = getMetadataStore()
      .entries()
      .filter(([id]) => !ids.has(id))
      .map(([id]) => id)
    if (orphans.length > 0) getMetadataStore().deleteMany(orphans)
    // 幽灵视图状态：expandedNodeIds / selectedNodeId 过滤。
    const viewState = getViewStateStore().get()
    const ghost = viewState.expandedNodeIds.filter((id) => !ids.has(id))
    const ghostSelection =
      viewState.selectedNodeId && !ids.has(viewState.selectedNodeId)
        ? [viewState.selectedNodeId]
        : []
    if (ghost.length > 0 || ghostSelection.length > 0) {
      getViewStateStore().filterDeleted(new Set([...ghost, ...ghostSelection]))
    }
  }, [])

  // ---- 书签加载（整树重读：首次加载 + ③ 兜底 + 手动重载） ---------------
  const reload = useCallback(async () => {
    const controller = controllerRef.current
    const store = useEditorStore.getState()
    if (!controller) return
    store.setStatus('loading')
    try {
      const isExtension = !isMockEnvironment()
      const faviconStore = initFaviconStore(isExtension)
      // 确保存储已水合（首次加载恢复展开/视口依赖 view-state；幂等）。
      await Promise.all([
        faviconStore.init(),
        getViewStateStore().init(),
        getSettingsStore().init(),
        getMetadataStore().init(),
      ])
      const roots = await loadBookmarkTree()

      // 展开状态：深度设置一次性覆盖 > 会话内画布状态 > 持久化视图状态。
      const depthOverride = expandDepthOverrideRef.current
      expandDepthOverrideRef.current = undefined
      const live = controller.getExpandedState()
      let expandedOverride: Record<string, boolean>
      if (depthOverride) {
        expandedOverride = depthOverride
        // 深度覆盖后清空持久化快照（新深度成为基线）。
        getViewStateStore().update({ expandedNodeIds: [], expandedCaptured: false })
      } else if (Object.keys(live).length > 0) {
        expandedOverride = live
      } else {
        const saved = getViewStateStore().get()
        if (saved.expandedCaptured) {
          // 完整快照：所有文件夹按保存的展开集合恢复（集合外收起）。
          const expandedIds = new Set(saved.expandedNodeIds)
          expandedOverride = {}
          for (const node of flattenBookmarks(roots)) {
            if (bookmarkKind(node) === 'folder') {
              expandedOverride[node.id] = expandedIds.has(node.id)
            }
          }
        } else {
          expandedOverride = {} // 从未保存 → 默认展开深度。
        }
      }

      const settings = getSettingsStore().get()
      await controller.loadBookmarks(roots, {
        // 显示网站图标开关（能力 P）：关闭时全部回退默认图标。
        resolveFavicon: settings.showFavicon === false ? undefined : (url) => faviconStore.templateData(url),
        faviconStore: getFaviconStore(),
        expandedOverride,
        defaultVariant: resolveDisplayMode(settings.defaultNodeVariant),
        defaultExpandDepth: settings.defaultExpandDepth ?? 2,
      })
      store.setRoots(roots)
      store.setStatus('ready')

      // 恢复视口与选中（持久化视图状态）。
      const viewState = getViewStateStore().get()
      const { viewport, zoom } = viewState
      if (viewport.x !== 0 || viewport.y !== 0 || zoom !== 1) {
        controller.restoreViewport({ x: viewport.x, y: viewport.y, zoom })
      }
      // 恢复选中：不展开任何节点、不强制居中（折叠状态与视口优先；
      // 目标在折叠树中则静默跳过）。
      if (viewState.selectedNodeId && findBookmarkById(roots, viewState.selectedNodeId)) {
        controller.focusNode(viewState.selectedNodeId, {
          expandAncestors: false,
          expandTarget: false,
          center: false,
        })
      }

      // GC 对账（首次加载 + 兜底重读）。
      reconcileStorage(roots)
    } catch (error) {
      console.error('[linknest] load bookmarks failed:', error)
      store.setStatus('error', error instanceof Error ? error.message : String(error))
    }
  }, [reconcileStorage])

  // ---- 能力 K：刷新选中快照（元数据/标题变更后保持面板与画布一致） -------
  const refreshSelection = useCallback((id?: string) => {
    const state = useEditorStore.getState()
    const current = state.selectedNode
    if (!current || current.kind === 'virtual-root') return
    if (id && current.id !== id) return
    const info = buildSelectedNodeInfo(state.roots, {
      bookmarkId: current.id,
      kind: current.kind,
    })
    if (info) state.setSelectedNode(info)
  }, [])

  // ---- 增量事件链路（能力 C：delta → 内存树 → 画布三层响应） --------------
  const handleDeltas = useCallback(
    async (deltas: BookmarkDelta[]) => {
      const controller = controllerRef.current
      if (!controller) return
      for (const delta of deltas) {
        if (delta.type === 'invalidate') {
          await reload()
          return
        }
        // 能力 E 主路径：onRemoved 快照 → 视图状态一次性清理
        // （无论删除由外部还是本页发起，统一入口，且不依赖内存树应用结果）。
        if (delta.type === 'removed') {
          const removedIds = new Set(flattenBookmarks([delta.node]).map((n) => n.id))
          getViewStateStore().filterDeleted(removedIds)
          // 能力 E / N：被删子树元数据（标签）一次性清理。
          getMetadataStore().deleteMany([...removedIds])
          // 能力 M：多选集合成员被外部删除 → 清理 selectionIds
          // （与幽灵展开清理同机制）。
          const stateNow = useEditorStore.getState()
          const filtered = filterSelectionDeleted(stateNow.selectionIds, removedIds)
          if (filtered !== stateNow.selectionIds) stateNow.setSelectionIds(filtered)

          // G2 确认框自动收敛：确认会话中的目标已全部被外部删除 → 关闭。
          const session = deleteSessionRef.current
          if (session && session.ids.every((id) => removedIds.has(id))) {
            setDeleteSessionSynced(null)
          }
        }

        // ② 内存树应用（校验失败 → 降级 ③）。
        const state = useEditorStore.getState()
        const outcome = applyDeltaToTree(state.roots, delta)
        if (outcome.result === 'invalid') {
          await reload()
          return
        }
        if (outcome.result === 'noop') continue // 回声事件幂等。

        state.setRoots(outcome.roots)
        // ① 画布局部应用；resynced = ME diff 已全量重绘（无数据陈旧，只需对账）。
        const canvasResult = controller.applyDelta(delta, outcome.roots)
        if (canvasResult === 'invalid') {
          await reload()
          return
        }
        if (canvasResult === 'resynced') reconcileStorage(outcome.roots)
        // 能力 K：外部 changed（标题/URL）→ 刷新选中快照，面板跟随最新值。
        if (delta.type === 'changed') refreshSelection(delta.id)
      }
    },
    [reload, reconcileStorage, setDeleteSessionSynced, refreshSelection],
  )

  // ---- 能力 F：内联新建（先 create 后编辑，剪贴板 URL 智能建书签） --------
  const handleInlineCreate = useCallback(
    async (position: InlineCreatePosition) => {
      const state = useEditorStore.getState()
      const selected = state.selectedNode
      const roots = state.roots

      // 落点：child → 选中文件夹内末尾；sibling → 选中节点同级后方
      // （根目录的同级即顶层）；top → 顶层。
      let parentId: string | undefined
      let index: number | undefined
      if (position === 'child') {
        parentId = selected?.id
      } else if (position === 'sibling') {
        const node =
          selected && selected.kind !== 'virtual-root'
            ? findBookmarkById(roots, selected.id)
            : undefined
        parentId = node?.parentId
        index = node ? (node.index ?? 0) + 1 : undefined
      }

      // §1.4 剪贴板 URL 智能建书签（全部异常静默降级为建文件夹）。
      const clip = await readClipboardUrl()
      try {
        const node = clip
          ? await createBookmark({ parentId, index, title: urlToHost(clip), url: clip })
          : await createBookmark({ parentId, index, title: t('create.inlineDefault') })
        // 先行更新内存树 + 画布增量（复用能力 A 回声幂等链路）。
        const current = useEditorStore.getState()
        const outcome = applyDeltaToTree(current.roots, {
          type: 'created',
          id: node.id,
          node,
        })
        if (outcome.result === 'applied') {
          current.setRoots(outcome.roots)
          controllerRef.current?.applyDelta({ type: 'created', id: node.id, node }, outcome.roots)
        }
        // 展开父路径 + 选中 → 进入内联编辑（默认标题预填并全选）。
        controllerRef.current?.focusNode(node.id)
        controllerRef.current?.startRename(node.id)
        useEditorStore.getState().setLastOperation({
          kind: 'create',
          at: Date.now(),
          createTitle: node.title,
        })
        // 能力 O：内联新建同样入栈（undo = 删除；redo = 重建）。
        commandStack.push(
          buildCreateCommand(node, { parentId, index }),
        )
        useEditorStore
          .getState()
          .setNotice({ key: 'undo.created', params: { name: node.title } })
      } catch (error) {
        console.error('[linknest] inline create failed:', error)
        const message = error instanceof Error ? error.message : String(error)
        if (isBookmarkNotFoundError(error)) {
          // §1.3.1：选中节点刚被外部删除 → 提示 + 整树重读。
          useEditorStore.getState().setNotice('create.failedParentGone')
          void reload()
        } else {
          useEditorStore.getState().setNotice(
            /managed|unmodifiable/i.test(message) ? 'create.failedManaged' : 'create.failed',
          )
        }
      }
    },
    [reload, t, commandStack],
  )

  // ---- 能力 M/H4：批量移动共享执行体（画布拖拽与侧栏拖拽同一服务层） ------
  const executeMoves = useCallback(
    async (specs: BookmarkMoveSpec[]): Promise<boolean> => {
      // 能力 O：执行前记录原位置（undo 移回用）。
      const rootsBefore = useEditorStore.getState().roots
      try {
        const executed = await moveBookmarks(specs)
        // 能力 O：move 命令入栈（undo = 移回原位；redo = 重放）。
        const inverse = executed.map((spec) => {
          const before = findBookmarkById(rootsBefore, spec.id)
          return {
            id: spec.id,
            parentId: before?.parentId ?? null,
            index: before?.index ?? 0,
          }
        })
        commandStack.push(buildMoveCommand(executed, inverse))
        useEditorStore
          .getState()
          .setNotice({ key: 'undo.moved', params: { count: executed.length } })
        // H4：move 成功后按实际执行顺序先行更新内存树（与 create/remove
        // 先行更新策略统一，消除 300ms 回声窗口竞态；回声到达即 noop）。
        let roots = useEditorStore.getState().roots
        for (const spec of executed) {
          const state = useEditorStore.getState()
          const outcome = applyDeltaToTree(roots, {
            type: 'moved',
            id: spec.id,
            parentId: spec.parentId,
            index: spec.index,
          })
          if (outcome.result !== 'applied') continue
          roots = outcome.roots
          state.setRoots(roots)
          controllerRef.current?.applyDelta(
            { type: 'moved', id: spec.id, parentId: spec.parentId, index: spec.index },
            roots,
          )
        }
        return true
      } catch (error) {
        console.error('[linknest] move bookmarks failed:', error)
        const message = error instanceof Error ? error.message : String(error)
        // H3：混合批量（同级重排 + 跨父）拒绝 → 明确提示；
        // H5：其余失败（含批量部分失败）→ 以浏览器为准收敛提示。
        useEditorStore
          .getState()
          .setNotice(/mixed/i.test(message) ? 'error.moveMixed' : 'error.movePartial')
        void reload()
        return false
      }
    },
    [reload, commandStack],
  )

  // ---- 能力 L：右键菜单打开（画布/侧栏共用入口） --------------------------
  const openContextMenu = useCallback((x: number, y: number, target: SelectionTarget) => {
    const state = useEditorStore.getState()
    if ('virtualRoot' in target) {
      setContextMenu({ x, y, context: { kind: 'virtual-root' } })
      return
    }
    const node = findBookmarkById(state.roots, target.bookmarkId)
    if (!node) return
    const kind = bookmarkKind(node)
    setContextMenu({
      x,
      y,
      bookmarkId: node.id,
      context:
        kind === 'folder'
          ? {
              kind: 'folder',
              isRoot: node.parentId === undefined,
              isEmpty: (node.children?.length ?? 0) === 0,
            }
          : { kind: 'bookmark', hasUrl: !!node.url },
    })
  }, [])

  /** 打开动作（单选书签）：失败（拦截/环境限制）→ notice「打开失败」。 */
  const openSingle = useCallback(async (url: string, mode: 'tab' | 'window') => {
    try {
      if (mode === 'tab') await openBookmarkInTab(url)
      else await openBookmarkInWindow(url)
    } catch (error) {
      console.warn('[linknest] open bookmark failed:', error)
      useEditorStore.getState().setNotice('menu.openFailed')
    }
  }, [])

  /** 打开全部（多选，仅书签）：去重 + 上限 10（超出提示）。 */
  const openAllSelected = useCallback(async (ids: string[]) => {
    const state = useEditorStore.getState()
    const urls = ids
      .map((sid) => findBookmarkById(state.roots, sid)?.url)
      .filter((u): u is string => !!u)
    if (urls.length === 0) return
    try {
      const { opened, truncated } = await openBookmarksInTabs(urls)
      if (truncated) useEditorStore.getState().setNotice('menu.tabsLimit')
      else useEditorStore.getState().setNotice({ key: 'menu.openedTabs', params: { count: opened } })
    } catch (error) {
      console.warn('[linknest] open all failed:', error)
      useEditorStore.getState().setNotice('menu.openFailed')
    }
  }, [])

  /** 复制动作：失败（权限/环境）→ notice「复制失败」。 */
  const copyWithNotice = useCallback(async (text: string, successKey: MessageKey) => {
    try {
      await copyText(text)
      useEditorStore.getState().setNotice(successKey)
    } catch (error) {
      console.warn('[linknest] copy failed:', error)
      useEditorStore.getState().setNotice('menu.copyFailed')
    }
  }, [])

  /** 按名称排序（能力 L）：读 children → locale 排序 → 批量 moveBookmarks。 */
  const handleSortByName = useCallback(
    async (id: string) => {
      const state = useEditorStore.getState()
      const folder = findBookmarkById(state.roots, id)
      if (!folder || bookmarkKind(folder) !== 'folder') return
      const children = folder.children ?? []
      if (children.length <= 1) return
      const sortedIds = sortChildrenByName(children, state.locale === 'zh-CN' ? 'zh' : 'en')
      const specs = sortedIds.map((childId, index) => ({ id: childId, parentId: id, index }))
      const beforePositions = specs.map((spec) => {
        const child = children.find((c) => c.id === spec.id)
        return { id: spec.id, parentId: id, index: child?.index ?? spec.index }
      })
      try {
        await moveBookmarks(specs)
        // 能力 O：按名称排序入栈（undo = 恢复原顺序）。
        commandStack.push(buildMoveCommand(specs, beforePositions))
        // 先行更新内存树（reordered delta 复用 H9 校验与画布增量链路）。
        const outcome = applyDeltaToTree(state.roots, { type: 'reordered', id, childIds: sortedIds })
        if (outcome.result === 'applied') {
          useEditorStore.getState().setRoots(outcome.roots)
          controllerRef.current?.applyDelta(
            { type: 'reordered', id, childIds: sortedIds },
            outcome.roots,
          )
        }
        useEditorStore.getState().setNotice('menu.sorted')
      } catch (error) {
        // 排序期间节点被外部改动 → move 部分失败 → 以浏览器为准重读（H5）。
        console.error('[linknest] sort by name failed:', error)
        useEditorStore.getState().setNotice('error.movePartial')
        void reload()
      }
    },
    [reload, commandStack],
  )

  /** 侧栏拖拽落点执行（能力 M：与画布拖拽同一服务层/提示/回滚策略）。 */
  const handleSidebarDrop = useCallback(
    (draggedIds: string[], targetId: string, position: SidebarDropPosition) => {
      const state = useEditorStore.getState()
      const result = resolveSidebarDrop(state.roots, draggedIds, targetId, position)
      if ('error' in result) {
        if (result.error === 'descendant') {
          useEditorStore.getState().setNotice('error.moveDescendant')
        }
        return
      }
      if (result.specs.length === 0) return
      void executeMoves(result.specs)
    },
    [executeMoves],
  )

  /** 侧栏行右键：集合成员 → 多选上下文；否则单选该行后出单选上下文。 */
  const handleRowContextMenu = useCallback((id: string, x: number, y: number) => {
    const state = useEditorStore.getState()
    const selectionIds = state.selectionIds
    if (selectionIds.length > 1 && selectionIds.includes(id)) {
      const nodes = selectionIds
        .map((sid) => findBookmarkById(state.roots, sid))
        .filter((n): n is BookmarkNode => n !== undefined)
      const allBookmarks =
        nodes.length === selectionIds.length &&
        nodes.every((n) => bookmarkKind(n) === 'bookmark')
      setContextMenu({
        x,
        y,
        selectionIds,
        context: { kind: 'multi', count: selectionIds.length, allBookmarks },
      })
      return
    }
    const node = findBookmarkById(state.roots, id)
    if (!node) return
    // 单选上下文：该行成为主选中（轻量选中，不滚动）。
    state.setSelectionIds([id])
    controllerRef.current?.focusNode(id, {
      expandAncestors: false,
      expandTarget: false,
      center: false,
    })
    const kind = bookmarkKind(node)
    setContextMenu({
      x,
      y,
      bookmarkId: id,
      context:
        kind === 'folder'
          ? {
              kind: 'folder',
              isRoot: node.parentId === undefined,
              isEmpty: (node.children?.length ?? 0) === 0,
            }
          : { kind: 'bookmark', hasUrl: !!node.url },
    })
  }, [])

  // ---- 能力 K：属性面板编辑编排 ------------------------------------------
  /** 标题提交：updateBookmark → 先行更新内存树/画布 → 刷新选中。 */
  const handleUpdateTitle = useCallback(
    async (id: string, title: string): Promise<boolean> => {
      const previousTitle = findBookmarkById(useEditorStore.getState().roots, id)?.title
      try {
        const updated = await updateBookmark(id, { title })
        const state = useEditorStore.getState()
        const outcome = applyDeltaToTree(state.roots, {
          type: 'changed',
          id,
          title: updated.title,
        })
        if (outcome.result === 'applied') {
          state.setRoots(outcome.roots)
          controllerRef.current?.applyDelta(
            { type: 'changed', id, title: updated.title },
            outcome.roots,
          )
        }
        // 能力 O：update 命令入栈（undo = 写回原值；redo = 写回新值）。
        if (previousTitle !== undefined && previousTitle !== title) {
          commandStack.push(
            buildUpdateCommand(id, { title: previousTitle }, { title }),
          )
          useEditorStore.getState().setNotice('undo.renamed')
        }
        refreshSelection(id)
        return true
      } catch (error) {
        console.error('[linknest] update title failed:', error)
        if (isBookmarkNotFoundError(error)) {
          // 编辑期间节点被外部删除 → notice「项目已变更」+ 整树重读。
          useEditorStore.getState().setNotice('inspector.nodeChanged')
          void reload()
        } else {
          useEditorStore.getState().setNotice('inspector.saveFailed')
        }
        return false
      }
    },
    [reload, refreshSelection, commandStack],
  )

  /** URL 提交：favicon 按新 URL 重走缓存（缓存 key 是 host）；节点重建复用局部链路。 */
  const handleUpdateUrl = useCallback(
    async (id: string, url: string): Promise<boolean> => {
      const previousUrl = findBookmarkById(useEditorStore.getState().roots, id)?.url
      try {
        const updated = await updateBookmark(id, { url })
        const state = useEditorStore.getState()
        const outcome = applyDeltaToTree(state.roots, { type: 'changed', id, url: updated.url })
        if (outcome.result === 'applied') {
          state.setRoots(outcome.roots)
          controllerRef.current?.applyDelta(
            { type: 'changed', id, url: updated.url },
            outcome.roots,
          )
        }
        // 能力 O：URL 编辑入栈（undo = 写回原 URL）。
        if (previousUrl !== undefined && previousUrl !== url) {
          commandStack.push(
            buildUpdateCommand(id, { url: previousUrl }, { url }),
          )
          useEditorStore.getState().setNotice('undo.renamed')
        }
        refreshSelection(id)
        return true
      } catch (error) {
        console.error('[linknest] update url failed:', error)
        if (isBookmarkNotFoundError(error)) {
          useEditorStore.getState().setNotice('inspector.nodeChanged')
          void reload()
        } else {
          useEditorStore.getState().setNotice('inspector.saveFailed')
        }
        return false
      }
    },
    [reload, refreshSelection, commandStack],
  )

  // ---- 控制器挂载 -------------------------------------------------------
  useEffect(() => {
    const host = canvasRef.current?.element
    if (!host) return

    const store = useEditorStore.getState()
    const controller = new EditorController()
    controllerRef.current = controller

    const applySelection = (target: SelectionTarget | undefined) => {
      const state = useEditorStore.getState()
      if (!target) {
        state.setSelectedNode(null)
        saveViewStateSoon()
        return
      }
      state.setSelectedNode(buildSelectedNodeInfo(state.roots, target))
      saveViewStateSoon()
    }

    void controller.mount(host, store.theme as CanvasTheme, {
      getSelectedTarget: () => {
        const selected = useEditorStore.getState().selectedNode
        if (!selected) return undefined
        return selected.kind === 'virtual-root'
          ? { virtualRoot: true }
          : { bookmarkId: selected.id, kind: selected.kind }
      },
      getRoots: () => useEditorStore.getState().roots,
      onSelectionChange: applySelection,
      onOperation: (report) => {
        useEditorStore
          .getState()
          .setLastOperation({ kind: 'mind', at: Date.now(), report })
        console.debug('[linknest] operation:', report)

        // 展开/收起 → 保存视图状态（展开集合持久化）。
        if (report.operation.name === 'expandNode' || report.operation.name === 'collapseNode') {
          saveViewStateSoon()
        }

        // 拖拽 → 同步浏览器书签（move）。
        const { bookmarkChange } = report
        if (!bookmarkChange) return
        const specs = bookmarkChange.ids.map((id, k) => ({
          id,
          parentId: bookmarkChange.parentId,
          index: bookmarkChange.index + k,
        }))
        useEditorStore
          .getState()
          .setLastOperation({ kind: 'mind', at: Date.now(), report, moveSyncState: 'pending' })
        void executeMoves(specs).then((ok) => {
          useEditorStore.getState().setLastOperation({
            kind: 'mind',
            at: Date.now(),
            report,
            moveSyncState: ok ? (isMockEnvironment() ? 'mock' : 'synced') : 'failed',
          })
        })
      },
      onInlineCreate: (position) => {
        void handleInlineCreate(position)
      },
      onFocusSearch: () => {
        useEditorStore.getState().setSearchMode(true)
        searchInputRef.current?.focus()
      },
      onZoom: (zoom) => {
        useEditorStore.getState().setZoom(zoom)
        saveViewStateSoon()
      },
      onViewportMove: () => saveViewStateSoon(),
      onRefresh: () => {
        const state = useEditorStore.getState()
        state.setSelectedNode(null)
        if (state.selectionIds.length > 0) state.setSelectionIds([])
      },
      onInvalidDrop: () => {
        useEditorStore.getState().setNotice('drop.bookmarkNoChildren')
      },
      onContextMenu: ({ x, y, ...target }) => {
        openContextMenu(x, y, target)
      },
      onNodeRename: ({ id, title, revert }) => {
        const storeState = useEditorStore.getState()
        void updateBookmarkTitle(id, title)
          .then(() => {
            useEditorStore.getState().setLastOperation({
              kind: 'rename',
              at: Date.now(),
              renameTitle: title,
              renameSynced: !isMockEnvironment(),
            })
            // 能力 O：画布重命名入栈（undo = 写回原标题）。
            const before = findBookmarkById(useEditorStore.getState().roots, id)
            if (before && before.title !== title) {
              commandStack.push(
                buildUpdateCommand(id, { title: before.title }, { title }),
              )
              useEditorStore.getState().setNotice('undo.renamed')
            }
          })
          .catch((error) => {
            console.error('[linknest] rename failed:', error)
            revert()
            storeState.setNotice('error.renameFailed')
          })
      },
    })

    return () => {
      controller.destroy()
      controllerRef.current = null
    }
  }, [reload, saveViewStateSoon, handleInlineCreate, executeMoves, openContextMenu, commandStack])

  useEffect(() => {
    void reload()
  }, [reload])

  // ---- 外部书签变更：订阅事件 → 增量链路（能力 C） ----------------------
  useEffect(() => {
    const unsubscribe = subscribeBookmarkEvents({
      onDeltas: (deltas) => {
        void handleDeltas(deltas)
      },
    })
    return unsubscribe
  }, [handleDeltas])

  // ---- 环境与主题 -------------------------------------------------------
  useEffect(() => {
    useEditorStore.getState().setEnvironment(detectEnvironment())
  }, [])

  // ---- 搜索浮层跳转通道（能力 N） -----------------------------------------
  //  - #focus=<id>：浮层命中文件夹 → 编辑器页定位该节点；
  //  - #search：受限页（chrome:// 等）注入失败 → 编辑器页聚焦搜索框。
  useEffect(() => {
    const hash = window.location.hash
    history.replaceState(null, '', window.location.pathname + window.location.search)

    if (hash === '#search') {
      useEditorStore.getState().setSearchMode(true)
      const focusTimer = window.setTimeout(() => searchInputRef.current?.focus(), 0)
      return () => window.clearTimeout(focusTimer)
    }

    const match = /^#focus=(.+)$/.exec(hash)
    if (!match) return
    const id = decodeURIComponent(match[1])
    // 画布就绪后定位（首次加载异步完成，重试几轮直到找到节点）。
    let attempts = 0
    const timer = setInterval(() => {
      attempts += 1
      const found = controllerRef.current?.focusNode(id) ?? false
      if (found || attempts > 10) clearInterval(timer)
    }, 400)
    return () => clearInterval(timer)
  }, [])

  const theme = useEditorStore((s) => s.theme)
  useEffect(() => {
    controllerRef.current?.applyTheme(theme)
    document.documentElement.classList.toggle('dark', theme === 'dark')
    // 用户手动切换（偏离初始化基线）→ 即存即生效（能力 D）；
    // 初始化恢复与跨页 onChanged 同步不写回（避免覆盖 system 语义 / 回环）。
    if (initTheme.current !== null && theme !== initTheme.current) {
      getSettingsStore().update({ theme })
    }
  }, [theme])

  const locale = useEditorStore((s) => s.locale)
  useEffect(() => {
    if (initLocale.current !== null && locale !== initLocale.current) {
      getSettingsStore().update({ locale })
    }
  }, [locale])

  // ---- 界面状态 ---------------------------------------------------------
  const status = useEditorStore((s) => s.status)
  const errorMessage = useEditorStore((s) => s.errorMessage)
  const stats = useEditorStore((s) => s.stats)
  const lastOperation = useEditorStore((s) => s.lastOperation)
  const notice = useEditorStore((s) => s.notice)

  // ---- 能力 N：搜索状态与结果计算（候选项展示在搜索框下方，不切侧栏） -----
  const searchQuery = useEditorStore((s) => s.searchQuery)
  const searchRoots = useEditorStore((s) => s.roots)
  /** 元数据变更响应式 tick（标签编辑 / 跨页同步后重算结果）。 */
  const [metadataTick, setMetadataTick] = useState(0)
  useEffect(() => {
    return getMetadataStore().subscribe(() => setMetadataTick((n) => n + 1))
  }, [])

  const searchOutcome = useMemo(() => {
    const metadataById: Record<string, { bookmarkId: string; tags?: string[] }> = {}
    for (const [id, meta] of getMetadataStore().entries()) metadataById[id] = meta
    const parsed = parseSearchQuery(searchQuery)
    if (parsed.keywords.length === 0 && parsed.tags.length === 0) {
      return { hits: [] as SearchHit[], truncated: false }
    }
    const outcome = searchBookmarks(searchRoots, parsed, metadataById)
    return { hits: outcome.hits, truncated: outcome.truncated }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchRoots, searchQuery, metadataTick])

  const handleSearchChange = useCallback((value: string) => {
    useEditorStore.getState().setSearchQuery(value)
    useEditorStore.getState().setSearchMode(true)
  }, [])

  /** 打开选中候选项：书签 → 新标签页；文件夹 → 定位画布（展开祖先路径）。 */
  const handleOpenHit = useCallback((hit: SearchHit) => {
    if (hit.kind === 'bookmark' && hit.url) {
      void openBookmarkInTab(hit.url).catch(() => {
        useEditorStore.getState().setNotice('menu.openFailed')
      })
      return
    }
    controllerRef.current?.focusNode(hit.id)
  }, [])

  // ---- 能力 K：选中节点标签（属性面板编辑，元数据存储读写） ----------------
  const selectedNodeForTags = useEditorStore((s) => s.selectedNode)
  const selectedTags = useMemo(() => {
    if (!selectedNodeForTags || selectedNodeForTags.kind === 'virtual-root') return []
    return getMetadataStore().get(selectedNodeForTags.id)?.tags ?? []
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNodeForTags, metadataTick])

  const handleUpdateTags = useCallback((id: string, tags: string[]) => {
    getMetadataStore().setTags(id, tags)
  }, [])

  // ---- 能力 P：设置面板编排 ----------------------------------------------
  const handleSettingsChange = useCallback(
    (patch: Partial<AppSettings>) => {
      const prev = getSettingsStore().get()
      getSettingsStore().update(patch)
      // 展开深度变化 → 一次性深度覆盖（重建后生效，清持久化快照）。
      if (
        patch.defaultExpandDepth !== undefined &&
        patch.defaultExpandDepth !== (prev.defaultExpandDepth ?? 2)
      ) {
        expandDepthOverrideRef.current = buildExpandDepthOverride(
          useEditorStore.getState().roots,
          patch.defaultExpandDepth,
        )
      }
      // 深度 / 显示模式 / 网站图标开关 → 画布重建（其余设置即改即生效无需重建）。
      if (
        patch.defaultExpandDepth !== undefined ||
        patch.defaultNodeVariant !== undefined ||
        patch.showFavicon !== undefined
      ) {
        void reload()
      }
    },
    [reload],
  )

  const handleSettingsReset = useCallback(() => {
    getSettingsStore().update({ ...DEFAULT_SETTINGS })
    expandDepthOverrideRef.current = buildExpandDepthOverride(
      useEditorStore.getState().roots,
      DEFAULT_SETTINGS.defaultExpandDepth,
    )
    void reload()
  }, [reload])

  // ---- 能力 O：撤销/重做编排 ----------------------------------------------
  useEffect(() => {
    const sync = () => {
      setCanUndo(commandStack.canUndo())
      setCanRedo(commandStack.canRedo())
    }
    return commandStack.subscribe(sync)
  }, [commandStack])

  /** 撤销/重做后的局部同步：重读整树 + diffRefresh 最小补丁（不整树重建，
   *  避免画布跳动；视口/选中/展开保留）。 */
  const syncAfterHistoryChange = useCallback(async () => {
    try {
      const roots = await loadBookmarkTree()
      const store = useEditorStore.getState()
      store.setRoots(roots)
      const result = controllerRef.current?.resyncFromTree(roots)
      if (result === 'resynced') reconcileStorage(roots)
    } catch (error) {
      console.warn('[linknest] resync after undo/redo failed:', error)
    }
  }, [reconcileStorage])

  const handleUndo = useCallback(async () => {
    const ok = await commandStack.undo()
    useEditorStore.getState().setNotice(ok ? 'undo.undone' : 'undo.failed')
    if (ok) await syncAfterHistoryChange()
  }, [commandStack, syncAfterHistoryChange])

  const handleRedo = useCallback(async () => {
    const ok = await commandStack.redo()
    useEditorStore.getState().setNotice(ok ? 'undo.redone' : 'redo.failed')
    if (ok) await syncAfterHistoryChange()
  }, [commandStack, syncAfterHistoryChange])

  /** 撤销键位（能力 O）：Ctrl/Cmd+Z、Ctrl/Cmd+Shift+Z 与 Ctrl+Y。 */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return
      }
      const isUndo = event.key.toLowerCase() === 'z' && (event.ctrlKey || event.metaKey)
      if (!isUndo && !(event.key.toLowerCase() === 'y' && (event.ctrlKey || event.metaKey))) return
      event.preventDefault()
      if (isUndo && event.shiftKey) {
        void handleRedo()
      } else if (isUndo) {
        void handleUndo()
      } else {
        void handleRedo()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleUndo, handleRedo])

  // 临时提示自动清除。
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => useEditorStore.getState().setNotice(null), 3500)
    return () => clearTimeout(timer)
  }, [notice])

  const handleFocusNode = useCallback(
    (
      id: string,
      options?: { expandAncestors?: boolean; expandTarget?: boolean; center?: boolean },
    ) => {
      controllerRef.current?.focusNode(id, options)
    },
    [],
  )

  // ---- 能力 A：新建书签/文件夹 -------------------------------------------
  const openCreateDialog = useCallback(
    (kind: 'bookmark' | 'folder', parent?: { parentId?: string; index?: number; parentTitle?: string }) => {
      setContextMenu(null)
      setCreateDialog({ kind, ...parent })
      // 能力 Q：打开对话框时探测快捷来源权限（拒绝 → 页签降级引导态）。
      void Promise.all([hasExtensionPermission('tabs'), hasExtensionPermission('history')]).then(
        ([tabsOk, historyOk]) => {
          setTabsGranted(tabsOk)
          setHistoryGranted(historyOk)
        },
      )
    },
    [],
  )

  const handleRequestTabs = useCallback(async () => {
    const ok = await requestExtensionPermission('tabs')
    setTabsGranted(ok)
    return ok
  }, [])

  const handleRequestHistory = useCallback(async () => {
    const ok = await requestExtensionPermission('history')
    setHistoryGranted(ok)
    return ok
  }, [])

  /**
   * 侧栏顶部入口：根据当前高亮位置决定落点——
   * 文件夹高亮 → 该文件夹内（新建文件夹只能创建子文件夹）；
   * 书签高亮 → 同级后方；虚拟根 / 无高亮 → 顶层。
   */
  const createFromSidebar = useCallback(
    (kind: 'bookmark' | 'folder') => {
      const state = useEditorStore.getState()
      const selected = state.selectedNode
      if (!selected || selected.kind === 'virtual-root') {
        openCreateDialog(kind)
        return
      }
      if (selected.kind === 'folder') {
        const node = findBookmarkById(state.roots, selected.id)
        openCreateDialog(kind, {
          parentId: node?.id,
          parentTitle: node?.title.trim() ? node.title : undefined,
        })
        return
      }
      // 书签高亮 → 同级后方。
      const node = findBookmarkById(state.roots, selected.id)
      if (!node) {
        openCreateDialog(kind)
        return
      }
      openCreateDialog(kind, {
        parentId: node.parentId,
        index: (node.index ?? 0) + 1,
        parentTitle: node.parentId
          ? findBookmarkById(state.roots, node.parentId)?.title
          : undefined,
      })
    },
    [openCreateDialog],
  )

  /** 右键菜单入口：按菜单目标决定默认父节点与插入位置。 */
  const createFromContextMenu = useCallback(
    (kind: 'bookmark' | 'folder', position?: 'child' | 'sibling') => {
      const menu = contextMenu
      if (!menu) return
      const state = useEditorStore.getState()
      const node = menu.bookmarkId
        ? findBookmarkById(state.roots, menu.bookmarkId)
        : undefined
      if (!node) {
        // 虚拟根 / 空白 / 目标已被外部删除 → 顶层兜底。
        openCreateDialog(kind)
        return
      }
      if (position === 'child') {
        // 子级（文件夹内的新建书签/子文件夹）。
        openCreateDialog(kind, { parentId: node.id, parentTitle: node.title })
        return
      }
      // 同级后方（顶层 = 与各根目录并列）。
      openCreateDialog(kind, {
        parentId: node.parentId,
        index: (node.index ?? 0) + 1,
        parentTitle: node.parentId
          ? findBookmarkById(state.roots, node.parentId)?.title
          : undefined,
      })
    },
    [contextMenu, openCreateDialog],
  )

  const handleCreateSubmit = useCallback(
    async (title: string, url?: string): Promise<boolean> => {
      const dialog = createDialog
      if (!dialog) return false
      try {
        const node = await createBookmark({
          parentId: dialog.parentId,
          index: dialog.index,
          title,
          url,
        })
        setCreateDialog(null)
        // 先行更新内存树（回声事件幂等基础）→ 画布增量应用 → 选中新节点。
        const state = useEditorStore.getState()
        const outcome = applyDeltaToTree(state.roots, {
          type: 'created',
          id: node.id,
          node,
        })
        if (outcome.result === 'applied') {
          state.setRoots(outcome.roots)
          controllerRef.current?.applyDelta(
            { type: 'created', id: node.id, node },
            outcome.roots,
          )
        }
        controllerRef.current?.focusNode(node.id)
        useEditorStore.getState().setLastOperation({
          kind: 'create',
          at: Date.now(),
          createTitle: node.title,
        })
        // 能力 O：create 命令入栈（undo = 删除；redo = 重建）。
        commandStack.push(
          buildCreateCommand(node, { parentId: dialog.parentId, index: dialog.index }),
        )
        useEditorStore
          .getState()
          .setNotice({ key: 'undo.created', params: { name: node.title } })
        return true
      } catch (error) {
        console.error('[linknest] create bookmark failed:', error)
        const message = error instanceof Error ? error.message : String(error)
        if (isBookmarkNotFoundError(error)) {
          useEditorStore.getState().setNotice('create.failedParentGone')
          void reload() // 目标位置已变化 → 重读回滚。
        } else {
          useEditorStore.getState().setNotice(
            /managed|unmodifiable/i.test(message) ? 'create.failedManaged' : 'create.failed',
          )
        }
        return false
      }
    },
    [createDialog, reload, commandStack],
  )

  // ---- 能力 B：删除书签/文件夹 -------------------------------------------
  const executeDelete = useCallback(
    async (ids: string[]) => {
      setDeleteBusy(true)
      // G1：删除前记录选中转移锚点（仅单选中且非根目录）。
      const anchor = buildDeleteFocusAnchor(useEditorStore.getState().roots, ids)
      // 能力 O：删除前快照（顶层被删项，含完整子树）+ 被删子树元数据备份
      // （undo 重建产生新 id 时映射写回）。
      const rootsBefore = useEditorStore.getState().roots
      const removedNodes: BookmarkNode[] = []
      for (const id of ids) {
        const node = findBookmarkById(rootsBefore, id)
        if (node) removedNodes.push(node)
      }
      const flatRemoved = new Set(flattenBookmarks(removedNodes).map((n) => n.id))
      const backupMetadata: Record<string, BookmarkMetadata> = {}
      for (const [mid, meta] of getMetadataStore().entries()) {
        if (flatRemoved.has(mid)) backupMetadata[mid] = meta
      }
      try {
        const { removedIds } = await removeBookmarks(ids)
        setDeleteSessionSynced(null)
        // 先行更新内存树（回声事件幂等基础；元数据清理统一走 onRemoved 事件）。
        let roots = useEditorStore.getState().roots
        for (const id of removedIds) {
          const state = useEditorStore.getState()
          const node = findBookmarkById(roots, id)
          if (!node) continue
          const outcome = applyDeltaToTree(roots, { type: 'removed', id, node })
          if (outcome.result !== 'applied') continue
          roots = outcome.roots
          state.setRoots(roots)
          controllerRef.current?.applyDelta({ type: 'removed', id, node }, roots)
        }
        // G1：删除后按新树解析转移目标并选中（不展开、不居中；失败静默）。
        if (anchor) {
          const nextFocusId = resolveDeleteFocusTarget(
            useEditorStore.getState().roots,
            anchor,
          )
          if (nextFocusId) {
            controllerRef.current?.focusNode(nextFocusId, {
              expandAncestors: false,
              expandTarget: false,
              center: false,
            })
          }
        }
        useEditorStore.getState().setLastOperation({
          kind: 'remove',
          at: Date.now(),
          removedCount: removedIds.length,
        })
        // 能力 O：remove 命令入栈（undo = 递归重建 + 元数据映射；redo = 再删）。
        if (removedNodes.length > 0) {
          commandStack.push(
            buildRemoveCommand({ removedNodes, backupMetadata }, (mappings) => {
              for (const mapping of mappings) {
                const meta = backupMetadata[mapping.oldId]
                if (meta?.tags) getMetadataStore().setTags(mapping.newId, meta.tags)
              }
            }),
          )
          useEditorStore
            .getState()
            .setNotice({ key: 'undo.deleted', params: { count: removedIds.length } })
        }
      } catch (error) {
        console.error('[linknest] remove bookmarks failed:', error)
        setDeleteSessionSynced(null)
        const message = error instanceof Error ? error.message : String(error)
        useEditorStore.getState().setNotice(
          /managed|unmodifiable/i.test(message) ? 'delete.failedManaged' : 'delete.failed',
        )
      } finally {
        setDeleteBusy(false)
      }
    },
    [setDeleteSessionSynced, commandStack],
  )

  /** 分级确认构建（设计 2.2：单书签轻量 / 文件夹子树统计 / 根目录强确认 / 多选合并）。 */
  const requestDelete = useCallback(
    (ids: string[]) => {
      if (deleteBusy) return // G2 重入保护：删除执行中忽略新的删除请求。
      const state = useEditorStore.getState()
      const roots = state.roots
      // 祖先过滤：其祖先也在 ids 中的节点不删（与 removeBookmarks 同一算法）。
      const idSet = new Set(ids)
      const parentOf = new Map(flattenBookmarks(roots).map((n) => [n.id, n.parentId]))
      const removable = ids.filter((id) => {
        let ancestor = parentOf.get(id)
        while (ancestor !== undefined) {
          if (idSet.has(ancestor)) return false
          ancestor = parentOf.get(ancestor)
        }
        return true
      })
      if (removable.length === 0) {
        state.setNotice('delete.nothingSelected')
        return
      }

      // 合并统计（去重）：书签数 + 文件夹数。
      const nodes = removable
        .map((id) => findBookmarkById(roots, id))
        .filter((n): n is BookmarkNode => n !== undefined)
      const counted = new Set<string>()
      let bookmarks = 0
      let folders = 0
      const walk = (list: BookmarkNode[]) => {
        for (const n of list) {
          if (counted.has(n.id)) continue
          counted.add(n.id)
          if (bookmarkKind(n) === 'folder') {
            folders += 1
            if (n.children) walk(n.children)
          } else {
            bookmarks += 1
          }
        }
      }
      walk(nodes)

      const single = nodes.length === 1
      const node = nodes[0]
      const isSingleBookmark = single && bookmarkKind(node) === 'bookmark'
      const isRoot = single && node.parentId === undefined

      // 「不再询问」只对单个书签生效：已开启 → 直接删。
      if (isSingleBookmark && !getSettingsStore().get().confirmDeleteBookmark) {
        void executeDelete(removable)
        return
      }

      let session: DeleteSessionState
      if (isSingleBookmark) {
        session = {
          ids: removable,
          message: t('delete.confirmBookmark', { name: node.title }),
          danger: false,
          showNeverAsk: true,
          neverAsk: false,
        }
      } else if (isRoot) {
        session = {
          ids: removable,
          message: t('delete.confirmRoot', { name: node.title, bookmarks, folders }),
          danger: true,
          showNeverAsk: false,
          neverAsk: false,
        }
      } else if (single) {
        session = {
          ids: removable,
          message: t('delete.confirmFolder', { name: node.title, bookmarks, folders }),
          danger: false,
          showNeverAsk: false,
          neverAsk: false,
        }
      } else {
        session = {
          ids: removable,
          message: t('delete.confirmMulti', { count: removable.length, folders }),
          danger: true,
          showNeverAsk: false,
          neverAsk: false,
        }
      }
      setDeleteSessionSynced(session)
    },
    [deleteBusy, executeDelete, setDeleteSessionSynced, t],
  )

  /**
   * 统一菜单动作分发（能力 L）：菜单打开期间集合成员被外部删除 →
   * 点击时按当前树重算，已消失项静默跳过。
   */
  const handleMenuSelect = useCallback(
    (id: ContextMenuItemId) => {
      const menu = contextMenu
      if (!menu) return
      const state = useEditorStore.getState()
      const node = menu.bookmarkId
        ? findBookmarkById(state.roots, menu.bookmarkId)
        : undefined

      switch (id) {
        case 'open':
          if (node?.url) void openSingle(node.url, 'tab')
          break
        case 'open-window':
          if (node?.url) void openSingle(node.url, 'window')
          break
        case 'open-all':
          void openAllSelected(menu.selectionIds ?? [])
          break
        case 'copy-url': {
          if (menu.selectionIds?.length) {
            const urls = menu.selectionIds
              .map((sid) => findBookmarkById(state.roots, sid)?.url)
              .filter((u): u is string => !!u)
            if (urls.length > 0) void copyWithNotice(urls.join('\n'), 'menu.copiedUrl')
          } else if (node?.url) {
            void copyWithNotice(node.url, 'menu.copiedUrl')
          }
          break
        }
        case 'copy-title':
          if (node) void copyWithNotice(node.title, 'menu.copiedTitle')
          break
        case 'new-bookmark':
          createFromContextMenu('bookmark', 'child')
          break
        case 'new-bookmark-top':
          openCreateDialog('bookmark')
          break
        case 'new-sub-folder':
          createFromContextMenu('folder', 'child')
          break
        case 'new-sibling-folder':
          createFromContextMenu('folder', 'sibling')
          break
        case 'new-folder-top':
          openCreateDialog('folder')
          break
        case 'sort-by-name':
          if (menu.bookmarkId) void handleSortByName(menu.bookmarkId)
          break
        case 'rename':
          if (menu.bookmarkId) controllerRef.current?.startRename(menu.bookmarkId)
          break
        case 'delete': {
          const ids = menu.selectionIds?.length
            ? menu.selectionIds
            : menu.bookmarkId
              ? [menu.bookmarkId]
              : []
          if (ids.length > 0) requestDelete(ids)
          break
        }
      }
    },
    [
      contextMenu,
      openCreateDialog,
      createFromContextMenu,
      handleSortByName,
      openSingle,
      openAllSelected,
      copyWithNotice,
      requestDelete,
    ],
  )

  // 键盘删除：Delete / Backspace（输入框焦点、对话框、删除执行中与内联编辑
  // 打开时忽略；根目录防误触）。能力 M：作用于多选集合（requestDelete 已支持多 id）。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Delete' && event.key !== 'Backspace') return
      const target = event.target as HTMLElement | null
      if (!target) return
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
        return
      }
      if (createDialog || deleteSession || contextMenu || deleteBusy) return
      if (controllerRef.current?.isRenaming()) return // G2：内联编辑中防误删。
      const state = useEditorStore.getState()
      const selected = state.selectedNode
      // 多选集合优先；否则作用于主选中。
      const ids = state.selectionIds.length > 0 ? state.selectionIds : selected && selected.kind !== 'virtual-root' ? [selected.id] : []
      if (ids.length === 0) return
      // 根目录：Delete 键不生效（防误触），需右键菜单显式删除（单选中时）。
      if (ids.length === 1 && state.roots.some((root) => root.id === ids[0])) return
      event.preventDefault()
      requestDelete(ids)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [createDialog, deleteSession, contextMenu, deleteBusy, requestDelete])

  // Esc：设置面板关闭 > 清除侧栏多选 > 退出搜索模式（能力 P / M / N）。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return
      }
      if (settingsOpen) {
        setSettingsOpen(false)
        return
      }
      const state = useEditorStore.getState()
      if (state.selectionIds.length > 0) state.setSelectionIds([])
      // 退出搜索：有词先清词（输入框内 Esc 已处理），无词退出结果模式。
      if (state.searchMode) {
        if (state.searchQuery) state.setSearchQuery('')
        else state.setSearchMode(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [settingsOpen])

  return (
    <div className="flex h-screen w-screen flex-col bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100">

      <Toolbar
        onZoomIn={() => controllerRef.current?.zoomIn()}
        onZoomOut={() => controllerRef.current?.zoomOut()}
        onResetZoom={() => controllerRef.current?.resetZoom()}
        onFit={() => controllerRef.current?.fit()}
        onReload={() => void reload()}
        searchQuery={searchQuery}
        onSearchChange={handleSearchChange}
        searchInputRef={searchInputRef}
        searchHits={searchOutcome?.hits ?? []}
        searchTruncated={searchOutcome?.truncated ?? false}
        onOpenHit={handleOpenHit}
        allTags={getMetadataStore().allTags()}
        onOpenSettings={() => setSettingsOpen(true)}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={() => void handleUndo()}
        onRedo={() => void handleRedo()}
      />

      <div className="flex min-h-0 flex-1">
        <Sidebar
          onFocusNode={handleFocusNode}
          onCreateBookmark={() => createFromSidebar('bookmark')}
          onCreateFolder={() => createFromSidebar('folder')}
          onRowContextMenu={handleRowContextMenu}
          onBlankContextMenu={(x, y) => setContextMenu({ x, y, context: { kind: 'blank' } })}
          onDrop={handleSidebarDrop}
        />

        <main className="relative min-w-0 flex-1">
          <CanvasHost ref={canvasRef} className="absolute inset-0" />

          {/* 加载/错误覆盖层 */}
          {status === 'loading' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="flex items-center gap-2 rounded-lg bg-white/80 px-4 py-2 text-sm text-slate-500 shadow-sm dark:bg-slate-900/80 dark:text-slate-400">
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
                {t('status.loading')}
              </div>
            </div>
          )}
          {status === 'error' && (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="max-w-sm rounded-xl border border-red-200 bg-white p-5 text-center shadow-sm dark:border-red-900 dark:bg-slate-900">
                <div className="text-sm font-semibold text-red-600 dark:text-red-400">
                  {t('error.title')}
                </div>
                <p className="mt-1 break-all text-xs text-slate-500 dark:text-slate-400">
                  {errorMessage}
                </p>
                <button
                  type="button"
                  onClick={() => void reload()}
                  className="mt-3 rounded-md bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-600"
                >
                  {t('error.reload')}
                </button>
              </div>
            </div>
          )}
        </main>

        <Inspector
          onUpdateTitle={handleUpdateTitle}
          onUpdateUrl={handleUpdateUrl}
          tags={selectedTags}
          allTags={getMetadataStore().allTags().map((item) => item.tag)}
          onUpdateTags={handleUpdateTags}
        />
      </div>

      {/* 状态栏 */}
      <footer className="flex h-7 shrink-0 items-center gap-3 border-t border-slate-200 bg-white/90 px-3 text-[11px] text-slate-400 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-500">
        <span className="font-medium text-slate-500 dark:text-slate-400">{t('status.ready')}</span>
        <span>
          {stats.roots} {t('status.roots')} · {stats.folders} {t('status.folders')} ·{' '}
          {stats.bookmarks} {t('status.bookmarks')}
        </span>
        {isMockEnvironment() && <span className="text-amber-500">{t('status.mockHint')}</span>}
        <span className="hidden truncate lg:inline">
          {t('status.lastOp')}: {renderLastOperation(lastOperation, t)}
        </span>
        {notice && (
          <span className="animate-pulse font-medium text-red-500 dark:text-red-400">
            {t(notice.key, notice.params)}
          </span>
        )}
        <span className="ml-auto hidden truncate md:inline">{t('status.dragHint')}</span>
      </footer>

      {/* 新建对话框（能力 A + 能力 Q 快捷来源） */}
      {createDialog && (
        <CreateDialog
          input={{
            kind: createDialog.kind,
            parentTitle: createDialog.parentTitle,
          }}
          onCancel={() => setCreateDialog(null)}
          onSubmit={handleCreateSubmit}
          tabsGranted={tabsGranted}
          historyGranted={historyGranted}
          onRequestTabs={handleRequestTabs}
          onRequestHistory={handleRequestHistory}
        />
      )}

      {/* 删除确认对话框（能力 B） */}
      {deleteSession && (
        <ConfirmDialog
          message={deleteSession.message}
          danger={deleteSession.danger}
          showNeverAsk={deleteSession.showNeverAsk}
          defaultNeverAsk={deleteSession.neverAsk}
          busy={deleteBusy}
          onNeverAskChange={(checked) =>
            setDeleteSessionSynced((prev) => (prev ? { ...prev, neverAsk: checked } : prev))
          }
          onCancel={() => setDeleteSessionSynced(null)}
          onConfirm={() => {
            if (deleteSession.neverAsk) {
              getSettingsStore().update({ confirmDeleteBookmark: false })
            }
            void executeDelete(deleteSession.ids)
          }}
        />
      )}

      {/* 统一右键菜单（能力 L：画布节点 + 侧栏行/空白共用） */}
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={resolveContextMenuItems(contextMenu.context, (key, params) =>
            t(key as MessageKey, params),
          )}
          onSelect={handleMenuSelect}
          onClose={() => setContextMenu(null)}
        />
      )}

      {/* 设置面板（能力 P） */}
      <SettingsDrawer
        open={settingsOpen}
        settings={settingsDoc}
        onChange={handleSettingsChange}
        onReset={handleSettingsReset}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  )
}

/** 最近操作的人类可读描述。 */
function renderLastOperation(
  info: LastOperationInfo | null,
  t: (key: MessageKey, params?: Record<string, string | number>) => string,
): string {
  if (!info) return t('status.noOp')

  if (info.kind === 'rename') {
    return `${t('status.op.rename')} “${info.renameTitle ?? '?'}” ${
      info.renameSynced ? t('status.op.renameDetail.synced') : t('status.op.renameDetail.mock')
    }`
  }

  if (info.kind === 'create') {
    return t('status.created', { name: info.createTitle ?? '?' })
  }

  if (info.kind === 'remove') {
    return t('status.deleted', { count: info.removedCount ?? 0 })
  }

  const report = info.report
  if (!report) return t('status.noOp')
  const { operation, bookmarkChange } = report
  const target = Array.isArray(operation.target) ? operation.target : [operation.target]
  const names = target
    .map((n) => {
      const topic = (n as { topic?: unknown } | null)?.topic
      return typeof topic === 'string' && topic.length > 0 ? `“${topic}”` : '“?”'
    })
    .join('、')

  let text: string
  switch (operation.name) {
    case 'expandNode':
      text = `${t('status.op.expand')} ${names}`
      break
    case 'collapseNode':
      text = `${t('status.op.collapse')} ${names}`
      break
    case 'moveNodesIn':
      text = `${t('status.op.moveIn')} ${names}`
      break
    case 'moveNodesBefore':
      text = `${t('status.op.moveBefore')} ${names}`
      break
    case 'moveNodesAfter':
      text = `${t('status.op.moveAfter')} ${names}`
      break
    default:
      return t('status.op.other')
  }

  if (bookmarkChange) {
    switch (info.moveSyncState) {
      case 'synced':
        text += ` ${t('status.op.renameDetail.synced')}`
        break
      case 'mock':
        text += ` ${t('status.op.renameDetail.mock')}`
        break
      case 'failed':
        text += ` ${t('status.op.moveDetail.failed')}`
        break
      default:
        text += ` ${t('status.op.moveDetail.pending')}`
    }
  }
  return text
}
