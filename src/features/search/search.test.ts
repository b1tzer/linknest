import { describe, expect, it } from 'vitest'
import {
  MAX_SEARCH_RESULTS,
  filterTagSuggestions,
  parseSearchQuery,
  searchBookmarks,
} from './search'
import type { BookmarkNode } from '../../types/bookmarks'

const roots: BookmarkNode[] = [
  {
    id: 'bar',
    title: '书签栏',
    children: [
      {
        id: 'bar-dev',
        title: '开发工具',
        children: [
          { id: 'bm-react', title: 'React 官方文档', url: 'https://react.dev' },
          { id: 'bm-mdn', title: 'MDN Web Docs', url: 'https://developer.mozilla.org' },
        ],
      },
      { id: 'bm-github', title: 'GitHub', url: 'https://github.com' },
    ],
  },
  {
    id: 'other',
    title: '其他书签',
    children: [{ id: 'bm-dribbble', title: 'Dribbble', url: 'https://dribbble.com' }],
  },
]

const metadataById: Record<string, { bookmarkId: string; tags?: string[] }> = {
  'bm-react': { bookmarkId: 'bm-react', tags: ['前端', '工作'] },
  'bm-mdn': { bookmarkId: 'bm-mdn', tags: ['前端'] },
  'bm-github': { bookmarkId: 'bm-github', tags: ['工作'] },
}

describe('parseSearchQuery', () => {
  it('空格分隔关键词 + # 标签', () => {
    expect(parseSearchQuery('react #工作 前端')).toEqual({
      keywords: ['react', '前端'],
      tags: ['工作'],
    })
  })

  it('纯 # 不算标签；词中 # 按普通词', () => {
    expect(parseSearchQuery('#')).toEqual({ keywords: [], tags: [] })
    expect(parseSearchQuery('a#b')).toEqual({ keywords: ['a#b'], tags: [] })
  })

  it('标签忽略大小写去重', () => {
    expect(parseSearchQuery('#工作 #WORK')).toEqual({ keywords: [], tags: ['工作', 'WORK'] })
  })

  it('空输入', () => {
    expect(parseSearchQuery('   ')).toEqual({ keywords: [], tags: [] })
  })
})

describe('searchBookmarks', () => {
  it('标题命中（大小写不敏感）', () => {
    const { hits } = searchBookmarks(roots, parseSearchQuery('react'), metadataById)
    expect(hits.map((h) => h.id)).toEqual(['bm-react'])
  })

  it('URL 命中', () => {
    const { hits } = searchBookmarks(roots, parseSearchQuery('dribbble.com'), metadataById)
    expect(hits.map((h) => h.id)).toEqual(['bm-dribbble'])
  })

  it('标签命中', () => {
    const { hits } = searchBookmarks(roots, parseSearchQuery('工作'), metadataById)
    expect(hits.map((h) => h.id).sort()).toEqual(['bm-github', 'bm-react'])
  })

  it('多关键词 AND 语义', () => {
    const { hits } = searchBookmarks(roots, parseSearchQuery('react mdn'), metadataById)
    expect(hits).toEqual([])
    const both = searchBookmarks(roots, parseSearchQuery('react dev'), metadataById)
    expect(both.hits.map((h) => h.id)).toEqual(['bm-react'])
  })

  it('# 标签过滤 AND 语义（多标签叠加）', () => {
    const { hits } = searchBookmarks(roots, parseSearchQuery('#前端 #工作'), metadataById)
    expect(hits.map((h) => h.id)).toEqual(['bm-react'])
  })

  it('关键词 + 标签组合过滤', () => {
    const { hits } = searchBookmarks(roots, parseSearchQuery('react #前端'), metadataById)
    expect(hits.map((h) => h.id)).toEqual(['bm-react'])
  })

  it('文件夹命中且带面包屑；书签带路径', () => {
    const { hits } = searchBookmarks(roots, parseSearchQuery('开发工具'), metadataById)
    expect(hits[0].id).toBe('bar-dev')
    expect(hits[0].breadcrumb).toEqual(['书签栏'])
    const mdn = searchBookmarks(roots, parseSearchQuery('mdn'), metadataById)
    expect(mdn.hits[0].breadcrumb).toEqual(['书签栏', '开发工具'])
  })

  it('类型过滤：仅书签 / 仅文件夹', () => {
    const { hits } = searchBookmarks(roots, parseSearchQuery('react'), metadataById, {
      kind: 'folder',
    })
    expect(hits).toEqual([])
    const folders = searchBookmarks(roots, parseSearchQuery('书签'), metadataById, {
      kind: 'folder',
    })
    expect(folders.hits.map((h) => h.id).sort()).toEqual(['bar', 'other'])
  })

  it('结果上限与截断标记', () => {
    const big: BookmarkNode[] = [
      {
        id: 'r',
        title: 'root',
        children: Array.from({ length: MAX_SEARCH_RESULTS + 10 }, (_, i) => ({
          id: `bm-${i}`,
          title: `common-${i}`,
          url: `https://x.com/${i}`,
        })),
      },
    ]
    const { hits, truncated } = searchBookmarks(big, parseSearchQuery('common'), {})
    expect(hits.length).toBe(MAX_SEARCH_RESULTS)
    expect(truncated).toBe(true)
  })
})

describe('filterTagSuggestions', () => {
  const allTags = [
    { tag: '前端', count: 3 },
    { tag: '工作', count: 2 },
    { tag: '学习', count: 1 },
  ]

  it('空输入返回全部（按频次）', () => {
    expect(filterTagSuggestions(allTags, '').map((t) => t.tag)).toEqual(['前端', '工作', '学习'])
  })

  it('按前缀过滤（大小写不敏感）', () => {
    expect(filterTagSuggestions(allTags, 'FRONT').map((t) => t.tag)).toEqual([])
    expect(filterTagSuggestions(allTags, '前').map((t) => t.tag)).toEqual(['前端'])
  })
})
