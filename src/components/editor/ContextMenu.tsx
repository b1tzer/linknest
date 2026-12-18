import { useEffect, useRef, useState } from 'react'
import type { ContextMenuItemSpec, ContextMenuItemId } from '../../features/menus/context-menu'

/**
 * 统一右键菜单组件（能力 L）：
 * 画布节点与侧栏行（含空白区）复用同一组件与回调，菜单项由
 * resolveContextMenuItems 按「节点类型 × 选择范围」动态产出。
 *
 * 交互规范：
 *  - 键盘导航：菜单打开后 ↑/↓ 移动、Enter 执行、Esc 关闭、点击外部关闭；
 *  - 分组与顺序：分隔线分组、危险操作红色、默认项加粗、快捷键右对齐；
 *  - 位置：屏幕坐标 + 视口边缘防溢出。
 */

export interface ContextMenuProps {
  /** 屏幕坐标（pointer 位置）。 */
  x: number
  y: number
  items: ContextMenuItemSpec[]
  onSelect: (id: ContextMenuItemId) => void
  onClose: () => void
}

export function ContextMenu({ x, y, items, onSelect, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [activeIndex, setActiveIndex] = useState(-1)

  const enabledIndexes = items.map((item, index) => ({ item, index })).filter(
    ({ item }) => !item.disabled,
  )

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return
      event.preventDefault()
      if (enabledIndexes.length === 0) return
      const active = enabledIndexes.findIndex(({ index }) => index === activeIndex)
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const delta = event.key === 'ArrowDown' ? 1 : -1
        const next = (active + delta + enabledIndexes.length) % enabledIndexes.length
        setActiveIndex(enabledIndexes[next].index)
        return
      }
      // Enter：执行当前高亮项（无高亮时执行第一项）。
      const target = active >= 0 ? enabledIndexes[active] : enabledIndexes[0]
      onSelect(target.item.id)
      onClose()
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onClose, onSelect, activeIndex, items])

  // 防溢出：靠近视口右/下边缘时向左/上偏移。
  const style: React.CSSProperties = { left: x, top: y }
  if (typeof window !== 'undefined') {
    const estimated = { w: 200, h: items.length * 28 + 16 }
    if (x + estimated.w > window.innerWidth - 8) {
      style.left = undefined
      style.right = 8
    }
    if (y + estimated.h > window.innerHeight - 8) {
      style.top = undefined
      style.bottom = 8
    }
  }

  return (
    <div
      ref={menuRef}
      role="menu"
      style={style}
      className="fixed z-[60] min-w-44 max-w-64 rounded-lg border border-slate-200 bg-white p-1 shadow-lg dark:border-slate-700 dark:bg-slate-800"
    >
      {items.map((item, index) => (
        <div key={item.id}>
          {item.separatorBefore && (
            <div className="mx-2 my-1 border-t border-slate-100 dark:border-slate-700" />
          )}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onSelect(item.id)
              onClose()
            }}
            onMouseEnter={() => setActiveIndex(index)}
            className={`flex w-full items-center justify-between gap-4 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              item.danger
                ? 'text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10'
                : index === activeIndex
                  ? 'bg-slate-100 text-slate-900 dark:bg-slate-700/70 dark:text-slate-100'
                  : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700/70'
            }`}
          >
            <span className={item.bold ? 'font-semibold' : undefined}>{item.label}</span>
            {item.shortcut && (
              <span className="shrink-0 text-[10px] text-slate-400 dark:text-slate-500">
                {item.shortcut}
              </span>
            )}
          </button>
        </div>
      ))}
    </div>
  )
}
