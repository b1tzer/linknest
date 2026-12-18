import { describe, expect, it } from 'vitest'
import { isBookmarkableUrl } from './quick-sources'

describe('isBookmarkableUrl', () => {
  it('http/https 可书签化', () => {
    expect(isBookmarkableUrl('https://github.com')).toBe(true)
    expect(isBookmarkableUrl('http://example.com')).toBe(true)
  })

  it('chrome:// / edge:// / 扩展自身页不可书签化', () => {
    expect(isBookmarkableUrl('chrome://settings')).toBe(false)
    expect(isBookmarkableUrl('edge://settings')).toBe(false)
    expect(isBookmarkableUrl('chrome-extension://abc123/index.html')).toBe(false)
    expect(isBookmarkableUrl('devtools://devtools/bundled/inspector.html')).toBe(false)
  })

  it('白名单协议可书签化', () => {
    expect(isBookmarkableUrl('ftp://ftp.example.com')).toBe(true)
    expect(isBookmarkableUrl('file:///tmp/a.html')).toBe(true)
    expect(isBookmarkableUrl('javascript:alert(1)')).toBe(true)
  })

  it('非法 URL 拒绝', () => {
    expect(isBookmarkableUrl('not-a-url')).toBe(false)
    expect(isBookmarkableUrl('')).toBe(false)
  })
})
