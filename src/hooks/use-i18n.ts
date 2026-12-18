import { useCallback } from 'react'
import { messages, type MessageKey } from '../i18n/messages'
import { useEditorStore } from '../stores/editor-store'

/** 文案翻译 hook：t('key') 返回当前语言文案。 */
export function useI18n(): (key: MessageKey) => string {
  const locale = useEditorStore((s) => s.locale)
  return useCallback((key: MessageKey) => messages[locale][key], [locale])
}
