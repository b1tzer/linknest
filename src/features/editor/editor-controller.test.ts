import { describe, expect, it } from 'vitest'
import { normalizeRenameInput, resolveInlineCreatePosition } from './editor-controller'
import type { SelectionTarget } from './editor-controller'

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

describe('resolveInlineCreatePosition（能力 F 键位决策表）', () => {
  const folder: SelectionTarget = { bookmarkId: 'f', kind: 'folder' }
  const bookmark: SelectionTarget = { bookmarkId: 'b', kind: 'bookmark' }
  const virtualRoot: SelectionTarget = { virtualRoot: true }

  it('Tab：文件夹 → 子文件夹；书签 → 同级；虚拟根 → 顶层；无选中 → null（不拦截）', () => {
    expect(resolveInlineCreatePosition(folder, 'tab')).toBe('child')
    expect(resolveInlineCreatePosition(bookmark, 'tab')).toBe('sibling')
    expect(resolveInlineCreatePosition(virtualRoot, 'tab')).toBe('top')
    expect(resolveInlineCreatePosition(undefined, 'tab')).toBeNull()
  })

  it('Shift+Enter：任意节点 → 同级；虚拟根/无选中 → 顶层', () => {
    expect(resolveInlineCreatePosition(folder, 'shift-enter')).toBe('sibling')
    expect(resolveInlineCreatePosition(bookmark, 'shift-enter')).toBe('sibling')
    expect(resolveInlineCreatePosition(virtualRoot, 'shift-enter')).toBe('top')
    expect(resolveInlineCreatePosition(undefined, 'shift-enter')).toBe('top')
  })

  it('双击空白：恒为顶层（与选中无关）', () => {
    expect(resolveInlineCreatePosition(undefined, 'blank')).toBe('top')
    expect(resolveInlineCreatePosition(folder, 'blank')).toBe('top')
    expect(resolveInlineCreatePosition(bookmark, 'blank')).toBe('top')
  })
})
