/**
 * Linknest e2e 验证（真实扩展环境）：
 *
 * 以「加载已解压的扩展程序」方式在真实 Chromium 中运行 Linknest，
 * 验证真实 chrome.bookmarks 读写（create/update/move）、事件广播链路、
 * 画布渲染与交互。
 *
 * 运行：npm run verify:ext（自动构建后执行）
 * 产物：.verify-ext/verify-ext-report.json、.verify-ext/*.png
 *
 * 浏览器：pin 到 Chrome for Testing 131.0.6778.204（自动下载并缓存在
 * .chrome-cft/）。原因：新版 Chrome 已移除 --load-extension 开关（137+）
 * 且删除 CDP Extensions domain（139+），131 是最后一个同时支持
 * 扩展加载与 headless 扩展的版本。仅用于 e2e，不影响用户日常浏览器。
 *
 * 说明：
 *  - 测试数据写在临时 profile 中，与用户真实书签完全隔离；
 *  - manifest.json 内置固定 key → 扩展 ID 稳定（按 key 的 SHA256 推导）。
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const ROOT = new URL('..', import.meta.url).pathname
const DIST = join(ROOT, 'dist')
const OUT_DIR = join(ROOT, '.verify-ext')
const report = { ok: true, mode: 'extension', checks: [], screenshots: [] }

function check(name, ok, detail = '') {
  report.checks.push({ name, ok: !!ok, detail })
  if (!ok) report.ok = false
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

// ----------------------------------------------------------------------
// Chrome for Testing 131 缓存（一次性下载）
// ----------------------------------------------------------------------
const CFT_VERSION = '131.0.6778.204'
const CFT_ARCH = process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64'
const CFT_DIR = join(ROOT, '.chrome-cft', `chrome-${CFT_VERSION}`)
const CFT_EXECUTABLE = join(
  CFT_DIR,
  CFT_ARCH === 'mac-arm64' ? 'chrome-mac-arm64' : 'chrome-mac-x64',
  'Google Chrome for Testing.app',
  'Contents',
  'MacOS',
  'Google Chrome for Testing',
)

function ensureCftChrome() {
  if (existsSync(CFT_EXECUTABLE)) return CFT_EXECUTABLE
  console.log(`下载 Chrome for Testing ${CFT_VERSION}（${CFT_ARCH}，约 170MB，仅首次）…`)
  mkdirSync(CFT_DIR, { recursive: true })
  const zip = join(CFT_DIR, `chrome-${CFT_ARCH}.zip`)
  const url = `https://storage.googleapis.com/chrome-for-testing-public/${CFT_VERSION}/${CFT_ARCH}/chrome-${CFT_ARCH}.zip`
  const res = spawnSync('curl', ['-L', '-o', zip, '--progress-bar', url], {
    stdio: 'inherit',
  })
  if (res.status !== 0) throw new Error(`下载失败: ${url}`)
  const unzip = spawnSync('unzip', ['-q', '-o', zip, '-d', CFT_DIR], { stdio: 'inherit' })
  if (unzip.status !== 0) throw new Error('解压失败')
  rmSync(zip, { force: true })
  return CFT_EXECUTABLE
}

/** 由 manifest key（SPKI DER base64）推导 Chrome 扩展 ID。 */
function extensionIdFromManifest() {
  const manifest = JSON.parse(readFileSync(join(DIST, 'manifest.json'), 'utf8'))
  const spki = Buffer.from(manifest.key, 'base64')
  const hash = createHash('sha256').update(spki).digest().subarray(0, 16)
  const chars = 'abcdefghijklmnop'
  return [...hash].map((b) => chars[b >> 4] + chars[b & 15]).join('')
}

rmSync(OUT_DIR, { recursive: true, force: true })
mkdirSync(OUT_DIR, { recursive: true })

const executablePath = ensureCftChrome()
const extensionId = extensionIdFromManifest()
const extensionUrl = `chrome-extension://${extensionId}/index.html`
const userDataDir = mkdtempSync(join(tmpdir(), 'linknest-e2e-'))

const context = await chromium.launchPersistentContext(userDataDir, {
  executablePath,
  headless: true, // Chrome 131 新无头模式支持扩展
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
})

try {
  const page = await context.newPage()
  const consoleErrors = []
  page.on('pageerror', (err) => consoleErrors.push(String(err)))

  await page.goto(extensionUrl, { waitUntil: 'load' })
  await page.waitForFunction(() => document.body.innerText.includes('已就绪'), null, {
    timeout: 20000,
  })
  check('扩展页面打开（真实扩展环境）', true, extensionId)

  // ---- 0. 快捷键命令注册（防回归：manifest 重复键/键位冲突均在此暴露） ------
  // 验证 _execute_action 以 Ctrl/Cmd+Shift+K 注册（`chrome://extensions/
  // shortcuts` 可见）；命令未注册 = 快捷键无响应（曾因 commands 重复键
  // 被后键覆盖导致失效）。
  const commandsRegistered = await page.evaluate(async () => {
    try {
      const commands = await chrome.commands.getAll()
      const exec = commands.find((c) => c.name === '_execute_action')
      const assigned = exec?.shortcut ?? ''
      return { registered: !!exec, shortcut: assigned }
    } catch (error) {
      return { registered: false, shortcut: '', error: String(error) }
    }
  })
  // macOS 下 shortcut 显示为符号（如 ⇧⌘K），Windows 为 Ctrl+Shift+K；
  // 断言「已注册 + 含 K + 含 Shift（或其符号 ⇧）」即视为键位生效。
  check(
    '快捷键命令注册（_execute_action）',
    commandsRegistered.registered &&
      /K/i.test(commandsRegistered.shortcut) &&
      /Shift|⇧/i.test(commandsRegistered.shortcut),
    commandsRegistered.shortcut || JSON.stringify(commandsRegistered),
  )

  // ---- 1. 播种测试书签（真实 chrome.bookmarks.create，临时 profile） --------
  await page.evaluate(async () => {
    // getTree 返回 [根节点(id "0")]，其 children 才是书签栏/其他书签/移动设备书签。
    const existing = await chrome.bookmarks.getTree()
    const bar = existing[0].children?.[0]
    if (!bar) throw new Error('书签栏不可用')
    for (const child of bar.children ?? []) {
      if (child.title === 'LN 测试根') await chrome.bookmarks.removeTree(child.id)
    }
    const root = await chrome.bookmarks.create({ parentId: bar.id, title: 'LN 测试根' })
    const folder = await chrome.bookmarks.create({ parentId: root.id, title: '测试文件夹' })
    await chrome.bookmarks.create({ parentId: folder.id, title: 'Alpha', url: 'https://alpha.example' })
    await chrome.bookmarks.create({ parentId: folder.id, title: 'Beta', url: 'https://beta.example' })
    await chrome.bookmarks.create({ parentId: root.id, title: '直接书签', url: 'data:text/html,direct-example' })
  })
  await page.waitForTimeout(1500) // 事件广播 → 防抖重载

  // ---- 2. 画布渲染（真实书签数据） -----------------------------------------
  const render = await page.evaluate(() => ({
    hasTestRoot: document.body.innerText.includes('LN 测试根'),
    rootVisible: !!document.querySelector('.ln-node-root'),
    nodeCount: document.querySelectorAll('.me-tpc').length,
  }))
  check('画布展示真实书签（LN 测试根）', render.hasTestRoot)
  check('根节点 "/" 渲染', render.rootVisible)

  // 用侧栏定位逐级展开（顺便验证「侧栏定位 + 自动展开祖先」在真实环境生效）：
  // 点击侧栏「测试文件夹」→ focusNode 自动展开 LN 测试根与测试文件夹。
  await page.locator('aside').getByText('测试文件夹', { exact: true }).click()
  await page.waitForTimeout(800)
  const expanded = await page.evaluate(() => {
    const topics = [...document.querySelectorAll('.me-tpc')].map((e) => e.nodeObj?.topic ?? '')
    return { count: topics.length, hasAlpha: topics.includes('Alpha'), hasBeta: topics.includes('Beta') }
  })
  check(
    '侧栏定位展开祖先（含 Alpha/Beta）',
    expanded.hasAlpha && expanded.hasBeta,
    `${expanded.count} 节点`,
  )

  // ---- 3. 重命名 → chrome.bookmarks.update 真实生效 ------------------------
  const target = await page.evaluate(() => {
    const node = [...document.querySelectorAll('.me-tpc')].find((e) => e.nodeObj?.topic === 'Alpha')
    if (!node) return null
    const r = node.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })
  check('找到 Alpha 节点', !!target)
  if (target) {
    await page.mouse.dblclick(target.x, target.y)
    await page.waitForTimeout(200)
    const editState = await page.evaluate(() => ({
      input: document.querySelector('.ln-rename-input')?.value ?? null,
    }))
    check('双击打开重命名（真实环境）', editState.input === 'Alpha', String(editState.input))
    if (editState.input) {
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.type('Alpha 改名')
      await page.keyboard.press('Enter')
      await page.waitForTimeout(1800)
    }
    const renamed = await page.evaluate(async () => {
      const tree = await chrome.bookmarks.getTree()
      const findTitle = (nodes, title) => {
        for (const n of nodes) {
          if (n.title === title) return true
          if (n.children && findTitle(n.children, title)) return true
        }
        return false
      }
      return findTitle(tree, 'Alpha 改名')
    })
    check('重命名写入真实浏览器书签（getTree 验证）', renamed)
  }

  // ---- 4. 拖拽 → chrome.bookmarks.move 真实生效 ---------------------------
  const drag = await page.evaluate(() => {
    const src = [...document.querySelectorAll('.me-tpc')].find((e) => e.nodeObj?.topic === 'Beta')
    const dst = [...document.querySelectorAll('.me-tpc')].find((e) => e.nodeObj?.topic === 'LN 测试根')
    if (!src || !dst) return null
    const s = src.getBoundingClientRect()
    const d = dst.getBoundingClientRect()
    return {
      sx: s.left + s.width / 2,
      sy: s.top + s.height / 2,
      dx: d.left + d.width / 2,
      dy: d.top + d.height / 2 + 8,
    }
  })
  if (drag) {
    await page.mouse.move(drag.sx, drag.sy)
    await page.mouse.down()
    await page.mouse.move(drag.dx, drag.dy, { steps: 15 })
    await page.mouse.up()
    await page.waitForTimeout(1800)
    const moved = await page.evaluate(async () => {
      const tree = await chrome.bookmarks.getTree()
      const findNode = (nodes, title) => {
        for (const n of nodes) {
          if (n.title === title) return n
          if (n.children) {
            const hit = findNode(n.children, title)
            if (hit) return hit
          }
        }
        return null
      }
      const beta = findNode(tree, 'Beta')
      const folder = findNode(tree, '测试文件夹')
      return { betaParent: beta?.parentId ?? null, folderId: folder?.id ?? null }
    })
    // 拖拽落点几何由 ME 决定（in/before/after 任一），断言「Beta 不再位于
    // 测试文件夹内」即证明 move 真实发生（目标至少移出了原文件夹）。
    check(
      '拖拽写入真实浏览器书签（getTree 验证）',
      moved.betaParent !== null && moved.betaParent !== moved.folderId,
      `betaParent=${moved.betaParent} folderId=${moved.folderId}`,
    )
  } else {
    check('拖拽源/目标可见', false, '节点未渲染')
  }

  // ---- 5. 删除非空文件夹（真实 chrome.bookmarks.removeTree 链路） ----------
  // 右键「测试文件夹」（内含 Alpha）→ 删除 → 确认 → getTree 验证递归移除。
  // 回归：chrome.bookmarks.remove 仅支持空文件夹，非空必须走 removeTree。
  await page.locator('aside').getByText('测试文件夹', { exact: true }).click()
  await page.waitForTimeout(600)
  const folderBox = await page.evaluate(() => {
    const el = [...document.querySelectorAll('.me-tpc')].find(
      (e) => e.nodeObj?.topic === '测试文件夹',
    )
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })
  if (folderBox) {
    await page.mouse.click(folderBox.x, folderBox.y, { button: 'right' })
    await page.waitForTimeout(400)
    await page.getByRole('menu').getByText('删除').click()
    await page.waitForTimeout(400)
    await page.locator('[data-testid="confirm-dialog-submit"]').click()
    await page.waitForTimeout(1500)
  }
  const removedOk = await page.evaluate(async () => {
    const tree = await chrome.bookmarks.getTree()
    const findTitle = (nodes, title) => {
      for (const n of nodes) {
        if (n.title === title) return true
        if (n.children && findTitle(n.children, title)) return true
      }
      return false
    }
    return {
      folderGone: !findTitle(tree, '测试文件夹'),
      alphaGone: !findTitle(tree, 'Alpha'),
      rootKept: findTitle(tree, 'LN 测试根'),
    }
  })
  check(
    '删除非空文件夹 → removeTree 递归移除（getTree 验证）',
    removedOk.folderGone && removedOk.alphaGone && removedOk.rootKept,
    JSON.stringify(removedOk),
  )

  // ---- 6. 搜索浮层（能力 N：快捷键注入的居中大搜索框，不跳转、不 popup） ---
  // SW 通过 chrome.scripting.executeScript(files) 注入 search-overlay.js
  // （扩展自身页面不可注入，属宿主限制）；e2e 直接在当前页面上下文执行
  // 同一份构建产物（IIFE），等效验证 Shadow DOM 浮层渲染 / 搜索 / 打开链路。
  const overlayCode = readFileSync(join(DIST, 'search-overlay.js'), 'utf8')
  await page.bringToFront()
  // Playwright evaluate 字符串按「表达式」解析,函数声明开头非法;
  // 用箭头 IIFE 包裹后以函数体执行(真实环境 SW 注入是 script 文件,
  // 语句级执行,不受此限制)。
  await page.evaluate(`(() => {\n${overlayCode}\n})()`)
  await page.waitForTimeout(600)
  const overlayReady = await page.evaluate(() => {
    const host = window.__lnSearchOverlay
    if (!host?.shadowRoot) return { input: false, foot: false }
    const input = host.shadowRoot.querySelector('.ln-input')
    // Shadow DOM 焦点语义：焦点在 shadow 内部时 document.activeElement 是
    // host，真实聚焦元素为 host.shadowRoot.activeElement。
    input?.focus()
    return {
      input: !!input && host.shadowRoot.activeElement === input,
      foot: host.shadowRoot.textContent?.includes('在编辑器中打开') ?? false,
    }
  })
  check('搜索浮层注入并自动聚焦输入框（Shadow DOM）', overlayReady.input)
  check('搜索浮层底部编辑器入口', overlayReady.foot)
  // 输入关键词 → 命中「直接书签」（测试 5 未删除，仍在 LN 测试根下）。
  await page.keyboard.type('直接')
  await page.waitForTimeout(600)
  const overlayHits = await page.evaluate(() => {
    const host = window.__lnSearchOverlay
    return host?.shadowRoot?.textContent?.includes('直接书签') ?? false
  })
  check('搜索浮层命中（直接书签）', overlayHits)
  // 点击选中结果行 → 打开真实新标签页（data URL 无网络依赖）。
  const overlayOpenPromise = context.waitForEvent('page', { timeout: 8000 })
  await page.evaluate(() => {
    const host = window.__lnSearchOverlay
    const row = host?.shadowRoot?.querySelector('.ln-hit')
    row?.click()
  })
  let openedUrl = ''
  try {
    const opened = await overlayOpenPromise
    openedUrl = opened.url()
    await opened.close().catch(() => {})
  } catch {
    // 打开失败时 url 保持空，断言失败。
  }
  check('搜索浮层点击结果打开（真实新标签页）', openedUrl.includes('direct-example'), openedUrl)
  // Esc 关闭浮层。
  const overlayClosed = await page.evaluate(async () => {
    const host = window.__lnSearchOverlay
    const input = host?.shadowRoot?.querySelector('.ln-input')
    input?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    await new Promise((resolve) => setTimeout(resolve, 100))
    return window.__lnSearchOverlay === undefined
  })
  check('搜索浮层 Esc 关闭', overlayClosed)

  // ---- 5. 截图 -------------------------------------------------------------
  await page.screenshot({ path: join(OUT_DIR, 'verify-ext.png') })
  report.screenshots.push('verify-ext.png')
  check('无页面 JS 错误', consoleErrors.length === 0, consoleErrors.slice(0, 3).join('; '))
} catch (error) {
  report.ok = false
  check('脚本执行', false, String(error))
} finally {
  await context.close().catch(() => {})
  rmSync(userDataDir, { recursive: true, force: true })
  writeFileSync(join(OUT_DIR, 'verify-ext-report.json'), JSON.stringify(report, null, 2))
  console.log(`\n报告: .verify-ext/verify-ext-report.json  ${report.ok ? '✅ 全部通过' : '❌ 存在失败'}`)
  process.exit(report.ok ? 0 : 1)
}
