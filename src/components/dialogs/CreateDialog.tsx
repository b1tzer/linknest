import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../../hooks/use-i18n'
import type { MessageKey } from '../../i18n/messages'
import { validateBookmarkUrl } from '../../features/bookmarks/bookmark-service'
import {
  queryBookmarkableTabs,
  searchHistory,
  type HistoryCandidate,
  type TabCandidate,
} from '../../platform/quick-sources'

export interface CreateDialogInput {
  /** 'bookmark' = 标题 + URL；'folder' = 仅标题。 */
  kind: 'bookmark' | 'folder'
  /** 默认父节点说明（可选，展示用途）。 */
  parentTitle?: string
}

export interface CreateDialogProps {
  input: CreateDialogInput
  onCancel: () => void
  /** 提交：title 已 trim；书签带 url。校验失败（返回错误 key）不提交。 */
  onSubmit: (title: string, url?: string) => Promise<boolean>
  /** 快捷来源权限状态（能力 Q；未授予时页签显示引导与申请按钮）。 */
  tabsGranted: boolean
  historyGranted: boolean
  onRequestTabs: () => Promise<boolean>
  onRequestHistory: () => Promise<boolean>
}

type Source = 'manual' | 'tabs' | 'history'

/** 相对时间文案（今天 / 昨天 / N 天前 / 日期）。 */
function formatRelativeTime(
  ts: number,
  t: (key: MessageKey, params?: Record<string, string | number>) => string,
): string {
  if (!ts) return ''
  const day = 86_400_000
  const startOfToday = new Date().setHours(0, 0, 0, 0)
  if (ts >= startOfToday) return t('create.history.today')
  if (ts >= startOfToday - day) return t('create.history.yesterday')
  if (ts >= startOfToday - 6 * day) {
    return t('create.history.daysAgo', { n: Math.ceil((startOfToday - ts) / day) })
  }
  const d = new Date(ts)
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
}

/** 候选行：favicon + 标题 + host/URL。 */
function CandidateRow({
  title,
  url,
  favIconUrl,
  meta,
  onClick,
}: {
  title: string
  url: string
  favIconUrl?: string
  meta?: string
  onClick: () => void
}) {
  let host = ''
  try {
    host = new URL(url).host
  } catch {
    host = url
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
    >
      <span className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-slate-100 dark:bg-slate-800">
        {favIconUrl ? (
          <img src={favIconUrl} alt="" className="h-4 w-4" loading="lazy" />
        ) : (
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 text-slate-400" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" />
          </svg>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs text-slate-700 dark:text-slate-200">{title}</span>
        <span className="block truncate text-[10px] text-slate-400 dark:text-slate-500">
          {host}
          {meta ? ` · ${meta}` : ''}
        </span>
      </span>
    </button>
  )
}

/** 权限引导：未授予时显示说明 + 申请按钮。 */
function PermissionGate({
  granted,
  onRequest,
  children,
}: {
  granted: boolean
  onRequest: () => Promise<boolean>
  children: React.ReactNode
}) {
  const t = useI18n()
  const [busy, setBusy] = useState(false)
  if (granted) return <>{children}</>
  return (
    <div className="px-2 py-4 text-center">
      <p className="text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">
        {t('quick.allowHint')}
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          void onRequest().finally(() => setBusy(false))
        }}
        className="mt-2 rounded-md bg-indigo-500 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-600 disabled:opacity-40"
      >
        {t('quick.allow')}
      </button>
    </div>
  )
}

/**
 * 新建书签/文件夹对话框（能力 A + 能力 Q 快捷来源）：
 *  - 手动输入：新建书签 = 标题 + URL；新建文件夹 = 仅标题；
 *  - 快捷来源（仅新建书签）：打开的标签页 / 浏览记录，点击候选填充表单；
 * Enter 提交、Esc 取消；标题全空白 / URL 无效时红框提示，不提交。
 */
export function CreateDialog({
  input,
  onCancel,
  onSubmit,
  tabsGranted,
  historyGranted,
  onRequestTabs,
  onRequestHistory,
}: CreateDialogProps) {
  const t = useI18n()
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const [titleError, setTitleError] = useState(false)
  const [urlError, setUrlError] = useState<'invalid' | 'protocol' | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const titleRef = useRef<HTMLInputElement | null>(null)

  // 快捷来源状态（仅书签）。
  const [source, setSource] = useState<Source>('manual')
  const [tabs, setTabs] = useState<TabCandidate[] | null>(null)
  const [tabsFailed, setTabsFailed] = useState(false)
  const [historyText, setHistoryText] = useState('')
  const [historyList, setHistoryList] = useState<HistoryCandidate[]>([])
  const historyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    titleRef.current?.focus()
  }, [])

  // 切到标签页来源时加载一次（失败重试入口：切走再切回）。
  useEffect(() => {
    if (source !== 'tabs' || !tabsGranted) return
    void queryBookmarkableTabs()
      .then((list) => {
        setTabsFailed(false)
        setTabs(list)
      })
      .catch(() => {
        setTabsFailed(true)
        setTabs(null)
      })
  }, [source, tabsGranted])

  // 历史：防抖搜索（200ms）。
  useEffect(() => {
    if (source !== 'history' || !historyGranted) return
    if (historyTimer.current) clearTimeout(historyTimer.current)
    historyTimer.current = setTimeout(() => {
      void searchHistory(historyText, 50).then(setHistoryList)
    }, 200)
    return () => {
      if (historyTimer.current) clearTimeout(historyTimer.current)
    }
  }, [source, historyText, historyGranted])

  const isBookmark = input.kind === 'bookmark'

  /** 候选 → 填充表单并切回手动页签（URL 已拿到，来源消失不影响创建）。 */
  const pickCandidate = (candidate: { title: string; url: string }) => {
    setTitle(candidate.title)
    setUrl(candidate.url)
    setTitleError(false)
    setUrlError(null)
    setSource('manual')
  }

  const submit = async () => {
    if (submitting) return
    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      setTitleError(true)
      titleRef.current?.focus()
      return
    }
    if (isBookmark) {
      const trimmedUrl = url.trim()
      if (!trimmedUrl) {
        setUrlError('invalid')
        return
      }
      const error = validateBookmarkUrl(trimmedUrl)
      if (error) {
        setUrlError(error)
        return
      }
      setSubmitting(true)
      const ok = await onSubmit(trimmedTitle, trimmedUrl)
      if (!ok) setSubmitting(false) // 失败保持对话框打开（外部已提示）。
    } else {
      setSubmitting(true)
      const ok = await onSubmit(trimmedTitle)
      if (!ok) setSubmitting(false)
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      void submit()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      if (!submitting) onCancel()
    }
  }

  const sourceTab = (value: Source, label: string) => (
    <button
      key={value}
      type="button"
      onClick={() => setSource(value)}
      className={`rounded-md px-2.5 py-1 text-[11px] transition-colors ${
        source === value
          ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200'
          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100'
      }`}
    >
      {label}
    </button>
  )

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/30 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onCancel()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        onKeyDown={handleKeyDown}
        className="w-96 max-w-[90vw] rounded-xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">
          {isBookmark ? t('create.bookmarkTitle') : t('create.folderTitle')}
        </div>
        {input.parentTitle && (
          <div className="mt-1 truncate text-[11px] text-slate-400 dark:text-slate-500">
            {input.parentTitle}
          </div>
        )}

        {/* 数据源切换（能力 Q，仅新建书签） */}
        {isBookmark && (
          <div className="mt-3 flex gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
            {sourceTab('manual', t('create.source.manual'))}
            {sourceTab('tabs', t('create.source.tabs'))}
            {sourceTab('history', t('create.source.history'))}
          </div>
        )}

        {source === 'manual' && (
          <>
            <label className="mt-3 block">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {t('create.field.title')}
              </span>
              <input
                ref={titleRef}
                type="text"
                data-testid="create-title"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value)
                  setTitleError(false)
                }}
                placeholder={isBookmark ? 'GitHub' : '工作资料'}
                className={`mt-1 h-8 w-full rounded-md border px-2.5 text-xs outline-none focus:border-indigo-400 dark:bg-slate-800 ${
                  titleError
                    ? 'border-red-400 dark:border-red-500'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              />
              {titleError && (
                <span className="mt-0.5 block text-[10px] text-red-500">
                  {t('create.error.titleEmpty')}
                </span>
              )}
            </label>

            {isBookmark && (
              <label className="mt-2.5 block">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {t('create.field.url')}
                </span>
                <input
                  type="text"
                  data-testid="create-url"
                  value={url}
                  onChange={(event) => {
                    setUrl(event.target.value)
                    setUrlError(null)
                  }}
                  placeholder="https://example.com"
                  className={`mt-1 h-8 w-full rounded-md border px-2.5 text-xs outline-none focus:border-indigo-400 dark:bg-slate-800 ${
                    urlError
                      ? 'border-red-400 dark:border-red-500'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                />
                {urlError && (
                  <span className="mt-0.5 block text-[10px] text-red-500">
                    {t(urlError === 'protocol' ? 'create.error.urlProtocol' : 'create.error.urlInvalid')}
                  </span>
                )}
              </label>
            )}
          </>
        )}

        {source === 'tabs' && (
          <div className="mt-3 max-h-56 min-h-24 overflow-y-auto rounded-md border border-slate-100 dark:border-slate-800">
            <PermissionGate granted={tabsGranted} onRequest={onRequestTabs}>
              {tabsFailed ? (
                <p className="px-2 py-4 text-center text-xs text-slate-400">{t('create.tabs.error')}</p>
              ) : tabs === null ? (
                <p className="px-2 py-4 text-center text-xs text-slate-400">…</p>
              ) : tabs.length === 0 ? (
                <p className="px-2 py-4 text-center text-xs text-slate-400">{t('create.tabs.empty')}</p>
              ) : (
                tabs.map((tab) => (
                  <CandidateRow
                    key={`${tab.windowId}:${tab.url}`}
                    title={tab.title}
                    url={tab.url}
                    favIconUrl={tab.favIconUrl}
                    onClick={() => pickCandidate(tab)}
                  />
                ))
              )}
            </PermissionGate>
          </div>
        )}

        {source === 'history' && (
          <div className="mt-3">
            <PermissionGate granted={historyGranted} onRequest={onRequestHistory}>
              <input
                type="search"
                value={historyText}
                onChange={(e) => setHistoryText(e.target.value)}
                placeholder={t('create.history.searchPlaceholder')}
                className="h-8 w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 text-xs outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-800"
              />
              <div className="mt-1 max-h-48 min-h-24 overflow-y-auto rounded-md border border-slate-100 dark:border-slate-800">
                {historyList.length === 0 ? (
                  <p className="px-2 py-4 text-center text-xs text-slate-400">
                    {t(historyText.trim() ? 'create.history.noMatch' : 'create.history.empty')}
                  </p>
                ) : (
                  historyList.map((item) => (
                    <CandidateRow
                      key={item.url}
                      title={item.title}
                      url={item.url}
                      meta={formatRelativeTime(item.lastVisitTime, t)}
                      onClick={() => pickCandidate(item)}
                    />
                  ))
                )}
              </div>
            </PermissionGate>
          </div>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="h-8 rounded-md px-3 text-xs font-medium text-slate-500 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            {t('create.cancel')}
          </button>
          {source === 'manual' && (
            <button
              type="button"
              onClick={() => void submit()}
              disabled={submitting}
              className="h-8 rounded-md bg-indigo-500 px-3.5 text-xs font-medium text-white hover:bg-indigo-600 disabled:opacity-40"
            >
              {t('create.submit')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
