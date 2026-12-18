/**
 * 书签搜索（能力 N：标题 / URL / 标签全文搜索 + 类型过滤）。
 *
 * 纯函数层，与 UI 解耦：
 *  - parseSearchQuery：# 前缀词解析为标签过滤，其余为关键词（AND 语义）；
 *  - searchBookmarks：扁平化书签树（带面包屑路径），按关键词 AND +
 *    标签 AND 匹配；大小写不敏感；结果上限 200（大数据量保护）。
 */

import type { BookmarkMetadata, BookmarkNode } from '../../types/bookmarks'
import { bookmarkKind } from '../../types/bookmarks'

/** 解析后的搜索查询。 */
export interface ParsedQuery {
  /** 普通关键词（全部命中，AND；大小写不敏感）。 */
  keywords: string[]
  /** # 前缀标签过滤（全部命中，AND）。 */
  tags: string[]
}

/** 搜索结果条目。 */
export interface SearchHit {
  id: string
  title: string
  url?: string
  kind: 'folder' | 'bookmark'
  /** 根 → 直接父的标题路径（不含自身，用于结果面包屑）。 */
  breadcrumb: string[]
  /** 节点标签（命中标签置前展示）。 */
  tags: string[]
}

/** 结果上限（超出返回 truncated 标记，UI 提示细化关键词）。 */
export const MAX_SEARCH_RESULTS = 200

export interface SearchOutcome {
  hits: SearchHit[]
  truncated: boolean
}

/**
 * 解析搜索输入：
 *  - 以 # 开头的词（`#工作`）→ 标签过滤（去 # 后非空才算，忽略大小写去重）；
 *  - 其余空格分隔词 → 关键词；
 *  - 词中间出现 #（`a#b`）按普通词处理。
 */
export function parseSearchQuery(text: string): ParsedQuery {
  const keywords: string[] = []
  const tags: string[] = []
  const tagSeen = new Set<string>()
  for (const raw of text.split(/\s+/)) {
    const word = raw.trim()
    if (!word) continue
    if (word.startsWith('#')) {
      // 纯 "#" 无意义，丢弃；"#标签" 进入标签过滤。
      if (word.length > 1) {
        const tag = word.slice(1)
        const lower = tag.toLowerCase()
        if (!tagSeen.has(lower)) {
          tagSeen.add(lower)
          tags.push(tag)
        }
      }
    } else {
      keywords.push(word)
    }
  }
  return { keywords, tags }
}

/** 单节点是否命中关键词（标题 / URL / 标签）。 */
function matchesKeywords(
  node: BookmarkNode,
  meta: BookmarkMetadata | undefined,
  keywords: string[],
): boolean {
  if (keywords.length === 0) return true
  const title = node.title.toLowerCase()
  const url = (node.url ?? '').toLowerCase()
  const tags = (meta?.tags ?? []).map((tag) => tag.toLowerCase())
  return keywords.every(
    (k) => title.includes(k) || url.includes(k) || tags.some((tag) => tag.includes(k)),
  )
}

/** 单节点是否命中标签过滤（AND：拥有全部过滤标签）。 */
function matchesTags(meta: BookmarkMetadata | undefined, tags: string[]): boolean {
  if (tags.length === 0) return true
  const own = new Set((meta?.tags ?? []).map((tag) => tag.toLowerCase()))
  return tags.every((tag) => own.has(tag.toLowerCase()))
}

/**
 * 搜索书签树。
 * @param roots 浏览器书签根
 * @param query 解析后的查询
 * @param metadataById 书签 ID → 元数据（标签）
 * @param options.kind 类型过滤（全部 / 书签 / 文件夹）
 */
export function searchBookmarks(
  roots: BookmarkNode[],
  query: ParsedQuery,
  metadataById: Record<string, BookmarkMetadata>,
  options: { kind?: 'all' | 'folder' | 'bookmark' } = {},
): SearchOutcome {
  const kind = options.kind ?? 'all'
  const hits: SearchHit[] = []
  const keywordList = query.keywords.map((k) => k.toLowerCase())
  const breadcrumb: string[] = []

  const walk = (nodes: BookmarkNode[]) => {
    if (hits.length >= MAX_SEARCH_RESULTS) return
    for (const node of nodes) {
      const nodeKind = bookmarkKind(node)
      if (kind !== 'all' && kind !== nodeKind) {
        // 类型过滤：文件夹仍需下钻（其子书签可能命中）。
        if (nodeKind === 'folder' && node.children) walk(node.children)
        continue
      }
      const meta = metadataById[node.id]
      if (matchesKeywords(node, meta, keywordList) && matchesTags(meta, query.tags)) {
        hits.push({
          id: node.id,
          title: node.title,
          url: node.url,
          kind: nodeKind,
          breadcrumb: [...breadcrumb],
          tags: [...(meta?.tags ?? [])],
        })
        if (hits.length >= MAX_SEARCH_RESULTS) return
      }
      if (nodeKind === 'folder' && node.children) {
        breadcrumb.push(node.title)
        walk(node.children)
        breadcrumb.pop()
      }
    }
  }

  walk(roots)
  return { hits, truncated: hits.length >= MAX_SEARCH_RESULTS }
}

/** 标签联想候选（能力 N：# 前缀弹出，按频次排序后按输入前缀过滤）。 */
export function filterTagSuggestions(
  allTags: Array<{ tag: string; count: number }>,
  input: string,
  limit = 8,
): Array<{ tag: string; count: number }> {
  const prefix = input.toLowerCase()
  return allTags
    .filter((t) => !prefix || t.tag.toLowerCase().startsWith(prefix))
    .slice(0, limit)
}
