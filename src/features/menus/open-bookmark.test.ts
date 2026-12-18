import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_TABS_PER_BATCH,
  copyText,
  openBookmarkInTab,
  openBookmarkInWindow,
  openBookmarksInTabs,
} from './open-bookmark'

beforeEach(() => {
  vi.unstubAllGlobals()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('openBookmarkInTab（扩展环境 chrome.tabs.create）', () => {
  it('调用 chrome.tabs.create（不读标签页内容，权限最小化）', async () => {
    const create = vi.fn(async () => ({}))
    vi.stubGlobal('chrome', { tabs: { create } })
    await openBookmarkInTab('https://example.com')
    expect(create).toHaveBeenCalledWith({ url: 'https://example.com', active: true })
  })

  it('chrome.tabs 不可用（mock 环境）→ window.open 降级；被拦截 → 抛错', async () => {
    vi.stubGlobal('chrome', {})
    const open = vi.fn(() => ({ closed: false }))
    vi.stubGlobal('open', open)
    await openBookmarkInTab('https://example.com')
    expect(open).toHaveBeenCalledWith('https://example.com', '_blank', 'noopener')

    vi.stubGlobal('open', vi.fn(() => null))
    await expect(openBookmarkInTab('https://example.com')).rejects.toThrow('popup blocked')
  })

  it('chrome.windows.create（在新窗口中打开）', async () => {
    const create = vi.fn(async () => ({}))
    vi.stubGlobal('chrome', { windows: { create } })
    await openBookmarkInWindow('https://example.com')
    expect(create).toHaveBeenCalledWith({ url: 'https://example.com' })
  })
})

describe('openBookmarksInTabs（批量打开：去重 + 顺序 + 上限）', () => {
  it('同 URL 去重、按传入顺序打开', async () => {
    const created: string[] = []
    vi.stubGlobal('chrome', {
      tabs: { create: vi.fn(async ({ url }: { url: string }) => created.push(url)) },
    })
    const result = await openBookmarksInTabs(['https://b.com', 'https://a.com', 'https://b.com'])
    expect(created).toEqual(['https://b.com', 'https://a.com'])
    expect(result).toEqual({ opened: 2, truncated: false })
  })

  it('超过上限 10：只开前 10 个并标记 truncated', async () => {
    const created: string[] = []
    vi.stubGlobal('chrome', {
      tabs: { create: vi.fn(async ({ url }: { url: string }) => created.push(url)) },
    })
    const urls = Array.from({ length: 15 }, (_, i) => `https://e${i}.com`)
    const result = await openBookmarksInTabs(urls)
    expect(created).toHaveLength(MAX_TABS_PER_BATCH)
    expect(result.truncated).toBe(true)
  })

  it('单个打开失败 → 抛错（调用方 notice「打开失败」）', async () => {
    vi.stubGlobal('chrome', {
      tabs: {
        create: vi.fn(async () => {
          throw new Error('blocked')
        }),
      },
    })
    await expect(openBookmarksInTabs(['https://a.com'])).rejects.toThrow('blocked')
  })
})

describe('copyText（复制链接/标题）', () => {
  it('调用 navigator.clipboard.writeText', async () => {
    const writeText = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    await copyText('https://example.com')
    expect(writeText).toHaveBeenCalledWith('https://example.com')
  })

  it('剪贴板失败 → 抛错（调用方 notice「复制失败」）', async () => {
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: vi.fn(async () => {
          throw new Error('denied')
        }),
      },
    })
    await expect(copyText('x')).rejects.toThrow('denied')
  })
})
