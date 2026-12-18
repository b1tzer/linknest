/**
 * Linknest e2e 验证（预览模式）：
 *
 * 构建产物 dist/ + vite preview，用真实 Chrome（playwright-core + 系统
 * Chrome channel）执行关键交互断言并输出 JSON 报告与截图。
 *
 * 运行：npm run verify（自动构建后执行）
 * 产物：.verify/verify-report.json、.verify/*.png
 *
 * 覆盖：加载渲染、根节点 "/"、favicon、收起/展开、重命名同步、
 * 拖拽移动同步（画布 ↔ 侧栏一致性）、主题切换。
 */

import { spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const ROOT = new URL('..', import.meta.url).pathname
const PORT = 4610
const OUT_DIR = join(ROOT, '.verify')
const report = { ok: true, mode: 'preview', checks: [], screenshots: [] }

function check(name, ok, detail = '') {
  report.checks.push({ name, ok: !!ok, detail })
  if (!ok) report.ok = false
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const res = await fetch(url)
        if (res.ok) return resolve()
      } catch {
        /* retry */
      }
      if (Date.now() > deadline) return reject(new Error(`server not ready: ${url}`))
      setTimeout(tick, 200)
    }
    void tick()
  })
}

rmSync(OUT_DIR, { recursive: true, force: true })
mkdirSync(OUT_DIR, { recursive: true })

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: ROOT,
  stdio: 'ignore',
})

try {
  await waitForServer(`http://localhost:${PORT}/`)

  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const consoleErrors = []
  page.on('pageerror', (err) => consoleErrors.push(String(err)))

  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'load' })
  await page.waitForFunction(
    () => document.querySelectorAll('.me-tpc').length > 5 && document.body.innerText.includes('已就绪'),
    null,
    { timeout: 15000 },
  )
  // 清空演示数据持久化（上次运行的改名/拖拽结果），保证断言基线干净。
  await page.evaluate(() => localStorage.removeItem('linknest:mock-bookmarks:v1'))
  await page.reload()
  await page.waitForFunction(
    () => document.querySelectorAll('.me-tpc').length > 5 && document.body.innerText.includes('已就绪'),
    null,
    { timeout: 15000 },
  )
  await page.waitForTimeout(1500)

  // ---- 1. 渲染基础断言 --------------------------------------------------
  const base = await page.evaluate(() => ({
    rootVisible: !!document.querySelector('.ln-node-root'),
    rootTopic: document.querySelector('.ln-node-root')?.innerText,
    tpcCount: document.querySelectorAll('.me-tpc').length,
  }))
  check('根节点 "/" 渲染', base.rootVisible && base.rootTopic?.includes('/'), String(base.rootTopic))
  check('画布节点渲染', base.tpcCount > 20, `${base.tpcCount} 个节点`)

  // ---- 2. favicon（链路验证：加载成功或错误链兜底均视为正常；外网不可达
  // 时 s2 请求失败 → 候选链推进 → 内置默认图标，属预期降级） ----------------
  await page.waitForTimeout(3000)
  const favicons = await page.evaluate(() => {
    const imgs = [...document.querySelectorAll('img.ln-favicon')]
    return {
      total: imgs.length,
      loaded: imgs.filter((i) => i.complete && i.naturalWidth > 0).length,
      fellBack: imgs.filter((i) => i.dataset.faviconFallbackApplied === '1').length,
    }
  })
  check(
    'favicon 链路（加载或兜底）',
    favicons.total > 0 && (favicons.loaded >= favicons.total / 2 || favicons.fellBack > 0),
    `加载 ${favicons.loaded}/${favicons.total}，兜底 ${favicons.fellBack}`,
  )

  // ---- 3. 收起 / 展开 ------------------------------------------------------
  const epdClick = async (nodeId) => {
    const point = await page.evaluate((id) => {
      const tpc = document.querySelector(`[data-nodeid="${id}"]`)
      const epd = tpc.parentElement.querySelector('.me-epd')
      const r = epd.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }, nodeId)
    await page.mouse.click(point.x, point.y)
    await page.waitForTimeout(350)
  }
  await epdClick('mebar-daily')
  const collapsed = await page.evaluate(() => !document.querySelector('[data-nodeid="mebm-hn"]'))
  await epdClick('mebar-daily')
  const expanded = await page.evaluate(() => !!document.querySelector('[data-nodeid="mebm-hn"]'))
  check('单击圆点收起', collapsed)
  check('单击圆点展开', expanded)

  // ---- 4. 重命名（双击 → 输入 → Enter → 侧栏同步） ------------------------
  const box = await page.locator('[data-nodeid="mebm-github"]').boundingBox()
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(300)
  const editOpen = await page.evaluate(() => document.querySelector('.ln-rename-input')?.value)
  check('双击打开重命名', editOpen === 'GitHub', String(editOpen))
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('GitHub 验证')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(1300)
  const renamed = await page.evaluate(() => ({
    canvas: document.querySelector('[data-nodeid="mebm-github"]')?.innerText?.startsWith('GitHub 验证'),
    sidebar: document.querySelector('aside').innerText.includes('GitHub 验证'),
  }))
  check('重命名画布更新', renamed.canvas)
  check('重命名侧栏同步', renamed.sidebar)

  // ---- 5. 拖拽移动（画布 ↔ 侧栏一致） -------------------------------------
  const srcBox = await page.locator('[data-nodeid="mebm-github"]').boundingBox()
  const dstBox = await page.locator('[data-nodeid="mebar-daily"]').boundingBox()
  await page.mouse.move(srcBox.x + srcBox.width / 2, srcBox.y + srcBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(dstBox.x + dstBox.width / 2, dstBox.y + dstBox.height / 2 + 8, { steps: 15 })
  await page.mouse.up()
  await page.waitForTimeout(1800)
  const moved = await page.evaluate(() => {
    const github = document.querySelector('[data-nodeid="mebm-github"]')
    if (!github) return { canvasParent: null }
    const parentId = github.nodeObj?.parent?.id
    const devBtn = [...document.querySelectorAll('aside button')].find((b) => b.innerText.startsWith('开发工具'))
    return { canvasParent: parentId, devText: devBtn?.innerText }
  })
  const movedOutOfDev = moved.canvasParent && moved.canvasParent !== 'bar-dev'
  check('拖拽后画布父节点变化', movedOutOfDev, `parent=${moved.canvasParent}`)
  check(
    '拖拽后侧栏同步（开发工具不再包含 GitHub）',
    movedOutOfDev && moved.devText !== undefined && !(moved.devText ?? '').includes('GitHub 验证'),
    String(moved.devText),
  )

  // ---- 6. 主题切换与截图 --------------------------------------------------
  await page.screenshot({ path: join(OUT_DIR, 'verify-light.png') })
  report.screenshots.push('verify-light.png')
  await page.getByTitle('切换为深色主题').click()
  await page.waitForTimeout(500)
  const darkOk = await page.evaluate(() => document.documentElement.classList.contains('dark'))
  check('深色主题切换', darkOk)
  await page.screenshot({ path: join(OUT_DIR, 'verify-dark.png') })
  report.screenshots.push('verify-dark.png')

  check('无页面 JS 错误', consoleErrors.length === 0, consoleErrors.slice(0, 3).join('; '))

  await browser.close()
} catch (error) {
  report.ok = false
  check('脚本执行', false, String(error))
} finally {
  server.kill()
  writeFileSync(join(OUT_DIR, 'verify-report.json'), JSON.stringify(report, null, 2))
  console.log(`\n报告: .verify/verify-report.json  ${report.ok ? '✅ 全部通过' : '❌ 存在失败'}`)
  process.exit(report.ok ? 0 : 1)
}
