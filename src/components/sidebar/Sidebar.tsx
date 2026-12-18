import { useI18n } from '../../hooks/use-i18n'
import type { OutlineItem } from '../../stores/editor-store'
import { useEditorStore } from '../../stores/editor-store'

export interface SidebarProps {
  onFocusNode: (bookmarkId: string) => void
}

function OutlineRow({
  item,
  depth,
  onFocusNode,
}: {
  item: OutlineItem
  depth: number
  onFocusNode: (id: string) => void
}) {
  const t = useI18n()
  const selectedNodeId = useEditorStore((s) => s.selectedNode?.id)
  const isSelected = selectedNodeId === item.id
  const isFolder = item.kind === 'folder'

  return (
    <>
      <button
        type="button"
        onClick={() => onFocusNode(item.id)}
        title={`${t('sidebar.focus')}: ${item.title}`}
        style={{ paddingLeft: `${depth * 14 + 8}px` }}
        className={`flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-xs transition-colors hover:bg-slate-200/60 dark:hover:bg-slate-700/60 ${
          isSelected
            ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200'
            : 'text-slate-600 dark:text-slate-300'
        }`}
      >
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
        {isFolder && item.childCount > 0 && (
          <span className="ml-auto shrink-0 text-[10px] text-slate-400 dark:text-slate-500">
            {item.childCount}
          </span>
        )}
      </button>
      {isFolder && item.children?.map((child) => (
        <OutlineRow key={child.id} item={child} depth={depth + 1} onFocusNode={onFocusNode} />
      ))}
    </>
  )
}

export function Sidebar({ onFocusNode }: SidebarProps) {
  const t = useI18n()
  const outline = useEditorStore((s) => s.outline)

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r border-slate-200 bg-white/60 dark:border-slate-800 dark:bg-slate-900/60">
      <div className="border-b border-slate-200 px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-400 dark:border-slate-800 dark:text-slate-500">
        {t('sidebar.title')}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
        {outline.length === 0 ? (
          <p className="px-2 py-3 text-xs text-slate-400 dark:text-slate-500">{t('sidebar.empty')}</p>
        ) : (
          outline.map((item) => (
            <OutlineRow key={item.id} item={item} depth={0} onFocusNode={onFocusNode} />
          ))
        )}
      </div>
    </aside>
  )
}
