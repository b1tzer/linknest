# Linknest 阶段二设计:书签数据层

> 阶段二定位:**写操作闭环 + 变更精准响应 + 状态持久化**。
> 本文档设计阶段二的全部能力、交互入口、边界场景与验收标准。
> 阶段三(画布内联编辑、before 钩子开放)与阶段四(属性面板编辑元数据)不在本期,
> 边界见文末。

## 0. 能力清单

| # | 能力 | 一句话定义 |
|---|---|---|
| A | 创建书签/文件夹 | `chrome.bookmarks.create` 接入 + 新建 UI 入口 |
| B | 删除书签/文件夹 | `chrome.bookmarks.remove` 接入 + 分级确认 |
| C | 增量事件同步 | 事件 → 结构化 delta → 局部应用,整树重读降级为兜底 |
| D | 元数据/视图状态存储 | `chrome.storage.local` 版本化 schema + 迁移框架 |
| E | 外部删除清理 | onRemoved 快照清理 + 启动对账 GC |

**架构约束不破**:书签 ID 仍是唯一关联标识,新建节点 ID 由浏览器生成,
storage 只存配置/元数据/视图状态、绝不存书签副本。

---

## 1. 能力 A:创建书签/文件夹

### 1.1 服务层

扩展 `BrowserBookmarkApi` 与 `bookmark-service`:

```ts
// platform/bookmark-api.ts 扩展
create(input: {
  parentId?: string          // 省略 = 顶层(与各根目录并列)
  index?: number             // 省略 = 追加末尾
  title: string
  url?: string               // 有 url = 书签;无 = 文件夹
}): Promise<BookmarkNode>
```

```ts
// features/bookmarks/bookmark-service.ts
createBookmark(input: { parentId?: string; index?: number; title: string; url?: string })
```

服务层职责:

- **标题校验**:`title.trim()` 非空,否则 reject(不让浏览器生成无意义的
  「新建文件夹」兜底,交互层已有默认文案);
- **URL 校验**(仅书签):URL 语法宽松校验(`new URL` 可解析且协议 ∈
  {http:, https:, ftp:, file:, chrome:, edge:, javascript:, about:}——
  对齐 Chrome 实际接受范围,`chrome://` 与 `edge://` 是合法书签);
- **浏览器最终裁决**:校验通过仍可能被浏览器拒(如 parentId 已被删、
  `unmodifiable: 'managed'` 托管书签下新建)→ reject 透传,UI 提示。

### 1.2 交互入口与创建位置(全场景)

| 入口 | 触发方式 | 默认父节点 | 说明 |
|---|---|---|---|
| 工具栏「新建书签/文件夹」 | 按钮 | 选中节点是文件夹 → 该文件夹;否则顶层 | 无选中时顶层 |
| 节点右键菜单 | 自建菜单(见 §6.2) | 文件夹 → 「在此新建」;书签 → 「后方插入同级」;根/虚拟根 → 「顶层新建」 | 菜单按节点 kind 动态出项 |
| 键盘 `Delete` | 删除选中 | — | 见能力 B |

创建位置三个场景:

- **文件夹下**:`parentId = 文件夹 id`,`index` 省略(追加末尾,插入预览留给阶段三);
- **书签后同级**:`parentId = 书签.parentId`,index = 书签 index + 1;
- **顶层**:`parentId` 省略(与书签栏等根目录并列)。

### 1.3 新建对话框

- 新建书签:标题 + URL 两个输入框,Enter 提交、Esc 取消;URL 无效时输入框
  红框提示,不提交;
- 新建文件夹:仅标题;
- 提交 → 调 `createBookmark` → 成功拿到浏览器生成的 `id` →
  **自动选中新节点并展开父路径**(复用 `focusNode` 的「自根向下展开祖先」
  链路,处理折叠父场景);
- 失败场景:parentId 已失效(刚被外部删除)→ notice「创建失败,目标位置已
  变化」+ 触发重读;托管节点下创建被拒 → 提示不可写;
- **自己的 create 会广播 onCreated** → 增量链路(能力 C)发现内存树已含
  新节点则幂等跳过,不重载。

### 1.4 场景清单

1. 新建文件夹到根目录/深层文件夹/书签后;
2. 书签 URL 非法(纯文本、协议不支持、空)→ 前端拦截;
3. 标题全空白 → 前端拦截;
4. parentId 竞态失效(对话框打开期间外部删了父文件夹)→ reject → 提示 + 重读;
5. `unmodifiable: 'managed'` 父节点 → 浏览器 reject → 提示;
6. 创建后父文件夹处于折叠态 → 展开父链 + 选中新节点;
7. 创建后状态栏计数实时更新(增量路径重算 stats,不重读);
8. mock 模式:mock `create` 生成自增 ID(`mock-` 前缀避免与浏览器 ID
   冲突)、派发 onCreated、持久化 localStorage(现有模式)。

---

## 2. 能力 B:删除书签/文件夹

### 2.1 服务层

```ts
// features/bookmarks/bookmark-service.ts
removeBookmarks(ids: string[]): Promise<{ removedIds: string[] }>
```

- Chrome 无批量 remove → 逐个 `api.remove(id)`;
- **祖先过滤**:选中集可能同时含父文件夹与其后代(框选/菜单),先过滤掉
  「其祖先也在 ids 中」的节点,只删最顶层选中项,避免「父已删 → 删子报
  not found」;
- **容错**:`No bookmark node with id` 视为已删除(竞态:删除瞬间被外部先
  删),不报错;其余错误(托管节点等)reject;
- 返回实际移除的 id 集合(供元数据/视图状态清理与画布回滚判定)。

### 2.2 交互入口与分级确认(全场景)

| 删除对象 | 入口 | 确认强度 |
|---|---|---|
| 单个书签 | 右键菜单 / `Delete` 键 | 轻量确认框:「删除书签 "X"?」(可勾选「不再询问」,存 settings) |
| 单个文件夹 | 同上 | 确认框 + **子树统计**:「将删除 3 个书签、2 个文件夹」 |
| 根目录 | 右键菜单(需在虚拟根/根节点上显式触发,`Delete` 键对根目录**不生效**防误触) | 强确认:「将删除整个 "书签栏",共 N 个书签、M 个文件夹,不可恢复」+ 按钮为红色 |
| 多选 | 框选后 `Delete` | 合并统计:总数 + 文件夹数;祖先过滤后按实际删除数展示 |
| 空选中/虚拟根选中 | — | 无效,状态栏轻提示 |

「不再询问」只对**单个书签**生效;文件夹与根目录永远弹确认。

### 2.3 删除后置处理(全场景)

1. **元数据清理**:`onRemoved` 的 `removeInfo.node` 携带被删子树完整快照
   → 收集全部后代 id → 清理对应 metadata(能力 E,统一走事件,不依赖删除
   发起方);
2. **视图状态清理**:被删 id 从 `expandedNodeIds`/`selectedNodeId` 移除
   (否则残留导致下次加载选中幽灵节点);
3. **选中态**:选中节点被删 → 属性面板清空;
4. **画布/侧栏**:经增量链路局部移除;若增量校验失败 → 兜底重读;
5. 删除后 `lastOperation` 记录 + 状态栏「已删除 X 项」;
6. mock 模式:`remove` 实现(子树摘除、派发 onRemoved、持久化)。

### 2.4 场景清单

1. 删空文件夹 / 删含子树文件夹 / 删整个根目录;
2. 多选含父子关系(祖先过滤);
3. 删除瞬间被外部先删(not found 容错);
4. 托管节点删除被拒 → 提示「由您的组织管理,无法删除」;
5. 选中节点在重读期间消失 → 面板清空不报错;
6. 删除最后一个根目录 → 画布退化为空态(单根模式相关代码对空树防御,
   阶段一已验证空树虚拟根场景)。

---

## 3. 能力 C:增量事件同步(事件 → delta → 三层响应)

### 3.1 问题

现在任何事件 → 300ms 防抖 → **整树重读 + 全量 refresh**。副作用:自己操作
的回声事件也触发重载(画布闪跳、选中/视口扰动)、大数据量下重读开销大、
无法做元数据精确清理。

### 3.2 Delta 模型

`bookmark-events.ts` 演进为**事件解析 + 合并**:

```ts
type BookmarkDelta =
  | { type: 'created'; id: string; node: BookmarkNode }
  | { type: 'removed'; id: string; node: BookmarkNode /* 子树快照 */ }
  | { type: 'changed'; id: string; title?: string; url?: string }
  | { type: 'moved'; id: string; parentId: string; index: number }
  | { type: 'reordered'; id: string; childIds: string[] }
  | { type: 'invalidate' }   // 兜底:整树重读
```

**防抖窗口内合并规则**:

- 同 id 多事件:如 `create → move` 合并为带位置的新建、`changed` 多次合并
  字段;
- 父被删(`removed` 携带子树快照)→ 窗口内该子树的所有 `removed/moved/
  changed` 事件**丢弃**(快照已含全部后代);
- 事件数与窗口大小自适应:**窗口内事件数 > 阈值(如 30)** 或出现
  `importBegan/Ended` → 直接产出一个 `invalidate`;
- `onChildrenReordered` 只带直接子 id 顺序 → 重排内存树该父的 children。

### 3.3 三层响应策略

| 层 | 触发 | 行为 | 保状态 |
|---|---|---|---|
| ① 精确局部更新 | 单事件且校验通过 | `changed` → 更新内存树节点 + `nodeObj.topic` + 重建节点 HTML + `linkDiv`(复用重命名局部更新链路);`created/moved/removed/reordered` → 内存树增删移 → ME 数据层操作后 `refresh` 单分支 | 展开状态靠 `expandedOverride` 保留 |
| ② 批量顺序应用 | 防抖窗口多个 delta | 逐个应用,**应用前校验**:`parentId` 存在于内存树、`changed` 的 id 存在——不满足任一 → 降级 ③ | 同上 |
| ③ 兜底整树重读 | 校验失败 / `invalidate` / import 结束 | 现有 `reload()` 行为 + 元数据 GC(能力 E) | 现有 `getExpandedState()` 快照 |

**回声事件幂等**:自己的操作先行更新内存树 → 事件到达时校验「内容已一致」
→ 跳过。彻底消除「重命名后画布被自己的广播打断」。

**统计实时化**:每层应用后重算 `stats`(不重读),状态栏计数即时变化。

### 3.4 场景清单

1. 外部重命名一个节点 → ① 局部更新,无刷新无闪跳;
2. 外部移动 → ① 数据层移动 + refresh,展开保留;
3. 外部批量导入(import)→ 抑制中间事件 → `invalidate` → ③;
4. 外部删除文件夹(含 1000 后代)→ onRemoved 快照 → 元数据一次性清理 + ②;
5. 事件风暴(>30 条/窗口)→ ③;
6. 事件与内存树不一致(如 SW 休眠恢复后事件陈旧)→ ③;
7. 自己 create/rename/move/remove 的回声 → 全部幂等跳过;
8. 折叠节点上的 `changed` → 数据层更新即可,不做 `findEle`(折叠节点不在
   DOM,沿用「数据层匹配」原则);
9. 页面长时间未打开期间的变更 → 打开时全量加载,天然一致。

---

## 4. 能力 D:元数据/视图状态存储

### 4.1 存储封装 `metadata-store.ts`(通用)

参照 `FaviconStore` 模式:存储抽象注入 + 内存缓存 + 防抖持久化 + flush:

```ts
interface StorageLike { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void> }
// 默认实现包 chrome.storage.local;测试注入 fake
```

- 键(版本化,迁移时换后缀):`linknest:meta:v1` /
  `linknest:view-state:v1` / `linknest:settings:v1`;
- 文档结构沿用 `types/bookmarks.ts` 已有的
  `MetadataDocument { version, items }` + `METADATA_SCHEMA_VERSION = 1`;
- **迁移框架**:`MIGRATIONS: Record<number, (doc) => doc>` 从读到的版本顺序
  执行到最新;损坏 JSON → 备份到 `linknest:meta:v1.corrupt-<ts>` 后重置空
  文档;
- API:`get(id)` / `set(id, patch)`(部分更新合并)/ `deleteMany(ids)` /
  `entries()` / `flush()`。

### 4.2 阶段二实际落地三种存储

| 存储 | 内容 | 消费方 |
|---|---|---|
| `view-state:v1` | `expandedNodeIds` / `zoom` / `viewport` / `selectedNodeId` | 加载时恢复展开/视口;变更时防抖写入(缩放/平移节流 ~500ms) |
| `settings:v1` | `theme` / `locale` / `showFavicon` / `confirmDeleteBookmark`(「不再询问」) | Toolbar 主题语言切换即存即生效 |
| `meta:v1`(用户自定义元数据) | description/tags/appearance 等 | **阶段二只建存储与对账,不提供编辑 UI**(属性面板编辑是阶段四);ViewState 先行跑通读写链路 |

**注意**:`expandedNodeIds` 是视图状态不是书签副本,不违反架构约束;
mock 模式降级为 localStorage(与 mock 书签同模式,键带 `mock-` 前缀),
保证 demo 环境体验一致。

### 4.3 多标签页并发(全场景)

- **读**:页面打开时读一次进内存;其他标签页写入 → `chrome.storage.onChanged`
  → 更新内存缓存(展开/主题跨页同步);
- **写**:先读最新 + 合并 + 写回(LWW 窗口尽量小);两个标签页同时改不同
  书签的元数据可能互相覆盖 → 记录为已知限制,阶段二采用「onChanged 合并
  + 防抖写入」缓解,真正的单一写者(SW 消息队列)列为阶段四候选;
- **配额满**:`set` 失败 → 内存态保留 + notice 提示,不崩溃。

---

## 5. 能力 E:外部删除清理 + 孤儿对账 GC

### 5.1 事件驱动清理(主路径)

`onRemoved(id, { node })` → `node` 是**完整子树快照**(含全部后代)→ 扁平化
收集所有 id → `metadata.deleteMany(ids)` + `viewState` 的
`expandedNodeIds/selectedNodeId` 过滤。无论删除是外部还是本页发起,统一此
入口,一次清理。

### 5.2 启动/加载对账 GC(兜底路径)

页面打开或整树重读后(①③ 层):

1. `flattenBookmarks(roots)` → 现有 id 集合;
2. `metadata.entries()` 遍历 → 不在集合中的 id → 批量删除(孤儿:页面未打开
   期间被外部删除的节点);
3. `expandedNodeIds` 同理过滤。

对账时机:首次加载 + 每次 ③ 兜底重读。元数据稀疏(仅用户自定义过的节点),
遍历开销可忽略。

### 5.3 场景清单

1. 外部(浏览器书签管理器/其他设备同步)删除节点 → 事件清理;
2. 页面关闭期间外部删除 → 下次打开 GC;
3. 删除根目录(子树 1000 节点)→ 快照一次性清理;
4. import 替换整树 → 大量 onRemoved 逐条清理 + import 结束 GC;
5. storage 清理失败 → 下次对账重试,幂等;
6. 书签树全空 → GC 清空全部元数据。

---

## 6. UI 与集成

### 6.1 组件改动

- `Toolbar`:新增「新建书签」「新建文件夹」按钮(`onCreateBookmark/
  onCreateFolder` 回调);
- **自建右键菜单**(新组件 `NodeContextMenu`):ME 内置菜单是节点编辑用途,
  与只读模型冲突,自建菜单(定位在 pointer 坐标、监听 canvas `contextmenu`、
  按节点 kind 出项)——菜单项:新建书签/文件夹(按落点)、重命名、删除;
- 键盘:`Delete`/`Backspace` 删除选中(画布容器 `keydown`,焦点在输入框时
  忽略);`Ctrl/Cmd+N` **不做**(扩展页内会被浏览器拦截为开新窗);
- 新建/删除确认对话框(新组件 `CreateDialog` / `ConfirmDialog`),文案进
  i18n 中英双语。

### 6.2 集成时序(EditorPage)

```text
用户操作 → service(create/remove) → 浏览器 API 成功
  → 自身回声事件 → 增量链路幂等跳过
  → 失败 → notice + (必要时)重读回滚
外部事件 → 增量链路 ①/②/③ → 画布+侧栏+统计
onRemoved → 元数据/视图状态清理(统一入口)
加载/重读后 → GC 对账
```

`EditorController` 新增:`applyDelta(delta)`(能力 C 的 ①② 执行体)、
`applyNodeChanged(id, title)`(局部重渲染,重命名链路已具备)。

---

## 7. mock 模式对齐

`mock-bookmarks.ts` 补齐 `create`/`remove`(自增 ID、子树删除、事件派发、
localStorage 持久化),保证 demo 环境与扩展环境行为一致;所有单测可在 mock
上验证增量链路。

## 8. 测试与验收

- **单测**:create/remove 服务层(校验、祖先过滤、not-found 容错)、delta
  解析与合并(7 类事件、合并规则、风暴降级)、三层响应幂等、metadata store
  (读写/部分更新/迁移/损坏重置)、GC 对账、view-state 幽灵 id 过滤;
- **e2e**:`verify` 脚本新增断言——新建书签/文件夹 → 画布出现新节点并
  选中、删除 → 画布移除 + 元数据清理、外部事件注入 → 局部更新不整页
  刷新、刷新后展开/主题恢复;
- **手动清单**:Chrome 真实书签管理器外部删改 → 编辑器增量响应;多标签页
  双开主题同步;大文件夹删除确认文案。

## 9. 与阶段三/四的边界

- **阶段二不做**:画布内联编辑(双击空白建节点、Tab/Enter 建同级)——ME
  `before` 钩子开放 addChild/insertSibling 属阶段三;属性面板编辑元数据
  (颜色/标签/备注)属阶段四(存储层本期先就位);
- **阶段二遗留风险**转交:R4 撤销冲突(命令栈时再收口)、多标签页 LWW
  (候选:SW 单一写者)、大数据量 refresh 性能(③ 路径仍全量,阶段六压测)。
