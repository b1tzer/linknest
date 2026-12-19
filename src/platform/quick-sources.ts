/**
 * 能力 Q 数据源兼容层：打开的标签页（chrome.tabs）与浏览记录（chrome.history）。
 *
 *  - 权限策略：tabs / history 以 optional_permissions 声明，运行时按需申请
 *    （chrome.permissions.request），拒绝则数据源降级隐藏；
 *  - 候选过滤：内部页（chrome://、edge://、chrome-extension:// 等）与
 *    协议白名单外 URL 不进列表；
 *  - mock 降级：非扩展环境返回演示候选（演示数据站点）。
 */

/** 可书签化的标签页候选。 */
export interface TabCandidate {
  windowId: number
  title: string
  url: string
  favIconUrl?: string
}

/** 可书签化的历史候选。 */
export interface HistoryCandidate {
  title: string
  url: string
  lastVisitTime: number
}

/** 内部/不可书签化 URL 判定（能力 A 协议白名单 + 扩展自身页）。 */
export function isBookmarkableUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    return false
  }
  const protocol = parsed.protocol.toLowerCase()
  if (protocol === 'chrome-extension:') return false
  return (
    protocol === 'http:' ||
    protocol === 'https:' ||
    protocol === 'ftp:' ||
    protocol === 'file:' ||
    protocol === 'javascript:' ||
    protocol === 'about:'
  )
}

/** chrome.tabs 查询抽象（测试注入 fake）。 */
export type TabsQuery = () => Promise<TabCandidate[]>

/** chrome.history 搜索抽象（测试注入 fake）。 */
export type HistorySearch = (text: string, maxResults: number) => Promise<HistoryCandidate[]>

interface ChromeLike {
  tabs?: {
    query?: (info: Record<string, unknown>) => Promise<Array<Record<string, unknown>>>
  }
  history?: {
    search?: (info: Record<string, unknown>) => Promise<Array<Record<string, unknown>>>
  }
  permissions?: {
    contains?: (p: Record<string, unknown>) => Promise<boolean>
    request?: (p: Record<string, unknown>) => Promise<boolean>
  }
}

function getChrome(): ChromeLike {
  return ((globalThis as unknown as { chrome?: ChromeLike }).chrome ?? {}) as ChromeLike
}

/** 查询全部可书签化标签页（按 URL 去重：同 URL 多标签页只保留一个候选）。 */
export function queryBookmarkableTabs(): Promise<TabCandidate[]> {
  const tabs = getChrome().tabs
  if (!tabs?.query) return Promise.resolve(mockTabs())
  return tabs
    .query({})
    .then((list) => {
      const seen = new Set<string>()
      const out: TabCandidate[] = []
      for (const tab of list) {
        if (
          typeof tab.url !== 'string' ||
          typeof tab.title !== 'string' ||
          !isBookmarkableUrl(tab.url) ||
          tab.incognito
        ) {
          continue
        }
        const key = tab.url.trim()
        if (seen.has(key)) continue // 同 URL 多标签页去重（保留首个：活跃标签页优先）。
        seen.add(key)
        out.push({
          windowId: typeof tab.windowId === 'number' ? tab.windowId : 0,
          title: tab.title,
          url: tab.url,
          favIconUrl: typeof tab.favIconUrl === 'string' ? tab.favIconUrl : undefined,
        })
      }
      return out
    })
    .catch(() => [])
}

/** 搜索浏览历史（recency 排序）。 */
export function searchHistory(text: string, maxResults: number): Promise<HistoryCandidate[]> {
  const history = getChrome().history
  if (!history?.search) return Promise.resolve(mockHistory(text, maxResults))
  return history
    .search({ text: text.trim(), maxResults })
    .then((list) =>
      list
        .filter((item) => typeof item.url === 'string' && isBookmarkableUrl(item.url))
        .map((item) => ({
          title: typeof item.title === 'string' && item.title ? item.title : (item.url as string),
          url: item.url as string,
          lastVisitTime: typeof item.lastVisitTime === 'number' ? item.lastVisitTime : 0,
        })),
    )
    .catch(() => [])
}

/** 权限探测（tabs / history，optional_permissions）。 */
export async function hasExtensionPermission(name: 'tabs' | 'history'): Promise<boolean> {
  const permissions = getChrome().permissions
  if (!permissions?.contains) return true // mock 环境默认可用（演示数据）。
  return permissions.contains({ permissions: [name] })
}

/** 运行时按需申请权限；用户拒绝返回 false。 */
export async function requestExtensionPermission(name: 'tabs' | 'history'): Promise<boolean> {
  const permissions = getChrome().permissions
  if (!permissions?.request) return true
  try {
    return await permissions.request({ permissions: [name] })
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------
// mock 降级（演示数据：与 mock 书签树站点一致）
// ---------------------------------------------------------------------

const MOCK_TAB_DATA: TabCandidate[] = [
  { windowId: 1, title: 'React 官方文档', url: 'https://react.dev' },
  { windowId: 1, title: 'MDN Web Docs', url: 'https://developer.mozilla.org' },
  { windowId: 1, title: 'GitHub', url: 'https://github.com' },
]

const MOCK_HISTORY_DATA: HistoryCandidate[] = [
  { title: 'Hacker News', url: 'https://news.ycombinator.com', lastVisitTime: Date.now() - 60_000 },
  { title: 'Stack Overflow', url: 'https://stackoverflow.com', lastVisitTime: Date.now() - 3_600_000 },
  { title: 'Vite', url: 'https://vite.dev', lastVisitTime: Date.now() - 86_400_000 },
]

function mockTabs(): TabCandidate[] {
  return [...MOCK_TAB_DATA]
}

function mockHistory(text: string, maxResults: number): HistoryCandidate[] {
  const needle = text.trim().toLowerCase()
  return MOCK_HISTORY_DATA.filter(
    (item) =>
      !needle ||
      item.title.toLowerCase().includes(needle) ||
      item.url.toLowerCase().includes(needle),
  ).slice(0, maxResults)
}
