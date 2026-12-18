/**
 * 侧栏多选键位状态机（能力 M，纯函数可单测）。
 *
 * 文件管理器共识：
 *  - Ctrl/Cmd+单击 → 切换选中（toggle）；
 *  - Shift+单击 → 同级范围选择（从主选中锚点到当前项）；
 *  - 普通单击 → 回到单选；
 *  - Esc → 清除多选。
 *
 * 主选中（selectedNode）恒为集合内最后交互项；Shift 范围的锚点
 * 即上次交互项（anchorId）。
 */

export type SelectionModifier = 'single' | 'toggle' | 'range'

/** 由鼠标/键盘事件解析选择修饰键。 */
export function resolveClickModifier(event: {
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}): SelectionModifier {
  if (event.shiftKey) return 'range'
  if (event.ctrlKey || event.metaKey) return 'toggle'
  return 'single'
}

export interface SidebarSelectionState {
  /** 多选集合（驱动侧栏行高亮与批量操作）。 */
  selectionIds: string[]
  /** 主选中锚点（上次交互项，Shift 范围起点）。 */
  anchorId?: string
}

/**
 * 单击状态机：按修饰键更新多选集合与锚点。
 * @param siblings 点击项的同级 id 序列（Shift 范围选择的范围边界）。
 * @returns 新的集合与锚点（主选中恒为 clickedId，由调用方设置）。
 */
export function applySidebarClick(
  state: SidebarSelectionState,
  modifier: SelectionModifier,
  clickedId: string,
  siblings: string[],
): SidebarSelectionState {
  if (modifier === 'single') {
    return { selectionIds: [clickedId], anchorId: clickedId }
  }

  if (modifier === 'toggle') {
    if (state.selectionIds.includes(clickedId)) {
      return {
        selectionIds: state.selectionIds.filter((id) => id !== clickedId),
        anchorId: clickedId,
      }
    }
    return { selectionIds: [...state.selectionIds, clickedId], anchorId: clickedId }
  }

  // range：锚点不存在或不在同级范围 → 降级为追加选中。
  const anchorIdx = state.anchorId ? siblings.indexOf(state.anchorId) : -1
  const clickedIdx = siblings.indexOf(clickedId)
  if (anchorIdx < 0 || clickedIdx < 0) {
    return {
      selectionIds: [...new Set([...state.selectionIds, clickedId])],
      anchorId: clickedId,
    }
  }
  const [from, to] = anchorIdx <= clickedIdx ? [anchorIdx, clickedIdx] : [clickedIdx, anchorIdx]
  const range = siblings.slice(from, to + 1)
  const merged = new Set([...state.selectionIds, ...range])
  // 跨层级既有成员保持原顺序在前；同级成员按 siblings 顺序输出
  // （文件管理器范围选择语义）。
  const inSiblings = siblings.filter((id) => merged.has(id))
  const others = state.selectionIds.filter((id) => !siblings.includes(id))
  return {
    selectionIds: [...others, ...inSiblings],
    anchorId: clickedId,
  }
}

/** 从集合移除已删除的 id（removed delta 清理，与幽灵展开清理同机制）。 */
export function filterSelectionDeleted(selectionIds: string[], removedIds: Set<string>): string[] {
  const next = selectionIds.filter((id) => !removedIds.has(id))
  return next.length === selectionIds.length ? selectionIds : next
}
