# Linknest 阶段一技术验证报告

> 阶段一目标：工程初始化 + Mind Elixir 技术验证 + 读取浏览器书签并可视化展示。
> 本报告记录对 Mind Elixir 6.0.3 的源码级验证结论、实测结果、已实现/未实现清单与技术风险。

## 1. 版本与调研方式

| 项 | 结论 |
|---|---|
| 安装版本 | `mind-elixir@6.0.3`（npm latest 正式版，ESM，零运行时依赖，含 TS 类型） |
| 调研方式 | npm 安装后直接阅读 `dist/MindElixir.js`（未压缩产物）与 `dist/types/*.d.ts`，辅以官方文档与 README；**所有 API 结论均以实际源码为准**，未凭记忆假设 |
| 运行验证 | `vite preview` + Playwright 真实浏览器交互验证（截图与事件级断言） |

## 2. 核心机制验证结论（源码级）

### 2.1 数据结构（单根模型 → 虚拟 root 方案成立）

- `MindElixirData.nodeData: NodeObj` 是**单根结构**，`NodeObj.parent` 由库内部维护。
- 结论：**多根节点必须采用虚拟 root**（与产品规格预案一致）。本方案将书签全部根目录
  （书签栏/其他书签/移动设备书签/用户自建目录）映射为虚拟 root 的 children，
  配合 `direction: SIDE` 左右分布。

### 2.2 虚拟 root 的隐藏（已实测可行）

- root 渲染为 `.me-root > .me-tpc`（`data-nodeid="me<id>"`），布局时 root 位于
  `.lhs` 与 `.rhs` 两个主分支容器之间（flex）。
- 通过 CSS `.ln-map .me-root .me-tpc { display: none }` + `.me-root { margin: 0 }`
  隐藏后：分支线仍从中心散开、`toCenter/scaleFit` 正常、实测截图确认无残留。
- root 节点天然安全：拖拽起点校验要求 `nodeObj.parent` 存在，落点校验同理，
  **root 无法被拖动，也无法作为拖拽落点**（源码 `j`/`E` 函数确认）。

### 2.3 自定义节点渲染（dangerouslySetInnerHTML）

- 源码 `renderNode`：`if (nodeObj.dangerouslySetInnerHTML) { el.innerHTML = nodeObj.dangerouslySetInnerHTML; return }`
  —— 该属性**完全替换**节点内容（不走 image/text/icons/tags 渲染分支）。
- **不能直接挂载 React 组件**：节点内容由 innerHTML 注入。本阶段采用
  「HTML 模板字符串 + 事件委托」：
  - 模板函数（`node-templates.ts`）纯函数生成 HTML，数据全部 `escapeHtml` 转义；
  - favicon 失败兜底用容器级捕获阶段 `error` 监听（MV3 CSP 禁止内联 `onerror`）；
  - 节点颜色走 `NodeObj.style`（inline style）与 ME 主题 CSS 变量，与业务数据分离。
- 结论：满足阶段一自定义渲染需求；阶段四如需复杂交互节点，评估
  React portal 挂载到节点容器的方案（配合 ME 的 `operation`/`linkDiv` 生命周期事件）。

### 2.4 展开 / 收起

- `expandNode(el, isExpand?, {silent?})` / `expandNodeAll`；展开状态存储于
  `NodeObj.expanded`（数据层字段，会进入 ME 自身的撤销时间线）。
- **折叠节点不渲染进 DOM**（children 容器整体移除）—— 因此 `findEle(id)` 对折叠节点
  会 throw `FindEle: Node x not found, maybe it's collapsed`。
  → 搜索定位/侧栏跳转必须「自根向下逐级展开祖先」再 `findEle`（已实现于
  `EditorController.focusNode`，实测通过）。
- 折叠/展开触发 `operation` 事件（`expandNode`/`collapseNode`），属于视图行为，
  **不得**映射为浏览器书签操作（映射器已显式排除）。

### 2.5 拖拽（数据更新机制已验证）

- 拖拽由内置 nodeDraggable 插件提供，**前置条件 `editable: true`**（源码 pointerdown
  处理器中拖拽分支被 `e.editable` 门控）。
- 拖放落点三种类型：`in`（内部）/ `before` / `after`（同级），由指针位置与目标节点
  几何决定，带插入预览高亮。
- 松手后库先完成**数据层移动**（维护 `children` 数组顺序与 `parent` 引用，
  `Ce` 函数含「不可移入自身后代」校验），再触发
  `operation` 事件：`{ name: 'moveNodesIn'|'moveNodesBefore'|'moveNodesAfter', target: NodeObj[], destination: NodeObj }`。
- 由此可精确计算浏览器书签移动参数：
  - `moveNodesIn` → `parentId = destination.id`，`index = destination.children.indexOf(target)`
  - `before/after` → `parentId = destination.parent.id`，`index = parent.children.indexOf(target)`
  - 已实现纯函数 `operationToBookmarkChange`（含单元测试 6 组用例）；
    `parentId` 为虚拟 root 时返回 `null`（顶层根目录排序）。
- 主分支（书签根目录）可在 LHS/RHS 间移动，ME 自动平衡方向（源码 `Te`/`we` 确认）。

### 2.6 事件总线（数据同步入口）

`mind.bus.addListener(...)`，实测可用事件（`EventMap`）：

| 事件 | 用途 |
|---|---|
| `operation` | 全部数据变更（增删改移/展开收起），带 `target`/`origin`/`destination` —— 书签同步的唯一入口 |
| `selectNodes` / `unselectNodes` | 选中变化（含框选），携带 `NodeObj[]` |
| `selectNewNode` | 程序化选中（新建节点/定位） |
| `scale` / `move` | 缩放/平移（视图状态持久化用） |
| `refresh` | `refresh(data)` 安装新文档后触发（重置 UI 状态） |
| `linkDiv` / `showContextMenu` 等 | 内部渲染/菜单事件 |

注意：普通单击选中**不会**触发 `selectNewNode`（仅创建节点时触发），
选中统一监听 `selectNodes` 即可。

### 2.7 操作守卫（before 钩子）

- `before: { [opName]: (...args) => boolean | Promise<boolean> }`，返回 `false` 否决
  操作（源码 `Ar` 包装器确认，覆盖 addChild/insertSibling/removeNodes/beginEdit/
  setNodeTopic 等全部写操作）。
- 本项目用它实现阶段一「只读保护」：否决 `beginEdit/addChild/insertSibling/
  insertParent/removeNodes/reshapeNode/setNodeTopic/rmSubline/copyNodes`；
  保留拖拽与展开收起。实测双击节点不再弹出内置编辑器。

### 2.8 其他关键结论

| 项 | 结论 |
|---|---|
| 初始化 | `new MindElixir(options)` + `await mind.init(data)`；init 深拷贝数据、`await document.fonts.ready` 后渲染并 `toCenter()` |
| 更新数据 | `refresh(data)` 全量重渲染并触发 `refresh` 事件；`diffRefresh(data)` 可做差异更新（阶段二外部增量同步候选） |
| `clearHistory()` | 加载新数据后应调用以重置撤销基线（官方类型注释明确建议） |
| 主题 | `THEME`/`DARK_THEME` 静态导出 + `theme.cssVar`（22 个 CSS 变量）+ `changeTheme(theme, shouldRefresh)`；本项目派生 `LINKNEST_LIGHT/DARK_THEME` |
| 缩放平移 | `scale(v, offset?)`/`scaleFit()`/`toCenter()`/`move(dx,dy,smooth?)`，事件 `scale`/`move` |
| 撤销 | 内置 operationHistory（`allowUndo`），`mind.undo()/redo()`；与产品自建命令模式撤销（阶段五）存在冲突，见风险 R4 |
| ⚠️ overflowHidden 陷阱 | **`overflowHidden: true` 会导致全部指针交互失效**——构造函数中该分支只设置样式而不安装交互处理器 `Lt`（选择/拖拽/展开/滚轮全部在其中）。本项目已踩坑并修复（见 §3.2） |

## 3. 实测结果（Playwright + Chrome）

构建产物 `dist/`，通过 `vite preview` 以真实浏览器加载（mock 书签数据）。

### 3.1 通过项

| 验证点 | 结果 |
|---|---|
| 多根节点展示（4 个根目录左右分布） | ✅ 截图确认 |
| 虚拟 root 不可见、不参与交互 | ✅ |
| 自定义文件夹节点（图标+名称+计数角标）与书签节点（图标+标题+主机名） | ✅ |
| 单击选中 → `selectNodes` → 属性面板联动 | ✅（实测 GitHub/Notion/Figma） |
| 收起/展开（数据层 `expanded` + DOM 移除/重建 + 事件链） | ✅ |
| 拖拽 `moveNodesIn`：父子关系与排序更新、状态栏显示同步预览 | ✅（GitHub → 常用） |
| before 钩子否决双击编辑 | ✅ |
| 侧栏定位：自动展开祖先路径 + `findEle` + 选中 + 滚动居中 | ✅（Figma，默认折叠的深层节点） |
| 深色主题切换（`changeTheme` + Tailwind dark variant） | ✅ 截图确认 |
| 适配画布（`scaleFit`） | ✅ |
| 外部书签变更 → 7 事件订阅 → 防抖合并 → 整树重读 → 画布更新 | ✅（mock 派发 onCreated 实测） |
| 「浏览器书签是唯一事实源」：外部重读覆盖画布本地调整 | ✅（符合阶段一预期） |
| favicon 加载失败兜底（容器级 error 委托，兼容 MV3 CSP） | ✅ 机制就位 |

### 3.2 过程中发现并修复的问题

1. **`overflowHidden: true` 交互全失效**（严重，源码级陷阱）：
   构造函数 `this.overflowHidden ? (container.style.overflow='hidden') : disposable.push(Lt(this))`
   —— 交互处理器 `Lt` 仅在 `overflowHidden: false` 时安装。
   症状：节点不可选、不可拖、expander 点击无效。修复：保持默认 `false`
   （`.map-container` 自身 CSS 已有 `overflow: hidden`，视觉裁剪不受影响）。
   已在代码中留注释防止回归。
2. React StrictMode 双挂载下 `loadBookmarks` 并发 init 竞态：
   控制器内以 `initPromise` 去重，后续调用在 init 完成后 `refresh` 自身数据。
3. `init` 内部 `JSON.parse(JSON.stringify(data))` 要求 metadata 可序列化
   （当前 metadata 为纯对象，满足）。

### 3.3 Chrome MV3 要点（实际使用）

- `"background": { "service_worker": "background.js", "type": "module" }`：Vite 多入口
  产物为自包含 ESM（background 不 import 共享 chunk），Chrome 111+ 支持 module SW。
- `chrome.action.onClicked` 打开编辑器页（未配置 `default_popup`，无需 tabs 权限）。
- `chrome.bookmarks` 在 MV3 下为 Promise 风格；7 个事件全部订阅。
- 权限最小化：`bookmarks` + `storage`；favicon 服务新增两个窄域
  `host_permissions`（`www.google.com/s2/favicons`、`*.gstatic.com/faviconV2`），
  仅用于后台 SW 拉取 favicon 字节。
- Edge 兼容：Edge 与 Chrome 同源 Chromium，`chrome.*` 命名空间一致；
  `platform/browser.ts` 兼容层预留 `browser.*` 检测与 UA 判定（`Edg/`）。
- CSP：MV3 默认 `script-src 'self'`，节点 HTML 采用事件委托而非内联脚本
  （favicon 的 error/load 链亦为容器级捕获监听）。

### 3.4 补充迭代实测（根节点 "/"、拖拽约束、favicon 缓存）

| 验证点 | 结果 |
|---|---|
| 根节点 "/" 展示（渐变卡片模板 + 目录树图标 + 书签总数角标） | ✅ 截图确认（`docs/images/phase1-root-favicons.png`） |
| 根节点选中 → 属性面板「根节点」说明卡片 | ✅（子节点 4 · 书签数 20 · 虚拟根说明） |
| 根节点不可拖动、不可作拖拽落点 | ✅ 源码确认：`ie` 显式 `draggable=false`；落点校验 `E` 要求 `nodeObj.parent`（root 无 parent） |
| 根节点无 expander（`.me-root > .me-tpc` 直连结构，无 `.me-parent`） | ✅ 源码确认，根节点始终展开 |
| **书签禁止拖入书签**：before.moveNodesIn 否决 + 状态栏红色提示 + 数据不变 | ✅ 实测（GitHub → Stack Overflow 被否决） |
| **文件夹禁止拖入书签**（只有文件夹允许子节点） | ✅ 实测（开发工具 → Hacker News 被否决） |
| 书签拖入文件夹正常（moveNodesIn 允许） | ✅ 实测（GitHub → 常用） |
| 根节点可见后画布更宽 → 首次加载自动 scaleFit（所有节点在可视区内） | ✅ 实测 26/26 节点 inMain |
| 13 个书签 favicon 全部真实加载（s2，64px） | ✅ 实测 naturalWidth > 0 |
| favicon 错误链：无效 src → 候选推进 → 默认图标，终止不回卷 | ✅ 实测 + 单测 |
| favicon 三级缓存：storage 字节缓存（SW 拉取）→ chrome://favicon → s2 → 默认图标 | ✅ 单测覆盖（水合/TTL/单飞/并发/容量淘汰） |

注：拖拽否决链路的 before 钩子参数为 `(nodes, dest)`，其中 `dest` 是 DOM 元素
（携带 `.nodeObj`），非 NodeObj——守卫函数已兼容两种形态（有单测覆盖的纯函数
`canNodeContainChildren` 判定 kind）。

### 3.5 鼠标操作行为与快速重命名（实测）

**交互模型**（与主流思维导图一致）：

| 操作 | 行为 |
|---|---|
| 单击节点 | 选中 → 属性面板 |
| 单击节点圆点（.me-epd） | 收起/展开（最快：单击一次） |
| 双击节点（文件夹/书签） | 快速重命名（编辑框覆盖在节点上） |
| 选中节点后 Enter | 快速重命名（键盘路径） |
| Enter / 失焦 | 提交重命名 |
| Esc | 取消重命名 |
| 左键拖动 | 移动节点；右键拖动 | 平移画布 |

**关键源码结论与实现**：
- ME 原生编辑链路对自定义节点**不可用**：`beginEdit` 在 `dangerouslySetInnerHTML`
  节点上短路（`t.nodeObj.dangerouslySetInnerHTML || this.editTopic(t)`），
  且 `editTopic/setNodeTopic` 依赖不存在的 `.text` 元素（会抛错）。
  → 重命名由自建覆盖式编辑框实现（`.ln-rename-input`，位于画布变换空间内，
  跟随缩放），提交后**局部更新**：`nodeObj.topic` + 重建节点 HTML
  （`renderLinknestNodeHtml` 统一模板入口）+ `mind.linkDiv()`，不做全量 refresh。
- 提交链路：画布先行应用 → `onNodeRename` 回调 → `chrome.bookmarks.update`
  （mock 同步更新内存树并派发 onChanged 模拟真实广播）→ 失败 `revert()` 回滚
  画布 + 状态栏红色提示，不允许 UI 假装成功；成功显示「重命名（已同步浏览器书签）」。
- 自身的 update 触发 onChanged → 防抖重载（浏览器为准）；重载时经
  `getExpandedState()` 快照 + `expandedOverride` **保留用户展开状态**（实测：
  手动收起的文件夹在外部重载后仍折叠）。首次加载前 `nodeData` 未初始化已防御。
- 虚拟根节点不可重命名（startRename 拒绝 + 双击委托过滤）。
- expander 优化：ME 默认展开态圆点 `opacity: 0`（hover 才显示），命中率差。
  覆盖为 22px 常显（展开态 45% 透明度 + 悬停高亮放大），命中区小幅外扩至 26px。
  注意：命中区外扩不可过大（实测 ±6px 会与垂直相邻节点命中区重叠导致误触）。
- 测试自动化注意：Playwright `locator.dblclick()` 会滚动 overflow-hidden 的
  画布容器造成坐标错位（误触邻近圆点），验证交互应使用 `page.mouse.dblclick(x, y)`
  等真实输入序列。

**实测结果**（Playwright 真实输入）：双击文件夹/书签打开编辑框 ✓、Enter 提交
画布+侧栏同步 ✓、Esc 取消 ✓、空输入拒绝 ✓、根节点双击被阻止 ✓、epd 单击收起/
展开 ✓、Enter 快捷重命名 ✓、重载保留展开状态 ✓。

### 3.6 拖拽持久化（提前接入 chrome.bookmarks.move）

拖拽不再只是画布内草稿：**拖拽 → 立即同步浏览器书签 → 侧栏目录同步更新**。

- 映射层：`operationToBookmarkChange` 的 `ids` 按「目标父中的最终顺序」输出
  （ME 的 `operation.target` 是选中顺序而非最终顺序，批量移动必须最终顺序）；
  `index` 为最终顺序第一个节点的位置，批量时第 k 个节点 index = base + k。
- 服务层 `moveBookmarks(specs)` 批量策略（chrome 的 index 是「先移除后插入」语义）：
  - 单节点：直接 move；
  - 全部源父 === 目标父（同级重排）：**按最终 index 降序**逐个 move；
  - 全部源父 !== 目标父（跨父）：**按最终 index 升序**逐个 move；
  - 混合（部分同父部分跨父）：拒绝执行抛错（浏览器逐条 move 无法同时保持
    两组 index 语义），由调用方回滚画布。
- mock 层：`move` 实现「从旧父移除 → 插入目标父指定下标 → 派发 onMoved」，
  并拒绝「移入自身/后代」（对齐 chrome 语义）；真实环境直接用 `chrome.bookmarks.move`。
- 页面层：拖拽 operation → `moveBookmarks`；成功经 onMoved 广播链路自动重载
  （画布+侧栏以浏览器为准）；失败 → 重载画布回滚 + 红色提示「移动失败，
  画布已还原」+ 状态栏「（同步失败，画布已还原）」，不允许假装成功。
- 状态栏按同步进度显示：同步中 / 已同步浏览器书签（演示模式）/ 同步失败。

**实测结果**：拖拽 GitHub 移入「书签栏」→ 侧栏立即更新（书签栏 4→5 子节点）✓；
注入 mock move 失败 → 画布回滚（父节点不变）+ 状态栏与 notice 双提示 ✓；
单测覆盖批量同父降序/跨父升序/混合拒绝/移入后代拒绝（73 项全绿）。

### 3.7 本地测试体系（快速同步 + 自动化观察）

**热重载（dev:ext）**：`LINKNEST_HOT_RELOAD=1 vite build --watch` +
构建产物 `build-info.json`（时间戳标记）+ 扩展页 1.5s 轮询 → 检测新构建 →
`chrome.runtime.reload()` 重载整个扩展。实测：touch 源文件 → ~3s 内扩展自动
重载（页面 console 输出 `new build detected, reloading extension`）。
注意：`vite build` 下 `import.meta.env.DEV` 恒为 false（--mode 只影响 .env
加载），热重载开关改用自定义变量经 `define` 注入，生产构建 tree-shake 剔除。

**e2e 双通道**（playwright-core + 系统 Chrome / CfT Chromium，输出 JSON 报告+截图）：
- `npm run verify`：预览模式，12 项断言（渲染/根节点/favicon 链路/收起展开/
  重命名同步/拖拽同步/主题/无 JS 错误）；
- `npm run verify:ext`：真实扩展环境，9 项断言（真实 chrome.bookmarks
  create/update/move + getTree 回读验证）。

**浏览器选型踩坑记录**（重要）：
- 系统 Chrome 159：`--load-extension` 已被移除（137+），CDP Extensions domain
  也已被删除（Schema 实测 NOT FOUND）→ 无法命令行加载扩展；
- 解决方案：pin Chrome for Testing **131.0.6778.204**（最后一个支持
  `--load-extension` + headless 扩展的版本），脚本自动下载缓存（.chrome-cft/）；
- manifest.json 内置固定 `key`（本地生成）→ 扩展 ID 稳定可推导
  （`lkodpejeegnimbjncppboijhjmkmjkpa`），e2e 直接导航扩展页 URL；
- 真实扩展环境暴露的**双路径重载竞态**：页面直接订阅 chrome.bookmarks 事件
  （有防抖）+ SW 广播消息（无防抖）→ 批量变更触发多轮 reload 打断交互。
  已根治：移除 SW 广播（bookmarks 事件在每个扩展 context 都会触发，页面订阅
  已覆盖全部变更），SW 监听保留为未来后台能力挂钩点。

**健壮性约定**：favicon 断言验证「链路」而非外网可达性（s2 请求失败 → 候选链
兜底 → 默认图标属预期降级）；演示数据持久化（localStorage）在 e2e 开头重置
保证断言基线干净。

## 4. 已实现 / 未实现清单

### 已实现（阶段一交付）

- [x] React + TS + Vite 工程化；Manifest V3；Chrome/Edge 构建配置（多入口）
- [x] 读取浏览器书签（归一化 children/parentId/index），空文件夹/深层级支持
- [x] 多根节点可视化（可见虚拟根节点 "/" 方案，root 渐变卡片）
- [x] 根/文件夹/书签三类自定义节点模板（含转义、URL 截断、计数角标）
- [x] 书签是叶子节点：拖入书签被否决 + 红色提示（只有文件夹允许子节点）
- [x] 书签 favicon + 三级本地缓存（storage 字节缓存 / chrome://favicon / s2 兜底）
- [x] 快速重命名（双击/Enter → 自建编辑框 → chrome.bookmarks.update，失败回滚）
- [x] 快速收起/展开（epd 常显 + 加大命中区，单击切换）
- [x] 节点选择 + 属性面板（只读）联动（含根节点说明卡片）
- [x] 展开/收起（纯视图，不同步浏览器）；外部重载保留展开状态
- [x] 拖拽调整位置/层级 → **实时同步浏览器书签**（chrome.bookmarks.move + 失败回滚）
- [x] 缩放/平移/适配
- [x] 浏览器书签事件监听（7 事件 + 防抖合并 + 导入期抑制）→ 自动重载
- [x] 后台 SW（打开编辑器页 + 变更广播）
- [x] 浅色/深色主题、中英文案集中管理
- [x] 单元测试 33 项（适配器/模板/服务/事件/i18n），tsc + oxlint + vitest + build 全绿
- [x] 演示数据模式（无扩展环境时 dev 可跑）

### 未实现（按阶段规划）

- 阶段二：写操作接入 chrome.bookmarks（create/update/move/remove）、增量事件 diff、
  元数据存储（chrome.storage.local + 版本化 schema）、外部删除清理元数据
- 阶段三：节点新增/删除（开放 before 钩子）、同级排序持久化的边界场景
  （重命名与拖拽移动已提前接入：update/move → 浏览器同步 + 失败回滚）
- 阶段四：节点模板变体（card/compact/info）、属性编辑面板、颜色/图标/标签/备注
- 阶段五：搜索与过滤、命令模式撤销/重做、视图状态持久化、设置面板
- 阶段六：大数据量（1000/5000/10000 节点）性能测试、双浏览器兼容矩阵、发布打包

## 5. 已知技术风险与建议

| # | 风险 | 影响 | 缓解/建议 |
|---|---|---|---|
| R1 | `dangerouslySetInnerHTML` 无 sanitizer，节点 HTML 完全受数据控制 | 书签标题含恶意 HTML | 模板层已全量 `escapeHtml`；阶段四引入富文本/图片属性时增加白名单过滤 |
| R2 | 折叠节点不在 DOM（`findEle` throw） | 搜索/定位/批量操作需处理折叠子树 | 已实现「自根向下展开祖先」路径；阶段五搜索统一走「数据层匹配 + 定位前展开」 |
| R3 | 大书签量下全量渲染 | 10000 节点初始化/布局性能未知 | 阶段六专项压测；备选方案：默认收起深层（当前默认展开深度 2）、虚拟化仅渲染可视分支、`diffRefresh` 做增量 |
| R4 | ME 内置撤销（`allowUndo` + Ctrl+Z）与产品要求的「命令模式撤销（真实回滚浏览器书签）」冲突 | 双撤销栈导致状态不一致 | 阶段五实现命令栈时设 `allowUndo: false` 或仅依赖 `clearHistory()` 隔离；拖拽期间产生的 `operation` 由命令栈记录并自行执行 undo |
| R5 | 展开/收起会进入 ME 撤销时间线（operation 事件带 `silent` 标记可跳过） | 视图操作污染撤销栈 | 同 R4，统一在阶段五收口；当前 `focusNode` 已用 `{silent: true}` |
| R6 | 多根目录排序依赖虚拟 root children 顺序，`parentId=null` 的 move 语义 | 根目录拖拽排序映射 | 映射器已处理（`parentId: null`）；阶段三接入时映射到「目标根目录内 index」 |
| R7 | `document.fonts.ready` 依赖（init 内 await） | 极端环境无 fonts API 时 init 挂起 | 仅影响非浏览器测试环境；单测用 mock 实例，真实浏览器无碍 |
| R8 | Edge 与 Chrome 行为差异（书签 API 语义一致，UI 细节可能有差异） | 阶段六兼容矩阵 | 保持权限最小化与 API 兼容层；阶段六双浏览器实测 |

## 6. 阶段一验收对照

- [x] 初始化 React + TypeScript + Vite 项目
- [x] 配置 Manifest V3（bookmarks + storage 最小权限）
- [x] 完成 Chrome 和 Edge 扩展构建配置（同一 dist 产物）
- [x] 实现可运行的扩展页面（dev 演示模式 + 扩展安装两种形态）
- [x] 读取浏览器原生书签并通过 Mind Elixir 展示
- [x] 验证多个独立书签根节点的展示方式（虚拟 root 方案）
- [x] 实现自定义文件夹节点与书签节点（各一种）
- [x] 验证节点选择、展开、收起和拖动操作
- [x] 编写必要的测试并完成构建检查（33 单测 + tsc + oxlint + build）
- [x] 检查 Mind Elixir 最新稳定版文档与源码（6.0.3，源码级验证）

**阶段一完成，等待确认后进入阶段二（书签数据层）。**
