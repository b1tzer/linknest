import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, type Plugin } from 'vitest/config'
import { fileURLToPath } from 'node:url'

const dirname = fileURLToPath(new URL('.', import.meta.url))

/**
 * 开发热重载标记文件（build-info.json）：
 * 每次构建写入时间戳，扩展页面在开发模式（--mode development）下轮询该文件，
 * 发现变化即调用 chrome.runtime.reload() 自动重载整个扩展（页面 + SW）。
 */
function buildInfoPlugin(): Plugin {
  return {
    name: 'linknest:build-info',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'build-info.json',
        source: JSON.stringify({ stamp: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }),
      })
    },
  }
}

/**
 * Linknest 构建配置。
 *
 * 多入口：
 *  - editor:     扩展编辑器页面（index.html → src/pages/editor/main.tsx）
 *  - background: Manifest V3 Service Worker（输出为无 hash 的 background.js，
 *                与 manifest.json 中 "background.service_worker" 对齐）
 *
 * 产物直接以「加载已解压的扩展程序」方式装入 Chrome / Edge（dist/ 目录）。
 */
export default defineConfig({
  base: '',
  plugins: [react(), tailwindcss(), buildInfoPlugin()],
  // 开发热重载开关：LINKNEST_HOT_RELOAD=1 vite build --watch 时注入 true，
  // 扩展页据此轮询 build-info.json 并 chrome.runtime.reload()。
  // 注意：vite build 下 import.meta.env.DEV 恒为 false（--mode 只影响
  // .env 文件加载），因此用自定义变量。
  define: {
    'import.meta.env.LINKNEST_HOT_RELOAD': JSON.stringify(
      process.env.LINKNEST_HOT_RELOAD === '1',
    ),
  },
  build: {
    target: 'chrome111',
    rollupOptions: {
      input: {
        editor: `${dirname}index.html`,
        'search-overlay': `${dirname}src/content/search-overlay.ts`,
        background: `${dirname}src/background/index.ts`,
      },
      output: {
        entryFileNames: (chunk) => {
          if (chunk.name === 'background') return 'background.js'
          // content script 由 chrome.scripting.executeScript 按文件名注入，
          // 需要固定文件名（IIFE 自包含，无共享 chunk）。
          if (chunk.name === 'search-overlay') return 'search-overlay.js'
          return 'assets/[name]-[hash].js'
        },
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
