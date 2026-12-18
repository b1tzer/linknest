import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '../../hooks/use-i18n'
import { useEditorStore } from '../../stores/editor-store'
import type { MessageKey } from '../../i18n/messages'
import { validateBookmarkUrl } from '../../features/bookmarks/bookmark-service'
import type { DisplayMode } from '../../adapters/node-templates'
import { normalizeTags, MAX_TAG_LENGTH, MAX_TAGS_PER_NODE } from '../../types/bookmarks'

/**
 * 属性面板：标题 / URL 就地编辑（写回浏览器书签）+ 全局显示模式切换
 * （compact 精简不显示 URL / detail 详细显示 URL）。
 *
 * 编辑态规范：单击字段进入编辑，失焦或 Enter 提交、Esc 取消；
 * 失败回显原值（notice 由编排层弹出）。虚拟根保持只读说明卡片。
 */

export interface InspectorProps {
  /** 标题提交（chrome.bookmarks.update）；失败返回 false（面板回显原值）。 */
  onUpdateTitle: (id: string, title: string) => Promise<boolean>
  /** URL 提交；失败返回 false。 */
  onUpdateUrl: (id: string, url: string) => Promise<boolean>
  /** 当前全局显示模式（settings.defaultNodeVariant）。 */
  displayMode: DisplayMode
  /** 切换全局显示模式（settings 持久化 + 画布重建，EditorPage 编排）。 */
  onSetDisplayMode: (mode: DisplayMode) => void
  /** 选中节点标签（能力 K / N：metadata 标签，EditorPage 读取）。 */
  tags: string[]
  /** 全部已有标签（自动补全候选）。 */
  allTags: string[]
  /** 标签提交（归一化由编排层执行；空数组 = 清除）。 */
  onUpdateTags: (id: string, tags: string[]) => void
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="py-1.5">
      <div className="text-[10px] font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">
        {label}
      </div>
      <div className="mt-0.5 text-xs text-slate-700 dark:text-slate-200">{children}</div>
    </div>
  )
}

/** 单击进入编辑的文本字段（失焦/Enter 提交、Esc 取消；失败回显原值）。 */
function EditableText({
  initial,
  placeholder,
  validate,
  onSubmit,
}: {
  initial: string
  placeholder?: string
  /** 本地校验：返回错误文案 key，合法返回 null。 */
  validate?: (value: string) => MessageKey | null
  onSubmit: (value: string) => Promise<boolean>
}) {
  const t = useI18n()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(initial)
  const [error, setError] = useState<MessageKey | null>(null)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (editing) inputRef.current?.focus()
  }, [editing])

  if (!editing) {
    return (
      <button
        type="button"
        title={`${t('inspector.field.title')} · ${initial}`}
        onClick={() => {
          setValue(initial)
          setError(null)
          setEditing(true)
        }}
        className="w-full cursor-text break-all rounded-md px-1 py-0.5 text-left hover:bg-slate-100 dark:hover:bg-slate-700/60"
      >
        {initial || <span className="text-slate-400 dark:text-slate-500">{placeholder}</span>}
      </button>
    )
  }

  const finish = (commit: boolean) => {
    if (!commit) {
      setEditing(false)
      setError(null)
      return
    }
    const next = value.trim()
    if (next === initial || next === '') {
      setEditing(false)
      setError(null)
      return
    }
    const invalid = validate?.(next) ?? null
    if (invalid) {
      setError(invalid)
      return
    }
    setBusy(true)
    void onSubmit(next).then((ok) => {
      setBusy(false)
      if (ok) {
        setValue(next)
        setError(null)
        setEditing(false)
      } else {
        // 提交失败：回显原值（notice 由编排层弹出）。
        setValue(initial)
        setError(null)
        setEditing(false)
      }
    })
  }

  return (
    <div>
      <div className="flex items-center gap-1">
        <input
          ref={inputRef}
          value={value}
          disabled={busy}
          placeholder={placeholder}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => finish(true)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') {
              e.preventDefault()
              finish(true)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              finish(false)
            }
          }}
          className="min-w-0 flex-1 rounded-md border border-indigo-300 bg-white px-1.5 py-0.5 text-xs outline-none dark:border-indigo-700 dark:bg-slate-900"
        />
      </div>
      {error && <p className="mt-0.5 text-[10px] text-red-500">{t(error)}</p>}
    </div>
  )
}

/** URL 校验错误映射（复用能力 A 文案）。 */
function validateUrl(value: string): MessageKey | null {
  const result = validateBookmarkUrl(value)
  if (result === 'invalid') return 'create.error.urlInvalid'
  if (result === 'protocol') return 'create.error.urlProtocol'
  return null
}

/** 标签编辑：chips 展示 + 输入添加（datalist 自动补全已有标签）。 */
function TagsField({
  tags,
  allTags,
  onChange,
}: {
  tags: string[]
  allTags: string[]
  onChange: (tags: string[]) => void
}) {
  const t = useI18n()
  const [draft, setDraft] = useState('')

  const commitDraft = () => {
    const next = normalizeTags([...tags, draft])
    setDraft('')
    if (next.length !== tags.length || next.some((tag, i) => tag !== tags[i])) {
      onChange(next)
    }
  }

  const removeTag = (tag: string) => {
    onChange(tags.filter((item) => item !== tag))
  }

  const suggestions = allTags.filter(
    (tag) => !tags.includes(tag) && tag.toLowerCase().startsWith(draft.trim().toLowerCase()),
  )

  return (
    <div>
      <div className="flex flex-wrap gap-1">
        {tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 rounded-full bg-slate-200/80 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-700/80 dark:text-slate-300"
          >
            #{tag}
            <button
              type="button"
              aria-label={`${t('menu.delete')} ${tag}`}
              onClick={() => removeTag(tag)}
              className="text-slate-400 hover:text-red-500"
            >
              ×
            </button>
          </span>
        ))}
        {tags.length === 0 && (
          <span className="text-[11px] text-slate-400 dark:text-slate-500">
            {t('inspector.tags.empty')}
          </span>
        )}
      </div>
      <input
        value={draft}
        list="ln-tag-suggestions"
        maxLength={MAX_TAG_LENGTH}
        placeholder={tags.length >= MAX_TAGS_PER_NODE ? undefined : t('inspector.tags.placeholder')}
        disabled={tags.length >= MAX_TAGS_PER_NODE}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitDraft}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') {
            e.preventDefault()
            commitDraft()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            setDraft('')
          }
        }}
        className="mt-1 w-full rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-xs outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-900 dark:focus:border-indigo-600"
      />
      <datalist id="ln-tag-suggestions">
        {suggestions.map((tag) => (
          <option key={tag} value={tag} />
        ))}
      </datalist>
    </div>
  )
}

/** 全局显示模式：精简（不显示 URL）/ 详细（显示 URL）。 */
function DisplayModeField({
  mode,
  onChange,
}: {
  mode: DisplayMode
  onChange: (mode: DisplayMode) => void
}) {
  const t = useI18n()
  const button = (value: DisplayMode, label: string) => (
    <button
      type="button"
      onClick={() => onChange(value)}
      className={`rounded-md border px-2 py-1 text-[11px] ${
        mode === value
          ? 'border-indigo-400 bg-indigo-50 text-indigo-700 dark:border-indigo-500 dark:bg-indigo-500/20 dark:text-indigo-200'
          : 'border-slate-200 text-slate-500 hover:border-slate-300 dark:border-slate-700 dark:text-slate-400'
      }`}
    >
      {label}
    </button>
  )
  return (
    <div className="flex flex-wrap gap-1">
      {button('detail', t('inspector.mode.detail'))}
      {button('compact', t('inspector.mode.compact'))}
    </div>
  )
}

export function Inspector({
  onUpdateTitle,
  onUpdateUrl,
  displayMode,
  onSetDisplayMode,
  tags,
  allTags,
  onUpdateTags,
}: InspectorProps) {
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

      {/* key=选中 id：切换节点时重置所有本地编辑态（失焦已先提交，不丢输入）。 */}
      <div key={selected.id} className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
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

        {/* 标题：书签/文件夹可编辑（虚拟根不可编辑） */}
        {isRoot ? (
          <Field label={t('inspector.field.title')}>{selected.title}</Field>
        ) : (
          <Field label={t('inspector.field.title')}>
            <EditableText
              initial={selected.title}
              onSubmit={(value) => onUpdateTitle(selected.id, value)}
            />
          </Field>
        )}

        {/* URL：仅书签 */}
        {!isFolder && !isRoot && (
          <Field label={t('inspector.field.url')}>
            {selected.url ? (
              <EditableText
                initial={selected.url}
                validate={validateUrl}
                onSubmit={(value) => onUpdateUrl(selected.id, value)}
              />
            ) : (
              <span className="text-slate-400 dark:text-slate-500">—</span>
            )}
          </Field>
        )}

        {(isFolder || isRoot) && (
          <>
            <Field label={t('inspector.field.children')}>{selected.childCount}</Field>
            <Field label={t('inspector.field.bookmarks')}>{selected.bookmarkCount}</Field>
          </>
        )}

        {/* 标签（能力 K / N：书签与文件夹均可打标签；虚拟根不可）。 */}
        {!isRoot && (
          <Field label={t('inspector.field.tags')}>
            <TagsField tags={tags} allTags={allTags} onChange={(next) => onUpdateTags(selected.id, next)} />
          </Field>
        )}

        {!isRoot && (
          <Field label={t('inspector.field.id')}>
            <code className="text-[10px] text-slate-400 dark:text-slate-500">{selected.id}</code>
          </Field>
        )}

        {/* 全局显示模式（所有节点生效，settings 持久化）。 */}
        <Field label={t('inspector.field.mode')}>
          <DisplayModeField mode={displayMode} onChange={onSetDisplayMode} />
        </Field>

        {isRoot && (
          <div className="mt-2 rounded-md border border-dashed border-violet-200 bg-violet-50/60 px-2.5 py-2 text-[11px] leading-relaxed text-violet-500 dark:border-violet-800 dark:bg-violet-900/20 dark:text-violet-300">
            {t('inspector.rootHint')}
          </div>
        )}
      </div>
    </aside>
  )
}
