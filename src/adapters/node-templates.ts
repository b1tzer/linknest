/**
 * 节点自定义渲染模板（阶段一：默认节点 = 图标 + 名称，文件夹/书签两种变体）。
 *
 * Mind Elixir 通过 NodeObj.dangerouslySetInnerHTML 支持整节点自定义 HTML
 * （已验证源码：renderNode 中该属性完全替换节点内容）。
 *
 * 架构约束（与产品规格一致）：
 *  - 节点样式与业务数据分离：模板只负责把数据渲染成 HTML 字符串；
 *  - 颜色等样式走 NodeObj.style / CSS 变量，不硬编码在模板里；
 *  - 节点属性可扩展：模板按 metadata.appearance.variant 切换（阶段四扩展 card/compact/info）；
 *  - 所有用户数据（标题/URL）必须 HTML 转义；
 *  - favicon 加载失败由容器级错误委托兜底为默认图标（MV3 CSP 禁止内联 onerror 脚本）。
 */

/** HTML 转义（防止书签标题/URL 注入节点 HTML）。 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 默认书签图标（内联 SVG data URI，本地资源，无远程依赖）。 */
export const DEFAULT_BOOKMARK_ICON =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/></svg>`,
  )

/** 文件夹图标（内联 SVG，随 currentColor 着色）。 */
export const FOLDER_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.5 5.5A2.5 2.5 0 0 1 6 3h4.2a2 2 0 0 1 1.6.8l1.1 1.4H18A2.5 2.5 0 0 1 20.5 7.7v9.3a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 17V5.5Z"/></svg>'

/** 根节点图标（内联 SVG：目录树结构，与普通文件夹区分）。 */
export const ROOT_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="4" rx="1"/><rect x="3" y="10" width="8" height="4" rx="1"/><rect x="13" y="10" width="8" height="4" rx="1"/><rect x="3" y="16" width="5" height="4" rx="1"/><rect x="10" y="16" width="5" height="4" rx="1"/><rect x="17" y="16" width="4" height="4" rx="1"/></svg>'

export interface FolderNodeTemplateData {
  title: string
  /** 子树书签总数（0 时不渲染角标）。 */
  childBookmarkCount: number
}

export interface RootNodeTemplateData {
  /** 根节点标题（固定为 "/"）。 */
  title: string
  /** 全部书签总数（0 时不渲染角标）。 */
  childBookmarkCount: number
}

export interface BookmarkNodeTemplateData {
  title: string
  /** 书签 URL（原始，用于展示与打开）。 */
  url?: string
  /** 自定义图标 URL（metadata.appearance.icon），缺省用默认图标。 */
  iconUrl?: string
  /** URL 展示文本（已截断处理，见 urlDisplayText）。 */
  urlDisplay?: string
  /**
   * favicon 解析结果：初始 src + host + 候选链。
   * 候选链用于加载失败时逐级兜底（容器级错误委托），host 用于后台字节缓存热替换。
   */
  favicon?: {
    src: string
    host?: string
    candidates?: string[]
  }
}

/** 文件夹节点模板（图标 + 名称 + 书签计数角标）。 */
export function buildFolderNodeHtml(data: FolderNodeTemplateData): string {
  const title = escapeHtml(data.title)
  const badge =
    data.childBookmarkCount > 0
      ? `<span class="ln-node-badge">${data.childBookmarkCount}</span>`
      : ''
  return [
    '<div class="ln-node ln-node-folder">',
    `<span class="ln-node-icon ln-node-icon-folder">${FOLDER_ICON_SVG}</span>`,
    `<span class="ln-node-title" title="${title}">${title}</span>`,
    badge,
    '</div>',
  ].join('')
}

/** 虚拟根节点模板（目录树图标 + "/" + 书签总数角标）。 */
export function buildRootNodeHtml(data: RootNodeTemplateData): string {
  const title = escapeHtml(data.title)
  const badge =
    data.childBookmarkCount > 0
      ? `<span class="ln-node-badge">${data.childBookmarkCount}</span>`
      : ''
  return [
    '<div class="ln-node ln-node-root">',
    `<span class="ln-node-icon ln-node-icon-root">${ROOT_ICON_SVG}</span>`,
    `<span class="ln-node-title" title="${title}">${title}</span>`,
    badge,
    '</div>',
  ].join('')
}

/** 书签节点模板（favicon/默认图标 + 标题 + 主机名）。 */
export function buildBookmarkNodeHtml(data: BookmarkNodeTemplateData): string {
  const title = escapeHtml(data.title)
  const favicon = data.iconUrl ? undefined : data.favicon
  const src = data.iconUrl ?? favicon?.src ?? DEFAULT_BOOKMARK_ICON
  const faviconAttrs =
    favicon && favicon.host && favicon.candidates && favicon.candidates.length > 0
      ? ` data-favicon-host="${escapeHtml(favicon.host)}"` +
        ` data-favicon-step="0"` +
        ` data-favicon-candidates="${escapeHtml(JSON.stringify(favicon.candidates))}"`
      : ''
  const urlLine = data.urlDisplay
    ? `<span class="ln-node-url">${escapeHtml(data.urlDisplay)}</span>`
    : ''
  return [
    '<div class="ln-node ln-node-bookmark">',
    `<span class="ln-node-icon ln-node-icon-bookmark">` +
      `<img class="ln-favicon" src="${escapeHtml(src)}" alt="" loading="lazy"${faviconAttrs} />` +
      `</span>`,
    '<span class="ln-node-text">',
    `<span class="ln-node-title" title="${title}">${title}</span>`,
    urlLine,
    '</span>',
    '</div>',
  ].join('')
}

const MAX_URL_DISPLAY_LENGTH = 48

/**
 * 生成 URL 展示文本：优先展示「主机名 + 首段路径」，过长时省略号截断。
 * 避免长 URL 把节点撑得过宽（产品规格：URL 显示应合理截断）。
 */
export function urlDisplayText(url: string, maxLength: number = MAX_URL_DISPLAY_LENGTH): string {
  let normalized = url.trim()
  try {
    const u = new URL(normalized)
    normalized = u.host + (u.pathname.length > 1 ? u.pathname : '')
  } catch {
    // 非法 URL 原样展示（截断兜底）。
  }
  if (normalized.length <= maxLength) return normalized
  return `${normalized.slice(0, maxLength - 1)}…`
}
