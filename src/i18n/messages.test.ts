import { describe, expect, it } from 'vitest'
import { messages } from './messages'

describe('i18n 文案（zh-CN / en）', () => {
  it('两种语言的 key 完全对齐', () => {
    const zhKeys = Object.keys(messages['zh-CN']).sort()
    const enKeys = Object.keys(messages.en).sort()
    expect(zhKeys).toEqual(enKeys)
    expect(zhKeys.length).toBeGreaterThan(20)
  })

  it('所有文案非空', () => {
    for (const locale of ['zh-CN', 'en'] as const) {
      for (const [key, value] of Object.entries(messages[locale])) {
        expect(value.trim().length, `${locale}:${key}`).toBeGreaterThan(0)
      }
    }
  })
})
