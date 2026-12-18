import { useCallback } from 'react'
import { messages, type MessageKey } from '../i18n/messages'
import { useEditorStore } from '../stores/editor-store'

export type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

/** 文案翻译 hook：t('key', { name }) 返回当前语言文案（{name} 占位替换）。 */
export function useI18n(): Translate {
  const locale = useEditorStore((s) => s.locale)
  return useCallback(
    (key: MessageKey, params?: Record<string, string | number>) => {
      let text: string = messages[locale][key]
      if (params) {
        for (const [name, value] of Object.entries(params)) {
          text = text.replaceAll(`{${name}}`, String(value))
        }
      }
      return text
    },
    [locale],
  )
}
