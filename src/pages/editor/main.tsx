import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Mind Elixir 样式需先于 Linknest 覆盖样式加载。
import 'mind-elixir/style.css'
import '../../styles/index.css'
import { EditorPage } from './EditorPage'

// ----------------------------------------------------------------------
// 开发热重载（仅 LINKNEST_HOT_RELOAD=1 的开发构建且扩展环境）：
// 轮询 build-info.json 的构建标记，发现新构建即 chrome.runtime.reload()
// 重载整个扩展（编辑器页 + Service Worker），实现「改代码 → 保存 →
// 数秒内扩展自动更新」。生产构建该代码被 tree-shake 剔除。
// ----------------------------------------------------------------------
if (import.meta.env.LINKNEST_HOT_RELOAD) {
  const runtime = (globalThis as { chrome?: { runtime?: unknown } }).chrome?.runtime as
    | { getURL?: (path: string) => string; reload?: () => void }
    | undefined
  if (runtime?.getURL && runtime?.reload) {
    const url = runtime.getURL('build-info.json')
    let lastStamp: string | null = null
    const poll = async () => {
      try {
        const res = await fetch(`${url}?t=${Date.now()}`)
        if (!res.ok) return
        const info = (await res.json()) as { stamp?: string }
        if (!info.stamp) return
        if (lastStamp === null) {
          lastStamp = info.stamp
        } else if (lastStamp !== info.stamp) {
          console.info('[linknest] new build detected, reloading extension')
          runtime.reload?.()
        }
      } catch {
        // 非扩展环境（普通浏览器 dev server）无此文件，静默。
      }
    }
    void poll()
    setInterval(poll, 1500)
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <EditorPage />
  </StrictMode>,
)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <EditorPage />
  </StrictMode>,
)
