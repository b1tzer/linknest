/**
 * 浏览器书签事件订阅（阶段一：仅建立监听与合并节流）。
 *
 * 覆盖 chrome.bookmarks 全部事件：
 * onCreated / onRemoved / onChanged / onMoved / onChildrenReordered /
 * onImportBegan / onImportEnded
 *
 * 阶段一策略：任何书签变更 → 通知「整树重读」回调（合并 + 节流）。
 * 阶段二将在此演进为增量 diff 与元数据清理（外部删除 → 清理自定义元数据）。
 */

import { getBookmarkApi } from '../../platform/browser'

export interface BookmarkEventsOptions {
  /** 合并窗口（毫秒），批量事件只触发一次回调。 */
  debounceMs?: number
  onChanged: () => void
}

const DEFAULT_DEBOUNCE_MS = 300

/**
 * 订阅浏览器书签事件。
 * @returns 取消订阅函数。
 */
export function subscribeBookmarkEvents(options: BookmarkEventsOptions): () => void {
  const api = getBookmarkApi()
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS

  let timer: ReturnType<typeof setTimeout> | undefined
  let importInProgress = false

  const schedule = () => {
    // 导入期间（onImportBegan → onImportEnded）不发通知，结束后统一触发。
    if (importInProgress) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      options.onChanged()
    }, debounceMs)
  }

  const handleAny = () => schedule()
  const handleImportBegan = () => {
    importInProgress = true
  }
  const handleImportEnded = () => {
    importInProgress = false
    schedule()
  }

  api.onCreated.addListener(handleAny)
  api.onRemoved.addListener(handleAny)
  api.onChanged.addListener(handleAny)
  api.onMoved.addListener(handleAny)
  api.onChildrenReordered.addListener(handleAny)
  api.onImportBegan.addListener(handleImportBegan)
  api.onImportEnded.addListener(handleImportEnded)

  return () => {
    if (timer) clearTimeout(timer)
    api.onCreated.removeListener(handleAny)
    api.onRemoved.removeListener(handleAny)
    api.onChanged.removeListener(handleAny)
    api.onMoved.removeListener(handleAny)
    api.onChildrenReordered.removeListener(handleAny)
    api.onImportBegan.removeListener(handleImportBegan)
    api.onImportEnded.removeListener(handleImportEnded)
  }
}
