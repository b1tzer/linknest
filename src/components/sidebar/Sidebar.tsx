import { useI18n } from '../../hooks/use-i18n'
import type { OutlineItem } from '../../stores/editor-store'
import { useEditorStore } from '../../stores/editor-store'

export interface SidebarProps {
  onFocusNode: (bookmarkId: string) => void
  /** 新建书签（落点由当前高亮决定：文件夹 → 子、书签 → 同级、无 → 顶层）。 */
  onCreateBookmark: () => void
  /** 新建文件夹（高亮为文件夹时只能创建子文件夹，否则按高亮/顶层）。 */
  onCreateFolder: () => void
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

export function Sidebar({ onFocusNode, onCreateBookmark, onCreateFolder }: SidebarProps) {
  const t = useI18n()
  const outline = useEditorStore((s) => s.outline)

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r border-slate-200 bg-white/60 dark:border-slate-800 dark:bg-slate-900/60">
      <div className="flex items-center gap-1 border-b border-slate-200 py-1.5 pl-3 pr-1.5 dark:border-slate-800">
        <div className="flex-1 text-xs font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
          {t('sidebar.title')}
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
