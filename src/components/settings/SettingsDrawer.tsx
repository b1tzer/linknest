import type { ReactNode } from 'react'
import { useI18n } from '../../hooks/use-i18n'
import type { AppSettings } from '../../types/bookmarks'

/**
 * 设置面板（能力 P）：右侧滑出 drawer，外观 / 行为两组，即改即存。
 * Esc / 点击遮罩关闭；受控（settings 来自 EditorPage，跨页 onChanged 同步）。
 */

export interface SettingsDrawerProps {
  open: boolean
  settings: AppSettings
  onChange: (patch: Partial<AppSettings>) => void
  onReset: () => void
  onClose: () => void
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="py-3">
      <div className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
        {label}
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="min-w-0 flex-1 truncate text-xs text-slate-600 dark:text-slate-300">
        {label}
      </span>
      {children}
    </div>
  )
}

function Segmented<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string }>
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div className="flex gap-1 rounded-md border border-slate-200 p-0.5 dark:border-slate-700">
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          onClick={() => onChange(option.value)}
          className={`rounded px-2 py-0.5 text-[11px] transition-colors ${
            value === option.value
              ? 'bg-indigo-500 text-white'
              : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
        checked ? 'bg-indigo-500' : 'bg-slate-300 dark:bg-slate-600'
      }`}
    >
      <span
        className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-4' : 'translate-x-0'
        }`}
      />
    </button>
  )
}

export function SettingsDrawer({ open, settings, onChange, onReset, onClose }: SettingsDrawerProps) {
  const t = useI18n()
  if (!open) return null

  return (
    <div className="fixed inset-0 z-50">
      {/* 遮罩：点击关闭 */}
      <div className="absolute inset-0 bg-black/20" onClick={onClose} aria-hidden="true" />
      <aside className="absolute inset-y-0 right-0 flex w-72 flex-col border-l border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">
            {t('settings.title')}
          </div>
          <button
            type="button"
            aria-label={t('settings.close')}
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4">
          <Group label={t('settings.group.appearance')}>
            <Row label={t('settings.theme')}>
              <Segmented
                value={settings.theme}
                onChange={(theme) => onChange({ theme })}
                options={[
                  { value: 'light', label: t('settings.theme.light') },
                  { value: 'dark', label: t('settings.theme.dark') },
                  { value: 'system', label: t('settings.theme.system') },
                ]}
              />
            </Row>
            <Row label={t('settings.locale')}>
              <Segmented
                value={settings.locale}
                onChange={(locale) => onChange({ locale })}
                options={[
                  { value: 'zh-CN', label: '中文' },
                  { value: 'en', label: 'EN' },
                ]}
              />
            </Row>
            <Row label={t('settings.displayMode')}>
              <Segmented
                value={settings.defaultNodeVariant}
                onChange={(defaultNodeVariant) => onChange({ defaultNodeVariant })}
                options={[
                  { value: 'detail', label: t('inspector.mode.detail') },
                  { value: 'compact', label: t('inspector.mode.compact') },
                ]}
              />
            </Row>
            <Row label={t('settings.showFavicon')}>
              <Toggle checked={settings.showFavicon} onChange={(showFavicon) => onChange({ showFavicon })} />
            </Row>
          </Group>

          <Group label={t('settings.group.behavior')}>
            <Row label={t('settings.expandDepth')}>
              <Segmented
                value={settings.defaultExpandDepth}
                onChange={(defaultExpandDepth) => onChange({ defaultExpandDepth })}
                options={[
                  { value: 0, label: '0' },
                  { value: 1, label: '1' },
                  { value: 2, label: '2' },
                  { value: 3, label: '3' },
                ]}
              />
            </Row>
            <Row label={t('settings.confirmDelete')}>
              <Toggle
                checked={settings.confirmDeleteBookmark}
                onChange={(confirmDeleteBookmark) => onChange({ confirmDeleteBookmark })}
              />
            </Row>
          </Group>

          <div className="border-t border-slate-200 py-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onReset}
              className="w-full rounded-md border border-slate-200 px-3 py-1.5 text-xs text-slate-500 transition-colors hover:border-red-300 hover:text-red-500 dark:border-slate-700 dark:text-slate-400 dark:hover:border-red-700 dark:hover:text-red-400"
            >
              {t('settings.reset')}
            </button>
          </div>
        </div>
      </aside>
    </div>
  )
}
