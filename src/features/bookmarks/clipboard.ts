/**
 * 剪贴板 URL 读取（能力 F §1.4：内联新建前智能识别剪贴板 URL 建书签）。
 *
 * 异常降级（全部静默）：权限被拒 / API 不可用 / 内容非 URL / 读取超时
 * → 返回 null，调用方降级为建文件夹，不阻塞不报错。
 */

const DEFAULT_TIMEOUT_MS = 300

/**
 * 读取剪贴板第一行，是 http/https URL 时返回该 URL，否则返回 null。
 * @param timeoutMs 读取超时（默认 300ms）。
 */
export async function readClipboardUrl(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) return null
    const text = await Promise.race([
      navigator.clipboard.readText(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('clipboard read timeout')), timeoutMs),
      ),
    ])
    const line = text.trim().split('\n')[0]?.trim() ?? ''
    if (!/^https?:\/\//i.test(line)) return null
    const parsed = new URL(line)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return line
  } catch {
    return null
  }
}

/** 从 URL 提取主机名（含端口）作为书签默认标题。 */
export function urlToHost(url: string): string {
  try {
    const parsed = new URL(url)
    return parsed.host
  } catch {
    return url
  }
}
