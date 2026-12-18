import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BOOKMARK_ICON,
  buildBookmarkNodeHtml,
  buildFolderNodeHtml,
  buildRootNodeHtml,
  escapeHtml,
  resolveDisplayMode,
  urlDisplayText,
} from './node-templates'

describe('escapeHtml', () => {
  it('转义标题/URL 中的 HTML 特殊字符', () => {
    expect(escapeHtml('<script>alert("x")</script>')).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;',
    )
    expect(escapeHtml("it's & <that>")).toBe('it&#39;s &amp; &lt;that&gt;')
  })
})

describe('buildRootNodeHtml', () => {
  it('只渲染 "/"（无图标与角标）', () => {
    const html = buildRootNodeHtml({ title: '/' })
    expect(html).toContain('ln-node-root')
    expect(html).toContain('/')
    expect(html).not.toContain('ln-node-icon')
    expect(html).not.toContain('ln-node-badge')
  })

  it('标题转义', () => {
    expect(buildRootNodeHtml({ title: '<b>' })).toContain('&lt;b&gt;')
  })
})

describe('buildFolderNodeHtml（detail / compact 两模式）', () => {
  it('detail：图标 + 标题 + 计数角标；count=0 无角标', () => {
    const html = buildFolderNodeHtml({ title: '开发', childBookmarkCount: 5, mode: 'detail' })
    expect(html).toContain('ln-node-folder')
    expect(html).toContain('开发')
    expect(html).toContain('ln-node-badge')
    expect(html).toContain('>5</span>')
    expect(html).not.toContain('ln-node-compact')

    const zero = buildFolderNodeHtml({ title: '空', childBookmarkCount: 0, mode: 'detail' })
    expect(zero).not.toContain('ln-node-badge')
  })

  it('compact：图标 + 标题，无角标', () => {
    const html = buildFolderNodeHtml({ title: '开发', childBookmarkCount: 5, mode: 'compact' })
    expect(html).toContain('ln-node-compact')
    expect(html).toContain('开发')
    expect(html).not.toContain('ln-node-badge')
  })

  it('默认（未传 mode）回落 detail；标题转义', () => {
    expect(buildFolderNodeHtml({ title: '开发', childBookmarkCount: 0 })).not.toContain(
      'ln-node-compact',
    )
    expect(buildFolderNodeHtml({ title: '<i>', childBookmarkCount: 0 })).toContain('&lt;i&gt;')
  })
})

describe('buildBookmarkNodeHtml（detail / compact 两模式）', () => {
  const base = {
    title: 'GitHub',
    url: 'https://github.com/org/repo',
    urlDisplay: 'github.com/org/repo',
  }

  it('detail：favicon + 标题 + URL 行', () => {
    const html = buildBookmarkNodeHtml({ ...base, mode: 'detail' })
    expect(html).toContain('ln-node-bookmark')
    expect(html).toContain('GitHub')
    expect(html).toContain('github.com/org/repo')
    expect(html).toContain('ln-node-url')
    expect(html).not.toContain('ln-node-compact')
  })

  it('compact：favicon + 标题，无 URL 行', () => {
    const html = buildBookmarkNodeHtml({ ...base, mode: 'compact' })
    expect(html).toContain('ln-node-compact')
    expect(html).toContain('GitHub')
    expect(html).not.toContain('ln-node-url')
  })

  it('无 favicon 解析结果时使用默认图标；有结果时带候选链属性', () => {
    const plain = buildBookmarkNodeHtml({ title: 'X', mode: 'detail' })
    expect(plain).toContain(DEFAULT_BOOKMARK_ICON.split(',')[0])
    expect(plain).not.toContain('data-favicon-host')

    const withFavicon = buildBookmarkNodeHtml({
      title: 'X',
      mode: 'detail',
      favicon: {
        src: 'chrome://favicon',
        host: 'x.com',
        candidates: ['chrome://favicon', 'https://s2/x.com'],
      },
    })
    expect(withFavicon).toContain('data-favicon-host="x.com"')
    expect(withFavicon).toContain('data-favicon-step="0"')
    expect(withFavicon).toContain('data-favicon-candidates="[')
  })

  it('标题/URL 转义', () => {
    const html = buildBookmarkNodeHtml({
      title: '<b>',
      url: 'https://x.com/<script>',
      urlDisplay: 'x.com/<script>',
      mode: 'detail',
    })
    expect(html).toContain('&lt;b&gt;')
    expect(html).toContain('x.com/&lt;script&gt;')
    expect(html).not.toContain('<script>')
  })
})

describe('resolveDisplayMode', () => {
  it('compact → compact；其余（detail/未知/undefined）→ detail', () => {
    expect(resolveDisplayMode('compact')).toBe('compact')
    expect(resolveDisplayMode('detail')).toBe('detail')
    expect(resolveDisplayMode('card')).toBe('detail')
    expect(resolveDisplayMode(undefined)).toBe('detail')
  })
})

describe('urlDisplayText', () => {
  it('显示主机名 + 首段路径', () => {
    expect(urlDisplayText('https://github.com/ssshooter/mind-elixir-core')).toBe(
      'github.com/ssshooter/mind-elixir-core',
    )
    expect(urlDisplayText('https://example.com')).toBe('example.com')
  })

  it('过长时省略号截断', () => {
    const long = 'https://example.com/' + 'a/'.repeat(40)
    const text = urlDisplayText(long)
    expect(text.length).toBeLessThanOrEqual(48)
    expect(text.endsWith('…')).toBe(true)
  })

  it('非法 URL 原样返回（截断兜底）', () => {
    expect(urlDisplayText('not a url')).toBe('not a url')
  })
})
