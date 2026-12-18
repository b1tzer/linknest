/**
 * 节点自定义渲染模板。
 *
 * Mind Elixir 通过 NodeObj.dangerouslySetInnerHTML 支持整节点自定义 HTML
 * （已验证源码：renderNode 中该属性完全替换节点内容）。
 *
 * 显示模式（回退后收敛）：两种 ——
 *  - detail（详细）：图标 + 标题 + URL 行 / 计数角标；
 *  - compact（精简）：图标 + 标题（不显示 URL / 角标）。
 * 全局设置 `settings.defaultNodeVariant`，所有节点同一模式；根节点恒 detail
 * （无 URL / 角标，两种模式渲染一致）。
 *
 * 架构约束：
 *  - 模板只负责把数据渲染成 HTML 字符串，样式走 CSS；
 *  - 所有用户数据（标题/URL）必须 HTML 转义；
 *  - favicon 加载失败由容器级错误委托兜底为默认图标（MV3 CSP 禁止内联 onerror）。
 */

/** 显示模式（能力 J 收敛版）。 */
export type DisplayMode = 'compact' | 'detail'

/** 解析显示模式：未知值一律回落 detail。 */
export function resolveDisplayMode(value: string | undefined): DisplayMode {
  return value === 'compact' ? 'compact' : 'detail'
}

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

export interface FolderNodeTemplateData {
  title: string
  /** 子树书签总数（0 时不渲染角标；compact 不渲染）。 */
  childBookmarkCount: number
  /** 显示模式（默认 detail）。 */
  mode?: DisplayMode
}

export interface RootNodeTemplateData {
  /** 根节点标题（固定为 "/"）。 */
  title: string
}

export interface BookmarkNodeTemplateData {
  title: string
  /** 书签 URL（原始，用于展示与打开）。 */
  url?: string
  /** URL 展示文本（已截断处理，见 urlDisplayText）。 */
  urlDisplay?: string
  /** 显示模式（默认 detail）。 */
  mode?: DisplayMode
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

/** 文件夹节点模板：图标 + 名称 + 书签计数角标（detail）；compact 无角标。 */
export function buildFolderNodeHtml(data: FolderNodeTemplateData): string {
  const title = escapeHtml(data.title)
  const mode = resolveDisplayMode(data.mode)
  const icon = `<span class="ln-node-icon ln-node-icon-folder">${FOLDER_ICON_SVG}</span>`
  const compactCls = mode === 'compact' ? ' ln-node-compact' : ''
  const badge =
    mode === 'detail' && data.childBookmarkCount > 0
      ? `<span class="ln-node-badge">${data.childBookmarkCount}</span>`
      : ''
  return [
    `<div class="ln-node ln-node-folder${compactCls}">`,
    icon,
    `<span class="ln-node-title" title="${title}">${title}</span>`,
    badge,
    '</div>',
  ].join('')
}

/** 根节点模板（只展示 "/"；两种模式渲染一致）。 */
export function buildRootNodeHtml(data: RootNodeTemplateData): string {
  const title = escapeHtml(data.title)
  return [
    '<div class="ln-node ln-node-root">',
    `<span class="ln-node-title" title="${title}">${title}</span>`,
    '</div>',
  ].join('')
}

/** favicon 候选链属性（加载失败逐级兜底 + 后台字节缓存热替换）。 */
function faviconAttrs(favicon: BookmarkNodeTemplateData['favicon']): string {
  if (!favicon || !favicon.host || !favicon.candidates || favicon.candidates.length === 0) {
    return ''
  }
  return (
    ` data-favicon-host="${escapeHtml(favicon.host)}"` +
    ` data-favicon-step="0"` +
    ` data-favicon-candidates="${escapeHtml(JSON.stringify(favicon.candidates))}"`
  )
}

/** 书签节点模板：favicon/默认图标 + 标题 + URL 行（detail）；compact 无 URL 行。 */
export function buildBookmarkNodeHtml(data: BookmarkNodeTemplateData): string {
  const title = escapeHtml(data.title)
  const mode = resolveDisplayMode(data.mode)
  const src = data.favicon?.src ?? DEFAULT_BOOKMARK_ICON
  const icon =
    `<span class="ln-node-icon ln-node-icon-bookmark">` +
    `<img class="ln-favicon" src="${escapeHtml(src)}" alt="" loading="lazy"${faviconAttrs(data.favicon)} />` +
    `</span>`
  const urlLine =
    mode === 'detail' && data.urlDisplay
      ? `<span class="ln-node-url">${escapeHtml(data.urlDisplay)}</span>`
      : ''
  const compactCls = mode === 'compact' ? ' ln-node-compact' : ''
  return [
    `<div class="ln-node ln-node-bookmark${compactCls}">`,
    icon,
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
