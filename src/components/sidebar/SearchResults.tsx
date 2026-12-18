import type { ReactNode } from 'react'
import { useI18n } from '../../hooks/use-i18n'
import type { SearchHit } from '../../features/search/search'

/**
 * 搜索结果列表（能力 N）：侧栏结果模式。
 * 标题命中片段高亮（<mark>）、面包屑路径、标签 chips；
 * 点击结果定位画布（保持搜索状态，便于连续查看）。
 */

/** 按关键词切分文本并高亮命中片段（大小写不敏感）。 */
function highlight(text: string, keywords: string[]): ReactNode {
  if (keywords.length === 0) return text
  const lower = text.toLowerCase()
  const ranges: Array<[number, number]> = []
  for (const k of keywords) {
    if (!k) continue
    let from = 0
    while (true) {
      const at = lower.indexOf(k, from)
      if (at === -1) break
      ranges.push([at, at + k.length])
      from = at + k.length
    }
  }
  if (ranges.length === 0) return text
  ranges.sort((a, b) => a[0] - b[0])
  const merged: Array<[number, number]> = []
  for (const r of ranges) {
    const last = merged[merged.length - 1]
    if (last && r[0] <= last[1]) {
      last[1] = Math.max(last[1], r[1])
    } else {
      merged.push([...r] as [number, number])
    }
  }
  const out: ReactNode[] = []
  let cursor = 0
  for (const [start, end] of merged) {
    if (start > cursor) out.push(text.slice(cursor, start))
    out.push(
      <mark key={start} className="rounded-sm bg-amber-200/80 px-0.5 text-inherit dark:bg-amber-400/30">
        {text.slice(start, end)}
      </mark>,
    )
    cursor = end
  }
  if (cursor < text.length) out.push(text.slice(cursor))
  return out
}

export interface SearchResultsProps {
  hits: SearchHit[]
  truncated: boolean
  keywords: string[]
  hasQuery: boolean
  onFocusResult: (id: string) => void
}

export function SearchResults({
  hits,
  truncated,
  keywords,
  hasQuery,
  onFocusResult,
}: SearchResultsProps) {
  const t = useI18n()

  if (!hasQuery) {
    return <p className="px-2 py-3 text-xs text-slate-400 dark:text-slate-500">{t('search.empty')}</p>
  }
  if (hits.length === 0) {
    return <p className="px-2 py-3 text-xs text-slate-400 dark:text-slate-500">{t('search.noResults')}</p>
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-2 py-1 text-[10px] text-slate-400 dark:text-slate-500">
        {t('search.resultCount', { count: hits.length })}
        {truncated && <span className="ml-1 text-amber-500">· {t('search.tooMany')}</span>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
        {hits.map((hit) => (
          <button
            key={hit.id}
            type="button"
            onClick={() => onFocusResult(hit.id)}
            className="flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-slate-200/60 dark:hover:bg-slate-700/60"
          >
            <span className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-200">
              <span className="shrink-0">
                {hit.kind === 'folder' ? (
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 text-indigo-400" fill="currentColor" aria-hidden="true">
                    <path d="M3.5 5.5A2.5 2.5 0 0 1 6 3h4.2a2 2 0 0 1 1.6.8l1.1 1.4H18A2.5 2.5 0 0 1 20.5 7.7v9.3a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 17V5.5Z" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 text-emerald-500" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" />
                  </svg>
                )}
              </span>
              <span className="truncate">{highlight(hit.title, keywords)}</span>
            </span>
            <span className="truncate pl-5 text-[10px] text-slate-400 dark:text-slate-500">
              {hit.breadcrumb.length > 0 ? `${hit.breadcrumb.join(' › ')} › ` : ''}
              {hit.url ? highlight(hit.url, keywords) : ''}
            </span>
            {hit.tags.length > 0 && (
              <span className="flex flex-wrap gap-1 pl-5">
                {hit.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full bg-slate-200/80 px-1.5 py-px text-[10px] text-slate-500 dark:bg-slate-700/80 dark:text-slate-300"
                  >
                    #{tag}
                  </span>
                ))}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  )
}
