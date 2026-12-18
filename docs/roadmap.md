# Linknest 商业能力路线图

> 本文档记录对标行业竞品后选定的能力目标与设计要点，作为后续各阶段
> 详细设计（`phaseN-design.md`）的前置输入。
>
> 定位原则不变：**浏览器原生书签是唯一事实数据源**；所有能力必须遵守
> **权限最小化**——能用 `optional_permissions` 按需申请就不在安装时索取，
> 能零权限实现就不申请权限。竞品参照：Raindrop.io（功能全景）、
> TabMark（本地优先定位）、Bookmark Mind Map / Tabloom（思维导图同类，
> 均无用户基础——差异化赛道无强势玩家）。
>
> 约定：每个能力开工前先出详细设计文档（含异常场景清单与测试验收），
> 与本项目 phase 设计文档惯例保持一致。

## 0. 目标清单

| # | 能力 | 一句话定义 | 优先级 | 状态 |
|---|---|---|---|---|
| R1 | favicon 隐私修复 | 移除 Google s2，渲染链简化为 `chrome://favicon` → 本地字母徽章 | P0 | 设计定稿，待实施 |
| R2 | 快速保存入口 | 点击扩展图标即保存当前页，预填标题/URL 确认入册 | P0 | 待设计 |
| R3 | 重复检测 | URL 归一化后找重复书签，分组批量清理 | P1 | 待设计 |
| R4 | 死链检测 | 巡检书签库标记 404/失效域名，批量清理 | P1 | 待设计 |
| R5 | 书签统计仪表盘 | 总量分布 / 最近添加 / 标签排行等自描述统计 | P1 | 待设计 |
| R6 | 大数据量虚拟化 | 1000/5000/10000+ 书签流畅渲染（画布按需挂载 + 侧栏窗口化） | P0 | 待设计（与阶段六压测合并） |

依赖现状：标签数据 `linknest:meta:v1`（阶段五已交付）、搜索能力 N
（阶段五已交付，结果列表 `SearchResults` 可复用为各类结果面板的形态）、
`CreateDialog` 与 hash 通道 `#search` 先例（R2 复用）、`removeBookmarks`
批量删除服务（R3/R4 复用）。

---

## 1. R1 favicon 隐私修复

### 1.1 现状问题

现链路经 Google s2 兜底：SW 以
`https://www.google.com/s2/favicons?domain_url=<完整书签 URL>` 拉取字节，
**完整 URL（精确到路径）与全部书签域名清单在打开编辑器时批量发给
Google**，与「本地优先、隐私」定位自相矛盾。

### 1.2 目标方案（已拍板）

渲染链**只使用两种来源**：

```
1. chrome://favicon/size/32@2x/{pageUrl}   # Chrome 本地 favicon 数据库，零网络、零权限
2. 字母徽章（本地生成，最终兜底）            # host 首字母 + 确定性色板，SVG data URI
```

**退役项**：

- `public/manifest.json`：删除 2 项 `host_permissions`
  （`google.com/s2/favicons*`、`*.gstatic.com/faviconV2*`），
  权限面收缩为 `bookmarks + storage` 两项；
- `src/background/index.ts`：删除 `FAVICON_S2_URL` / `fetchFavicon` /
  `onMessage` 的 `linknest:fetch-favicon` 分支 / `arrayBufferToBase64`；
- `src/features/favicons/favicon-service.ts`：退役字节填充管线
  （`fetcher` / `scanAndFill` / `requestFillByHost` / `pump` / `doFill` /
  `applyToImages`）与字节缓存水合（`linknest:favicon-cache:v1` 存量
  数据停止读取），候选链简化为 `[chrome://favicon] → [字母徽章]`，
  错误链（`handleImgError`）保留；
- 字母徽章兜底终点接在 `handleImgError` 链条（有 host 可现场生成）。

### 1.3 字母徽章设计

- `buildLetterFavicon(host: string): string`：取 host 首字符大写
  （去掉 `www.` 前缀；非 ASCII 主机名回退 `#`），host 字符串哈希
  → 确定性色板（HSL 色相），生成 32px 圆角方块 SVG data URI；
- 同一 host 恒定同色（可单测）；渲染为 `data:image/svg+xml,...`
  （`encodeURIComponent` 转义）。

### 1.4 边界与验收

- demo 环境（非扩展）：无 `chrome://favicon` → 直接字母徽章；
- Edge 上 `chrome://favicon` 可用性归阶段六兼容矩阵实测（Edge 兼容层
  支持，需真机确认）；
- 图标保真度换取隐私自洽（`chrome://favicon` 仅覆盖本机访问过的站点，
  未访问站点直接字母徽章）——**已接受的取舍**；
- 验收：单测字母徽章确定性 + 候选链顺序 + demo 降级；`verify:ext` 断言
  渲染正常且 `getAll()` 权限面无 host_permissions；人工确认
  `chrome://extensions` 详情页权限列表无「访问所有网站」类提示。

---

## 2. R2 快速保存入口

### 2.1 目标

点击工具栏图标（或网页右键菜单）→ 保存**当前页面**入书签，预填
标题/URL 供确认（可改标签、选落点文件夹），不打断浏览上下文。
对标 Raindrop 的核心捕获体验；当前 action 仅打开编辑器，是最大体验
缺口。

### 2.2 方案要点

- **权限**：manifest 增 `activeTab`（点击 action 时对当前标签页的临时
  访问权，CWS 审核友好，安装时文案为「访问你点击的标签页」）；
  页面标题/URL 经 `chrome.tabs.query({active: true, currentWindow: true})`
  读取（`activeTab` 已覆盖）；
- **通道**：`action.onClicked` → 打开编辑器页
  `index.html#quick-save?url=…&title=…`（复用 `#search` hash 通道先例，
  无消息时序问题）→ 页面挂载后弹 `CreateDialog` 预填（标题/URL 可改，
  复用能力 A 校验与落点选择）；
- **右键菜单**：`contextMenus` + `activeTab`，「保存此页面到 Linknest」
  同一通道（manifest 增 `contextMenus` 权限）；
- **默认落点记忆**：上次选择的文件夹写入 `settings:v1`，下次预选；
- **不可书签化 URL 过滤**：`chrome://`、`edge://`、
  `chrome-extension://`、`about:` 不进预填（复用 `isBookmarkableUrl`
  白名单，阶段五 Q 已定义）；
- popup 形态（轻弹窗直接保存、不离开当前页）列为后续演进，MVP 走
  编辑器页预填链路（复用现有组件成本最低）。

### 2.3 验收

单测：action 点击 → hash 解析 → 预填状态机、不可书签化 URL 过滤、
落点记忆；`verify:ext`：预置真实标签页 → 点击 action → 编辑器页弹出
预填对话框 → 确认 → `getTree` 验证标题/URL 一致；demo 环境降级
（无 action 时页内按钮模拟）。

---

## 3. R3 重复检测

### 3.1 目标

找出重复书签（同 URL / 归一化后同 URL），按组展示，勾选批量删除，
保留项可定位画布。纯内存计算，不持久化检测结果。

### 3.2 判定与归一化

- **精确重复**：URL 完全一致（不同文件夹也算，浏览器允许重复书签，
  是否删除由用户决定）；
- **归一化重复**（`normalizeUrlForDedup` 纯函数）：
  - host 小写、默认端口剥离（`:80`/`:443`）、尾部 `/` 归一；
  - 剥离跟踪参数（`utm_*`、`fbclid`、`gclid`、`ref` 等白名单外参数
    保守处理——仅剥离公认跟踪参数，避免误伤业务参数）；
  - 剥离 `#anchor`；
- **分组置信度**：URL 归一化后相同即同组；组内按 `dateAdded` 最早项
  为「建议保留」，其余默认勾选待删。

### 3.3 交互与验收

- 工具栏入口 → 结果面板（复用 `SearchResults` 列表形态：每组卡片 +
  勾选 + 「定位」复用 `focusNode`）→ 批量 `removeBookmarks`（复用祖先
  过滤 + 分级确认）；
- 大数据量保护：万级库全量两两比较 O(n²) 不可接受——按归一化 URL 键
  分桶（Map，O(n)）；
- 验收：单测归一化规则矩阵（跟踪参数/锚点/端口/尾部斜杠/大小写）、
  分桶正确性、默认勾选逻辑；e2e：注入重复书签 → 检测 → 删除 →
  `getTree` 验证仅保留组内一项。

---

## 4. R4 死链检测

### 4.1 目标

巡检全部书签，标记 404 / 域名失效 / 网络不可达，结果面板分组展示，
勾选批量清理。书签库健康度是留存关键（Raindrop Pro 已验证付费点），
本地实现零服务器成本。

### 4.2 权限决策（核心约束）

跨域探测站点状态需要网络访问任意 `http(s)` 站点——**不采用**安装时
`<all_urls>`（违背权限最小化）。采用 **`optional_host_permissions`
（`http://*/*` + `https://*/*`）+ 运行时按需申请**（阶段五 Q 的
`optional_permissions` 模式）：

- 用户点击「开始检测」→ `chrome.permissions.request` 弹窗申请一次 →
  检测期间 SW 可跨域 fetch → 检测完成后**提示用户可在扩展管理页撤销**；
- 拒绝 → 入口降级为引导态，不影响其余功能。

### 4.3 检测策略

- **探测方法**：HEAD 优先（Range 头辅助），405/403 回退 GET
  （`Range: bytes=0-0`，只取响应头）；跟随 3xx；429 退避重试一次；
- **状态分类**：404/410 → 死链；5xx → 疑似（重试一次再定）；
  DNS 失败/超时 → 疑似（网络类）；2xx/3xx → 正常；
- **限速**：全局并发 8、同域并发 2、超时 10s/请求；大库分批
  （每批 200）+ 进度展示 + 可暂停/取消；
- **执行位置**：SW 收 `linknest:deadlink-scan` 消息执行批量探测
  （MV3 SW 可被休眠，长任务需 `chrome.alarms` 心跳保持或分片执行，
  设计时实测——优先分片：每次消息探测一批返回，页面侧续投下一批）；
- **结果存储**：`linknest:deadlink:v1`（`DocumentStore` 模式：时间戳 +
  host 聚合 + 状态），增量更新（仅重扫新书签，复扫历史死链）；
- **结果面板**：分组（死链/疑似/正常概要）+ 按域名聚合 + 「定位」+
  勾选批量删除（复用 `removeBookmarks`）；重试按钮对「疑似」重扫。

### 4.4 验收

单测：状态分类矩阵、限速调度、分批逻辑、归一化防重；`verify:ext`：
预置含 404 的测试 URL → 扫描 → 结果面板标红 → 批量删除 → `getTree`
验证；权限弹窗授予/拒绝两条路径（CDP 处理）；撤销权限后入口降级。

---

## 5. R5 书签统计仪表盘

### 5.1 目标

提升回访价值：一眼看到书签库健康度与整理线索。分两期：

**一期（零权限，`bookmarkStats(roots, metadata)` 纯函数）**

| 卡片 | 数据来源 |
|---|---|
| 总量分布 | 书签数 / 文件夹数 / 按根目录分布（`bookmarkKind` + 树遍历） |
| 最近添加 | `dateAdded` 排序 top N（点击定位） |
| 标签排行 | `MetadataStore.allTags()` 频次（已有） |
| 最久未整理 | `dateAdded` 最老的 N 条（陈旧度线索） |

**二期（`optional_permissions` history，按需申请）**

- 最常访问 / 从未访问——**已知限制**：`chrome.history` 无「按 URL
  批量取访问次数」原语（`getVisits` 为 per-URL），大库全量查询成本
  不可行；二期需先做采样方案（仅统计最近添加 N 条 / 标签命中集合）
  再定，暂不承诺全量。

### 5.2 交互与验收

- 入口：工具栏统计图标 → 编辑器首页仪表盘（卡片式，空态引导
  「开始收藏后这里会有统计」）；点卡片项 → 定位画布 / 过滤搜索；
- 验收：单测 `bookmarkStats` 各卡片纯函数；e2e：注入含 dateAdded 的
  树 → 断言统计数字与定位行为；历史卡片权限拒绝降级。

---

## 6. R6 大数据量虚拟化

### 6.1 目标

1000 / 5000 / 10000+ 书签不卡：首屏 < 2s（折叠态）、展开/收起
< 200ms、拖拽 < 100ms、内存稳定。与阶段六压测合并实施。

### 6.2 方案要点

- **画布按需挂载**：折叠的文件夹节点不输出子树（adapter 层裁剪，
  架构约束 3 已预留换引擎空间）；展开事件触发时注入子树节点——
  需实测 mind-elixir 6.x 对动态增删子树的支持（`diffRefresh` 局部补丁
  已在阶段二验证），不支持则评估节点裁剪 + 首屏默认折叠深度策略兜底
  （`defaultExpandDepth` 参数已有）；
- **侧栏窗口化**：行高固定 → 虚拟滚动（自实现轻量窗口化，避免新依赖）；
- **favicon 收敛**：折叠子树无节点即无 `<img>`，配合 R1 的
  `chrome://favicon` 零网络，天然降载；
- **搜索**：已有 200 上限 + 150ms 防抖（能力 N），保持；
- **压测基准**：`verify` 脚本扩展注入 1000/5000/10000 mock 书签树 →
  记录首屏/展开/拖拽耗时与内存曲线，报告落 `.verify/`；阈值未达标
  即为失败。

### 6.3 验收

注入 10k 树 e2e 断言交互耗时上限；真实 Chrome 手动清单（万级导入
HTML 后体验）；memory 无持续增长（重挂载多次观察）。

---

## 7. 与阶段五/六的边界

- **阶段五未交付能力**（撤销重做 O / 设置面板 P / 快捷来源 Q）不在本
  文档范围，按 `phase5-design.md` 继续实施；
- R6 与阶段六（压测、双浏览器兼容矩阵、发布打包）合并收口；
- R1 移除 s2 后，阶段六 Edge 兼容矩阵需补 `chrome://favicon` 实测项；
- 本文档各能力开工前出对应 phase 详细设计（异常场景清单 + 测试验收
  与既有 phase 文档同构）。

## 8. 建议实施顺序

```
R1 favicon 隐私修复 → R2 快速保存入口 → R3 重复检测
→ R4 死链检测 → R5 统计仪表盘一期 → R6 虚拟化 + 压测
```

排序依据：R1 改动明确、隐私价值最高、顺带收窄权限面；R2 高频入口
先行建立留存；R3 零权限零网络实现最快；R4 工作量大且涉及
`optional_host_permissions` 交互，压后；R6 与阶段六压测绑定收口。
