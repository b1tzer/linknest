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
  await page.evaluate(() => {
    localStorage.removeItem('linknest:mock-bookmarks:v1')
    localStorage.removeItem('mock-linknest:view-state:v1')
    localStorage.removeItem('mock-linknest:settings:v1')
  })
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

  // ---- 7. 新建书签/文件夹（能力 A：Toolbar 入口 → 对话框 → 画布 + 选中） -----
  const beforeCreate = await page.evaluate(() => document.querySelectorAll('.me-tpc').length)
  await page.getByTitle('新建书签').click()
  await page.waitForTimeout(300)
  await page.locator('[data-testid="create-title"]').fill('验证新建书签')
  await page.locator('[data-testid="create-url"]').fill('https://verify.example.com')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(900)
  const created = await page.evaluate(() => {
    const findTitle = (nodes, title) => {
      for (const n of nodes) {
        if (n.title === title) return true
        if (n.children && findTitle(n.children, title)) return true
      }
      return false
    }
    const tree = JSON.parse(localStorage.getItem('linknest:mock-bookmarks:v1') ?? '[]')
    return {
      onCanvas: document.body.innerText.includes('验证新建书签'),
      nodeCount: document.querySelectorAll('.me-tpc').length,
      // 选中态：属性面板（第二个 aside）显示新节点标题。
      inspectorSelected: [...document.querySelectorAll('aside')][1]?.innerText.includes('验证新建书签'),
      inStorage: findTitle(tree, '验证新建书签'),
    }
  })
  check('新建书签 → 画布出现新节点', created.onCanvas)
  check('新建书签 → 自动选中（属性面板联动）', created.inspectorSelected)
  check('新建书签 → mock 持久化', created.inStorage)
  check('新建书签 → 节点数增加', created.nodeCount === beforeCreate + 1, `${beforeCreate} → ${created.nodeCount}`)

  await page.getByTitle('新建文件夹').click()
  await page.waitForTimeout(300)
  await page.locator('[data-testid="create-title"]').fill('验证新建文件夹')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(900)
  const createdFolder = await page.evaluate(() => ({
    onCanvas: document.body.innerText.includes('验证新建文件夹'),
    inspectorSelected: [...document.querySelectorAll('aside')][1]?.innerText.includes('验证新建文件夹'),
  }))
  check('新建文件夹 → 画布出现新节点', createdFolder.onCanvas)
  check('新建文件夹 → 自动选中', createdFolder.inspectorSelected)

  // ---- 8. 外部事件注入 → 增量局部更新（能力 C：不整树重建） ----------------
  const injected = await page.evaluate(() => {
    const keepEl = document.querySelector('[data-nodeid="mebm-hn"]')
    if (!keepEl) return false
    window.__lnKeepRef = keepEl
    window.__lnMockBookmarks.emitChanged('bm-hn', { title: 'HN 外部改名' })
    return true
  })
  await page.waitForTimeout(800)
  const partial = await page.evaluate(() => ({
    renamed: document.body.innerText.includes('HN 外部改名'),
    otherKept: !!window.__lnKeepRef?.isConnected,
  }))
  check('外部 rename → 画布局部更新', injected && partial.renamed)
  check('外部 rename → 未整树重建（无关节点 DOM 保留）', injected && partial.otherKept)

  // ---- 9. 右键菜单删除（能力 B：分级确认） ---------------------------------
  const delBox = await page.locator('[data-nodeid="mebm-hn"]').boundingBox()
  await page.mouse.click(delBox.x + delBox.width / 2, delBox.y + delBox.height / 2, {
    button: 'right',
  })
  await page.waitForTimeout(400)
  const menuShown = await page.evaluate(() => {
    const menu = document.querySelector('[role="menu"]')
    return (
      !!menu &&
      menu.innerText.includes('打开（新标签页）') &&
      menu.innerText.includes('复制链接') &&
      menu.innerText.includes('重命名') &&
      menu.innerText.includes('删除')
    )
  })
  check('右键菜单弹出（单选书签：打开/复制/重命名/删除）', menuShown)
  await page.getByRole('menu').getByText('删除').click()
  await page.waitForTimeout(400)
  const confirmShown = await page.evaluate(
    () => document.querySelector('[role="alertdialog"]')?.innerText.includes('HN 外部改名'),
  )
  check('删除确认框（单书签轻量文案）', confirmShown)
  await page.locator('[data-testid="confirm-dialog-submit"]').click()
  await page.waitForTimeout(900)
  const deleted = await page.evaluate(() => {
    const findTitle = (nodes, title) => {
      for (const n of nodes) {
        if (n.title === title) return true
        if (n.children && findTitle(n.children, title)) return true
      }
      return false
    }
    const tree = JSON.parse(localStorage.getItem('linknest:mock-bookmarks:v1') ?? '[]')
    return {
      goneFromCanvas: !document.body.innerText.includes('HN 外部改名'),
      inStorage: !findTitle(tree, 'Hacker News'),
    }
  })
  check('删除 → 画布移除节点', deleted.goneFromCanvas)
  check('删除 → mock 持久化移除', deleted.inStorage)

  // 文件夹落点菜单：新建子文件夹 + 新建同级文件夹（无"在此"文案）。
  const folderBox = await page.locator('[data-nodeid="mebar-daily"]').boundingBox()
  await page.mouse.click(folderBox.x + folderBox.width / 2, folderBox.y + folderBox.height / 2, {
    button: 'right',
  })
  await page.waitForTimeout(400)
  const folderMenu = await page.evaluate(() => {
    const menu = document.querySelector('[role="menu"]')
    return {
      shown: !!menu,
      hasSub: menu?.innerText.includes('新建子文件夹') ?? false,
      hasSibling: menu?.innerText.includes('新建同级文件夹') ?? false,
      noPlaceholder: menu ? !menu.innerText.includes('在此') : false,
    }
  })
  check('右键菜单（文件夹落点：子/同级两个选项）', folderMenu.shown && folderMenu.hasSub && folderMenu.hasSibling)
  check('右键菜单（无"在此"文案）', folderMenu.noPlaceholder)
  // 关闭菜单（Esc，不干扰画布/侧栏选中与滚动）。
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)

  // ---- 9.5 能力 F：Tab 内联新建（子文件夹 → 内联编辑 → Enter 三方一致） -----
  // 选中画布节点「开发工具」（文件夹）→ Tab → 子文件夹 + 编辑框。
  const devPoint = await page.evaluate(() => {
    const el = document.querySelector('[data-nodeid="mebar-dev"]')
    const r = el.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })
  await page.mouse.click(devPoint.x, devPoint.y)
  await page.waitForTimeout(300)
  await page.keyboard.press('Tab')
  await page.waitForTimeout(1200)
  const inlineEdit = await page.evaluate(() => ({
    input: document.querySelector('.ln-rename-input')?.value ?? null,
  }))
  check('Tab 内联新建（编辑框预填默认标题）', inlineEdit.input === '新建文件夹', String(inlineEdit.input))
  if (inlineEdit.input) {
    await page.keyboard.type('内联测试文件夹')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(1500)
  }
  const inlineCreated = await page.evaluate(() => ({
    onCanvas: document.body.innerText.includes('内联测试文件夹'),
    inSidebar: document.querySelectorAll('aside')[0]?.innerText.includes('内联测试文件夹'),
    inStorage: (localStorage.getItem('linknest:mock-bookmarks:v1') ?? '').includes('内联测试文件夹'),
  }))
  check('内联新建 → 画布/侧栏/持久化三方一致', inlineCreated.onCanvas && inlineCreated.inSidebar && inlineCreated.inStorage)

  // ---- 9.6 能力 F：双击空白顶层新建 + Esc 保留默认标题 ---------------------
  const blankPoint = await page.evaluate(() => {
    const map = document.querySelector('.ln-map')
    if (!map) return null
    const r = map.getBoundingClientRect()
    for (let x = r.right - 24; x > r.left; x -= 28) {
      for (let y = r.bottom - 24; y > r.top; y -= 28) {
        const el = document.elementFromPoint(x, y)
        if (!el?.closest('.me-tpc') && !el?.closest('.me-epd') && !el?.closest('.ln-rename-input')) {
          return { x, y }
        }
      }
    }
    return null
  })
  const topFolderCountBefore = await page.evaluate(
    () => (JSON.parse(localStorage.getItem('linknest:mock-bookmarks:v1') ?? '[]')).length,
  )
  if (blankPoint) {
    await page.mouse.dblclick(blankPoint.x, blankPoint.y)
    await page.waitForTimeout(1200)
    const blankEdit = await page.evaluate(() => ({
      input: document.querySelector('.ln-rename-input')?.value ?? null,
    }))
    check('双击空白 → 顶层新建并进入编辑', blankEdit.input === '新建文件夹', String(blankEdit.input))
    await page.keyboard.press('Escape')
    await page.waitForTimeout(800)
  }
  const escKept = await page.evaluate(() => {
    const tree = JSON.parse(localStorage.getItem('linknest:mock-bookmarks:v1') ?? '[]')
    return tree.some((n) => n.title === '新建文件夹')
  })
  const topFolderCountAfter = await page.evaluate(
    () => (JSON.parse(localStorage.getItem('linknest:mock-bookmarks:v1') ?? '[]')).length,
  )
  check('Esc 后节点保留默认标题（不删除）', escKept)
  check('顶层文件夹确实创建（顶层数 +1）', topFolderCountAfter === topFolderCountBefore + 1, `${topFolderCountBefore} → ${topFolderCountAfter}`)

  // ---- 9.7 能力 G1：删除后选中转移 ----------------------------------------
  // 右键删除「前端」（bar-dev 第一个子）→ 删除后选中转移到原位置兄弟「后端」。
  // 画布平移是 transform 实现，原生 scrollIntoView 无效 → 用侧栏定位
  // （focusNode 经 mind.move 平移画布使 frontend 回到视口）。
  await page.locator('aside').getByText('前端', { exact: true }).click()
  await page.waitForTimeout(800)
  const frontendBox = await page.locator('[data-nodeid="mebar-dev-frontend"]').boundingBox()
  if (frontendBox) {
    await page.mouse.click(
      frontendBox.x + frontendBox.width / 2,
      frontendBox.y + frontendBox.height / 2,
      { button: 'right' },
    )
    await page.waitForTimeout(400)
    await page.getByRole('menu').getByText('删除').click()
    await page.waitForTimeout(400)
    await page.locator('[data-testid="confirm-dialog-submit"]').click()
    await page.waitForTimeout(1200)
  }
  const focusTransferred = await page.evaluate(() => {
    const inspector = document.querySelectorAll('aside')[1]
    return inspector?.innerText.includes('后端')
  })
  check('删除后选中转移（原位置兄弟）', focusTransferred)

  // ---- 9.8 能力 H1/H9 + 能力 I：外部 reorder 增量更新 + Ctrl+Z 隔离 -------
  const reorderInjected = await page.evaluate(async () => {
    // 保留引用取「被重排父之外」的节点：reorder 会重建 bar-daily 的
    // children 容器（其子树 DOM 必替换），用 bar 的直接子验证未整树重建。
    const refEl = document.querySelector('[data-nodeid="mebm-youtube"]')
    const tree = await window.__lnMockBookmarks.getTree()
    const findNode = (nodes, id) => {
      for (const n of nodes) {
        if (n.id === id) return n
        if (n.children) {
          const hit = findNode(n.children, id)
          if (hit) return hit
        }
      }
      return null
    }
    const daily = findNode(tree, 'bar-daily')
    if (!daily?.children?.length) return { ok: false, why: 'no-children' }
    if (!refEl) return { ok: false, why: 'no-ref-el' }
    window.__lnKeepRef2 = refEl
    const reversed = [...daily.children].reverse().map((c) => c.id)
    window.__lnReversedOrder = reversed.join(',')
    window.__lnMockBookmarks.reorderChildren('bar-daily', reversed)
    return { ok: true, reversed: reversed.join(',') }
  })
  await page.waitForTimeout(900)
  const reorderResult = await page.evaluate(async () => {
    const findNode = (nodes, id) => {
      for (const n of nodes) {
        if (n.id === id) return n
        if (n.children) {
          const hit = findNode(n.children, id)
          if (hit) return hit
        }
      }
      return null
    }
    const tree = await window.__lnMockBookmarks.getTree()
    const daily = findNode(tree, 'bar-daily')
    return {
      order: (daily?.children ?? []).map((c) => c.id).join(','),
      otherKept: !!window.__lnKeepRef2?.isConnected,
      expected: window.__lnReversedOrder,
    }
  })
  check(
    '外部 reorder → mock 树顺序更新',
    reorderInjected?.ok === true && reorderResult.order === reorderResult.expected,
    `${reorderResult.order} (期望 ${reorderResult.expected}，注入: ${JSON.stringify(reorderInjected)})`,
  )
  check(
    '外部 reorder → 画布增量更新（未整树重建）',
    reorderInjected?.ok === true && reorderResult.otherKept,
  )

  // 能力 O（阶段五）：删除 → Ctrl+Z 撤销恢复 → Ctrl+Shift+Z 重做
  // （能力 I 的「Ctrl+Z 无效果」断言随阶段五真撤销功能演进为正向验证）。
  const undoBase = await page.evaluate(() => document.querySelectorAll('.me-tpc').length)
  await page.locator('aside').getByText('哔哩哔哩', { exact: true }).click()
  await page.waitForTimeout(400)
  await page.keyboard.press('Delete')
  await page.waitForTimeout(400)
  await page.locator('[data-testid="confirm-dialog-submit"]').click()
  await page.waitForTimeout(700)
  const afterDelete = await page.evaluate(() => document.querySelectorAll('.me-tpc').length)
  const deleteOk = afterDelete === undoBase - 1
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(900)
  const afterUndo = await page.evaluate(() => document.querySelectorAll('.me-tpc').length)
  check('删除 → Ctrl+Z 撤销恢复', deleteOk && afterUndo === undoBase, `${undoBase} → ${afterDelete} → ${afterUndo}`)
  await page.keyboard.press('Control+Shift+z')
  await page.waitForTimeout(900)
  const afterRedo = await page.evaluate(() => document.querySelectorAll('.me-tpc').length)
  check('Ctrl+Shift+Z 重做删除', afterRedo === afterDelete, `${afterDelete} → ${afterRedo}`)
  // 测试后置复原：再撤销一次让被删节点恢复，不影响后续断言基线。
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(900)

  // ---- 9.9 阶段四：能力 L 打开新标签页 / 复制链接（真实 tab 与剪贴板断言） --
  // 剪贴板权限（headless 下 navigator.clipboard 需要授权）。
  await browser.contexts()[0].grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: `http://localhost:${PORT}`,
  })
  const popupPromise = page.waitForEvent('popup', { timeout: 8000 })
  // 先经侧栏定位（画布平移使节点回到视口，boundingBox 才可用）。
  await page.locator('aside').first().getByText('知乎', { exact: true }).click()
  await page.waitForTimeout(800)
  const zhihuBox = await page.locator('[data-nodeid="mebm-zhihu"]').boundingBox()
  await page.mouse.click(
    zhihuBox.x + zhihuBox.width / 2,
    zhihuBox.y + zhihuBox.height / 2,
    { button: 'right' },
  )
  await page.waitForTimeout(400)
  await page.getByRole('menu').getByText('打开（新标签页）').click()
  let popupUrl = ''
  try {
    const popup = await popupPromise
    await popup.waitForLoadState('domcontentloaded', { timeout: 8000 })
    popupUrl = popup.url()
    await popup.close()
  } catch (error) {
    console.warn('[linknest] popup capture failed:', String(error))
  }
  check('右键书签 → 打开（新标签页）真实 tab 打开', popupUrl.includes('zhihu.com'), popupUrl)

  await page.mouse.click(
    zhihuBox.x + zhihuBox.width / 2,
    zhihuBox.y + zhihuBox.height / 2,
    { button: 'right' },
  )
  await page.waitForTimeout(400)
  await page.getByRole('menu').getByText('复制链接').click()
  await page.waitForTimeout(300)
  const clipboardText = await page.evaluate(() => navigator.clipboard.readText())
  check('右键书签 → 复制链接（剪贴板断言）', clipboardText.includes('zhihu.com'), clipboardText)
  await page.keyboard.press('Escape')

  // ---- 9.10 阶段四：能力 L 按名称排序（右键文件夹 → 顺序验证） -------------
  await page.locator('aside').getByText('常用', { exact: true }).click()
  await page.waitForTimeout(800)
  const sortBox = await page.locator('[data-nodeid="mebar-daily"]').boundingBox()
  await page.mouse.click(sortBox.x + sortBox.width / 2, sortBox.y + sortBox.height / 2, {
    button: 'right',
  })
  await page.waitForTimeout(400)
  await page.getByRole('menu').getByText('按名称排序').click()
  await page.waitForTimeout(900)
  const sorted = await page.evaluate(async () => {
    const tree = await window.__lnMockBookmarks.getTree()
    const find = (nodes, id) => {
      for (const n of nodes) {
        if (n.id === id) return n
        if (n.children) {
          const hit = find(n.children, id)
          if (hit) return hit
        }
      }
      return null
    }
    const daily = find(tree, 'bar-daily')
    const titles = (daily?.children ?? []).map((c) => c.title)
    const expected = [...titles].sort((a, b) => a.localeCompare(b, 'zh'))
    return { titles, expected }
  })
  check(
    '按名称排序 → getTree 顺序验证（locale 排序）',
    sorted.titles.length > 1 && sorted.titles.join('|') === sorted.expected.join('|'),
    sorted.titles.join('|'),
  )

  // ---- 9.11 显示模式切换（唯一入口 = 设置面板；detail → compact 持久化） ----
  // 侧栏定位「GitHub 验证」→ 设置面板「显示模式」切「精简」→ 画布节点无 URL 行。
  await page.locator('aside').getByText('GitHub 验证', { exact: true }).click()
  await page.waitForTimeout(800)
  const compactBefore = await page.evaluate(
    () => document.querySelector('[data-nodeid="mebm-github"]')?.querySelector('.ln-node-compact') != null,
  )
  check('默认详细模式（节点带 URL 行、无 compact 标记）', !compactBefore)
  await page.getByRole('button', { name: '设置' }).click()
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: '精简' }).click()
  await page.waitForTimeout(600)
  const compactMode = await page.evaluate(() => {
    const el = document.querySelector('[data-nodeid="mebm-github"]')
    const settings = JSON.parse(localStorage.getItem('mock-linknest:settings:v1') ?? '{"settings":{}}')
    return {
      compactClass: el?.querySelector('.ln-node-compact') != null,
      noUrl: el?.querySelector('.ln-node-url') == null,
      persisted: settings.settings?.defaultNodeVariant === 'compact',
    }
  })
  check(
    '切「精简」→ 画布无 URL 行 + settings 持久化',
    compactMode.compactClass && compactMode.noUrl && compactMode.persisted,
    JSON.stringify(compactMode),
  )
  await page.getByRole('button', { name: '详细' }).click()
  await page.waitForTimeout(600)
  const backDetail = await page.evaluate(
    () => document.querySelector('[data-nodeid="mebm-github"]')?.querySelector('.ln-node-url') != null,
  )
  check('切回「详细」→ URL 行恢复', backDetail)
  await page.keyboard.press('Escape') // 关闭设置面板。
  await page.waitForTimeout(300)

  // ---- 9.12 阶段四：能力 M 侧栏多选批量删除 -------------------------------
  // Esc 清空既有选择 → 普通单击「哔哩哔哩」（单选）→ Ctrl 单击「知乎」（追加）。
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  await page.locator('aside button', { hasText: '哔哩哔哩' }).first().click()
  await page.waitForTimeout(300)
  // macOS 下 Control+click 触发 contextmenu（系统语义），多选用 Cmd（Meta）。
  await page.locator('aside button', { hasText: '知乎' }).first().click({ modifiers: ['Meta'] })
  await page.waitForTimeout(300)
  const multiShown = await page.evaluate(() =>
    document.querySelector('aside').innerText.includes('已选 2 项'),
  )
  check('侧栏 Ctrl 多选 → 头部「已选 2 项」', multiShown)
  await page.keyboard.press('Delete')
  await page.waitForTimeout(400)
  const multiConfirm = await page.evaluate(
    () => document.querySelector('[role="alertdialog"]')?.innerText.includes('删除 2 项') ?? false,
  )
  check('多选 Delete → 合并确认框', multiConfirm)
  await page.locator('[data-testid="confirm-dialog-submit"]').click()
  await page.waitForTimeout(1200)
  const multiDeleted = await page.evaluate(async () => {
    const tree = await window.__lnMockBookmarks.getTree()
    const text = JSON.stringify(tree)
    return !text.includes('哔哩哔哩') && !text.includes('知乎')
  })
  check('侧栏多选批量删除 → mock 树移除', multiDeleted)

  // ---- 9.13 阶段四：能力 M 侧栏拖拽移动（三方一致） -----------------------
  // 拖「GitHub 验证」行到「开发工具」行中间（移入）→ 画布/侧栏/getTree 一致。
  const dragRow = page.locator('aside button', { hasText: 'GitHub 验证' }).first()
  const targetRow = page.locator('aside button', { hasText: '开发工具' }).first()
  const dragBox = await dragRow.boundingBox()
  const targetBox = await targetRow.boundingBox()
  await page.mouse.move(dragBox.x + dragBox.width / 2, dragBox.y + dragBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, {
    steps: 20,
  })
  await page.mouse.up()
  await page.waitForTimeout(1500)
  const dnd = await page.evaluate(async () => {
    const tree = await window.__lnMockBookmarks.getTree()
    const find = (nodes, id) => {
      for (const n of nodes) {
        if (n.id === id) return n
        if (n.children) {
          const hit = find(n.children, id)
          if (hit) return hit
        }
      }
      return null
    }
    const github = find(tree, 'bm-github')
    const canvasParent = document.querySelector('[data-nodeid="mebm-github"]')?.nodeObj?.parent?.id
    // 侧栏行是兄弟元素（非 DOM 嵌套）：用缩进深度比较父子层级。
    const rows = [...document.querySelectorAll('aside button[data-sidebar-id]')]
    const devRow = rows.find((b) => b.dataset.sidebarId === 'bar-dev')
    const ghRow = rows.find((b) => b.dataset.sidebarId === 'bm-github')
    const depth = (el) => parseInt(el?.style?.paddingLeft ?? '0', 10)
    return {
      treeParent: github?.parentId ?? null,
      canvasParent: canvasParent ?? null,
      sidebarNested: !!devRow && !!ghRow && depth(ghRow) > depth(devRow),
    }
  })
  check(
    '侧栏拖拽移入 → 画布/侧栏/getTree 三方一致',
    dnd.treeParent === 'bar-dev' && dnd.canvasParent === 'bar-dev' && dnd.sidebarNested,
    JSON.stringify(dnd),
  )

  // ---- 10. 刷新后视图状态恢复（展开 + 主题 + 显示模式，能力 D） -----------
  // 收起 bar-dev + 切「精简」→ 等待防抖保存 → 刷新 → 全部保留
  // （bar-daily 已被清空，用 bar-dev 的展开状态验证；bm-github 现挂在其下）。
  // 多选删除后选中已清空：先点侧栏行让面板出现，再切显示模式。
  await page.locator('aside').getByText('GitHub 验证', { exact: true }).click()
  await page.waitForTimeout(800)
  // 显示模式唯一入口 = 设置面板。
  await page.getByRole('button', { name: '设置' }).click()
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: '精简' }).click()
  await page.waitForTimeout(600)
  await page.keyboard.press('Escape') // 关闭设置面板。
  await page.waitForTimeout(300)
  await page.evaluate(() => {
    const tpc = document.querySelector('[data-nodeid="mebar-dev"]')
    const epd = tpc.parentElement.querySelector('.me-epd')
    const r = epd.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }).then(async (point) => {
    await page.mouse.click(point.x, point.y)
  })
  await page.waitForTimeout(900) // 防抖保存窗口
  await page.reload()
  await page.waitForFunction(
    () => document.querySelectorAll('.me-tpc').length > 5 && document.body.innerText.includes('已就绪'),
    null,
    { timeout: 15000 },
  )
  await page.waitForTimeout(1000)
  const restored = await page.evaluate(() => ({
    // bar-dev 已收起：其子节点（bm-github）不在 DOM 即恢复成功。
    stillCollapsed: !document.querySelector('[data-nodeid="mebm-github"]'),
    darkRestored: document.documentElement.classList.contains('dark'),
  }))
  check('刷新后展开状态恢复（收起保持）', restored.stillCollapsed)
  check('刷新后主题恢复（深色保持）', restored.darkRestored)

  // 显示模式持久化：点击侧栏行展开 bar-dev → 节点保持精简（无 URL 行）。
  await page.locator('aside').getByText('GitHub 验证', { exact: true }).click()
  await page.waitForTimeout(800)
  const modeKept = await page.evaluate(() => {
    const el = document.querySelector('[data-nodeid="mebm-github"]')
    return el?.querySelector('.ln-node-compact') != null && el?.querySelector('.ln-node-url') == null
  })
  check('显示模式持久化刷新后保留（精简无 URL 行）', modeKept === true)
  await page.screenshot({ path: join(OUT_DIR, 'verify-restore.png') })
  report.screenshots.push('verify-restore.png')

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
