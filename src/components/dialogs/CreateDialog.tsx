import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../../hooks/use-i18n'
import { validateBookmarkUrl } from '../../features/bookmarks/bookmark-service'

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
}

/**
 * 新建书签/文件夹对话框（能力 A）：
 * 新建书签 = 标题 + URL 两个输入框；新建文件夹 = 仅标题。
 * Enter 提交、Esc 取消；标题全空白 / URL 无效时输入框红框提示，不提交。
 */
export function CreateDialog({ input, onCancel, onSubmit }: CreateDialogProps) {
  const t = useI18n()
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const [titleError, setTitleError] = useState(false)
  const [urlError, setUrlError] = useState<'invalid' | 'protocol' | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const titleRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    titleRef.current?.focus()
  }, [])

  const submit = async () => {
    if (submitting) return
    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      setTitleError(true)
      titleRef.current?.focus()
      return
    }
    if (input.kind === 'bookmark') {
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/30 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        // 点击遮罩关闭（仅非提交中）。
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
          {input.kind === 'bookmark' ? t('create.bookmarkTitle') : t('create.folderTitle')}
        </div>
        {input.parentTitle && (
          <div className="mt-1 truncate text-[11px] text-slate-400 dark:text-slate-500">
            {input.parentTitle}
          </div>
        )}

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
            placeholder={input.kind === 'bookmark' ? 'GitHub' : '工作资料'}
            className={`mt-1 h-8 w-full rounded-md border px-2.5 text-xs outline-none focus:border-indigo-400 dark:bg-slate-800 ${
              titleError
                ? 'border-red-400 dark:border-red-500'
                : 'border-slate-200 dark:border-slate-700'
            }`}
          />
          {titleError && (
            <span className="mt-0.5 block text-[10px] text-red-500">{t('create.error.titleEmpty')}</span>
          )}
        </label>

        {input.kind === 'bookmark' && (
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

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="h-8 rounded-md px-3 text-xs font-medium text-slate-500 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            {t('create.cancel')}
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={submitting}
            className="h-8 rounded-md bg-indigo-500 px-3.5 text-xs font-medium text-white hover:bg-indigo-600 disabled:opacity-40"
          >
            {t('create.submit')}
          </button>
        </div>
      </div>
    </div>
  )
}
