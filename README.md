# Linknest — 可视化书签管理器

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

基于思维导图交互的浏览器书签可视化管理扩展（Chrome / Edge，Manifest V3）。

**核心原则：浏览器原生书签是唯一事实数据源，Linknest 只提供更好的可视化管理体验。**

当前进度：**阶段一（工程初始化与技术验证）已完成**，详细结论见
[docs/phase1-verification.md](docs/phase1-verification.md)。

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
- 浏览器书签变更自动感知（全部 7 个事件 + 防抖合并）并重载画布
- 侧栏大纲树，点击可定位画布节点（自动展开祖先路径）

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
演示数据（画面右上角显示 DEMO 徽标；演示数据的重命名/拖拽写入 localStorage，
刷新后保留），便于 UI 迭代与交互调试。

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
| `npm run verify` | 构建 + 预览模式 e2e：真实 Chrome 加载 `dist/` 产物，断言渲染/收起展开/重命名同步/拖拽同步/主题，输出 `.verify/verify-report.json` + 截图 |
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
│   ├── background/          # MV3 Service Worker（打开编辑器页 + 书签事件广播）
│   ├── adapters/
│   │   ├── mind-elixir-adapter.ts   # 书签树 ↔ ME 数据（虚拟根节点 "/"、拖拽映射、落点判定）
│   │   └── node-templates.ts        # 自定义节点 HTML 模板（root/folder/bookmark 三种）
│   ├── components/          # toolbar / sidebar / inspector / editor
│   ├── features/
│   │   ├── bookmarks/       # bookmark-service / bookmark-events
│   │   ├── favicons/        # favicon-service（三级缓存 + SW 字节拉取 + 错误链）
│   │   └── editor/          # editor-controller（画布生命周期）/ theme
│   ├── hooks/
│   ├── i18n/messages.ts     # 文案集中管理（zh-CN / en）
│   ├── pages/editor/        # 编辑器页面入口
│   ├── platform/            # 浏览器兼容层 + mock 书签 API
│   ├── stores/              # zustand（仅 UI 状态）
│   ├── styles/
│   └── types/
├── index.html               # 编辑器页面
├── vite.config.ts           # 多入口构建（editor + background）
└── docs/phase1-verification.md  # 阶段一技术验证报告
```

## 架构约束

1. 浏览器书签 ID 是唯一关联标识（ME 节点 ID = 书签 ID），不自行生成 ID。
2. `chrome.storage.local` 只存应用配置、节点元数据与视图状态（阶段二接入），
   不维护书签副本。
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
