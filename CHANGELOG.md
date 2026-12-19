# 变更日志（Changelog）

本项目的所有显著变更都会记录在此文件中。

格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]

### 修复（用户反馈批次：搜索交互重构）

- **搜索形态改为居中大搜索框**（原 popup 方案废弃）：快捷键
  `Ctrl/Cmd+Shift+K` 经 `_execute_action` 触发 `action.onClicked` → SW
  `chrome.scripting.executeScript` 向当前页面注入 `search-overlay.js`
  （Shadow DOM 隔离、7.5KB IIFE、不跳转、不改动宿主页面；manifest 新增
  `activeTab`/`scripting` 权限，`_execute_action` 用户手势自动授予
  activeTab）；受限页（chrome:// 等）注入失败 → 降级打开编辑器页
  `index.html#search` 聚焦搜索框；浮层：打开即聚焦、首条默认选中、↑/↓
  移动、Enter/单击新标签页打开、文件夹命中 → `#focus=<id>` 定位编辑器、
  Esc/遮罩关闭、`#` 标签联想、底部「在编辑器中打开」；防重入（已存在仅
  聚焦）；修复 manifest 曾出现两个 `commands` 键（后键覆盖前键导致快捷键
  无响应）
- **编辑器内搜索候选项下拉化**：结果不再切换侧栏（移除 SearchResults 与
  侧栏搜索模式），候选项直接展示在工具栏搜索框下方（hover/选中 indigo
  高亮、面包屑、标签 chips、底部结果计数）；首条默认选中 + ↑/↓ 移动 +
  Enter 打开（书签新标签页 / 文件夹定位画布）
- **中文输入法守卫**：搜索框（编辑器与浮层）Enter/导航键在 IME 组合期间
  （`isComposing` / keyCode 229）只确认拼音，不触发打开/跳转
- **撤销/重做不再整树重建**：undo/redo 后重读整树 + `resyncFromTree`
  （diffRefresh 最小补丁），保留视口/选中/展开——重命名等撤销不再页面跳动
- **显示模式唯一入口**：移除属性面板（Inspector）的「精简/详细」切换，
  统一由设置面板设置；修复设置面板切显示模式未触发画布重建
- **设置面板开关修复**：Toggle 尺寸/滑块定位重排（h-5 w-9 + left-0.5
  translate-x-4），Row 标签 flex-1 truncate 防挤压错位
- **新建书签「打开的标签页」候选按 URL 去重**（同 URL 多标签页仅保留一个）
- **搜索框样式统一**：编辑器工具栏搜索框与浮层共用同一套视觉规范
  （圆角/描边/indigo 焦点环/结果行样式）
- 测试：e2e 浮层 5 项断言（注入渲染/聚焦/命中/点击打开/Esc 关闭，扩展页
  不可注入 content script 的宿主限制改用同产物 IIFE 执行验证）；显示模式
  e2e 改为设置面板路径；verify 与 verify:ext 全绿

### 新增（阶段五：搜索、撤销重做、设置与快捷来源）

- **能力 N 搜索与过滤**：工具栏搜索框激活（150ms 防抖实时结果，受控输入）；
  搜索范围标题 / URL / **标签**（能力 K 标签数据）/ 描述字段预留；多关键词
  空格分隔 AND、大小写不敏感；`#` 前缀标签联想（`parseSearchQuery` /
  `filterTagSuggestions` 纯函数，popover 按频次排序 + 方向键/Enter 选择，
  多标签叠加 AND 过滤）；结果模式侧栏切换（`SearchResults`：命中片段
  `<mark>` 高亮 + 面包屑路径 + 标签 chips + 结果计数），点击定位画布保持
  搜索状态；结果上限 200 + 「结果过多」提示；空态 / 无结果态；
  **浏览器级快捷键 `Ctrl/Cmd+Shift+K` 就地弹出搜索 popup**（不跳转编辑器、
  不注入页面，`chrome://` 等特殊页面同样可用；manifest `_execute_action` +
  `action.default_popup: search-popup.html`，SW 零逻辑、零新权限；键位选型
  排除 macOS 全屏 `Cmd+Shift+F` 与 DevTools 冲突后调研确定）：popup 大搜索
  框置顶打开即聚焦（440px 面板），直读 `chrome.bookmarks.getTree` +
  `linknest:meta:v1`（数据恒最新），实时搜索（标题/URL/标签 AND + `#` 标签
  联想与编辑器内一致）、↑/↓ 选择、Enter/单击新标签页打开、命中文件夹 →
  `index.html#focus=<id>` hash 通道定位编辑器节点、底部「在编辑器中打开」；
  点击工具栏图标同弹搜索框；编辑器内搜索保留（页内 `/` 与 `Ctrl/Cmd+F`
  聚焦工具栏搜索框，Esc 清词 → 退出结果模式）
- **能力 O 命令模式撤销/重做**：`CommandStack`（undo/redo 双栈、深度 50
  FIFO、新命令清空 redo、subscribe 通知、失败保留栈顶）+ 四类命令工厂
  `buildCreateCommand`（undo 删除 / redo 重建新 id 引用随链更新）、
  `buildRemoveCommand`（undo 按删除前子树快照递归重建 + 备份元数据按新 id
  映射写回 / redo 再删当前引用）、`buildMoveCommand`（正向/反向 spec 互移）、
  `buildUpdateCommand`（原值/新值写回）；全部结构写操作入栈（对话框创建 /
  内联新建 / 删除 / 画布与侧栏拖拽 / 按名称排序 / 标题与 URL 编辑 / 画布
  重命名）；键位 Ctrl/Cmd+Z、Ctrl/Cmd+Shift+Z 与 Ctrl+Y，工具栏撤销/重做
  按钮（栈空禁用）；undo/redo 后整树重读收敛画布；失败 notice「无法撤销：
  项目已变更」保留栈顶；完成提示「已删除 N 项 · 撤销」风格文案
- **能力 P 设置面板**：工具栏齿轮入口 + 右侧滑出 drawer（`SettingsDrawer`，
  Esc/遮罩关闭）；外观组（主题三态 light/dark/system、语言、显示模式、
  显示网站图标开关）+ 行为组（默认展开深度 0-3、删除书签前确认）；
  `settings:v1` 新增 `defaultExpandDepth`（旧文档缺字段回落默认值非破坏性
  兜底）；深度变更经一次性展开覆盖（`buildExpandDepthOverride`）+ 清持久化
  快照 + 画布重建；favicon 开关经 `resolveFavicon` 降级默认图标；恢复默认
  按钮；跨页 onChanged 同步复用
- **能力 Q 新建书签快捷来源**：`CreateDialog` 三数据源页签（手动输入 /
  打开的标签页 / 浏览记录，仅新建书签）；标签页按窗口查询
  （`queryBookmarkableTabs`）、历史 200ms 防抖搜索（`searchHistory`，
  maxResults 50）+ 相对时间（今天/昨天/N 天前）；候选点击填充表单可再编辑；
  `isBookmarkableUrl` 过滤内部页（chrome://、edge://、chrome-extension://
  等）与协议白名单外 URL；**权限最小化**：`tabs`/`history` 以
  `optional_permissions` 声明，运行时 `permissions.contains/request` 按需
  申请，拒绝降级引导态（`PermissionGate`），mock 环境演示候选数据；
  兼容层 `platform/quick-sources.ts`（tabs/history/permissions 抽象 + 注入）
- **能力 K 补充：标签编辑与存储**：`metadata-store`（`linknest:meta:v1`
  稀疏文档，基于 `DocumentStore` 版本化 + 防抖持久化 + onChanged 跨页同步 +
  损坏备份 + 配额降级；`setTags` 归一化 trim/去重/截断 32 字符/上限 16 个，
  空数组清除条目；`allTags` 全集按频次排序）；属性面板标签 chips 编辑
  （回车添加、× 移除、datalist 自动补全）；能力 E 清理链路接回（onRemoved
  快照 deleteMany + GC 对账孤儿清理）；标签编辑不进撤销栈（设计决策）
- 测试：metadata-store 8 项、search 纯函数 15 项、command-stack/factory
  8 项、quick-sources 4 项；单测共 215 项（16 文件）；e2e 撤销断言由阶段三
  「Ctrl+Z 无效果」演进为「删除 → Ctrl+Z 恢复 → Ctrl+Shift+Z 重做 →
  测试后置复原」正向验证；verify 与 verify:ext 全绿

### 新增（阶段四：显示模式与右键菜单体系）

- **能力 J 显示模式**：`detail`（详细：图标 + 标题 + URL 行 / 计数角标）
  与 `compact`（精简：图标 + 标题）两种渲染形态，全局设置
  （`settings.defaultNodeVariant`，持久化、多标签页同步，面板切换）；
  根节点（"/"）两种模式渲染一致；解析纯函数 `resolveDisplayMode`
- **能力 K 属性编辑面板**：标题 / URL 就地编辑（`updateBookmark` 扩展
  `{title?, url?}`，URL 复用能力 A 协议白名单校验，favicon 按新 URL 重走
  缓存，失败回显原值 + notice「保存失败」/「项目已变更」+ 整树重读）；
  编辑态单击进入、失焦/Enter 提交、Esc 取消；面板附全局显示模式切换；
  虚拟根保持只读说明卡片
- **能力 L 右键菜单体系**：一个 `ContextMenu` 组件、两类宿主（画布节点 +
  侧栏行/空白），`resolveContextMenuItems` 决策表纯函数（6 种上下文 ×
  选择范围动态出项）；打开（新标签页）/ 新窗口打开 / 复制链接 / 复制标题 /
  打开全部（去重 + 上限 10 提示）/ 按名称排序（`sortChildrenByName` locale
  排序 → 批量 `moveBookmarks` 复用同父重排语义）/ 重命名 F2 / 删除；
  打开类动作走 `chrome.tabs.create` / `chrome.windows.create`（无需新增权限，
  非扩展环境降级 `window.open`）；键盘导航 ↑/↓/Enter/Esc、默认项加粗、
  危险操作置底红色、快捷键右对齐；画布空白右键保持平移
- **能力 M 侧栏多选与拖拽**：Ctrl/Cmd+单击切换、Shift+单击同级范围、
  普通单击单选、Esc 清除（`applySidebarClick` 状态机纯函数）；`selectionIds`
  与画布主选中并存互不干扰，removed delta 自动清理集合成员；头部「已选 n 项」、
  行 hover 显示子树书签数；Delete 键作用于集合；拖拽落点三态计算纯函数
  `resolveSidebarDrop`（上 1/3 before / 下 1/3 after / 中间 in，仅文件夹；
  祖先过滤、自身/后代拒绝、集合按最终顺序生成 specs）→ 复用 `moveBookmarks`
  与 H4 先行更新链路；拖拽中落点指示线 + 目标行高亮 + 边缘 30px 自动滚动
- e2e 新增断言：右键打开真实 tab（popup 捕获）、复制链接剪贴板断言、
  按名称排序 getTree 顺序验证、显示模式切换与持久化刷新保留、
  侧栏多选批量删除、侧栏拖拽三方一致

### 修复

- 真实 Chrome 删除非空文件夹失败：`chrome.bookmarks.remove` 仅支持书签与
  空文件夹（非空必须用 `removeTree` 递归删除），此前服务层统一走 `remove`
  导致删非空目录被浏览器拒绝（mock 实现为递归删除，掩盖了该差异）；现已
  按节点类型路由——非空文件夹走 `removeTree`、书签/空文件夹走 `remove`，
  mock 同步对齐 Chrome 语义（remove 拒绝非空文件夹），并新增真实扩展
  e2e 断言「删除非空文件夹 → getTree 验证递归移除」

### 新增（阶段三：画布内联编辑与排序边界收口）

- **能力 F 画布内联新建**：`Tab`（文件夹 → 子文件夹 / 书签 → 同级文件夹 /
  虚拟根 → 顶层，无选中不拦截保持浏览器焦点切换）、`Shift+Enter`（任意节点
  → 同级）、双击画布空白（顶层）三入口；键位决策表纯函数
  `resolveInlineCreatePosition`；「先 create 后编辑」流程——默认标题
  「新建文件夹」预填全选，Enter 提交重命名（复用现有回滚链路），Esc/空输入
  保留默认标题（不产生二次删除）；剪贴板 URL 智能建书签（`readClipboardUrl`
  300ms 超时 + 全部异常静默降级建文件夹，标题 = 主机名）
- **能力 G 画布删除增强**：删除后选中转移（同下标兄弟 → 父最后孩子 → 父 →
  级联上溯 → 全空清空；多选/根目录删除清空；`buildDeleteFocusAnchor` /
  `resolveDeleteFocusTarget` 纯函数）；确认框自动收敛（确认期间目标被外部
  全删 → removed delta 触发自动关闭）；重入保护（删除执行中 / 内联编辑中
  Delete 键忽略）
- **能力 H 排序持久化边界**：H1 合并规则补丁（`reordered(id=P)` 丢弃同窗口
  `moved` 且新父为 P 的冗余事件）；H2 多选拖拽祖先过滤
  （`operationToBookmarkChange` 增 roots 参数，选中父子只移动父）；H3 混合
  批量拒绝文案明确化（`error.moveMixed`）；H4 move 成功按实际执行顺序先行
  更新内存树（`moveBookmarks` 返回 executed，消除 300ms 回声窗口竞态）；
  H5 批量部分失败以浏览器为准收敛（`error.movePartial` + 重读回滚）；
  H9 reorder 陈旧防御（childIds 与内存子集合不一致 → `invalid` 走整树重读）；
  mock 补 `reorderChildren` 入口供单测/e2e 注入浏览器侧排序
- **能力 I 撤销时间线隔离**：`allowUndo: false`（ME 不再记录撤销栈，数据变更
  以浏览器为准，撤销由阶段五命令栈接管）；`clearHistory` 防御调用保留
  （加载 / 增量应用路径）；e2e 验证 Ctrl+Z 无效果
- **修复：增量 diff 恒全量重绘**——ME SIDE 布局会给根直接子平衡分配
  `direction`（0 左 / 1 右），而 `bookmarksToMindElixirData` 构建数据未设置，
  导致 `diffRefresh` 对根直接子 direction 变化判 resync、全部增量路径退化为
  整树重建；现已按同一平衡算法在构建数据时同步分配，reorder/created/moved/
  removed 全部走局部补丁（e2e 验证「外部 reorder 未整树重建」）
- 键盘监听从画布容器改挂 window（画布节点无 tabindex，点击后焦点常在 body，
  容器级监听收不到 Tab/Enter；输入控件 / 按钮 / select 聚焦时不拦截）
- 测试：键位决策表（3×4 全组合）、剪贴板解析（URL / 非 URL / 多行取首行 /
  协议白名单 / 超时降级 / 权限拒绝 / API 缺失）、删除选中转移 6 规则、
  H1/H2/H9 单测；e2e 新增 9 项断言（Tab 内联新建三方一致、双击空白 + Esc
  保留默认标题、删除选中转移、外部 reorder 增量更新、Ctrl+Z 隔离）

### 新增（阶段二：书签数据层——写操作闭环 + 变更精准响应 + 状态持久化）

- **能力 A 创建**：`chrome.bookmarks.create` 接入（`createBookmark` 服务层，
  标题 trim 校验 + URL 宽松校验对齐 Chrome 协议白名单）；侧栏顶部图标按钮
  （VSCode action 风格 + 悬浮提示，落点随当前高亮：文件夹 → 子、书签 → 同级
  后方、虚拟根/无高亮 → 顶层）与自建右键菜单（`NodeContextMenu`，按节点 kind
  出项：文件夹 → 新建书签/新建子文件夹/新建同级文件夹、书签 → 同级后方、
  虚拟根 → 顶层，落点语义不写入文案）；`CreateDialog` 对话框
  （Enter 提交 / Esc 取消 / 红框校验）；创建成功自动选中新节点并展开父路径；
  失败区分「目标位置已变化（重读回滚）」与「组织托管不可写」
- **能力 B 删除**：`removeBookmarks`（祖先过滤只删最顶层选中项、
  `No bookmark node` 容错、托管节点 reject）；右键菜单 / `Delete` 键入口；
  `ConfirmDialog` 分级确认——单书签轻量（可勾选「不再询问」持久化到 settings）、
  文件夹子树统计、根目录与多选红色强确认、`Delete` 键对根目录不生效防误触；
  删除后视图状态/选中态统一经 `onRemoved` 快照清理，状态栏记录已删数量
- **能力 C 增量同步**：`bookmark-events` 演进为事件解析 + 防抖窗口合并
  （同 id 合并、create→move 吸收位置、父删丢弃子树事件、事件风暴 >30 或
  import → `invalidate`）；三层响应——单事件局部更新（changed 复用重命名局部
  重建链路，折叠节点仅数据层）、批量顺序应用（校验失败降级）、兜底整树重读；
  画布增量基于 Mind Elixir `diffRefresh` 最小补丁；回声事件幂等（自己 create/
  rename/move/remove 先行更新内存树，事件到达校验一致跳过）；`applyDeltaToTree`
  纯函数维护内存树，每层应用后实时重算统计
- **能力 D 存储**：`document-store`（通用版本化文档存储：存储抽象注入 +
  内存缓存 + 防抖持久化 + flush + 迁移框架 + 损坏 JSON 备份重置 +
  `chrome.storage.onChanged` 多标签页同步 + 配额满内存保留）；三种落地存储
  `linknest:view-state:v1`（展开完整快照 / 视口 / 选中，缩放平移 ~500ms 节流）、
  `linknest:settings:v1`（主题 / 语言 / 「不再询问」，即存即生效）；
  mock 模式降级 localStorage
- **能力 E 清理**：`onRemoved` 子树快照 → 视图状态一次性清理（统一
  入口，无论删除来源）；首次加载 + 兜底重读后 GC 对账（幽灵展开/选中
  id 过滤）
- mock 书签 API 补齐 `create`/`remove`（自增 `mock-` 前缀 ID、子树摘除、
  事件派发、localStorage 持久化），并暴露 `window.__lnMockBookmarks` 供
  e2e 注入外部事件
- 测试：服务层 create/remove（校验 / 祖先过滤 / 容错）、delta 解析与合并
  （7 类事件 / 合并规则 / 风暴降级）、增量树应用幂等、文档存储
  （读写 / 部分更新 / 迁移 / 损坏重置）、GC 对账、视图状态幽灵 id 过滤、
  跨页 onChanged 同步——共 123 项单测；`verify` 新增断言（新建 → 画布 + 选中、
  右键删除 → 画布移除、外部事件注入 → 局部更新不整树重建、
  刷新后展开 / 主题恢复）

### 修复

- 编辑框单击无法定位光标：Mind Elixir 在 `.me-nodes`/`.map-canvas` 上设置
  `pointer-events: none`（节点内部再恢复 `auto`），自建重命名输入框直接挂在
  `me-nodes` 下继承该值，导致点击穿透到下方节点并触发失焦提交；现已显式恢复
  `pointer-events: auto`。
- 仅一个书签根目录时不再创建 "/" 虚拟根节点：单根目录直接作为画布根节点展示，
  可双击重命名；多根目录（含空树）仍由虚拟根承载。
- 单根模式下根目录没有名字（空/纯空白标题）时，画布节点按 "/" 虚拟根样式
  展示（渐变卡片），仅影响展示——节点仍是可重命名的真实文件夹，
  标题往返保持不变；双击编辑时输入框以 "/" 作占位提示，重命名后恢复普通样式。
- 根节点（"/" 虚拟根与空标题画布根）只显示 "/"，不再渲染目录树图标与书签
  总数角标。
- "/" 展示形态的根节点（虚拟根与单根模式下空标题的画布根目录）双击 / Enter
  不再弹出重命名编辑窗（统一经 `canRenameNode` 判定）；有名字的文件夹与书签
  仍可正常双击重命名。
- 编辑器入口重复渲染（`main.tsx` 两次 `createRoot(...).render`）导致画布双重
  挂载，已移除。
- 刷新后恢复选中会重新展开被用户收起的节点（`focusNode` 恢复路径展开目标
  文件夹/祖先），破坏「刷新后收起保持」；恢复路径改为不展开任何节点、不强制
  居中（`expandAncestors/expandTarget/center` 选项），折叠状态与视口优先，
  目标在折叠树中时静默跳过选中恢复。

## [0.1.0] - 2026-12-18

### 新增（阶段一：工程初始化与技术验证）

- 读取浏览器全部书签（书签栏 / 其他书签 / 移动设备书签 / 自定义根目录）
- 多个独立根节点可视化展示（Mind Elixir + 可见虚拟根节点 "/"，角标显示书签总数）
- 自定义节点渲染：根节点 / 文件夹节点 / 书签节点三类视觉明确区分
- 书签是叶子节点：书签禁止拖入书签（before 钩子否决 + 红色提示）
- 书签 favicon 三级缓存（chrome.storage.local 字节缓存 ← Service Worker 拉取；
  chrome://favicon 本地数据库；Google s2 兜底）
- 快速重命名：双击节点或选中后按 Enter，Enter/失焦提交、Esc 取消、空输入不提交，
  提交后同步 `chrome.bookmarks.update`，失败自动回滚
- 快速收起/展开：单击节点圆点（仅视图状态）
- 拖拽调整位置/层级：实时同步 `chrome.bookmarks.move`（含批量同父重排与跨父移动），
  失败画布自动回滚
- 外部变更重载时保留用户展开状态
- 节点选择 → 右侧属性面板联动
- 画布缩放 / 平移 / 一键适配
- 浅色 / 深色主题、中英文文案
- 浏览器书签变更自动感知（全部 7 个事件 + 防抖合并）并重载画布
- 侧栏大纲树，点击可定位画布节点
- 本地测试方案：`verify` / `verify:ext` 双 e2e 脚本（真实 Chrome + 真实扩展环境）
