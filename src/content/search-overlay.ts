/**
 * 搜索浮层 content script（能力 N：快捷键 Ctrl/Cmd+Shift+K 注入当前页面）。
 *
 * 居中大搜索框（Shadow DOM 隔离页面样式），不跳转、不改动宿主页面：
 *  - 打开即聚焦，输入实时搜索（标题 / URL / 标签，AND 语义）；
 *  - 默认选中首条，↑/↓ 移动、Enter/单击打开（新标签页）、Esc/遮罩关闭；
 *  - 中文输入法组合期间（isComposing / keyCode 229）Enter 只确认拼音，
 *    不触发打开；
 *  - 输入 # 展示标签联想，点击/Enter 应用过滤；
 *  - 命中文件夹 → 打开编辑器页定位该节点（index.html#focus=<id>）。
 *
 * 防重入：浮层已存在时再注入只聚焦输入框。
 * 该文件自包含（无 import），由 Vite 构建为 IIFE（search-overlay.js）。
 */

declare global {
  interface Window {
    __lnSearchOverlay?: HTMLElement
  }
}

type BookmarkNodeLike = {
  id: string
  title: string
  url?: string
  children?: BookmarkNodeLike[]
}

type Hit = {
  id: string
  title: string
  url?: string
  kind: 'folder' | 'bookmark'
  breadcrumb: string[]
  tags: string[]
}

// ---- 样式（统一搜索视觉：indigo 主色，与编辑器一致） ----------------------
const STYLE = `
:host { all: initial; }
* { box-sizing: border-box; }
.ln-backdrop {
  position: fixed; inset: 0; z-index: 2147483647;
  background: rgb(15 23 42 / 0.55);
  backdrop-filter: blur(3px);
  display: flex; align-items: flex-start; justify-content: center;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue',
    Arial, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
}
.ln-panel {
  margin-top: 18vh; width: 560px; max-width: calc(100vw - 48px);
  background: #fff; color: #1e293b;
  border-radius: 14px; box-shadow: 0 20px 60px -12px rgb(0 0 0 / 0.35);
  overflow: hidden;
}
.ln-input {
  width: 100%; height: 52px; padding: 0 18px;
  border: none; outline: none; background: transparent;
  font-size: 15px; color: #1e293b;
}
.ln-input::placeholder { color: #94a3b8; }
.ln-list { max-height: 320px; overflow-y: auto; border-top: 1px solid #f1f5f9; }
.ln-hit {
  display: flex; align-items: center; gap: 10px; width: 100%;
  padding: 9px 16px; border: none; background: transparent; text-align: left;
  cursor: pointer; font: inherit;
}
.ln-hit:hover, .ln-hit.active { background: #eef2ff; }
.ln-hit-icon {
  flex: none; width: 24px; height: 24px; border-radius: 6px;
  background: #f1f5f9; color: #94a3b8; display: flex; align-items: center;
  justify-content: center; font-size: 12px;
}
.ln-hit-text { min-width: 0; flex: 1; }
.ln-hit-title { font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ln-hit-sub { font-size: 11px; color: #94a3b8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ln-tag {
  flex: none; background: #e0e7ff; color: #4f46e5; border-radius: 4px;
  padding: 1px 6px; font-size: 10px; margin-left: 4px;
}
.ln-empty { padding: 28px 16px; text-align: center; font-size: 12px; color: #94a3b8; }
.ln-foot {
  display: flex; align-items: center; justify-content: space-between;
  padding: 8px 16px; border-top: 1px solid #f1f5f9; font-size: 11px; color: #94a3b8;
}
.ln-foot button {
  border: none; background: none; color: #4f46e5; font-size: 11px; cursor: pointer;
}
.ln-tag-suggest { padding: 4px 12px 8px; border-top: 1px solid #f1f5f9; }
.ln-tag-suggest button {
  border: none; background: #f1f5f9; color: #475569; border-radius: 999px;
  padding: 3px 10px; font-size: 11px; margin: 4px 4px 0 0; cursor: pointer;
}
`

/** 空格分词：`#标签` → 标签过滤；其余 → 关键词（AND）。 */
function parseQuery(text: string): { keywords: string[]; tags: string[] } {
  const keywords: string[] = []
  const tags: string[] = []
  for (const word of text.split(/\s+/)) {
    if (!word) continue
    if (word.startsWith('#') && word.length > 1) tags.push(word.slice(1).toLowerCase())
    else keywords.push(word.toLowerCase())
  }
  return { keywords, tags }
}

function matches(node: BookmarkNodeLike, tags: string[], parsed: { keywords: string[]; tags: string[] }): boolean {
  const title = node.title.toLowerCase()
  const url = (node.url ?? '').toLowerCase()
  const own = tags.map((t) => t.toLowerCase())
  const kwOk = parsed.keywords.every(
    (k) => title.includes(k) || url.includes(k) || own.some((t) => t.includes(k)),
  )
  const tagOk = parsed.tags.every((t) => own.includes(t))
  return kwOk && tagOk
}

function search(roots: BookmarkNodeLike[], meta: Record<string, string[]>, parsed: { keywords: string[]; tags: string[] }): Hit[] {
  const hits: Hit[] = []
  const breadcrumb: string[] = []
  const walk = (nodes: BookmarkNodeLike[]) => {
    for (const node of nodes) {
      const kind = node.url !== undefined ? 'bookmark' : 'folder'
      if (matches(node, meta[node.id] ?? [], parsed)) {
        hits.push({
          id: node.id,
          title: node.title,
          url: node.url,
          kind,
          breadcrumb: [...breadcrumb],
          tags: meta[node.id] ?? [],
        })
        if (hits.length >= 50) return
      }
      if (kind === 'folder' && node.children) {
        breadcrumb.push(node.title)
        walk(node.children)
        breadcrumb.pop()
      }
    }
  }
  walk(roots)
  return hits
}

/**
 * 数据加载：content script 无权访问 chrome.bookmarks / chrome.tabs，
 * 统一经 chrome.runtime.sendMessage 由后台 SW 转发（书签树 + 标签元数据）。
 */
async function loadData(): Promise<{ roots: BookmarkNodeLike[]; meta: Record<string, string[]> }> {
  const response = (await chrome.runtime.sendMessage({
    type: 'linknest:search-data',
  })) as { ok?: boolean; roots?: BookmarkNodeLike[]; meta?: unknown; error?: string } | undefined
  if (!response?.ok || !Array.isArray(response.roots)) {
    throw new Error(response?.error ?? 'search data unavailable')
  }
  const meta: Record<string, string[]> = {}
  const doc = response.meta as { items?: Record<string, { tags?: string[] }> } | undefined
  for (const [id, item] of Object.entries(doc?.items ?? {})) {
    if (item?.tags?.length) meta[id] = item.tags
  }
  return { roots: response.roots, meta }
}

/** 打开新标签页（content script 无 chrome.tabs → SW 转发）。 */
function openInTab(url: string): void {
  void chrome.runtime.sendMessage({ type: 'linknest:open-tab', url })
}

/** 创建浮层（防重入：已存在则聚焦）。 */
async function createOverlay(): Promise<void> {
  if (window.__lnSearchOverlay) {
    ;(window.__lnSearchOverlay.querySelector('input') as HTMLInputElement | null)?.focus()
    return
  }

  const host = document.createElement('div')
  host.style.cssText = 'all:initial; position:fixed; inset:0; z-index:2147483647;'
  const shadow = host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = STYLE
  shadow.appendChild(style)

  const backdrop = document.createElement('div')
  backdrop.className = 'ln-backdrop'
  shadow.appendChild(backdrop)

  const panel = document.createElement('div')
  panel.className = 'ln-panel'
  backdrop.appendChild(panel)

  const input = document.createElement('input')
  input.className = 'ln-input'
  input.type = 'text'
  input.placeholder = '搜索标题、链接或标签（#标签）'
  panel.appendChild(input)

  const suggestBox = document.createElement('div')
  suggestBox.className = 'ln-tag-suggest'
  suggestBox.style.display = 'none'
  panel.appendChild(suggestBox)

  const list = document.createElement('div')
  list.className = 'ln-list'
  panel.appendChild(list)

  const foot = document.createElement('div')
  foot.className = 'ln-foot'
  panel.appendChild(foot)

  document.documentElement.appendChild(host)
  window.__lnSearchOverlay = host

  let data: { roots: BookmarkNodeLike[]; meta: Record<string, string[]> } | null = null
  let dataFailed = false
  let allTags: Array<{ tag: string; count: number }> = []
  let selected = 0
  let hits: Hit[] = []

  // Esc 兜底：焦点不在输入框（宿主页面劫持焦点）时也能关闭浮层。
  // 输入框内的 Esc 由 input keydown 处理并 stopPropagation，不会重复触发。
  const hostEscHandler = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    destroy()
  }

  const destroy = () => {
    if (!window.__lnSearchOverlay) return // 幂等：Esc 双路径（捕获兜底 + input 监听）安全。
    document.removeEventListener('keydown', hostEscHandler, true)
    host.remove()
    window.__lnSearchOverlay = undefined
  }

  document.addEventListener('keydown', hostEscHandler, true)

  const openHit = (hit: Hit) => {
    if (hit.kind === 'bookmark' && hit.url) {
      openInTab(hit.url)
    } else {
      openInTab(chrome.runtime.getURL(`index.html#focus=${encodeURIComponent(hit.id)}`))
    }
    destroy()
  }

  const render = () => {
    const parsed = parseQuery(input.value)
    hits = data ? search(data.roots, data.meta, parsed) : []
    if (selected >= hits.length) selected = Math.max(hits.length - 1, 0)
    list.textContent = ''
    if (hits.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'ln-empty'
      empty.textContent = dataFailed
        ? '加载失败，请重试'
        : input.value.trim()
          ? '无匹配结果'
          : '输入关键词搜索标题、链接或标签'
      list.appendChild(empty)
    } else {
      hits.forEach((hit, index) => {
        const row = document.createElement('button')
        row.type = 'button'
        row.className = `ln-hit${index === selected ? ' active' : ''}`
        const icon = document.createElement('span')
        icon.className = 'ln-hit-icon'
        icon.textContent = hit.kind === 'folder' ? '▸' : '★'
        const text = document.createElement('span')
        text.className = 'ln-hit-text'
        const title = document.createElement('div')
        title.className = 'ln-hit-title'
        title.textContent = hit.title
        const sub = document.createElement('div')
        sub.className = 'ln-hit-sub'
        sub.textContent = hit.url ?? hit.breadcrumb.join(' / ')
        text.append(title, sub)
        row.append(icon, text)
        hit.tags.slice(0, 2).forEach((tag) => {
          const chip = document.createElement('span')
          chip.className = 'ln-tag'
          chip.textContent = `#${tag}`
          row.appendChild(chip)
        })
        row.addEventListener('mousedown', (event) => event.preventDefault()) // 保持焦点。
        row.addEventListener('click', () => openHit(hit))
        row.addEventListener('mousemove', () => {
          if (selected !== index) {
            selected = index
            highlight()
          }
        })
        list.appendChild(row)
      })
    }
    foot.textContent = ''
    const count = document.createElement('span')
    count.textContent = hits.length > 0 ? `${hits.length} 个结果 · Enter 打开` : ' '
    const openEditor = document.createElement('button')
    openEditor.type = 'button'
    openEditor.textContent = '在编辑器中打开'
    openEditor.addEventListener('click', () => {
      openInTab(chrome.runtime.getURL('index.html'))
      destroy()
    })
    foot.append(count, openEditor)
  }

  const highlight = () => {
    list.querySelectorAll<HTMLElement>('.ln-hit').forEach((row, index) => {
      row.classList.toggle('active', index === selected)
    })
  }

  const renderSuggest = () => {
    const match = /(^|\s)#([^#\s]*)$/.exec(input.value)
    const prefix = match ? match[2].toLowerCase() : null
    suggestBox.textContent = ''
    if (prefix === null) {
      suggestBox.style.display = 'none'
      return
    }
    const candidates = allTags.filter((t) => t.tag.toLowerCase().startsWith(prefix)).slice(0, 10)
    if (candidates.length === 0) {
      suggestBox.style.display = 'none'
      return
    }
    candidates.forEach((item) => {
      const chip = document.createElement('button')
      chip.type = 'button'
      chip.textContent = `#${item.tag}`
      chip.addEventListener('mousedown', (event) => event.preventDefault())
      chip.addEventListener('click', () => {
        input.value = input.value.replace(/(^|\s)#[^#\s]*$/, `$1#${item.tag} `)
        input.focus()
        renderSuggest()
        render()
      })
      suggestBox.appendChild(chip)
    })
    suggestBox.style.display = 'block'
  }

  input.addEventListener('keydown', (event) => {
    event.stopPropagation()
    // 中文输入法组合期间：Enter 仅确认拼音，不触发打开/联想。
    if (event.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      destroy()
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      selected = Math.min(selected + 1, Math.max(hits.length - 1, 0))
      highlight()
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      selected = Math.max(selected - 1, 0)
      highlight()
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const hit = hits[selected]
      if (hit) openHit(hit)
    }
  })

  input.addEventListener('input', () => {
    selected = 0
    renderSuggest()
    render()
  })

  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) destroy()
  })

  void loadData()
    .then((loaded) => {
      data = loaded
      const counts = new Map<string, number>()
      for (const tags of Object.values(loaded.meta)) {
        for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
      }
      allTags = [...counts.entries()]
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
      render()
    })
    .catch((error) => {
      // 数据加载失败（API 异常）：显示错误态而非永远空列表。
      console.warn('[linknest] search overlay load failed:', error)
      dataFailed = true
      render()
    })

  input.focus()
}

void createOverlay()
