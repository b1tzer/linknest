/**
 * 浏览器运行时兼容层。
 *
 *  - Chrome 与 Edge 均暴露 `chrome.*` 命名空间（Edge 额外提供 `browser.*`），
 *    Manifest V3 API 完全一致，因此扩展本体无需分叉。
 *  - 在普通浏览器 / 单元测试环境中（无 chrome 命名空间），自动降级为
 *    内存 mock 书签 API（演示数据），保证 `npm run dev` 可以脱离扩展调试 UI。
 */

import { assertBrowserBookmarkApi, type BrowserBookmarkApi } from './bookmark-api'
import { createMockBookmarkApi, type MockBookmarkApi } from './mock-bookmarks'

export type RuntimeEnvironment = 'chrome' | 'edge' | 'mock'

export function detectEnvironment(): RuntimeEnvironment {
  const c = globalThis as { chrome?: unknown }
  if (c.chrome && typeof c.chrome === 'object' && (c.chrome as { bookmarks?: unknown }).bookmarks) {
    const ua = globalThis.navigator?.userAgent ?? ''
    return /Edg\//i.test(ua) ? 'edge' : 'chrome'
  }
  return 'mock'
}

let cachedApi: BrowserBookmarkApi | undefined

/** 获取当前环境的书签 API（chrome.bookmarks 或内存 mock）。 */
export function getBookmarkApi(): BrowserBookmarkApi {
  if (cachedApi) return cachedApi
  const c = globalThis as { chrome?: { bookmarks?: unknown } }
  if (c.chrome?.bookmarks) {
    cachedApi = assertBrowserBookmarkApi(c.chrome.bookmarks)
  } else {
    cachedApi = createMockBookmarkApi()
  }
  return cachedApi
}

/** 仅测试用：重置书签 API 缓存（配合 vi.resetModules 或切换 chrome stub）。 */
export function resetBookmarkApiForTest(): void {
  cachedApi = undefined
}

/** 仅测试/演示用：取回 mock 实例以注入事件。 */
export function getMockBookmarkApi(): MockBookmarkApi | undefined {
  const api = getBookmarkApi()
  return (api as Partial<MockBookmarkApi>)._mock === true ? (api as MockBookmarkApi) : undefined
}

/** 是否为 mock 演示模式。 */
export function isMockEnvironment(): boolean {
  return detectEnvironment() === 'mock'
}
