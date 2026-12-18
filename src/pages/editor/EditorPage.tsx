import { useCallback, useEffect, useRef, useState } from 'react'
import { CanvasHost, type CanvasHostHandle } from '../../components/editor/CanvasHost'
import { Toolbar } from '../../components/toolbar/Toolbar'
import { Sidebar } from '../../components/sidebar/Sidebar'
import { Inspector } from '../../components/inspector/Inspector'
import { CreateDialog } from '../../components/dialogs/CreateDialog'
import { ConfirmDialog } from '../../components/dialogs/ConfirmDialog'
import {
  NodeContextMenu,
  type ContextMenuTarget,
} from '../../components/editor/NodeContextMenu'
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
  countDescendantBookmarks,
  createBookmark,
  findBookmarkById,
  flattenBookmarks,
  isBookmarkNotFoundError,
  loadBookmarkTree,
  moveBookmarks,
  removeBookmarks,
  resolveDeleteFocusTarget,
  updateBookmarkTitle,
} from '../../features/bookmarks/bookmark-service'
import { readClipboardUrl, urlToHost } from '../../features/bookmarks/clipboard'
import { subscribeBookmarkEvents } from '../../features/bookmarks/bookmark-events'
import type { BookmarkDelta } from '../../features/bookmarks/bookmark-events'
import { detectEnvironment, isMockEnvironment } from '../../platform/browser'
import { useEditorStore, type LastOperationInfo } from '../../stores/editor-store'
import { bookmarkKind, type BookmarkNode } from '../../types/bookmarks'
import { initFaviconStore, getFaviconStore } from '../../features/favicons/favicon-service'
import {
  initAppStores,
  getSettingsStore,
  getViewStateStore,
} from '../../features/storage/app-stores'
import { initMetadataStore, getMetadataStore } from '../../features/storage/metadata-store'
import { VIRTUAL_ROOT_ID } from '../../adapters/mind-elixir-adapter'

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

const VIEW_STATE_SAVE_MS = 500

export function EditorPage() {
  const t = useI18n()
  const controllerRef = useRef<EditorController | null>(null)
  const canvasRef = useRef<CanvasHostHandle | null>(null)
  const [createDialog, setCreateDialog] = useState<CreateDialogState | null>(null)
  const [deleteSession, setDeleteSession] = useState<DeleteSessionState | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [contextMenu, setContextMenu] = useState<ContextMenuTarget | null>(null)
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
    initMetadataStore(isExtension)
    void viewState.init()
    void getMetadataStore().init()

    const onPersistError = () => {
      useEditorStore.getState().setNotice('storage.quota')
    }
    viewState.onPersistError = onPersistError
    settings.onPersistError = onPersistError
    getMetadataStore().onPersistError = onPersistError

    // 恢复持久化设置（theme / locale）；多标签页 onChanged 同步复用同一路径。
    const applySettings = () => {
      const store = useEditorStore.getState()
      const doc = getSettingsStore().get()
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
      const resolved = doc.theme === 'system' ? (prefersDark ? 'dark' : 'light') : doc.theme
      initTheme.current = resolved
      initLocale.current = doc.locale
      if (store.theme !== resolved) store.setTheme(resolved)
      if (store.locale !== doc.locale) store.setLocale(doc.locale)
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
    // 孤儿元数据：页面关闭期间被外部删除的节点。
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

      // 展开状态：会话内重载用画布当前状态；首次加载用持久化视图状态。
      const live = controller.getExpandedState()
      let expandedOverride: Record<string, boolean>
      if (Object.keys(live).length > 0) {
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

      await controller.loadBookmarks(roots, {
        resolveFavicon: (url) => faviconStore.templateData(url),
        faviconStore: getFaviconStore(),
        expandedOverride,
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
        // 能力 E 主路径：onRemoved 快照 → 元数据/视图状态一次性清理
        // （无论删除由外部还是本页发起，统一入口，且不依赖内存树应用结果）。
        if (delta.type === 'removed') {
          const removedIds = new Set(flattenBookmarks([delta.node]).map((n) => n.id))
          getMetadataStore().deleteMany([...removedIds])
          getViewStateStore().filterDeleted(removedIds)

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
      }
    },
    [reload, reconcileStorage, setDeleteSessionSynced],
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
    [reload, t],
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
      if ('virtualRoot' in target) {
        state.setSelectedNode({
          id: VIRTUAL_ROOT_ID,
          kind: 'virtual-root',
          title: '/',
          childCount: state.roots.length,
          bookmarkCount: state.stats.bookmarks,
        })
        saveViewStateSoon()
        return
      }
      const node = findBookmarkById(state.roots, target.bookmarkId)
      if (!node) {
        state.setSelectedNode(null)
        saveViewStateSoon()
        return
      }
      // 与画布一致：仅单根模式下，空标题的画布根目录在面板以 "/" 展示。
      const showRootSlash =
        state.roots.length === 1 && state.roots[0].id === node.id && !node.title.trim()
      state.setSelectedNode({
        id: node.id,
        kind: bookmarkKind(node),
        title: showRootSlash ? '/' : node.title,
        url: node.url,
        childCount: node.children?.length ?? 0,
        bookmarkCount: countDescendantBookmarks(node),
      })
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
        void moveBookmarks(specs)
          .then((executed) => {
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
            useEditorStore.getState().setLastOperation({
              kind: 'mind',
              at: Date.now(),
              report,
              moveSyncState: isMockEnvironment() ? 'mock' : 'synced',
            })
          })
          .catch((error) => {
            console.error('[linknest] move bookmarks failed:', error)
            const message = error instanceof Error ? error.message : String(error)
            useEditorStore.getState().setLastOperation({
              kind: 'mind',
              at: Date.now(),
              report,
              moveSyncState: 'failed',
            })
            // H3：混合批量（同级重排 + 跨父）拒绝 → 明确提示；
            // H5：其余失败（含批量部分失败）→ 以浏览器为准收敛提示。
            useEditorStore
              .getState()
              .setNotice(/mixed/i.test(message) ? 'error.moveMixed' : 'error.movePartial')
            void reload()
          })
      },
      onInlineCreate: (position) => {
        void handleInlineCreate(position)
      },
      onZoom: (zoom) => {
        useEditorStore.getState().setZoom(zoom)
        saveViewStateSoon()
      },
      onViewportMove: () => saveViewStateSoon(),
      onRefresh: () => useEditorStore.getState().setSelectedNode(null),
      onInvalidDrop: () => {
        useEditorStore.getState().setNotice('drop.bookmarkNoChildren')
      },
      onContextMenu: ({ x, y, ...target }) => {
        const state = useEditorStore.getState()
        if ('virtualRoot' in target) {
          setContextMenu({ x, y, kind: 'virtual-root', title: '/', isRoot: true })
          return
        }
        const node = findBookmarkById(state.roots, target.bookmarkId)
        if (!node) return
        setContextMenu({
          x,
          y,
          kind: bookmarkKind(node),
          bookmarkId: node.id,
          title: node.title,
          isRoot: node.parentId === undefined,
        })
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
  }, [reload, saveViewStateSoon, handleInlineCreate])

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

  // 临时提示自动清除。
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => useEditorStore.getState().setNotice(null), 3500)
    return () => clearTimeout(timer)
  }, [notice])

  const handleFocusNode = useCallback((id: string) => {
    controllerRef.current?.focusNode(id)
  }, [])

  // ---- 能力 A：新建书签/文件夹 -------------------------------------------
  const openCreateDialog = useCallback(
    (kind: 'bookmark' | 'folder', parent?: { parentId?: string; index?: number; parentTitle?: string }) => {
      setContextMenu(null)
      setCreateDialog({ kind, ...parent })
    },
    [],
  )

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

  /** 右键菜单入口：按落点决定默认父节点与插入位置。 */
  const createFromContextMenu = useCallback(
    (kind: 'bookmark' | 'folder', position?: 'child' | 'sibling') => {
      const menu = contextMenu
      if (!menu) return
      const state = useEditorStore.getState()
      if (menu.kind === 'virtual-root') {
        openCreateDialog(kind)
        return
      }
      if (menu.kind === 'folder') {
        if (position === 'sibling') {
          // 同级文件夹：插到该文件夹后方（顶层 = 与各根目录并列）。
          const node = findBookmarkById(state.roots, menu.bookmarkId ?? '')
          if (!node) return
          openCreateDialog(kind, {
            parentId: node.parentId,
            index: (node.index ?? 0) + 1,
            parentTitle: node.parentId
              ? findBookmarkById(state.roots, node.parentId)?.title
              : undefined,
          })
        } else {
          // 子文件夹（默认落点）。
          openCreateDialog(kind, { parentId: menu.bookmarkId, parentTitle: menu.title })
        }
        return
      }
      // 书签 → 后方插入同级：parentId = 书签的 parentId，index = 书签 index + 1。
      const node = findBookmarkById(state.roots, menu.bookmarkId ?? '')
      if (!node) return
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
    [createDialog, reload],
  )

  // ---- 能力 B：删除书签/文件夹 -------------------------------------------
  const executeDelete = useCallback(
    async (ids: string[]) => {
      setDeleteBusy(true)
      // G1：删除前记录选中转移锚点（仅单选中且非根目录）。
      const anchor = buildDeleteFocusAnchor(useEditorStore.getState().roots, ids)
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
    [setDeleteSessionSynced],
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

  // 键盘删除：Delete / Backspace（输入框焦点、对话框、删除执行中与内联编辑
  // 打开时忽略；根目录防误触）。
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
      if (!selected || selected.kind === 'virtual-root') return
      // 根目录：Delete 键不生效（防误触），需右键菜单显式删除。
      if (state.roots.some((root) => root.id === selected.id)) return
      event.preventDefault()
      requestDelete([selected.id])
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [createDialog, deleteSession, contextMenu, deleteBusy, requestDelete])

  return (
    <div className="flex h-screen w-screen flex-col bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Toolbar
        onZoomIn={() => controllerRef.current?.zoomIn()}
        onZoomOut={() => controllerRef.current?.zoomOut()}
        onResetZoom={() => controllerRef.current?.resetZoom()}
        onFit={() => controllerRef.current?.fit()}
        onReload={() => void reload()}
      />

      <div className="flex min-h-0 flex-1">
        <Sidebar
          onFocusNode={handleFocusNode}
          onCreateBookmark={() => createFromSidebar('bookmark')}
          onCreateFolder={() => createFromSidebar('folder')}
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

        <Inspector />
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
            {t(notice)}
          </span>
        )}
        <span className="ml-auto hidden truncate md:inline">{t('status.dragHint')}</span>
      </footer>

      {/* 新建对话框（能力 A） */}
      {createDialog && (
        <CreateDialog
          input={{
            kind: createDialog.kind,
            parentTitle: createDialog.parentTitle,
          }}
          onCancel={() => setCreateDialog(null)}
          onSubmit={handleCreateSubmit}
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

      {/* 自建右键菜单（能力 A/B 入口） */}
      {contextMenu && (
        <NodeContextMenu
          target={contextMenu}
          onNewBookmark={() => createFromContextMenu('bookmark')}
          onNewFolder={(position) =>
            createFromContextMenu('folder', position === 'child' ? 'child' : 'sibling')
          }
          onRename={() => {
            if (contextMenu.bookmarkId) controllerRef.current?.startRename(contextMenu.bookmarkId)
          }}
          onDelete={() => {
            if (contextMenu.bookmarkId) requestDelete([contextMenu.bookmarkId])
          }}
          onClose={() => setContextMenu(null)}
        />
      )}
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
