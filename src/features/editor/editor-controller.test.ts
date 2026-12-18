import { describe, expect, it } from 'vitest'
import { normalizeRenameInput } from './editor-controller'

describe('normalizeRenameInput（重命名提交校验）', () => {
  it('正常输入：trim 后返回新标题', () => {
    expect(normalizeRenameInput('旧名', '  新名  ')).toBe('新名')
  })

  it('空输入 / 纯空白：拒绝提交', () => {
    expect(normalizeRenameInput('旧名', '')).toBeNull()
    expect(normalizeRenameInput('旧名', '   ')).toBeNull()
  })

  it('未变化：拒绝提交（不触发浏览器同步）', () => {
    expect(normalizeRenameInput('旧名', '旧名')).toBeNull()
    expect(normalizeRenameInput('旧名', ' 旧名 ')).toBeNull()
  })
})
