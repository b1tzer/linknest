/**
 * 搜索 Popup（能力 N：浏览器级快捷键 Ctrl/Cmd+Shift+K 弹出的「大搜索框」）。
 *
 * 形态：工具栏下方弹出面板（行业共识，Raindrop 同款），不跳转编辑器页、
 * 不注入页面（chrome:// 等特殊页面同样可用、零新权限）。
 *
 * 行为：
 *  - 打开即聚焦输入框，直接输入搜索（标题 / URL / 标签，AND 语义）；
 *  - ↑/↓ 选择结果、Enter / 单击 = 新标签页打开、Esc 关闭（popup 失焦自动关）；
 *  - # 前缀标签联想（与编辑器内搜索一致）；
 *  - 底部「在编辑器中打开」按钮进入完整编辑器。
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  filterTagSuggestions,
  parseSearchQuery,
  searchBookmarks,
  MAX_SEARCH_RESULTS,
  type SearchHit,
} from '../../features/search/search'
import type { BookmarkMetadata, BookmarkNode } from '../../types/bookmarks'

interface LoadedData {
  roots: BookmarkNode[]
  metadataById: Record<string, BookmarkMetadata>
  allTags: Array<{ tag: string; count: number }>
}

/** 直读浏览器书签 + 元数据（popup 生命周期短，每次打开重新加载，数据最新）。 */
async function loadData(): Promise<LoadedData> {
  const roots = (await chrome.bookmarks.getTree()) as BookmarkNode[]
  const metadataById: Record<string, BookmarkMetadata> = {}
  const tagCount = new Map<string, number>()
  try {
    const raw = await chrome.storage.local.get('linknest:meta:v1')
    const doc = raw['linknest:meta:v1'] as { items?: Record<string, { tags?: string[] }> } | undefined
    for (const [id, meta] of Object.entries(doc?.items ?? {})) {
      metadataById[id] = { bookmarkId: id, tags: meta?.tags ?? [] }
      for (const tag of meta?.tags ?? []) {
        tagCount.set(tag, (tagCount.get(tag) ?? 0) + 1)
      }
    }
  } catch {
    // 元数据缺失不影响搜索（仅无标签维度）。
  }
  const allTags = [...tagCount.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
  return { roots, metadataById, allTags }
}

export function SearchPopup() {
  const [data, setData] = useState<LoadedData | null>(null)
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    void loadData().then(setData)
    inputRef.current?.focus()
  }, [])

  const parsed = useMemo(() => parseSearchQuery(query), [query])

  // # 联想：光标位于词首 # 之后（简化：以最后一个 # 起始词判定）。
  const hashInput = useMemo(() => {
    const match = /(^|\s)#([^#\s]*)$/.exec(query)
    return match ? match[2] : null
  }, [query])
  const suggestions = useMemo(
    () => (hashInput !== null && data ? filterTagSuggestions(data.allTags, hashInput) : []),
    [hashInput, data],
  )
  const suggestOpen = hashInput !== null && suggestions.length > 0

  const outcome = useMemo(
    () =>
      data
        ? searchBookmarks(data.roots, parsed, data.metadataById, { kind: 'all' })
        : { hits: [], truncated: false },
    [data, parsed],
  )
  const hits = outcome.hits

  const openHit = (hit: SearchHit) => {
    if (hit.kind === 'bookmark' && hit.url) {
      void chrome.tabs.create({ url: hit.url })
    } else {
      // 文件夹 → 打开编辑器页并定位该节点（hash 通道，无消息时序问题）。
      void chrome.tabs.create({
        url: chrome.runtime.getURL(`index.html#focus=${encodeURIComponent(hit.id)}`),
      })
    }
    window.close()
  }

  const openEditor = () => {
    void chrome.tabs.create({ url: chrome.runtime.getURL('index.html') })
    window.close()
  }

  const applySuggestion = (tag: string) => {
    setQuery((prev) => prev.replace(/(^|\s)#[^#\s]*$/, `$1#${tag} `))
    inputRef.current?.focus()
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (suggestOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      setSelectedIndex(-1) // 联想打开时不导航结果。
      return
    }
    if (suggestOpen && event.key === 'Enter') {
      event.preventDefault()
      const pick = suggestions[0]
      if (pick) applySuggestion(pick.tag)
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setSelectedIndex((i) => Math.min(i + 1, Math.max(hits.length - 1, 0)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setSelectedIndex((i) => Math.max(i - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const hit = hits[selectedIndex]
      if (hit) openHit(hit)
    }
  }

  const truncated = outcome.truncated

  return (
    <div className="flex w-[440px] flex-col bg-white text-slate-800 dark:bg-slate-900 dark:text-slate-100">
      {/* 大搜索框 */}
      <div className="border-b border-slate-200 p-3 dark:border-slate-800">
        <input
          ref={inputRef}
          type="text"
          value={query}
          placeholder="搜索标题、链接或标签（#标签）"
          onChange={(e) => {
            setQuery(e.target.value)
            setSelectedIndex(0) // 查询变化即重置选中（首条高亮）。
          }}
          onKeyDown={handleKeyDown}
          className="h-10 w-full rounded-lg border border-indigo-300 bg-indigo-50/50 px-3.5 text-sm outline-none ring-0 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/25 dark:border-indigo-700 dark:bg-indigo-500/10 dark:placeholder:text-slate-500"
        />
        {/* # 标签联想 */}
        {suggestOpen && (
          <div className="mt-1.5 overflow-hidden rounded-md border border-slate-200 dark:border-slate-700">
            {suggestions.map((item, index) => (
              <button
                key={item.tag}
                type="button"
                onMouseDown={(e) => e.preventDefault() /* 保持输入框焦点 */}
                onClick={() => applySuggestion(item.tag)}
                className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-xs ${
                  index === 0
                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200'
                    : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <span>#{item.tag}</span>
                <span className="text-[10px] text-slate-400">{item.count}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 结果列表 */}
      <div className="max-h-72 min-h-24 overflow-y-auto">
        {data === null ? (
          <p className="px-4 py-6 text-center text-xs text-slate-400">…</p>
        ) : hits.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-slate-400">
            {query.trim() ? '无匹配结果' : '输入关键词搜索标题、链接或标签'}
          </p>
        ) : (
          hits.map((hit, index) => (
            <button
              key={hit.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => openHit(hit)}
              onMouseEnter={() => setSelectedIndex(index)}
              className={`flex w-full items-center gap-2.5 px-3 py-2 text-left ${
                index === selectedIndex
                  ? 'bg-indigo-50 dark:bg-indigo-500/15'
                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
              }`}
            >
              {/* 图标：文件夹 / 书签 */}
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-slate-100 text-slate-400 dark:bg-slate-800">
                {hit.kind === 'folder' ? (
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true">
                    <path d="M3.5 5.5A2.5 2.5 0 0 1 6 3h4.2a2 2 0 0 1 1.6.8l1.1 1.4H18A2.5 2.5 0 0 1 20.5 7.7v9.3a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 17V5.5Z" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" />
                  </svg>
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium">{hit.title}</span>
                <span className="block truncate text-[10px] text-slate-400 dark:text-slate-500">
                  {hit.url ?? hit.breadcrumb.join(' / ')}
                </span>
              </span>
              {hit.tags.length > 0 && (
                <span className="flex shrink-0 gap-1">
                  {hit.tags.slice(0, 2).map((tag) => (
                    <span
                      key={tag}
                      className="rounded bg-indigo-100 px-1.5 py-0.5 text-[9px] text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300"
                    >
                      #{tag}
                    </span>
                  ))}
                </span>
              )}
            </button>
          ))
        )}
      </div>

      {/* 底部：结果计数 + 编辑器入口 */}
      <div className="flex items-center justify-between border-t border-slate-200 px-3 py-2 dark:border-slate-800">
        <span className="text-[10px] text-slate-400 dark:text-slate-500">
          {data === null
            ? ' '
            : truncated
              ? `结果过多（前 ${MAX_SEARCH_RESULTS} 条），请细化关键词`
              : hits.length > 0
                ? `${hits.length} 个结果 · Enter 打开`
                : ' '}
        </span>
        <button
          type="button"
          onClick={openEditor}
          className="rounded-md px-2 py-1 text-[10px] font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/10"
        >
          在编辑器中打开
        </button>
      </div>
    </div>
  )
}
