# 贡献指南

感谢你对 Linknest 的关注！以下说明能帮助你顺利参与开发。

## 项目概览

Linknest 是一个基于思维导图交互的浏览器书签可视化管理扩展（Chrome / Edge，
Manifest V3）。核心原则：**浏览器原生书签是唯一事实数据源**，Linknest 只提供
更好的可视化管理体验。技术栈：React 19 + TypeScript + Vite + Zustand +
Tailwind CSS + Mind Elixir。

## 环境要求

- Node.js ≥ 20.19（推荐 22 LTS 或更新版本）
- Chrome / Edge（用于加载扩展与端到端验证）

## 本地开发

```bash
npm install        # 安装依赖
npm run dev        # 浏览器直接打开（无扩展环境时自动使用内置演示数据）
npm run dev:ext    # watch 构建 + 扩展自动重载（需先「加载已解压的扩展程序」选择 dist/）
```

- `npm run dev`：普通浏览器没有 `chrome.bookmarks`，应用自动降级为演示数据
  （右上角显示 DEMO 徽标），适合 UI 迭代与交互调试。
- `npm run dev:ext`：修改代码保存后 watch 自动构建，扩展整体自动重载
  （约 3 秒），用于验证真实扩展环境下的行为。

## 质量检查与验证

提交前请确保以下检查全部通过：

```bash
npm run typecheck   # TypeScript 类型检查
npm run lint        # oxlint
npm run test        # 单元测试（Vitest）
npm run build       # tsc -b && vite build → dist/
```

端到端验证（可选但推荐，涉及书签读写逻辑时必跑）：

| 命令 | 说明 |
|---|---|
| `npm run verify` | 构建 + 预览模式 e2e：真实 Chrome 加载 `dist/`，断言渲染/交互，输出报告与截图 |
| `npm run verify:ext` | 构建 + 真实扩展环境 e2e：临时 profile 加载扩展，用真实 `chrome.bookmarks` 验证读写 |

报告与截图输出在 `.verify/` 与 `.verify-ext/` 目录，脚本可反复运行、互不污染。

## 提交规范

提交信息遵循 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/)：

```text
<type>(<scope>): <subject>
```

- `feat`：新功能（如 `feat(editor): 支持节点多选`）
- `fix`：缺陷修复
- `docs`：文档变更
- `refactor`：重构（无行为变化）
- `test`：测试相关
- `chore`：构建、依赖等杂项

subject 使用祈使语气、不超过 72 字符，不要以句号结尾。

## 提交 PR 流程

1. Fork 本仓库并 clone 到本地。
2. 从 `main` 创建功能分支：`git checkout -b feat/xxx`。
3. 开发并本地自测（至少通过 typecheck / lint / test / build）。
4. 如涉及书签读写或拖拽同步，运行 `verify:ext` 并在 PR 中附上关键结论。
5. 提交（遵循提交规范）并推送，发起 Pull Request。
6. 在 PR 描述中说明动机、改动点与验证结果。

## 架构约束（改动前请阅读）

1. 浏览器书签 ID 是唯一关联标识（ME 节点 ID = 书签 ID），不自行生成 ID。
2. `chrome.storage.local` 只存应用配置、节点元数据与视图状态，不维护书签副本。
3. 业务逻辑与 Mind Elixir 解耦：`adapters/` 负责数据转换，
   `features/editor/editor-controller.ts` 负责实例生命周期与事件桥接。
4. 所有书签增删改移动必须经浏览器 API 执行并以结果为准。

详见 [README.md](README.md) 的「目录结构」与「架构约束」章节。
