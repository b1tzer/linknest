import { useCallback, useEffect, useRef, useState } from 'react'
import { CanvasHost, type CanvasHostHandle } from '../../components/editor/CanvasHost'
import { Toolbar } from '../../components/toolbar/Toolbar'
import { Sidebar } from '../../components/sidebar/Sidebar'
import { Inspector } from '../../components/inspector/Inspector'
import { useI18n } from '../../hooks/use-i18n'
import type { MessageKey } from '../../i18n/messages'
import {
  EditorController,
  type CanvasTheme,
  type SelectionTarget,
} from '../../features/editor/editor-controller'
import {
  countDescendantBookmarks,
  findBookmarkById,
  loadBookmarkTree,
  moveBookmarks,
  updateBookmarkTitle,
} from '../../features/bookmarks/bookmark-service'
import { subscribeBookmarkEvents } from '../../features/bookmarks/bookmark-events'
import { detectEnvironment, isMockEnvironment } from '../../platform/browser'
import { useEditorStore, type LastOperationInfo } from '../../stores/editor-store'
import { bookmarkKind } from '../../types/bookmarks'
import { initFaviconStore, getFaviconStore } from '../../features/favicons/favicon-service'
import { VIRTUAL_ROOT_ID } from '../../adapters/mind-elixir-adapter'

export function EditorPage() {
  const t = useI18n()
  const controllerRef = useRef<EditorController | null>(null)
  const canvasRef = useRef<CanvasHostHandle | null>(null)
  const [externalChangeTick, setExternalChangeTick] = useState(0)

  // ---- 书签加载（先声明：控制器回调需要引用 reload 做失败回滚） ----------
  const reload = useCallback(async () => {
    const controller = controllerRef.current
    const store = useEditorStore.getState()
    if (!controller) return
    store.setStatus('loading')
    try {
      const isExtension = !isMockEnvironment()
      const faviconStore = initFaviconStore(isExtension)
      await faviconStore.init()
      const roots = await loadBookmarkTree()
      await controller.loadBookmarks(roots, {
        resolveFavicon: (url) => faviconStore.templateData(url),
        faviconStore: getFaviconStore(),
        // 外部变更刷新时保留用户展开状态（编辑/浏览不被重置打断）。
        expandedOverride: controller.getExpandedState(),
      })
      store.setRoots(roots)
      store.setStatus('ready')
    } catch (error) {
      console.error('[linknest] load bookmarks failed:', error)
      store.setStatus('error', error instanceof Error ? error.message : String(error))
    }
  }, [])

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
        return
      }
      const node = findBookmarkById(state.roots, target.bookmarkId)
      if (!node) {
        state.setSelectedNode(null)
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
    }

    void controller.mount(host, store.theme as CanvasTheme, {
      getSelectedTarget: () => {
        const selected = useEditorStore.getState().selectedNode
        if (!selected) return undefined
        return selected.kind === 'virtual-root'
          ? { virtualRoot: true }
          : { bookmarkId: selected.id }
      },
      onSelectionChange: applySelection,
      onOperation: (report) => {
        useEditorStore
          .getState()
          .setLastOperation({ kind: 'mind', at: Date.now(), report })
        console.debug('[linknest] operation:', report)

        // 拖拽 → 同步浏览器书签（move）。成功经 onMoved 广播链路自动重载，
        // 画布与侧栏以浏览器为准；失败重载画布回滚 + 明确提示。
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
          .then(() => {
            useEditorStore.getState().setLastOperation({
              kind: 'mind',
              at: Date.now(),
              report,
              moveSyncState: isMockEnvironment() ? 'mock' : 'synced',
            })
          })
          .catch((error) => {
            console.error('[linknest] move bookmarks failed:', error)
            useEditorStore.getState().setLastOperation({
              kind: 'mind',
              at: Date.now(),
              report,
              moveSyncState: 'failed',
            })
            useEditorStore.getState().setNotice('error.moveFailed')
            // 回滚：重载浏览器树，画布还原为事实状态。
            void reload()
          })
      },
      onZoom: (zoom) => useEditorStore.getState().setZoom(zoom),
      onRefresh: () => useEditorStore.getState().setSelectedNode(null),
      onInvalidDrop: () => {
        useEditorStore.getState().setNotice('drop.bookmarkNoChildren')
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
  }, [reload])

  useEffect(() => {
    void reload()
  }, [reload])

  // ---- 外部书签变更（浏览器原生管理器 / 其他扩展页修改） ----------------
  // 页面直接订阅 chrome.bookmarks 事件（含防抖合并；该事件在每个拥有
  // bookmarks 权限的扩展 context 都会触发，无需 SW 广播即可感知全部变更）。
  useEffect(() => {
    const unsubscribe = subscribeBookmarkEvents({
      onChanged: () => setExternalChangeTick((n) => n + 1),
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    if (externalChangeTick === 0) return
    void reload()
  }, [externalChangeTick, reload])

  // ---- 环境与主题 -------------------------------------------------------
  useEffect(() => {
    useEditorStore.getState().setEnvironment(detectEnvironment())
  }, [])

  const theme = useEditorStore((s) => s.theme)
  useEffect(() => {
    controllerRef.current?.applyTheme(theme)
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

  // ---- 界面状态 ---------------------------------------------------------
  const status = useEditorStore((s) => s.status)
  const errorMessage = useEditorStore((s) => s.errorMessage)
  const stats = useEditorStore((s) => s.stats)
  const lastOperation = useEditorStore((s) => s.lastOperation)
  const notice = useEditorStore((s) => s.notice)

  // 临时提示自动清除（非法拖拽落点等）。
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => useEditorStore.getState().setNotice(null), 3500)
    return () => clearTimeout(timer)
  }, [notice])

  const handleFocusNode = useCallback((id: string) => {
    controllerRef.current?.focusNode(id)
  }, [])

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
        <Sidebar onFocusNode={handleFocusNode} />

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
    </div>
  )
}

/** 最近操作的人类可读描述（阶段一验证辅助）。 */
function renderLastOperation(
  info: LastOperationInfo | null,
  t: (key: MessageKey) => string,
): string {
  if (!info) return t('status.noOp')

  if (info.kind === 'rename') {
    return `${t('status.op.rename')} “${info.renameTitle ?? '?'}” ${
      info.renameSynced ? t('status.op.renameDetail.synced') : t('status.op.renameDetail.mock')
    }`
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
