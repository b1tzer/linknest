# Linknest — 可视化书签管理器

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

基于思维导图交互的浏览器书签可视化管理扩展（Chrome / Edge，Manifest V3）。

**核心原则：浏览器原生书签是唯一事实数据源，Linknest 只提供更好的可视化管理体验。**

当前进度：**阶段五（搜索、撤销重做、设置与快捷来源）已完成**，设计见
[docs/phase5-design.md](docs/phase5-design.md)；阶段四设计见
[docs/phase4-design.md](docs/phase4-design.md)；阶段三设计见
[docs/phase3-design.md](docs/phase3-design.md)；阶段二设计见
[docs/phase2-design.md](docs/phase2-design.md)；阶段一技术验证报告见
[docs/phase1-verification.md](docs/phase1-verification.md)。
后续商业能力目标（favicon 隐私修复 / 快速保存 / 重复检测 / 死链检测 /
统计仪表盘 / 大数据量虚拟化）见 [docs/roadmap.md](docs/roadmap.md)。

## 功能（阶段四）

**显示模式（能力 J）**

- 两种渲染形态：`detail`（详细，图标 + 标题 + URL 行 / 计数角标）与
  `compact`（精简，图标 + 标题，不显示 URL / 角标），全局设置
  （`settings.defaultNodeVariant`，持久化、多标签页同步）；根节点（"/"）
  两种模式渲染一致

**属性编辑面板（能力 K）**

- Inspector 就地编辑标题 / URL（`chrome.bookmarks.update`，URL 复用协议
  白名单校验，favicon 按新 URL 重走缓存）+ 全局显示模式切换
- 编辑态规范：单击进入、失焦/Enter 提交、Esc 取消；失败回显原值 + notice
  「保存失败」；编辑期间节点被外部删除 → 「项目已变更」+ 整树重读
- 虚拟根保持只读说明卡片

**右键菜单体系（能力 L）**

- 一个 `ContextMenu` 组件、两类宿主（画布节点 + 侧栏行/空白），菜单项按
  「节点类型 × 选择范围」动态出项（6 种上下文决策表，纯函数单测覆盖）
- 打开（新标签页）/ 在新窗口中打开 / 复制链接 / 复制标题 / 打开全部（去重 +
  上限 10）/ 按名称排序（locale 排序 → 批量 moveBookmarks）/ 重命名 / 删除；
  打开类动作无需新增权限（权限最小化），非扩展环境降级 `window.open`
- 键盘导航：↑/↓ 移动、Enter 执行、Esc 关闭、点击外部关闭；快捷键提示右对齐
  （F2 / Delete）、危险操作置底红色；画布空白右键保持平移

**侧栏多选与拖拽（能力 M）**

- 多选键位（文件管理器共识）：Ctrl/Cmd+单击切换、Shift+单击同级范围、
  普通单击单选、Esc 清除；`selectionIds` 与画布主选中并存互不干扰；
  头部显示「已选 n 项」、行 hover 显示子树书签数；Delete 键作用于集合
- 拖拽：行内按下移动 > 5px 进入拖拽，拖动集合中一项 = 全集合移动；
  落点三态（上 1/3 before / 下 1/3 after / 中间 in，仅文件夹），
  拖拽中目标行高亮 + 落点指示线、边缘 30px 自动滚动；与画布拖拽同一
  服务层 / 提示语 / 回滚策略（复用 `moveBookmarks` 与祖先过滤）

## 功能（阶段五）

**搜索与过滤（能力 N）**

- 工具栏搜索框实时搜索（标题 / URL / **标签**，多关键词 AND、大小写不敏感），
  命中片段高亮 + 面包屑路径 + 标签 chips，结果上限 200（超出提示细化关键词）
- `#` 前缀标签联想（popover 按频次排序，方向键/Enter 选择，多标签叠加
  过滤）；结果模式侧栏切换，点击结果定位画布并保持搜索状态
- **浏览器级快捷键 `Ctrl/Cmd+Shift+K`**：任意页面**居中弹出大搜索框**
  （Shadow DOM 浮层注入当前页面，不跳转、不改动页面；`chrome://` 等受限页
  降级打开编辑器页搜索框；键位经冲突调研确定）；点击工具栏图标同唤起；
  首条默认选中、↑/↓ 移动、Enter/单击新标签页打开、文件夹命中定位编辑器
  节点、Esc 关闭；中文输入法组合期间 Enter 不误触；
- **编辑器内搜索**：候选项直接展示在工具栏搜索框下方（不切侧栏），
  首条默认选中 + ↑/↓ + Enter 打开；`#` 标签联想；页内 `/` 与
  `Ctrl/Cmd+F` 聚焦；Esc 清词 → 收起

**撤销 / 重做（能力 O）**

- 命令栈（深度 50）+ 四类命令真实回滚浏览器：create / remove（递归重建 +
  标签元数据按新 ID 映射）/ move / update（标题与 URL）
- `Ctrl/Cmd+Z`、`Ctrl/Cmd+Shift+Z`、`Ctrl+Y` + 工具栏按钮；撤销失败
  （项目已变更）保留栈顶并提示；完成提示「已删除 N 项 · 撤销」风格

**设置面板（能力 P）**

- 齿轮入口 + 右侧 drawer：主题三态（含跟随系统）、语言、显示模式、
  显示网站图标、默认展开深度、删除确认；即改即存、跨标签页同步、
  恢复默认

**新建书签快捷来源（能力 Q）**

- 新建书签对话框三数据源：手动输入 / 打开的标签页 / 浏览记录（搜索 +
  相对时间）；候选点击填充表单
- 权限最小化：`tabs`/`history` 以 `optional_permissions` 按需申请，
  拒绝降级引导态；内部页（chrome:// 等）自动过滤

**标签（能力 K 补充）**

- 属性面板标签 chips 编辑（回车添加、× 移除、自动补全），存储
  `linknest:meta:v1`（版本化、跨页同步）；外部删除 → 标签自动清理

## 功能（阶段三）

**画布内联新建（能力 F）**

- `Tab` 新建：文件夹 → 子文件夹；书签 → 同级文件夹；虚拟根 → 顶层；
  无选中不拦截（保留浏览器焦点切换）
- `Shift+Enter`：任意节点 → 同级文件夹（虚拟根/无选中 → 顶层）；
  双击画布空白 → 顶层新建
- 先 create 后编辑：默认标题「新建文件夹」预填并全选，Enter 提交重命名、
  Esc/空输入保留默认标题（XMind 同款行为，不产生二次删除）
- 剪贴板 URL 智能建书签：新建前读剪贴板（300ms 超时），是 http/https URL
  则直接建书签（标题 = 主机名），权限拒绝/非 URL/超时全部静默降级为建文件夹

**画布删除增强（能力 G）**

- 删除后选中转移：同下标兄弟 → 父的最后一个孩子 → 父节点 → 级联上溯
  → 全空清空；多选/根目录删除清空选中；转移失败静默
- 确认框自动收敛：确认期间目标被外部删除 → 自动关闭；部分删除靠
  not-found 容错跳过；删除执行中 / 内联编辑中 Delete 键忽略（重入保护）

**排序持久化边界（能力 H）**

- 合并规则补丁：同窗口 `reordered` 覆盖同父 `moved`（丢弃冗余中间态）
- 多选拖拽祖先过滤：选中集含父子时只移动最顶层选中项
- 混合批量（同级重排 + 跨父）拒绝提示明确化；批量部分失败以浏览器为准
  收敛（画布还原 + 明确提示，不尝试补偿回滚）
- move 成功后先行更新内存树（与 create/remove 同策略，消除回声窗口竞态）
- reorder delta 陈旧防御：childIds 与内存子集合不一致 → 整树重读
- **增量 diff 修复**：ME SIDE 布局会给根直接子平衡分配 direction，构建数据
  未同步导致 `diffRefresh` 恒判 resync（全量重绘）——现已对齐布局算法，
  全部增量路径走局部补丁（reorder/created/moved 不再整树重建）

**撤销时间线隔离（能力 I）**

- `allowUndo: false`：ME 不再记录撤销栈，所有数据变更以浏览器为准；
  `clearHistory` 防御调用保留（加载/增量路径）；Ctrl+Z 无效果，
  撤销/重做由阶段五自建命令栈接管

## 功能（阶段二）

**写操作闭环（能力 A / B）**

- 新建书签/文件夹：侧栏顶部图标按钮（VSCode 风格，悬浮提示；按当前高亮落点——
  文件夹内 / 书签同级后方 / 顶层）+ 自建右键菜单（文件夹落点可选「新建子文件夹 /
  新建同级文件夹」、书签落点同级后方、虚拟根顶层），对话框 Enter 提交、Esc 取消、
  URL 宽松校验红框提示；创建成功后自动选中新节点并展开父路径
- 删除书签/文件夹：右键菜单 / `Delete` 键，分级确认——单个书签轻量确认
  （可勾选「不再询问」）、文件夹展示子树统计、根目录与多选红色强确认；
  祖先过滤（选中父子同时只删父）、not found 容错、托管节点提示

**变更精准响应（能力 C）**

- 书签事件 → 结构化 delta → 防抖窗口合并（同 id 合并、父删丢弃子树事件、
  事件风暴 / import → invalidate）→ 三层响应：单事件局部更新（重命名无闪跳）、
  批量顺序应用（校验失败降级）、兜底整树重读
- 回声事件幂等：自己的 create/rename/move/remove 先行更新内存树，事件到达时
  校验内容一致跳过，不再被自己的广播打断
- 画布局部更新基于 Mind Elixir `diffRefresh` 最小补丁，展开状态全程保留

**状态持久化（能力 D / E）**

- `chrome.storage.local` 版本化 schema：`linknest:view-state:v1`（展开快照 /
  视口 / 选中，防抖写入）、`linknest:settings:v1`（主题 / 语言 / 显示模式 /
  「不再询问」，即存即生效、多标签页 onChanged 同步）；迁移框架 +
  损坏 JSON 备份重置
- 外部删除清理：`onRemoved` 子树快照 → 视图状态一次性清理；
  启动/重读对账 GC 清理幽灵展开/选中

## 功能（阶段一）

- 读取浏览器全部书签（书签栏 / 其他书签 / 移动设备书签 / 自定义根目录）
- 多个独立根节点可视化展示（Mind Elixir + 可见虚拟根节点 "/"，角标显示书签总数）
- 自定义节点渲染：根节点（"/" 渐变卡片）、文件夹节点（图标 + 名称 + 书签计数角标）、
  书签节点（网站 favicon + 标题 + 主机名）——三类节点视觉明确区分
- 书签是叶子节点：**书签禁止拖入书签**（before 钩子否决 + 红色提示），只有文件夹能包含子节点
- 书签 favicon 与本地缓存（三级缓存：chrome.storage.local 字节缓存 ← SW 拉取；
  chrome://favicon 本地数据库；Google s2 兜底；失败链最终落到内置默认图标）
- 快速重命名：**双击节点或选中后按 Enter** 打开编辑框，Enter/失焦提交、Esc 取消、
  空输入不提交；提交后同步浏览器书签（`chrome.bookmarks.update`），失败自动回滚
- 快速收起/展开：**单击节点圆点**（始终可见、加大命中区、悬停反馈，仅视图状态）
- 拖拽调整位置/层级：**实时同步浏览器书签**（`chrome.bookmarks.move`，含批量同父重排
  与跨父移动策略），成功后侧栏目录同步更新；失败画布自动回滚 + 明确提示
- 外部变更重载时保留用户展开状态
- 节点选择 → 右侧属性面板联动（含根节点说明卡片）
- 节点拖拽调整位置与层级（阶段一仅作用于画布，阶段三接入浏览器同步）
- 画布缩放 / 平移 / 一键适配（首次加载自动适配）
- 浅色 / 深色主题、中英文文案
- 浏览器书签变更自动感知（全部 7 个事件 + 防抖合并）并增量响应画布
- 侧栏大纲树，点击可定位画布节点（自动展开祖先路径）
- 状态栏实时统计（增量路径重算，不重读）

## 开发

```bash
npm install        # 安装依赖
npm run dev        # 浏览器直接打开（无扩展环境时自动使用内置演示数据）
npm run test       # 运行单元测试（Vitest）
npm run typecheck  # TypeScript 类型检查
npm run lint       # oxlint
npm run build      # tsc -b && vite build → dist/（可直接加载的扩展）
npm run icons      # 重新生成 public/icons/*.png（纯 Node 实现，无额外依赖）
```

`npm run dev` 模式说明：普通浏览器中没有 `chrome.bookmarks`，应用自动降级为
演示数据（画面右上角显示 DEMO 徽标；演示数据的增删改/拖拽与视图状态写入
localStorage，刷新后保留），便于 UI 迭代与交互调试；mock 实例暴露为
`window.__lnMockBookmarks`，可在控制台注入外部事件验证增量响应。

## 本地测试方案（快速同步 + 自动化观察）

### 1. 修改快速同步到浏览器插件（`npm run dev:ext`）

```bash
npm run dev:ext        # 保持运行：watch 构建（约 1.5s）+ 扩展自动重载
```

1. 先在 Chrome/Edge 扩展管理页「加载已解压的扩展程序」选择 `dist/`（**仅首次**）；
2. 之后修改代码 → 保存 → watch 自动构建 → 编辑器页轮询 `build-info.json`
   检测到新构建 → `chrome.runtime.reload()` **整个扩展自动重载**（页面 + SW），
   全程约 3 秒，无需任何手动操作。

注意：热重载代码仅注入 `LINKNEST_HOT_RELOAD=1` 的构建（生产构建自动剔除）。

### 2. 自动化观察部署效果（AI 可直接运行并读取结果）

| 命令 | 说明 |
|---|---|
| `npm run verify` | 构建 + 预览模式 e2e：真实 Chrome 加载 `dist/` 产物，断言渲染/收起展开/重命名同步/拖拽同步/主题/新建/右键删除/外部事件增量更新/刷新后展开与主题恢复/Tab 内联新建/双击空白新建/Esc 保留默认标题/删除选中转移/外部 reorder 增量更新/Ctrl+Z 隔离，输出 `.verify/verify-report.json` + 截图 |
| `npm run verify:ext` | 构建 + **真实扩展环境** e2e：临时 profile 加载扩展，用真实 `chrome.bookmarks` 创建书签，断言画布渲染、`update` 重命名、`move` 拖拽全部真实写入浏览器（`getTree` 验证），输出 `.verify-ext/verify-ext-report.json` + 截图 |

两个脚本都输出 PASS/FAIL 明细与 JSON 报告，AI 运行后读取报告与截图
（`.verify/`、`.verify-ext/`）即可确认部署后的实际效果；脚本可反复运行、
互不污染（临时 profile / 演示数据基线重置）。

首次运行 `verify:ext` 会自动下载 Chrome for Testing 131.0.6778.204
（约 170MB，缓存于 `.chrome-cft/`，仅一次）。选这个版本的原因：新版 Chrome
已移除 `--load-extension` 开关（137+）并删除 CDP Extensions domain（139+），
131 是最后一个支持「命令行加载扩展 + headless 扩展」的版本；它只用于 e2e，
不影响用户日常浏览器。

### 3. 分层反馈环

- **秒级**：`npm run dev`（HMR）看 UI 效果（演示数据）
- **分钟级**：`npm run verify` / `verify:ext` 看真实构建与真实书签读写
- **真机确认**：用户日常 Chrome/Edge 手动加载 `dist/`（正式使用路径）

## 构建与安装（Chrome / Edge）

```bash
npm run build      # 产物在 dist/
```

1. 打开浏览器的扩展管理页：
   - Chrome：`chrome://extensions`
   - Edge：`edge://extensions`
2. 打开右上角「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择本项目的 `dist/` 目录。
4. 点击工具栏中的 Linknest 图标，即打开编辑器页面（独立标签页）。

打包 zip 发布（可选）：

```bash
cd dist && zip -r ../linknest-v0.1.0.zip . && cd ..
```

## 目录结构

```text
linknest/
├── public/
│   ├── icons/               # 扩展图标（scripts/generate-icons.mjs 生成）
│   └── manifest.json        # Manifest V3
├── scripts/
│   └── generate-icons.mjs   # 纯 Node PNG 编码器 + 图标绘制
├── src/
│   ├── background/          # MV3 Service Worker（打开编辑器页 + 快捷键唤起搜索 + favicon 拉取）
│   ├── adapters/
│   │   ├── mind-elixir-adapter.ts   # 书签树 ↔ ME 数据（虚拟根节点 "/"、拖拽映射、落点判定）
│   │   └── node-templates.ts        # 自定义节点 HTML 模板（root/folder/bookmark + 显示模式）
│   ├── components/          # toolbar / sidebar（含搜索结果）/ inspector / editor / dialogs / settings
│   ├── features/
│   │   ├── bookmarks/       # bookmark-service（读写服务 + 增量树应用 + 删除选中转移）/ bookmark-events（delta 解析合并）/ clipboard（剪贴板 URL）
│   │   ├── favicons/        # favicon-service（三级缓存 + SW 字节拉取 + 错误链）
│   │   ├── storage/         # document-store（通用版本化存储）/ app-stores（view-state + settings）/ metadata-store（标签）
│   │   ├── search/          # search（搜索纯函数 + # 标签解析）
│   │   ├── undo/            # command-stack / command-factory（四类撤销命令）
│   │   ├── menus/           # context-menu 决策表 / open-bookmark（打开/复制动作）
│   │   ├── sidebar/         # sidebar-selection（多选状态机）/ sidebar-dnd（落点三态）
│   │   └── editor/          # editor-controller（画布生命周期 + 增量应用 + 内联新建键位）/ theme
│   ├── hooks/
│   ├── i18n/messages.ts     # 文案集中管理（zh-CN / en）
│   ├── content/             # search-overlay（快捷键注入的居中搜索浮层，Shadow DOM）
│   ├── pages/editor/        # 编辑器页面入口
│   ├── platform/            # 浏览器兼容层 + mock 书签 API + quick-sources（标签页/历史/权限）
│   ├── stores/              # zustand（仅 UI 状态）
│   ├── styles/
│   └── types/
├── index.html               # 编辑器页面
├── vite.config.ts           # 多入口构建（editor + background）
└── docs/
    ├── phase1-verification.md   # 阶段一技术验证报告
    ├── phase2-design.md         # 阶段二设计（书签数据层）
    ├── phase3-design.md         # 阶段三设计（画布内联编辑与排序边界）
    ├── phase4-design.md         # 阶段四设计（显示模式与右键菜单体系）
    └── phase5-design.md         # 阶段五设计（搜索、撤销重做与设置）
```

## 架构约束

1. 浏览器书签 ID 是唯一关联标识（ME 节点 ID = 书签 ID），不自行生成 ID。
2. `chrome.storage.local` 只存应用配置与视图状态，不维护书签副本。
3. 业务逻辑与 Mind Elixir 解耦：适配器（`adapters/`）负责数据转换，
   控制器（`features/editor/editor-controller.ts`）负责实例生命周期与事件桥接，
   未来更换可视化引擎只需替换这两层。
4. 所有书签增删改移动必须经浏览器 API 执行并以结果为准。

## 许可

[MIT](LICENSE) © 2026 b1tzer

## 参与贡献

欢迎提交 Issue 与 Pull Request，详见 [CONTRIBUTING.md](CONTRIBUTING.md)
（提交规范 / 验证流程）与 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
（行为准则）。发现安全漏洞请按 [SECURITY.md](SECURITY.md) 私下报告。
