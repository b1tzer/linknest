/**
 * 浏览器书签事件订阅与增量解析（能力 C）。
 *
 * 阶段一：任何事件 → 整树重读。阶段二演进为「事件解析 + 防抖窗口合并」：
 *
 *  1. 覆盖 chrome.bookmarks 全部事件：onCreated / onRemoved / onChanged /
 *     onMoved / onChildrenReordered / onImportBegan / onImportEnded；
 *  2. 每个事件解析为 BookmarkDelta，防抖窗口内按规则合并（同 id 多事件
 *     合并、父被删丢弃子树事件、事件风暴 / import → invalidate）；
 *  3. 窗口关闭后一次性回调 onDeltas(deltas)，由调用方做三层响应
 *     （① 局部更新 → ② 批量应用 → ③ 兜底整树重读）。
 */

import { getBookmarkApi } from '../../platform/browser'
import type {
  BookmarkChangedInfo,
  BookmarkMovedInfo,
  BookmarkRemovedInfo,
  BookmarkReorderInfo,
} from '../../platform/bookmark-api'
import type { BookmarkNode } from '../../types/bookmarks'

/** 浏览器书签变更的增量描述（事件解析后的统一模型）。 */
export type BookmarkDelta =
  | { type: 'created'; id: string; node: BookmarkNode }
  | { type: 'removed'; id: string; node: BookmarkNode /* 子树快照 */ }
  | { type: 'changed'; id: string; title?: string; url?: string }
  | { type: 'moved'; id: string; parentId: string | null; index: number }
  | { type: 'reordered'; id: string; childIds: string[] }
  | { type: 'invalidate' } // 兜底：整树重读

export interface BookmarkEventsOptions {
  /** 合并窗口（毫秒），批量事件只触发一次回调。 */
  debounceMs?: number
  /** 窗口内事件数超过该阈值 → 直接产出 invalidate。 */
  maxDeltasPerWindow?: number
  /** 防抖窗口关闭时回调合并后的增量序列（可能为空）。 */
  onDeltas: (deltas: BookmarkDelta[]) => void
}

const DEFAULT_DEBOUNCE_MS = 300
const DEFAULT_MAX_DELTAS_PER_WINDOW = 30

/** 窗口内积累的原始事件（解析后、合并前）。 */
interface PendingEvent {
  type: 'created' | 'removed' | 'changed' | 'moved' | 'reordered'
  id: string
  node?: BookmarkNode
  title?: string
  url?: string
  parentId?: string | null
  index?: number
  childIds?: string[]
}

/**
 * 订阅浏览器书签事件。
 * @returns 取消订阅函数。
 */
export function subscribeBookmarkEvents(options: BookmarkEventsOptions): () => void {
  const api = getBookmarkApi()
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS
  const maxDeltasPerWindow = options.maxDeltasPerWindow ?? DEFAULT_MAX_DELTAS_PER_WINDOW

  let timer: ReturnType<typeof setTimeout> | undefined
  let importInProgress = false
  let window: PendingEvent[] = []

  const flush = () => {
    timer = undefined
    if (window.length === 0) return
    const events = window
    window = []
    options.onDeltas(mergeDeltas(events, maxDeltasPerWindow, importInProgress))
  }

  const push = (event: PendingEvent) => {
    window.push(event)
    if (timer) clearTimeout(timer)
    timer = setTimeout(flush, debounceMs)
  }

  const handleCreated = (id: string, node: BookmarkNode) => {
    if (importInProgress) return
    push({ type: 'created', id, node })
  }
  const handleRemoved = (id: string, info: BookmarkRemovedInfo) => {
    if (importInProgress) return
    push({ type: 'removed', id, node: info.node })
  }
  const handleChanged = (id: string, changeInfo: BookmarkChangedInfo) => {
    if (importInProgress) return
    push({ type: 'changed', id, title: changeInfo.title, url: changeInfo.url })
  }
  const handleMoved = (id: string, moveInfo: BookmarkMovedInfo) => {
    if (importInProgress) return
    push({ type: 'moved', id, parentId: moveInfo.parentId || null, index: moveInfo.index })
  }
  const handleChildrenReordered = (id: string, reorderInfo: BookmarkReorderInfo) => {
    if (importInProgress) return
    push({ type: 'reordered', id, childIds: [...reorderInfo.childIds] })
  }
  const handleImportBegan = () => {
    importInProgress = true
    // 导入期间的事件全部丢弃（抑制中间事件）。
    window = []
  }
  const handleImportEnded = () => {
    importInProgress = false
    // 导入结束后产出一个 invalidate（可能伴随大量中间事件，直接整树重读）。
    if (timer) clearTimeout(timer)
    timer = undefined
    window = []
    options.onDeltas([{ type: 'invalidate' }])
  }

  api.onCreated.addListener(handleCreated)
  api.onRemoved.addListener(handleRemoved)
  api.onChanged.addListener(handleChanged)
  api.onMoved.addListener(handleMoved)
  api.onChildrenReordered.addListener(handleChildrenReordered)
  api.onImportBegan.addListener(handleImportBegan)
  api.onImportEnded.addListener(handleImportEnded)

  return () => {
    if (timer) clearTimeout(timer)
    api.onCreated.removeListener(handleCreated)
    api.onRemoved.removeListener(handleRemoved)
    api.onChanged.removeListener(handleChanged)
    api.onMoved.removeListener(handleMoved)
    api.onChildrenReordered.removeListener(handleChildrenReordered)
    api.onImportBegan.removeListener(handleImportBegan)
    api.onImportEnded.removeListener(handleImportEnded)
  }
}

/** 从 removed 子树快照扁平化收集全部 id（含自身）。 */
function flattenRemovedIds(node: BookmarkNode): string[] {
  const ids = [node.id]
  for (const child of node.children ?? []) ids.push(...flattenRemovedIds(child))
  return ids
}

/**
 * 防抖窗口合并规则（纯函数，可单测）：
 *
 *  - 事件数 > maxDeltasPerWindow 或窗口跨越了 import → 单个 invalidate；
 *  - 父被删（removed 携带子树快照）→ 丢弃窗口内该子树的所有其他事件；
 *  - 同 id 多事件：create → move 合并为带位置的新建；changed 合并字段
 *    （后值覆盖）；moved / reordered 取最后一次；
 *  - 输出顺序按事件首次出现顺序（合并后的 delta 占据首个相关事件位置）。
 */
export function mergeDeltas(
  events: PendingEvent[],
  maxDeltasPerWindow = DEFAULT_MAX_DELTAS_PER_WINDOW,
  importCrossed = false,
): BookmarkDelta[] {
  if (events.length === 0) return []
  if (importCrossed || events.length > maxDeltasPerWindow) return [{ type: 'invalidate' }]

  // 被删子树 id 集（removed 快照含全部后代）。
  const removedIds = new Set<string>()
  for (const event of events) {
    if (event.type === 'removed' && event.node) {
      for (const id of flattenRemovedIds(event.node)) removedIds.add(id)
    }
  }

  // H1：reordered(id=P) 的 childIds 已含完整最终顺序 → 同窗口内所有
  // moved 且新父为 P 的事件都是冗余中间态，直接丢弃（避免多余渲染与闪跳）。
  const reorderedParents = new Set(
    events.filter((e) => e.type === 'reordered').map((e) => e.id),
  )

  const byKey = new Map<string, PendingEvent>()
  const order: string[] = []

  const keep = (key: string, event: PendingEvent) => {
    if (!byKey.has(key)) order.push(key)
    byKey.set(key, event)
  }

  for (const event of events) {
    if (event.type === 'removed') {
      keep(`removed:${event.id}`, event)
      continue
    }
    // 父被删：窗口内该子树的所有 removed/moved/changed 事件丢弃。
    if (removedIds.has(event.id)) continue

    if (event.type === 'moved') {
      // H1：同窗口内该父已被 reordered 覆盖 → moved 冗余，丢弃。
      if (event.parentId && reorderedParents.has(event.parentId)) continue
      // create → move 合并：保留新建事件并吸收最终位置。
      const createdKey = `created:${event.id}`
      const created = byKey.get(createdKey)
      if (created?.type === 'created') {
        if (created.node) {
          created.node = {
            ...created.node,
            parentId: event.parentId ?? undefined,
            index: event.index,
          }
        }
        continue
      }
      const key = `moved:${event.id}`
      const existing = byKey.get(key)
      if (existing) {
        existing.parentId = event.parentId
        existing.index = event.index
      } else {
        keep(key, event)
      }
      continue
    }

    const key = `${event.type}:${event.id}`
    const existing = byKey.get(key)
    if (!existing) {
      keep(key, event)
      continue
    }
    if (event.type === 'changed') {
      if (event.title !== undefined) existing.title = event.title
      if (event.url !== undefined) existing.url = event.url
    } else if (event.type === 'reordered') {
      existing.childIds = event.childIds
    } else if (event.type === 'created') {
      byKey.set(key, event) // 同 id 重复 created：后者覆盖（保留首现顺序）。
    }
  }

  return order.map((key) => {
    const event = byKey.get(key) as PendingEvent
    switch (event.type) {
      case 'created':
        return { type: 'created', id: event.id, node: event.node as BookmarkNode }
      case 'removed':
        return { type: 'removed', id: event.id, node: event.node as BookmarkNode }
      case 'changed':
        return { type: 'changed', id: event.id, title: event.title, url: event.url }
      case 'moved':
        return {
          type: 'moved',
          id: event.id,
          parentId: event.parentId ?? null,
          index: event.index ?? 0,
        }
      case 'reordered':
        return { type: 'reordered', id: event.id, childIds: event.childIds ?? [] }
    }
  })
}
