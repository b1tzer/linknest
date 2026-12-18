import type { ReactNode } from 'react'
import { useI18n } from '../../hooks/use-i18n'
import { useEditorStore } from '../../stores/editor-store'

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="py-1.5">
      <div className="text-[10px] font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">
        {label}
      </div>
      <div className="mt-0.5 break-all text-xs text-slate-700 dark:text-slate-200">{children}</div>
    </div>
  )
}

export function Inspector() {
  const t = useI18n()
  const selected = useEditorStore((s) => s.selectedNode)

  if (!selected) {
    return (
      <aside className="flex h-full w-72 shrink-0 flex-col border-l border-slate-200 bg-white/60 dark:border-slate-800 dark:bg-slate-900/60">
        <div className="border-b border-slate-200 px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-400 dark:border-slate-800 dark:text-slate-500">
          {t('inspector.title')}
        </div>
        <p className="px-3 py-4 text-xs leading-relaxed text-slate-400 dark:text-slate-500">
          {t('inspector.empty')}
        </p>
      </aside>
    )
  }

  const isFolder = selected.kind === 'folder'
  const isRoot = selected.kind === 'virtual-root'

  return (
    <aside className="flex h-full w-72 shrink-0 flex-col border-l border-slate-200 bg-white/60 dark:border-slate-800 dark:bg-slate-900/60">
      <div className="border-b border-slate-200 px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-400 dark:border-slate-800 dark:text-slate-500">
        {t('inspector.title')}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {/* 类型徽标 */}
        <div className="flex items-center gap-2 pb-1.5">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
              isRoot
                ? 'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300'
                : isFolder
                  ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                  : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
            }`}
          >
            {isRoot ? (
              <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="4" rx="1" />
                <rect x="3" y="10" width="8" height="4" rx="1" />
                <rect x="13" y="10" width="8" height="4" rx="1" />
              </svg>
            ) : isFolder ? (
              <svg viewBox="0 0 24 24" className="h-3 w-3" fill="currentColor" aria-hidden="true">
                <path d="M3.5 5.5A2.5 2.5 0 0 1 6 3h4.2a2 2 0 0 1 1.6.8l1.1 1.4H18A2.5 2.5 0 0 1 20.5 7.7v9.3a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 17V5.5Z" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" />
              </svg>
            )}
            {isRoot
              ? t('inspector.type.root')
              : isFolder
                ? t('inspector.type.folder')
                : t('inspector.type.bookmark')}
          </span>
        </div>

        <Field label={t('inspector.field.title')}>{selected.title}</Field>

        {!isFolder && !isRoot && selected.url && (
          <Field label={t('inspector.field.url')}>
            <a
              href={selected.url}
              target="_blank"
              rel="noreferrer"
              className="text-indigo-600 underline decoration-indigo-300 hover:text-indigo-500 dark:text-indigo-400"
            >
              {selected.url}
              <svg viewBox="0 0 24 24" className="ml-1 inline h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M7 17 17 7M9 7h8v8" />
              </svg>
            </a>
          </Field>
        )}

        {(isFolder || isRoot) && (
          <>
            <Field label={t('inspector.field.children')}>{selected.childCount}</Field>
            <Field label={t('inspector.field.bookmarks')}>{selected.bookmarkCount}</Field>
          </>
        )}

        {!isRoot && (
          <Field label={t('inspector.field.id')}>
            <code className="text-[10px] text-slate-400 dark:text-slate-500">{selected.id}</code>
          </Field>
        )}

        {isRoot ? (
          <div className="mt-2 rounded-md border border-dashed border-violet-200 bg-violet-50/60 px-2.5 py-2 text-[11px] leading-relaxed text-violet-500 dark:border-violet-800 dark:bg-violet-900/20 dark:text-violet-300">
            {t('inspector.rootHint')}
          </div>
        ) : (
          <div className="mt-2 rounded-md border border-dashed border-slate-200 bg-slate-50/60 px-2.5 py-2 text-[11px] leading-relaxed text-slate-400 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-500">
            {t('inspector.readonly')}
          </div>
        )}
      </div>
    </aside>
  )
}
