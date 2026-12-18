import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../../hooks/use-i18n'

export type ConfirmDialogTone = 'normal' | 'danger'

export interface ConfirmDialogProps {
  /** 已渲染好的确认文案（调用方按分级规则生成）。 */
  message: string
  tone?: ConfirmDialogTone
  /** 危险操作（根目录/多选删除）→ 红色按钮。 */
  danger?: boolean
  /** 是否展示「不再询问」勾选（仅单个书签删除生效）。 */
  showNeverAsk?: boolean
  defaultNeverAsk?: boolean
  onNeverAskChange?: (checked: boolean) => void
  onCancel: () => void
  onConfirm: () => void
  /** 提交中禁用按钮。 */
  busy?: boolean
}

/**
 * 删除分级确认对话框（能力 B）：
 * 单个书签（可勾选「不再询问」）/ 文件夹（子树统计）/ 根目录与多选（红色强确认）。
 */
export function ConfirmDialog({
  message,
  tone = 'normal',
  danger = false,
  showNeverAsk = false,
  defaultNeverAsk = false,
  onNeverAskChange,
  onCancel,
  onConfirm,
  busy = false,
}: ConfirmDialogProps) {
  const t = useI18n()
  const [neverAsk, setNeverAsk] = useState(defaultNeverAsk)
  const confirmRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    confirmRef.current?.focus()
  }, [])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/30 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel()
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !busy) {
            event.preventDefault()
            onCancel()
          }
        }}
        className="w-96 max-w-[90vw] rounded-xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">{message}</div>

        {showNeverAsk && (
          <label className="mt-3 flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <input
              type="checkbox"
              checked={neverAsk}
              onChange={(event) => {
                setNeverAsk(event.target.checked)
                onNeverAskChange?.(event.target.checked)
              }}
              className="h-3.5 w-3.5 accent-indigo-500"
            />
            {t('delete.neverAsk')}
          </label>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="h-8 rounded-md px-3 text-xs font-medium text-slate-500 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            {t('delete.cancel')}
          </button>
          <button
            ref={confirmRef}
            type="button"
            data-testid="confirm-dialog-submit"
            onClick={onConfirm}
            disabled={busy}
            className={`h-8 rounded-md px-3.5 text-xs font-medium text-white disabled:opacity-40 ${
              danger
                ? 'bg-red-500 hover:bg-red-600'
                : tone === 'danger'
                  ? 'bg-red-500 hover:bg-red-600'
                  : 'bg-indigo-500 hover:bg-indigo-600'
            }`}
          >
            {t('delete.submit')}
          </button>
        </div>
      </div>
    </div>
  )
}
