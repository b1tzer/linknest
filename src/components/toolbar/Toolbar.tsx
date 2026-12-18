import type { ReactNode } from 'react'
import { useI18n } from '../../hooks/use-i18n'
import { useEditorStore } from '../../stores/editor-store'

export interface ToolbarProps {
  onZoomIn: () => void
  onZoomOut: () => void
  onResetZoom: () => void
  onFit: () => void
  onReload: () => void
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

export function Toolbar({ onZoomIn, onZoomOut, onResetZoom, onFit, onReload }: ToolbarProps) {
  const t = useI18n()
  const zoom = useEditorStore((s) => s.zoom)
  const theme = useEditorStore((s) => s.theme)
  const setTheme = useEditorStore((s) => s.setTheme)
  const locale = useEditorStore((s) => s.locale)
  const setLocale = useEditorStore((s) => s.setLocale)
  const environment = useEditorStore((s) => s.environment)

  const toggleTheme = () => setTheme(theme === 'dark' ? 'light' : 'dark')
  const toggleLocale = () => setLocale(locale === 'zh-CN' ? 'en' : 'zh-CN')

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

      {/* 搜索入口（阶段五实现，先占位） */}
      <div className="mx-2 hidden min-w-40 flex-1 md:block">
        <input
          type="search"
          disabled
          placeholder={t('toolbar.searchPlaceholder')}
          className="h-8 w-full max-w-72 rounded-md border border-slate-200 bg-slate-50 px-3 text-xs text-slate-400 outline-none dark:border-slate-700 dark:bg-slate-800"
        />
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
    </header>
  )
}
