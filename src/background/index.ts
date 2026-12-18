/**
 * Manifest V3 Service Worker（后台）。
 *
 * 职责：
 *  - 点击工具栏图标 → 打开 Linknest 编辑器页面（action.onClicked）；
 *  - 订阅 chrome.bookmarks 全部事件（MV3 规范要求；编辑器页面自身直接订阅
 *    带防抖的书签事件即可感知变更，SW 监听保留作为未来徽章/统计能力的挂钩点，
 *    不再向页面广播，避免双路径造成多轮重载竞态）；
 *  - favicon 拉取服务：编辑器页经消息请求拉取站点 favicon 字节（data URL），
 *    返回给页面写入本地缓存（chrome.storage.local）。
 *
 * 该文件刻意不依赖任何项目模块（保持单 chunk 产物），
 * 与 manifest.json 的 "background.service_worker": "background.js" 对齐。
 *
 * 注意：MV3 Service Worker 可能被浏览器休眠，这里不保存任何内存状态。
 */

const EDITOR_PAGE = 'index.html'
const FETCH_FAVICON_MESSAGE = 'linknest:fetch-favicon'

const FAVICON_S2_URL = 'https://www.google.com/s2/favicons?sz=64&domain_url='
const MAX_ICON_BYTES = 256 * 1024

// 点击工具栏图标 → 打开编辑器页面。
chrome.action.onClicked.addListener(() => {
  void chrome.tabs.create({ url: chrome.runtime.getURL(EDITOR_PAGE) })
})

// 书签事件监听（见文件头说明）。
let importInProgress = false
const onAnyBookmarkEvent = () => {
  // 占位：未来如需后台侧统计（如变更次数徽章），在此处理。
  if (importInProgress) return
}

chrome.bookmarks.onCreated.addListener(onAnyBookmarkEvent)
chrome.bookmarks.onRemoved.addListener(onAnyBookmarkEvent)
chrome.bookmarks.onChanged.addListener(onAnyBookmarkEvent)
chrome.bookmarks.onMoved.addListener(onAnyBookmarkEvent)
chrome.bookmarks.onChildrenReordered.addListener(onAnyBookmarkEvent)
chrome.bookmarks.onImportBegan.addListener(() => {
  importInProgress = true
})
chrome.bookmarks.onImportEnded.addListener(() => {
  importInProgress = false
})

// favicon 拉取：SW fetch 不受 CORS 限制（host_permissions 限定 favicon 服务域）。
// s2 服务实测会 301 → *.gstatic.com/faviconV2，两级权限均已声明。
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const msg = message as { type?: string; url?: string } | null
  if (!msg || msg.type !== FETCH_FAVICON_MESSAGE || typeof msg.url !== 'string') return false
  void fetchFavicon(msg.url)
    .then((dataUrl) => sendResponse(dataUrl ? { ok: true, dataUrl } : { ok: false }))
    .catch(() => sendResponse({ ok: false }))
  return true // 异步响应
})

async function fetchFavicon(pageUrl: string): Promise<string | null> {
  const response = await fetch(`${FAVICON_S2_URL}${encodeURIComponent(pageUrl)}`)
  if (!response.ok) return null
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.startsWith('image/')) return null
  const buffer = await response.arrayBuffer()
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_ICON_BYTES) return null
  const mime = contentType.split(';')[0].trim()
  const base64 = arrayBufferToBase64(buffer)
  return `data:${mime};base64,${base64}`
}

/** 分块转 base64（避免大数组展开栈溢出；favicon 通常很小，防御性处理）。 */
function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const CHUNK = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}
