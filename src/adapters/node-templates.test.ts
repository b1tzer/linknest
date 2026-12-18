import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BOOKMARK_ICON,
  buildBookmarkNodeHtml,
  buildFolderNodeHtml,
  buildRootNodeHtml,
  escapeHtml,
  urlDisplayText,
} from './node-templates'

describe('escapeHtml', () => {
  it('转义所有 HTML 特殊字符（防注入）', () => {
    expect(escapeHtml('<img src=x onerror=alert(1)>')).toBe(
      '&lt;img src=x onerror=alert(1)&gt;',
    )
    expect(escapeHtml(`a"b'c&d`)).toBe('a&quot;b&#39;c&amp;d')
  })
})

describe('buildFolderNodeHtml', () => {
  it('包含文件夹图标、转义后的标题与计数角标', () => {
    const html = buildFolderNodeHtml({ title: '开发 <工具>', childBookmarkCount: 12 })
    expect(html).toContain('ln-node-folder')
    expect(html).toContain('开发 &lt;工具&gt;')
    expect(html).toContain('ln-node-badge')
    expect(html).toContain('12')
  })

  it('空文件夹不渲染角标', () => {
    const html = buildFolderNodeHtml({ title: '空', childBookmarkCount: 0 })
    expect(html).not.toContain('ln-node-badge')
  })
})

describe('buildRootNodeHtml', () => {
  it('渲染 "/" 标题、根节点图标与书签总数角标', () => {
    const html = buildRootNodeHtml({ title: '/', childBookmarkCount: 30 })
    expect(html).toContain('ln-node-root')
    expect(html).toContain('ln-node-icon-root')
    expect(html).toContain('ln-node-badge')
    expect(html).toContain('30')
  })

  it('无书签时不渲染角标', () => {
    const html = buildRootNodeHtml({ title: '/', childBookmarkCount: 0 })
    expect(html).not.toContain('ln-node-badge')
  })
})

describe('buildBookmarkNodeHtml', () => {
  it('注入 favicon 候选链数据属性（错误链兜底与后台填充用）', () => {
    const html = buildBookmarkNodeHtml({
      title: 'GitHub',
      url: 'https://github.com',
      favicon: {
        src: 'chrome://favicon/size/32@2x/https://github.com',
        host: 'github.com',
        candidates: ['chrome://favicon/size/32@2x/https://github.com', 'https://s2/x'],
      },
    })
    expect(html).toContain('data-favicon-host="github.com"')
    expect(html).toContain('data-favicon-step="0"')
    expect(html).toContain('data-favicon-candidates="[&quot;chrome://favicon/size/32@2x/https://github.com&quot;,&quot;https://s2/x&quot;]"')
  })

  it('包含 favicon 与默认图标兜底、标题与 URL 展示行', () => {
    const html = buildBookmarkNodeHtml({
      title: 'GitHub',
      url: 'https://github.com',
      urlDisplay: 'github.com',
    })
    expect(html).toContain('ln-node-bookmark')
    expect(html).toContain('ln-favicon')
    expect(html).toContain(DEFAULT_BOOKMARK_ICON)
    expect(html).toContain('github.com')
  })

  it('自定义图标优先于默认图标', () => {
    const html = buildBookmarkNodeHtml({ title: 'X', iconUrl: 'https://x/favicon.ico' })
    expect(html).toContain('https://x/favicon.ico')
  })

  it('标题中的 HTML 被转义', () => {
    const html = buildBookmarkNodeHtml({ title: '<script>alert(1)</script>' })
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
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
