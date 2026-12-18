import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readClipboardUrl, urlToHost } from './clipboard'

describe('readClipboardUrl（剪贴板 URL 智能建书签，能力 F §1.4）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('navigator', { clipboard: { readText: vi.fn() } })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  function mockReadText(result: string | Promise<string>) {
    return vi.mocked(navigator.clipboard.readText).mockReturnValue(result as Promise<string>)
  }

  it('剪贴板是 http/https URL → 返回该 URL', async () => {
    mockReadText(Promise.resolve('https://example.com/path?q=1'))
    await expect(readClipboardUrl()).resolves.toBe('https://example.com/path?q=1')
  })

  it('多行剪贴板取第一行；首尾空白 trim', async () => {
    mockReadText(Promise.resolve('  https://example.com\n其余内容  '))
    await expect(readClipboardUrl()).resolves.toBe('https://example.com')
  })

  it('非 URL 内容 → null（降级建文件夹）', async () => {
    mockReadText(Promise.resolve('随便一段文字'))
    await expect(readClipboardUrl()).resolves.toBeNull()
  })

  it('非 http/https 协议（ftp/data/javascript）→ null', async () => {
    mockReadText(Promise.resolve('javascript:alert(1)'))
    await expect(readClipboardUrl()).resolves.toBeNull()
    mockReadText(Promise.resolve('ftp://example.com/x'))
    await expect(readClipboardUrl()).resolves.toBeNull()
  })

  it('读取超时 → null（静默降级）', async () => {
    mockReadText(
      new Promise<string>((resolve) => {
        setTimeout(() => resolve('https://slow.example'), 10_000)
      }),
    )
    const promise = readClipboardUrl(300)
    vi.advanceTimersByTime(300)
    await expect(promise).resolves.toBeNull()
  })

  it('权限被拒 / API 抛错 → null', async () => {
    mockReadText(Promise.reject(new DOMException('denied', 'NotAllowedError')))
    await expect(readClipboardUrl()).resolves.toBeNull()
  })

  it('API 不可用（无 readText）→ null', async () => {
    vi.stubGlobal('navigator', { clipboard: undefined })
    await expect(readClipboardUrl()).resolves.toBeNull()
    vi.stubGlobal('navigator', {})
    await expect(readClipboardUrl()).resolves.toBeNull()
  })
})

describe('urlToHost（URL → 书签默认标题）', () => {
  it('提取主机名（含端口）', () => {
    expect(urlToHost('https://example.com:8080/a/b')).toBe('example.com:8080')
    expect(urlToHost('https://react.dev/learn')).toBe('react.dev')
  })

  it('非法 URL 原样返回（防御）', () => {
    expect(urlToHost('不是网址')).toBe('不是网址')
  })
})
