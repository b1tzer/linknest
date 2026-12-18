/**
 * 打开 / 复制动作封装（能力 L，画布与侧栏右键菜单共用）。
 *
 * 打开类动作走 chrome.tabs.create / chrome.windows.create——扩展页内
 * 不读取标签页内容，无需新增权限（权限最小化原则，见 phase4-design §3.1）；
 * 非扩展环境（npm run dev 演示模式）降级 window.open。
 *
 * 异常收敛：URL 缺失（数据异常）由菜单决策隐藏对应项；打开失败
 * （弹窗拦截等）→ 抛错，调用方 notice「打开失败」。
 */

/** 批量打开上限（防批量弹窗，行业共识）。 */
export const MAX_TABS_PER_BATCH = 10

interface ChromeTabsLike {
  create?: (arg: { url: string; active: boolean }) => Promise<unknown>
}
interface ChromeWindowsLike {
  create?: (arg: { url: string }) => Promise<unknown>
}

function chromeTabs(): ChromeTabsLike | undefined {
  return (globalThis as { chrome?: { tabs?: ChromeTabsLike } }).chrome?.tabs
}

function chromeWindows(): ChromeWindowsLike | undefined {
  return (globalThis as { chrome?: { windows?: ChromeWindowsLike } }).chrome?.windows
}

/** 非扩展环境降级：window.open（用户手势上下文中）；被拦截 → 抛错。 */
function openInFallbackWindow(url: string): void {
  const opener = (
    globalThis as { open?: (url: string, target: string, features: string) => unknown }
  ).open
  const win = opener?.(url, '_blank', 'noopener')
  if (!win) throw new Error('popup blocked')
}

/** 打开单个书签（新标签页）。失败（拦截/环境限制）→ 抛错。 */
export async function openBookmarkInTab(url: string, active = true): Promise<void> {
  const tabs = chromeTabs()
  if (tabs?.create) {
    await tabs.create({ url, active })
    return
  }
  // 演示模式降级：用户手势上下文中的 window.open。
  openInFallbackWindow(url)
}

/** 在新窗口中打开单个书签。失败 → 抛错。 */
export async function openBookmarkInWindow(url: string): Promise<void> {
  const windows = chromeWindows()
  if (windows?.create) {
    await windows.create({ url })
    return
  }
  openInFallbackWindow(url)
}

/**
 * 批量打开书签：同 URL 去重（同项只开一次）、按传入顺序、上限 10。
 * 超出上限只开前 10 个（truncated=true，调用方提示）。
 * 单个失败 → 抛错（调用方 notice「打开失败」）。
 */
export async function openBookmarksInTabs(urls: string[]): Promise<{
  opened: number
  truncated: boolean
}> {
  const unique = [...new Set(urls)]
  const truncated = unique.length > MAX_TABS_PER_BATCH
  const batch = unique.slice(0, MAX_TABS_PER_BATCH)
  for (const url of batch) {
    await openBookmarkInTab(url, true)
  }
  return { opened: batch.length, truncated }
}

/** 复制文本到剪贴板。失败（权限/环境）→ 抛错，调用方 notice「复制失败」。 */
export async function copyText(text: string): Promise<void> {
  const clipboard = (
    globalThis as { navigator?: { clipboard?: { writeText?: (t: string) => Promise<void> } } }
  ).navigator?.clipboard
  if (!clipboard?.writeText) throw new Error('clipboard unavailable')
  await clipboard.writeText(text)
}
