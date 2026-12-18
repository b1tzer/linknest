import { useEffect, useRef } from 'react'
import { useI18n } from '../../hooks/use-i18n'

export interface ContextMenuTarget {
  /** 屏幕坐标（pointer 位置）。 */
  x: number
  y: number
  /** 命中节点类型。 */
  kind: 'folder' | 'bookmark' | 'virtual-root'
  bookmarkId?: string
  title: string
  /** 是否为根目录文件夹（parentId 缺失；菜单项与普通文件夹相同）。 */
  isRoot: boolean
}

/** 新建文件夹的落点语义（右键菜单按节点 kind 出对应项）。 */
export type NewFolderPosition = 'child' | 'sibling' | 'top'

export interface NodeContextMenuProps {
  target: ContextMenuTarget
  /** 新建书签：文件夹 → 子书签；书签 → 同级后方；虚拟根 → 顶层。 */
  onNewBookmark: () => void
  /** 新建文件夹：position 指定落点（child = 子文件夹 / sibling = 同级 / top = 顶层）。 */
  onNewFolder: (position: NewFolderPosition) => void
  onRename: () => void
  onDelete: () => void
  onClose: () => void
}

function MenuItem({
  label,
  onSelect,
  danger = false,
}: {
  label: string
  onSelect: () => void
  danger?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
        danger
          ? 'text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10'
          : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700/70'
      }`}
    >
      {label}
    </button>
  )
}

/**
 * 自建右键菜单（能力 A/B 入口）：
 * ME 内置菜单是节点编辑用途（增删子节点），与「浏览器书签只读 → 写操作
 * 走服务层」模型冲突，因此自建菜单，按节点 kind 动态出项（落点语义不写入
 * 文案，由菜单项区分）：
 *  - 文件夹 → 新建书签（子）、新建子文件夹、新建同级文件夹 + 重命名 + 删除；
 *  - 书签 → 新建书签（同级后方）、新建文件夹（同级后方）+ 重命名 + 删除；
 *  - 虚拟根 → 新建书签（顶层）、新建文件夹（顶层）。
 */
export function NodeContextMenu({
  target,
  onNewBookmark,
  onNewFolder,
  onRename,
  onDelete,
  onClose,
}: NodeContextMenuProps) {
  const t = useI18n()
  const menuRef = useRef<HTMLDivElement | null>(null)

  const isFolder = target.kind === 'folder'
  const isVirtualRoot = target.kind === 'virtual-root'

  useEffect(() => {
    // 菜单打开期间：点击任意处 / Esc / 画布滚动 → 关闭。
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [onClose])

  // 防溢出：靠近视口右/下边缘时向左/上偏移。
  const style: React.CSSProperties = { left: target.x, top: target.y }
  if (typeof window !== 'undefined') {
    const estimated = { w: 190, h: isFolder ? 230 : isVirtualRoot ? 100 : 190 }
    if (target.x + estimated.w > window.innerWidth - 8) {
      style.left = undefined
      style.right = 8
    }
    if (target.y + estimated.h > window.innerHeight - 8) {
      style.top = undefined
      style.bottom = 8
    }
  }

  const closeAnd = (action: () => void) => () => {
    action()
    onClose()
  }

  return (
    <div
      ref={menuRef}
      role="menu"
      style={style}
      className="fixed z-[60] w-44 rounded-lg border border-slate-200 bg-white p-1 shadow-lg dark:border-slate-700 dark:bg-slate-800"
    >
      <MenuItem label={t('menu.newBookmark')} onSelect={closeAnd(onNewBookmark)} />

      {isFolder ? (
        <>
          <MenuItem
            label={t('menu.newSubFolder')}
            onSelect={closeAnd(() => onNewFolder('child'))}
          />
          <MenuItem
            label={t('menu.newSiblingFolder')}
            onSelect={closeAnd(() => onNewFolder('sibling'))}
          />
        </>
      ) : (
        <MenuItem
          label={t('menu.newFolder')}
          onSelect={closeAnd(() => onNewFolder(isVirtualRoot ? 'top' : 'sibling'))}
        />
      )}

      {!isVirtualRoot && (
        <>
          <div className="mx-2 my-1 border-t border-slate-100 dark:border-slate-700" />
          <MenuItem label={t('menu.rename')} onSelect={closeAnd(onRename)} />
          <MenuItem label={t('menu.delete')} danger onSelect={closeAnd(onDelete)} />
        </>
      )}
    </div>
  )
}
