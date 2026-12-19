import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useI18n } from '../../hooks/use-i18n'
import { useEditorStore } from '../../stores/editor-store'
import { filterTagSuggestions, type SearchHit } from '../../features/search/search'

export interface ToolbarProps {
  onZoomIn: () => void
  onZoomOut: () => void
  onResetZoom: () => void
  onFit: () => void
  onReload: () => void
  /** 搜索（能力 N）：受控输入 + ref 供快捷键唤起聚焦。 */
  searchQuery: string
  onSearchChange: (value: string) => void
  searchInputRef: RefObject<HTMLInputElement | null>
  /** 搜索结果（候选项直接展示在搜索框下方，不切侧栏）。 */
  searchHits: SearchHit[]
  searchTruncated: boolean
  /** 打开选中结果（EditorPage 编排：书签 → 新标签页；文件夹 → 定位画布）。 */
  onOpenHit: (hit: SearchHit) => void
  /** 全部已有标签（# 联想候选，按频次排序）。 */
  allTags: Array<{ tag: string; count: number }>
  /** 打开设置面板（能力 P）。 */
  onOpenSettings: () => void
  /** 撤销/重做（能力 O）：栈空禁用。 */
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
}

interface IconButtonProps {
  label: string
  onClick: () => void
  disabled?: boolean
  children: ReactNode
}

function IconButton({ label, onClick, disabled, children }: IconButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-700/70 dark:hover:text-slate-100"
    >
      {children}
    </button>
  )
}

export function Toolbar({
  onZoomIn,
  onZoomOut,
  onResetZoom,
  onFit,
  onReload,
  searchQuery,
  onSearchChange,
  searchInputRef,
  searchHits,
  searchTruncated,
  onOpenHit,
  allTags,
  onOpenSettings,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: ToolbarProps) {
  const t = useI18n()
  const zoom = useEditorStore((s) => s.zoom)
  const theme = useEditorStore((s) => s.theme)
  const setTheme = useEditorStore((s) => s.setTheme)
  const locale = useEditorStore((s) => s.locale)
  const setLocale = useEditorStore((s) => s.setLocale)
  const environment = useEditorStore((s) => s.environment)

  const toggleTheme = () => setTheme(theme === 'dark' ? 'light' : 'dark')
  const toggleLocale = () => setLocale(locale === 'zh-CN' ? 'en' : 'zh-CN')

  // ---- 搜索（能力 N）：候选项直接展示在搜索框下方 --------------------------
  // 默认选中首条；↑/↓ 移动；Enter 打开（中文输入法组合期间不触发）；
  // Esc 清词 → 收起；输入变化重置选中。
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [panelOpen, setPanelOpen] = useState(false)
  const hasQuery = searchQuery.trim().length > 0
  const safeSelected = Math.min(selectedIndex, Math.max(searchHits.length - 1, 0))

  // ---- # 标签联想：输入最后一个词以 # 开头时优先展示联想 -------------------
  const [suggestIndex, setSuggestIndex] = useState(0)
  const hashContext = useMemo(() => {
    const words = searchQuery.split(/\s+/)
    const last = words[words.length - 1] ?? ''
    if (last.startsWith('#') && last.length > 1) {
      return { prefix: last.slice(1), start: searchQuery.length - last.length }
    }
    return null
  }, [searchQuery])
  const suggestions = useMemo(
    () => (hashContext ? filterTagSuggestions(allTags, hashContext.prefix) : []),
    [hashContext, allTags],
  )
  const suggestOpen = hashContext !== null && suggestions.length > 0

  const applySuggestion = (tag: string) => {
    if (!hashContext) return
    onSearchChange(`${searchQuery.slice(0, hashContext.start)}#${tag} `)
    searchInputRef.current?.focus()
  }

  // 搜索框在搜索模式（快捷键唤起 / hash 冷启动 / 主动搜索）下强制可见；
  // 窄屏（<md）默认隐藏，但唤起后必须显示，否则用户看不到搜索入口。
  const searchMode = useEditorStore((s) => s.searchMode)

  // 点击面板外部关闭下拉（替代 blur 定时关闭：blur 时序会吞掉候选项的点击）。
  const searchBoxRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!panelOpen) return
    const onDocMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null
      if (target && searchBoxRef.current?.contains(target)) return
      setPanelOpen(false)
    }
    document.addEventListener('mousedown', onDocMouseDown)
    return () => document.removeEventListener('mousedown', onDocMouseDown)
  }, [panelOpen])

  const handleSearchKeyDown = (event: React.KeyboardEvent) => {
    // 中文输入法组合期间：Enter 仅确认拼音，不触发打开/导航。
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') {
      event.stopPropagation()
      if (searchQuery) onSearchChange('')
      else setPanelOpen(false)
      return
    }
    if (suggestOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      setSuggestIndex((i) =>
        event.key === 'ArrowDown'
          ? Math.min(i + 1, suggestions.length - 1)
          : Math.max(i - 1, 0),
      )
      return
    }
    if (suggestOpen && event.key === 'Enter') {
      event.preventDefault()
      const pick = suggestions[suggestIndex]
      if (pick) applySuggestion(pick.tag)
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setSelectedIndex((i) => Math.min(i + 1, Math.max(searchHits.length - 1, 0)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setSelectedIndex((i) => Math.max(i - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const hit = searchHits[safeSelected]
      if (hit) onOpenHit(hit)
    }
  }

  return (
    <header className="flex h-13 shrink-0 items-center gap-2 border-b border-slate-200 bg-white/90 px-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90">
      {/* 品牌区 */}
      <div className="flex items-center gap-2 pr-2">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500 text-sm font-bold text-white">
          L
        </div>
        <div className="leading-tight">
          <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">
            {t('app.name')}
          </div>
          <div className="text-[10px] text-slate-400 dark:text-slate-500">{t('app.tagline')}</div>
        </div>
      </div>

      {/* 环境徽标 */}
      {environment === 'mock' && (
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
          DEMO
        </span>
      )}

      {/* 搜索（能力 N）：实时搜索 + 候选项直接展示在搜索框下方（不切侧栏）。 */}
      <div
        ref={searchBoxRef}
        className={`relative mx-2 min-w-40 flex-1 ${searchMode ? 'block' : 'hidden md:block'}`}
      >
        <input
          ref={searchInputRef}
          type="search"
          value={searchQuery}
          placeholder={t('toolbar.searchPlaceholder')}
          onFocus={() => setPanelOpen(true)}
          onChange={(e) => {
            setSuggestIndex(0)
            setSelectedIndex(0) // 输入变化 → 默认选中首条。
            onSearchChange(e.target.value)
          }}
          onKeyDown={handleSearchKeyDown}
          className="h-9 w-full max-w-80 rounded-lg border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-700 outline-none transition-colors focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/15 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:focus:border-indigo-600"
        />

        {/* # 标签联想（优先于结果面板；mousedown 直接应用，不受 blur 时序影响）。 */}
        {suggestOpen && panelOpen && (
          <div className="absolute left-0 top-full z-[70] mt-1.5 w-64 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="px-3 pb-1 text-[10px] text-slate-400 dark:text-slate-500">
              {t('search.tagHint')}
            </div>
            {suggestions.map((item, index) => (
              <button
                key={item.tag}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault()
                  applySuggestion(item.tag)
                }}
                onMouseEnter={() => setSuggestIndex(index)}
                className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-xs ${
                  index === suggestIndex
                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200'
                    : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <span>#{item.tag}</span>
                <span className="text-[10px] text-slate-400">{item.count}</span>
              </button>
            ))}
          </div>
        )}

        {/* 结果候选项下拉（首条默认选中；↑/↓ 移动；Enter 打开；
            mousedown 直接打开——绕过 blur/click 时序，保证鼠标可点）。 */}
        {!suggestOpen && panelOpen && hasQuery && (
          <div className="absolute left-0 top-full z-[70] mt-1.5 w-[26rem] max-w-[80vw] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            {searchHits.length === 0 ? (
              <p className="px-3 py-5 text-center text-xs text-slate-400 dark:text-slate-500">
                {searchTruncated
                  ? t('search.tooMany')
                  : searchQuery.trim()
                    ? t('search.noResults')
                    : t('toolbar.searchPlaceholder')}
              </p>
            ) : (
              <div className="max-h-80 overflow-y-auto">
                {searchHits.map((hit, index) => (
                  <button
                    key={hit.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      onOpenHit(hit)
                    }}
                    onMouseEnter={() => setSelectedIndex(index)}
                    className={`flex w-full items-center gap-2.5 px-3 py-2 text-left ${
                      index === safeSelected
                        ? 'bg-indigo-50 dark:bg-indigo-500/15'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-slate-100 text-slate-400 dark:bg-slate-800">
                      {hit.kind === 'folder' ? (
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
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium">{hit.title}</span>
                      <span className="block truncate text-[10px] text-slate-400 dark:text-slate-500">
                        {hit.url ?? hit.breadcrumb.join(' / ')}
                      </span>
                    </span>
                    {hit.tags.slice(0, 2).map((tag) => (
                      <span
                        key={tag}
                        className="shrink-0 rounded bg-indigo-100 px-1.5 py-0.5 text-[9px] text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300"
                      >
                        #{tag}
                      </span>
                    ))}
                  </button>
                ))}
              </div>
            )}
            {searchHits.length > 0 && (
              <div className="flex items-center justify-between border-t border-slate-100 px-3 py-1.5 text-[10px] text-slate-400 dark:border-slate-800 dark:text-slate-500">
                <span>
                  {searchTruncated
                    ? t('search.tooMany')
                    : `${searchHits.length} 个结果 · Enter 打开`}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex-1" />

      {/* 缩放控制 */}
      <div className="flex items-center gap-0.5 rounded-md border border-slate-200 p-0.5 dark:border-slate-700">
        <IconButton label={t('toolbar.zoomOut')} onClick={onZoomOut}>
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M5 12h14" />
          </svg>
        </IconButton>
        <button
          type="button"
          title={t('toolbar.resetZoom')}
          onClick={onResetZoom}
          className="h-8 min-w-11 rounded px-1 text-xs tabular-nums text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          {Math.round(zoom * 100)}%
        </button>
        <IconButton label={t('toolbar.zoomIn')} onClick={onZoomIn}>
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </IconButton>
      </div>

      <IconButton label={t('toolbar.fit')} onClick={onFit}>
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" />
        </svg>
      </IconButton>

      <IconButton label={t('toolbar.reload')} onClick={onReload}>
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6" />
        </svg>
      </IconButton>

      {/* 撤销 / 重做（能力 O） */}
      <div className="flex items-center gap-0.5">
        <IconButton label={t('undo.title')} onClick={onUndo} disabled={!canUndo}>
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 14 4 9l5-5" />
            <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
          </svg>
        </IconButton>
        <IconButton label={t('redo.title')} onClick={onRedo} disabled={!canRedo}>
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m15 14 5-5-5-5" />
            <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
          </svg>
        </IconButton>
      </div>

      {/* 主题切换 */}
      <IconButton label={theme === 'dark' ? t('toolbar.theme.dark') : t('toolbar.theme.light')} onClick={toggleTheme}>
        {theme === 'dark' ? (
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
          </svg>
        )}
      </IconButton>

      {/* 语言切换 */}
      <button
        type="button"
        onClick={toggleLocale}
        title={t('toolbar.locale')}
        className="ml-1 h-8 rounded-md px-2 text-[11px] font-medium text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-700/70 dark:hover:text-slate-100"
      >
        {locale === 'zh-CN' ? 'EN' : '中文'}
      </button>

      {/* 设置（能力 P） */}
      <IconButton label={t('settings.title')} onClick={onOpenSettings}>
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      </IconButton>
    </header>
  )
}
