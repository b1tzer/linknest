import { describe, expect, it } from 'vitest'
import {
  applySidebarClick,
  filterSelectionDeleted,
  resolveClickModifier,
} from './sidebar-selection'

describe('resolveClickModifier（能力 M 键位解析）', () => {
  it('Shift → range；Ctrl/Cmd → toggle；其余 → single', () => {
    expect(resolveClickModifier({ shiftKey: true, ctrlKey: false, metaKey: false })).toBe('range')
    expect(resolveClickModifier({ shiftKey: false, ctrlKey: true, metaKey: false })).toBe('toggle')
    expect(resolveClickModifier({ shiftKey: false, ctrlKey: false, metaKey: true })).toBe('toggle')
    expect(resolveClickModifier({ shiftKey: false, ctrlKey: false, metaKey: false })).toBe('single')
  })
})

describe('applySidebarClick（Ctrl/Shift/单击状态机）', () => {
  const siblings = ['a', 'b', 'c', 'd', 'e']

  it('普通单击 → 单选（集合仅该项，锚点更新）', () => {
    expect(applySidebarClick({ selectionIds: ['a', 'b'], anchorId: 'b' }, 'single', 'c', siblings)).toEqual({
      selectionIds: ['c'],
      anchorId: 'c',
    })
  })

  it('Ctrl+单击 → 切换选中（已选移除 / 未选追加）', () => {
    expect(applySidebarClick({ selectionIds: ['a', 'b'], anchorId: 'b' }, 'toggle', 'a', siblings)).toEqual({
      selectionIds: ['b'],
      anchorId: 'a',
    })
    expect(applySidebarClick({ selectionIds: ['a'], anchorId: 'a' }, 'toggle', 'c', siblings)).toEqual({
      selectionIds: ['a', 'c'],
      anchorId: 'c',
    })
  })

  it('Shift+单击 → 从锚点到当前项的同级范围（集合合并去重）', () => {
    expect(applySidebarClick({ selectionIds: ['c'], anchorId: 'c' }, 'range', 'e', siblings)).toEqual({
      selectionIds: ['c', 'd', 'e'],
      anchorId: 'e',
    })
    // 反向范围。
    expect(applySidebarClick({ selectionIds: ['e'], anchorId: 'e' }, 'range', 'a', siblings)).toEqual({
      selectionIds: ['a', 'b', 'c', 'd', 'e'],
      anchorId: 'a',
    })
    // 范围与既有集合合并去重。
    expect(applySidebarClick({ selectionIds: ['x'], anchorId: 'b' }, 'range', 'd', siblings)).toEqual({
      selectionIds: ['x', 'b', 'c', 'd'],
      anchorId: 'd',
    })
  })

  it('Shift 无锚点 / 锚点不在同级 → 降级为追加选中', () => {
    expect(applySidebarClick({ selectionIds: ['x'], anchorId: undefined }, 'range', 'b', siblings)).toEqual({
      selectionIds: ['x', 'b'],
      anchorId: 'b',
    })
    expect(applySidebarClick({ selectionIds: ['x'], anchorId: 'z' }, 'range', 'b', siblings)).toEqual({
      selectionIds: ['x', 'b'],
      anchorId: 'b',
    })
  })
})

describe('filterSelectionDeleted（removed delta 清理多选集合）', () => {
  it('过滤已删除 id；无交集返回原引用', () => {
    const ids = ['a', 'b']
    expect(filterSelectionDeleted(ids, new Set(['a']))).toEqual(['b'])
    expect(filterSelectionDeleted(ids, new Set(['x']))).toBe(ids)
  })
})
