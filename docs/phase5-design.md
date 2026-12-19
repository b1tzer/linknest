# Linknest 阶段五设计:搜索、撤销重做与设置

> 阶段五定位:**找得到、退得回、配得了、加得快**——搜索与过滤、命令模式
> 撤销/重做、设置面板,以及新建书签的标签页/历史快捷来源。其中「视图状态
> 持久化」已随阶段二能力 D 提前交付,本阶段不再重复设计。
>
> 设计基准:Chrome 书签管理器(搜索框 + 「已删除·撤销」toast + 地址栏
> 星标加当前页)、VSCode/Office(Ctrl+Z 命令栈语义、Ctrl+Y 重做兼容)、
> Raindrop(标签过滤 + 标签页/历史快捷添加)。
> 约定:提示语简短精准;撤销提示为「动作 + 撤销」双要素,不打断用户;
> 所有功能键盘可达。

## 0. 能力清单

| # | 能力 | 一句话定义 |
|---|---|---|
| N | 搜索与过滤 | 标题 / URL / 标签全文搜索 + 类型与标签过滤,浏览器级快捷键一键唤起 |
| O | 命令模式撤销/重做 | 结构操作(create/remove/move/update)命令栈,Ctrl+Z 真实回滚浏览器 |
| P | 设置面板 | 外观 / 行为两组侧滑面板,即改即存 |
| Q | 新建书签快捷来源 | 新建书签时选择当前打开的标签页或浏览记录,一键填充标题与 URL |

依赖:标签数据(阶段四 K)、ME 撤销栈隔离 `allowUndo: false`(阶段三 I)、
存储 `settings:v1`(阶段二 D)、创建服务 `createBookmark`(阶段二 A)。

---

## 1. 能力 N:搜索与过滤

### 1.1 入口与交互

| 入口 | 行为 |
|---|---|
| **浏览器级快捷键 `Ctrl/Cmd+Shift+K`** | **任意页面居中弹出大搜索框(Shadow DOM 浮层,不跳转编辑器)**(见 §1.3) |
| 工具栏搜索框(编辑器页内) | 输入即搜,150ms 防抖,候选项展示在搜索框下方 |
| `Ctrl/Cmd+F` / `/`(编辑器页内) | 聚焦搜索框(焦点不在输入控件时) |
| `Esc` | 清词 → 收起下拉 / 关闭浮层 |

- **搜索范围**:标题、URL(含 host 与完整串)、**标签**(阶段四数据)、描述;
- **标签快速检索**(行业共识:`#` 前缀联想,Notion/Raindrop 同款):
  输入 `#` → 弹出全部标签联想列表(按使用频次排序,方向键选择、Enter
  确认)→ 选中即按标签过滤,支持多标签叠加(`#工作 #前端`);
- **匹配展示**:结果列表每条显示类型图标、标题、URL/面包屑路径
  (根 > 文件夹 > …),命中标签显示为 chip;
- **候选项下拉**(编辑器内):候选直接展示在工具栏搜索框下方(不切侧栏),
  **首条默认选中**(indigo 高亮),↑/↓ 移动、Enter 打开(书签 → 新标签页;
  文件夹 → 定位画布复用 `focusNode` 展开祖先);点击外部/Esc 收起;
- **键盘守卫**:中文输入法组合期间(isComposing / keyCode 229)Enter 与
  导航键只确认拼音,不触发打开(编辑器与浮层统一);
- **结果上限**:编辑器内 200 条、浮层 50 条,超出显示「结果过多,请细化
  关键词」(大数据量保护,与阶段六压测呼应);
- **空态**:无关键词 → 提示「输入关键词搜索标题、链接或标签」;
  无结果 → 「无匹配结果」。

### 1.2 异常场景

1. 搜索期间书签被外部删除 → 结果由 `roots` 驱动,增量链路自然移除;
2. 点击已被删除的结果 → `focusNode` 失败静默,结果列表刷新;
3. 搜索期间导入/风暴 → `invalidate` 兜底重读(阶段二),结果随树更新;
4. 标签被过滤的对象被外部改标签 → 增量后重算结果(防抖重跑查询);
5. 大小写不敏感、多关键词空格分隔 AND 语义(行业共识);
6. 超长查询(>100 字符)→ 截断(不报错);
7. `#` 联想列表为空(尚无标签)→ 不弹联想,`#` 按普通字符搜索。

### 1.3 浏览器级快捷键唤起(commands → 居中搜索浮层)

**目标**:用户在任何标签页按下快捷键 → **就地注入居中的大搜索框**
(Shadow DOM 浮层),**不跳转编辑器页、不弹 popup、不改动宿主页面**。
对齐 Raycast/Spotlight 全局搜索唤起的行业惯例。

**① manifest 声明**(`public/manifest.json`):

```json
"permissions": ["bookmarks", "storage", "activeTab", "scripting"],
"commands": {
  "_execute_action": {
    "suggested_key": { "default": "Ctrl+Shift+K", "mac": "Command+Shift+K" },
    "description": "搜索书签"
  }
}
```

- **方案取舍**(用户反馈驱动演进):初版 popup 方案(`default_popup`)
  已废弃——用户要求「居中大搜索框,不是浏览器弹窗」;现方案为
  `_execute_action` 触发 `action.onClicked`(快捷键与点击图标同入口),
  **`_execute_action` 属用户手势,自动授予 activeTab** → SW 经
  `chrome.scripting.executeScript(files: ['search-overlay.js'])` 向当前
  激活标签页注入浮层,无需 `<all_urls>` host 权限;
- 键位约束:MV3 commands 仅支持 `Ctrl/Alt`(+`Shift`)+ 字母/数字组合
  (mac 为 `Command`);建议键与浏览器内置键冲突时扩展键**不生效**,
  因此选型必须先排除浏览器保留组合;
- **键位选型依据(调研结论)**:
  - ❌ `Ctrl+Shift+F`(初选,已淘汰):macOS 上 Safari/Chrome/Edge 统一用
    `Shift+Command+F` 切换全屏(硬冲突);Windows/Linux 上 Chromium
    DevTools「在源代码中搜索」占用该组合(开发者用户高频冲突,已有
    扩展实测受害);
  - ✅ `Ctrl/Cmd+Shift+K`(采用):Chrome/Edge/macOS 均无内置占用,
    DevTools 无占用,搜索类扩展常用惯例;Firefox 占用(Web 控制台)但
    Linknest 不支持 Firefox,不影响;
  - 备选:`Ctrl/Cmd+Shift+Space`;已排除的拥挤键:`Ctrl+Shift+O`(书签
    管理器,本产品域语义混淆)、`Ctrl+Shift+B`(书签栏)、`Ctrl+K`
    (地址栏)、`Ctrl+Shift+L`(Safari 选词搜索);
  - ❌ `Ctrl/Cmd+/`(不可行):`/` 不在 commands API 支持键白名单
    (仅 A–Z、0–9 与 Comma/Period 等少量标准键),manifest 声明会被拒绝;
    编辑器页内聚焦搜索框由单按 `/` 覆盖(§1.1),无需修饰键;
- 用户可在 `chrome://extensions/shortcuts` 自定义改绑,与具体键位解耦;
  与其他扩展冲突时 Chrome 自动解绑并提示用户自行配置(浏览器侧处理);
  扩展命令仅在浏览器聚焦时生效,与桌面应用键位互不干扰。

**② 居中搜索浮层**(`src/content/search-overlay.ts` → 构建产物
`search-overlay.js`,自包含 IIFE 7.5KB,无共享 chunk):

- **形态**:Shadow DOM 完全隔离宿主页面样式(遮罩 + 560px 面板居中于
  18vh,大输入框 52px 置顶自动聚焦),结果列表(图标 + 标题 + URL/面包屑
  + 标签 chips)+ 底部「结果计数 · Enter 打开」「在编辑器中打开」;
  视觉与编辑器内搜索统一(indigo 主色/圆角/焦点环);
- **数据**:注入时直读 `chrome.bookmarks.getTree` + `linknest:meta:v1`
  标签(每次打开最新,不维护状态);
- **行为**:实时搜索(标题/URL/标签,AND)+ `#` 标签联想;首条默认选中、
  ↑/↓ 移动、Enter/单击 = 新标签页打开书签;命中文件夹 →
  `index.html#focus=<id>` 定位编辑器节点;Esc/遮罩点击关闭;
  **IME 守卫**:组合期间(isComposing / keyCode 229)Enter 只确认拼音;
- **防重入**:浮层已存在时重复注入仅聚焦输入框;
- **防宿主干扰**:输入框事件 stopPropagation + 宿主 keydown 捕获拦截。

**③ SW 注入与降级**(`background/index.ts`):

```text
action.onClicked（快捷键 / 点击图标）
  ├─ chrome.scripting.executeScript(files: ['search-overlay.js']) 注入当前页
  └─ 受限页（chrome://、Web Store 等）注入失败
      → tabs.create('index.html#search')：编辑器页聚焦搜索框
```

**④ 编辑器页 hash 通道**:

- `#search` → 聚焦工具栏搜索框进入搜索(受限页降级);
- `#focus=<id>` → 挂载后轮询 `focusNode(id)` 定位(重试至多 10 轮 ×
  400ms),目标不存在静默。

**⑤ 异常场景(快捷键链路)**:

1. 受限页注入失败 → 编辑器页降级(见 ③);
2. 无结果 / 结果过多(>50 浮层截断)→ 空态文案 / 计数提示;
3. 命中书签 URL 失效 → 新标签页由浏览器呈现错误页,不阻塞浮层;
4. 建议键被其他扩展占用 → Chrome 自动解绑,`chrome://extensions/
   shortcuts` 改绑(浏览器侧提示);e2e 校验 `commands.getAll()` 防回归
   (曾出现 manifest 两个 commands 键后键覆盖前键导致快捷键无响应);
5. 用户改绑快捷键 → `_execute_action` 与具体键位解耦,零代码适配;
6. 元数据文档缺失/损坏 → 搜索降级为标题/URL 维度,不影响使用;
7. 页面自身 CSP/样式 → Shadow DOM + 内联样式完全隔离,不受影响;
8. 浮层打开期间书签被外部删除 → 打开时快照数据,行为不受影响(下次
   打开最新)。

---

## 2. 能力 O:命令模式撤销/重做

### 2.1 命令模型

```ts
interface Command {
  label: string                      // 状态栏/tooltip 文案
  execute: () => Promise<void>       // 首次执行(用户操作本身)
  undo: () => Promise<void>          // 回滚(浏览器 API)
  redo?: () => Promise<void>         // 缺省 = 重放 execute
}
```

- **栈**:`undoStack: Command[]` + `redoStack`,深度上限 50(FIFO 淘汰最旧);
  新命令入栈时清空 redo 栈(行业共识);
- **覆盖范围**(仅书签结构操作,与阶段三 I 的隔离边界一致):
  create(单/批量)、remove(批量一条命令)、move(批量一条命令)、
  update(标题/URL,含阶段四 URL 编辑);
  **不进栈**:展开/收起(视图);
- **键位**:`Ctrl/Cmd+Z` 撤销、`Ctrl/Cmd+Shift+Z` 与 `Ctrl+Y` 重做;
  工具栏撤销/重做按钮(栈空禁用态);
- **执行路径**:undo 调浏览器 API → 回声事件 → 增量链路幂等
  (先行更新内存树,与阶段三 H4 统一策略)。

### 2.2 各类命令的回滚语义(含 ID 变化)

| 操作 | undo 实现 | 关键问题 |
|---|---|---|
| create | `remove` 新节点 | 新 id 已注册,直接删;视图状态经 onRemoved 快照清理(能力 E) |
| remove | 按删除前**子树快照**递归重建(create 同结构) | **新 id**(浏览器生成);展开/选中引用经 GC 对账清理 |
| move | 按记录的 `{id, oldParentId, oldIndex}` 逆序移回(批量) | 目标位置被占 → chrome clamp,按最终位置收敛 |
| update | 写回 `{title?, url?}` 原值 | 简单幂等 |

### 2.3 撤销失败与冲突收敛

- **撤销前校验**:目标节点仍存在、目标父仍存在,不满足 → 不执行、
  栈顶保留,notice「无法撤销:项目已变更」(Chrome 风格,不静默);
- **部分失败**(批量撤销第 k 步失败)→ 以浏览器为准:停止继续、重读回滚
  画布、notice「撤销未完成,已还原为当前状态」;
- **与外部变更竞态**:撤销执行窗口内外部又动了目标 → 回声/增量链路
  幂等 + 上述校验兜底;
- **栈内命令失效**(如 create 命令的节点已被外部删除)→ 执行时校验失败,
  弹出该命令并尝试下一条?**不**:保留栈顶提示失败(语义简单可预期,
  用户按第二次 Esc 关闭提示即可)。

### 2.4 提示语(简短精准,Chrome toast 风格)

| 场景 | 中文 | English |
|---|---|---|
| 删除完成(可撤销) | 已删除 3 项 · 撤销 | Deleted 3 items · Undo |
| 移动完成 | 已移动 2 项 · 撤销 | Moved 2 items · Undo |
| 新建完成 | 已新建文件夹 · 撤销 | Folder created · Undo |
| 重命名完成 | 已重命名 · 撤销 | Renamed · Undo |
| 撤销失败 | 无法撤销:项目已变更 | Can't undo: items changed |
| 撤销完成 | 已撤销 | Undone |
| 重做完成 | 已重做 | Redone |

提示为**可点击 toast**(「撤销」为按钮,3.5s 自动消失,与现有 notice
机制升级共存);undo 执行成功后 toast 文案同步更新为「已撤销」。
连续操作(如连续删除)各自成条命令,toast 取最近一条,不刷屏。

---

## 3. 能力 P:设置面板

### 3.1 形态与入口

- 入口:工具栏齿轮图标(右侧,主题/语言旁);形态:右侧滑出 drawer
  (轻量,主流 Notion/Raindrop 同款),Esc / 点击遮罩关闭;
- 存储:`settings:v1`(阶段二已就位),即改即存,`onChanged` 跨页同步
  (阶段二已具备)。

### 3.2 设置项(两组)

**外观**

| 项 | 值 | 备注 |
|---|---|---|
| 主题 | 浅色 / 深色 / 跟随系统 | 补全 `system` 三态(当前工具栏仅浅/深切换,字段 `theme` 已支持三态) |
| 显示模式 | 详细 / 精简 | 阶段四 J,`defaultNodeVariant` 字段(面板已有切换,设置页同步入口) |
| 显示 favicon | 开 / 关 | 已有字段,接入节点模板 |
| 语言 | 中文 / English | 已有(工具栏同步) |

**行为**

| 项 | 值 | 备注 |
|---|---|---|
| 默认展开深度 | 1 / 2 / 3 / 全部 | adapter `defaultExpandDepth` 已有参数 |
| 删除书签前确认 | 开 / 关 | 已有(`confirmDeleteBookmark`,阶段二「不再询问」) |

- **恢复默认**按钮(整组重置为 `DEFAULT_SETTINGS`);
- **异常**:配额满 → 面板顶部条提示(复用 `storage.quota`);多标签页同时
  改同一项 → onChanged 收敛为后写生效(阶段二 LWW 现状,风险已记录)。

---

## 4. 能力 Q:新建书签的标签页与历史来源

### 4.1 定位与权限决策(权限最小化)

新建书签对话框(`CreateDialog`,阶段二)增加两个数据源:**当前打开的
标签页** 与 **浏览记录**。选择任一候选 → 自动填充标题与 URL(可再编辑)→
确认提交,复用能力 A 的 `createBookmark` 服务与 URL 校验。

- **所需权限**:读取标签页标题/URL 需 `tabs`,读取浏览历史需 `history`;
- **决策:采用 `optional_permissions` + 运行时申请**(行业最佳实践,
  Raindrop 同款)——不在安装时索取,首次使用对应数据源时经
  `chrome.permissions.request` 弹窗申请:
  - 同意 → 数据源可用,偏好写入 `settings:v1`(不再重复申请);
  - 拒绝 → 该来源降级隐藏 + 引导文案(可在 `chrome://extensions` 手动
    开启),其余功能不受影响;
- 理由:安装时提示「读取浏览记录」显著抬高信任门槛,而该功能仅新建
  书签时用到,按需申请符合本项目的权限最小化约束(阶段一验证报告 §3.3);
- **不可书签化的 URL 统一过滤**(能力 A 协议白名单 + 扩展自身页):
  `chrome://`、`edge://`、`chrome-extension://`、`about:`、DevTools
  页面不进候选列表。

### 4.2 交互设计

`CreateDialog` 增加数据源切换(顶部三个页签):

**① 手动输入**(现状,默认)

**② 打开的标签页**

- `chrome.tabs.query({})` 列出全部窗口的标签页,**按窗口分组**(窗口名
  作组头),每条显示 favicon + 标题 + host 截断;
- 过滤:编辑器页自身、不可书签化 URL、无痕窗口(默认不查询);
- 点击候选 → 填充「手动输入」页签的表单(标题 + URL),用户确认后提交;
- 空态:「暂无打开的标签页」;
- 刷新按钮(对话框打开期间新开/关闭标签页后手动刷新;打开时查询一次)。

**③ 浏览记录**

- 顶部小搜索框(按标题/URL 关键字,200ms 防抖)+ 列表(最近 50 条,
  `chrome.history.search({text, maxResults: 50})`,recency 排序);
- 每条显示 favicon + 标题 + URL + **相对时间**(今天 / 昨天 / N 天前);
- 点击候选 → 填充表单,确认后提交;
- 空态:无关键字时「暂无浏览记录」;搜索无命中「无匹配记录」。

### 4.3 服务层与兼容层

```ts
// platform/tabs-api.ts —— chrome.tabs 子集抽象(与 bookmark-api 同模式)
interface TabCandidate { windowId: number; title: string; url: string; favIconUrl?: string }
queryBookmarkableTabs(): Promise<TabCandidate[]>

// platform/history-api.ts —— chrome.history 子集抽象
interface HistoryCandidate { title: string; url: string; lastVisitTime: number }
searchHistory(text: string, maxResults: number): Promise<HistoryCandidate[]>
```

- 过滤纯函数 `isBookmarkableUrl(url)`(协议白名单复用能力 A 校验,剔除
  内部页与 `chrome-extension://` 自身)与候选 → 表单填充逻辑均可单测;
- **mock 降级**:无 `chrome.tabs`/`chrome.history` 的演示环境提供假数据
  (演示树相关站点),数据源页签照常可用,行为与扩展环境一致;
- **权限探测**:`chrome.permissions.contains({permissions:['tabs']})`
  决定数据源是否可见;申请按钮内联在空态/引导条中。

### 4.4 异常场景清单

1. **权限被拒** → 数据源页签降级为引导态(「已拒绝访问,可在扩展管理页
   开启」),不阻塞手动输入;
2. **权限中途被撤销**(用户在扩展管理页关闭)→ `permissions.contains`
   每次打开对话框时探测,页签即时隐藏;
3. **无标签页 / 无历史** → 各自空态文案;
4. **候选 URL 不可书签化** → 过滤,不进入列表;
5. **选择后来源消失**(标签页被关闭 / 历史被清除)→ URL 已填充到表单,
   创建不受影响;
6. **tabs.query / history.search 异常**(浏览器内部错误)→ 该数据源显示
   错误态 + 重试按钮,不弹全局错误;
7. **历史量大** → maxResults 50 上限 + 搜索过滤,防 UI 卡顿(阶段六
   压测衔接);
8. **URL 重复添加**(同一 URL 已有书签)→ 允许(浏览器允许重复书签,
   不同文件夹);创建后增量链路正常回声幂等。

### 4.5 提示语(简短精准,中英)

| 场景 | 中文 | English |
|---|---|---|
| 权限申请引导 | 允许访问标签页与浏览记录,即可快速添加书签 | Allow tabs & history access to add bookmarks faster |
| 权限被拒降级 | 已拒绝访问,可在扩展管理页开启 | Access denied — enable it in extension settings |
| 标签页空态 | 暂无打开的标签页 | No open tabs |
| 历史空态 | 暂无浏览记录 | No browsing history |
| 历史无命中 | 无匹配记录 | No matching history |
| 添加成功 | 已添加书签 | Bookmark added |

---

## 5. 测试与验收

- **单测**:搜索匹配(标题/URL/**标签**、多关键词 AND、大小写)、`#` 标签
  联想解析(单标签/叠加/空列表)、结果上限与空态、命令栈(进出栈、redo
  清空、深度淘汰)、四类命令 undo 语义(create/remove/move/update)、撤销前
  校验失败保留栈、toast 文案状态机、设置项读写与恢复默认;
  `isBookmarkableUrl` 过滤(内部页/扩展页/白名单协议)、标签页候选按窗口
  分组、历史候选相对时间格式化、候选 → 表单填充、权限拒绝降级状态机;
- **e2e**(`verify` 扩展断言):搜索关键词 → 下拉候选项 → 点击定位;
  `#标签` 过滤 → 仅该标签书签命中;**搜索浮层**——同产物 IIFE 执行验证
  Shadow DOM 注入渲染 / 聚焦 / 命中 / 点击结果打开真实新标签页 / Esc
  关闭(`verify:ext` 扩展断言,5 项);**快捷键命令注册**——`commands
  .getAll()` 验证 `_execute_action` 键位生效(防 manifest 重复键回归);
  `Ctrl+Z` 撤销删除 → `getTree` 验证重建(新 id);
  `Ctrl+Y` 重做;撤销校验失败路径(外部先删);设置面板改主题 → 画布与跨页
  同步;新建对话框「打开的标签页」→ 选择候选 → 提交 → `getTree` 验证
  标题/URL 一致(真实 `chrome.tabs` 预置标签页);`permissions.request`
  弹窗授予 → 数据源可用(CDP 处理权限弹窗);
- **手动清单**(真实 Chrome):`chrome://extensions/shortcuts` 改绑后
  快捷键生效;任意页面按快捷键 → 居中弹出大搜索框(不跳转);chrome://
  受限页 → 降级打开编辑器搜索框;点击工具栏图标同唤起;中文输入法拼音
  组合期间回车不误触(编辑器与浮层);真实 Chrome 撤销删除后
  favicon/展开状态表现;撤销重命名无页面跳动;搜索大书签库响应(与阶段六
  压测衔接);drawer 键盘可达性(Esc/焦点圈);权限弹窗的拒绝路径 → 数据源
  降级且可在扩展管理页恢复。

## 6. 与阶段六的边界

- **阶段五不做**:大数据量(1000/5000/10000)性能压测与虚拟化(搜索上限
  200 已做防护,真实压测归阶段六)、双浏览器兼容矩阵与发布打包(含 Edge 下
  commands 默认键位行为与 `optional_permissions` 弹窗文案实测)、多标签页
  LWW 单一写者(评估未决,转阶段六收口);
- **已提前交付并确认**:视图状态持久化(阶段二 D);
- **快捷键权限说明**:浮层方案新增 `activeTab` + `scripting` 权限
  (注入当前页所需;`_execute_action` 用户手势自动授予 activeTab,无
  `<all_urls>` 全站权限);受限页(chrome:// 等)无法注入 → 降级打开编辑器
  页搜索框;
- **能力 Q 权限说明**:`tabs` / `history` 以 `optional_permissions` 声明,
  运行时按需申请、拒绝降级,安装时不索取(信任成本最低);Chrome Web Store
  审核侧对该模式友好,Edge 行为差异归阶段六兼容矩阵实测。
