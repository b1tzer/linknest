/**
 * Mind Elixir 实例控制器：管理画布生命周期，并把画布事件桥接到应用层。
 *
 * 阶段一职责：
 *  - 创建/销毁 Mind Elixir 实例（direction=SIDE，多根节点 + 隐藏虚拟 root）；
 *  - 书签树 → 画布数据（init / refresh）；
 *  - 画布事件 → 回调（选中、操作、缩放、刷新）；
 *  - 节点定位（展开祖先路径 + 滚动居中）；
 *  - favicon 加载失败兜底（容器级错误委托，兼容 MV3 CSP）。
 *
 * 阶段一画布策略：
 *  - 允许拖拽（editable: true 是 ME 拖拽的前置条件，源码已验证）；
 *  - 通过 before 钩子否决增/删等写操作（将在阶段三接入 chrome.bookmarks），
 *    拖动保留为画布内视图调整并上报操作事件；
 *  - 重命名（文件夹/书签标题）由自建编辑框实现（双击/Enter），
 *    经 onNodeRename 回调同步浏览器书签（update），失败回滚画布；
 *  - 展开/收起仅作用于 NodeObj.expanded（视图状态），不触碰浏览器书签。
 */

import MindElixir from 'mind-elixir'
import type { NodeObj, Operation } from 'mind-elixir'
import {
  canNodeContainChildren,
  canRenameNode,
  bookmarksToMindElixirData,
  countBookmarksInNodeObj,
  operationToBookmarkChange,
  renderLinknestNodeHtml,
  type BookmarkMoveChange,
  type LinknestNodeMeta,
} from '../../adapters/mind-elixir-adapter'
import type { FaviconTemplateData } from '../favicons/favicon-service'
import {
  DEFAULT_BOOKMARK_ICON,
  resolveDisplayMode,
  type DisplayMode,
} from '../../adapters/node-templates'
import type { BookmarkNode } from '../../types/bookmarks'
import type { BookmarkDelta } from '../bookmarks/bookmark-events'
import { LINKNEST_DARK_THEME, LINKNEST_LIGHT_THEME } from './theme'

/** 增量 delta 在画布层的应用结果（能力 C 三层响应）。 */
export type CanvasDeltaResult = 'applied' | 'resynced' | 'invalid'

export type CanvasTheme = 'light' | 'dark'

export interface OperationReport {
  operation: Operation
  /** 拖动类操作对应的浏览器书签移动描述（非拖动为 null）。 */
  bookmarkChange: BookmarkMoveChange | null
}

/** 选中目标：浏览器书签节点（含节点类型）或虚拟根节点（"/"）。 */
export type SelectionTarget =
  | { bookmarkId: string; kind: 'folder' | 'bookmark' }
  | { virtualRoot: true }

/** 内联新建的落点（能力 F）。 */
export type InlineCreatePosition = 'child' | 'sibling' | 'top'

/**
 * 内联新建键位决策表（纯函数，可单测）：
 *  - `Tab`：文件夹 → 子文件夹；书签 → 同级文件夹；虚拟根 → 顶层；
 *    无选中 → null（不拦截，Tab 保持浏览器默认焦点切换）；
 *  - `Shift+Enter`：任意节点 → 同级文件夹（根目录的同级即顶层）；
 *    虚拟根 / 无选中 → 顶层；
 *  - 双击空白 → 顶层。
 */
export function resolveInlineCreatePosition(
  selection: SelectionTarget | undefined,
  trigger: 'tab' | 'shift-enter' | 'blank',
): InlineCreatePosition | null {
  if (trigger === 'blank') return 'top'
  if (trigger === 'shift-enter') {
    if (!selection || 'virtualRoot' in selection) return 'top'
    return 'sibling'
  }
  // tab
  if (!selection) return null
  if ('virtualRoot' in selection) return 'top'
  return selection.kind === 'folder' ? 'child' : 'sibling'
}

/** 节点重命名参数（画布已先行应用，浏览器同步失败时调用 revert 回滚）。 */
export interface NodeRenameParams {
  /** 浏览器书签 ID（文件夹/书签；虚拟根不会触发重命名）。 */
  id: string
  title: string
  previousTitle: string
  revert: () => void
}

export interface EditorControllerCallbacks {
  onSelectionChange: (target: SelectionTarget | undefined) => void
  onOperation: (report: OperationReport) => void
  onZoom: (zoom: number) => void
  onRefresh: () => void
  /** 非法拖拽落点（书签不能包含子节点）时提示。 */
  onInvalidDrop: () => void
  /** 节点重命名提交（画布已更新；调用方负责同步浏览器书签，失败时 revert）。 */
  onNodeRename: (params: NodeRenameParams) => void
  /** 返回当前被跟踪的选中目标（用于判断取消选中是否命中）。 */
  getSelectedTarget: () => SelectionTarget | undefined
  /** 节点右键菜单（命中节点时触发；空白处不触发，保留右键平移）。 */
  onContextMenu: (target: { x: number; y: number } & SelectionTarget) => void
  /** 画布平移（右键拖动 / 滚轮边缘滚动），供视图状态节流持久化。 */
  onViewportMove: () => void
  /** 内联新建（能力 F：Tab / Shift+Enter / 双击空白），position 为落点语义。 */
  onInlineCreate: (position: InlineCreatePosition) => void
  /** 页内搜索快捷键（`/` 或 Ctrl/Cmd+F，能力 N）：聚焦搜索框进入搜索模式。 */
  onFocusSearch: () => void
  /** 当前内存书签树（H2 多选拖拽祖先过滤；移动操作事件时读取）。 */
  getRoots: () => BookmarkNode[]
}

/**
 * before 钩子：
 *  - 否决尚未接入浏览器同步的写操作。注意：ME 原生编辑链路对自定义节点
 *    不适用（beginEdit 在 dangerouslySetInnerHTML 节点上短路；editTopic/
 *    setNodeTopic 依赖不存在的 .text 元素会抛错），重命名由 Linknest 自建
 *    编辑框实现（startRename），这里保持全部否决。
 *  - moveNodesIn 校验落点容器：书签是叶子节点，不能包含子节点
 *    （拖动类其余操作与展开/收起不受影响）。
 *
 * 注意：before 钩子收到的参数与对应方法一致，拖拽落点 dest 是 DOM 元素
 * （携带 .nodeObj），而非 NodeObj 本身，需要兼容两种形态。
 */
function buildBeforeGuards(onInvalidDrop: () => void): NonNullable<
  ConstructorParameters<typeof MindElixir>[0]['before']
> {
  const deny = () => false
  const destKind = (dest: unknown): LinknestNodeMeta['kind'] | undefined => {
    const node = dest as {
      metadata?: LinknestNodeMeta
      nodeObj?: { metadata?: LinknestNodeMeta }
    } | null
    return node?.metadata?.kind ?? node?.nodeObj?.metadata?.kind
  }
  return {
    beginEdit: deny,
    addChild: deny,
    insertSibling: deny,
    insertParent: deny,
    removeNodes: deny,
    reshapeNode: deny,
    setNodeTopic: deny,
    rmSubline: deny,
    copyNodes: deny,
    // 书签禁止拖入书签：只有文件夹（与虚拟根节点）允许有子节点。
    moveNodesIn: (_nodes: unknown[], dest: unknown) => {
      if (!canNodeContainChildren(destKind(dest))) {
        onInvalidDrop()
        return false
      }
      return true
    },
  }
}

/** 重命名输入归一化：空输入或未变化 → 拒绝提交（返回 null）。 */
export function normalizeRenameInput(original: string, input: string): string | null {
  const title = input.trim()
  if (!title || title === original) return null
  return title
}

/** 节点在父 children 中的下标（ME NodeObj 无 index 字段，按位置计算）。 */
function indexOfChild(
  parent: NodeObj<LinknestNodeMeta> | undefined,
  node: NodeObj<LinknestNodeMeta>,
): number {
  return parent?.children ? Math.max(parent.children.indexOf(node), 0) : 0
}

export class EditorController {
  private mind: MindElixir<LinknestNodeMeta> | undefined
  private host: HTMLElement | undefined
  private innerContainer: HTMLElement | undefined
  private callbacks: EditorControllerCallbacks | undefined
  private initialized = false
  private initPromise: Promise<void> | undefined
  private firstLoaded = false
  private faviconErrorHandler: ((e: Event) => void) | undefined
  private faviconLoadHandler: ((e: Event) => void) | undefined
  private dblClickHandler: ((e: MouseEvent) => void) | undefined
  private keyDownHandler: ((e: KeyboardEvent) => void) | undefined
  private contextMenuHandler: ((e: MouseEvent) => void) | undefined
  private resolveFavicon: ((url: string) => FaviconTemplateData | undefined) | undefined
  private faviconStore: { scanAndFill: (scope: ParentNode) => void } | undefined
  private renameEditor: HTMLInputElement | undefined
  private defaultVariant: DisplayMode | undefined
  private defaultExpandDepth: number | undefined

  /** 当前缩放值。 */
  get zoom(): number {
    return this.mind?.scaleVal ?? 1
  }

  /** 内联编辑框是否打开（G2 重入保护：编辑中忽略 Delete 键）。 */
  isRenaming(): boolean {
    return this.renameEditor !== undefined
  }

  async mount(
    host: HTMLElement,
    theme: CanvasTheme,
    callbacks: EditorControllerCallbacks,
  ): Promise<void> {
    this.host = host
    this.callbacks = callbacks

    const container = document.createElement('div')
    container.className = 'ln-map'
    host.appendChild(container)
    this.innerContainer = container

    this.mind = new MindElixir<LinknestNodeMeta>({
      el: container,
      direction: MindElixir.SIDE,
      editable: true,
      // 撤销时间线隔离（能力 I）：浏览器书签是唯一事实源，ME 撤销回退会
      // 造成「画布回退 ≠ 浏览器已写入」的状态不一致。keypress/toolBar 已关
      // 本无 undo 入口，这里彻底关闭记录；撤销能力由阶段五自建命令栈接管。
      allowUndo: false,
      toolBar: false,
      contextMenu: false,
      keypress: false,
      // 注意：overflowHidden 必须保持 false（默认值）。源码验证：
      // ME 构造函数中 overflowHidden=true 会跳过 Lt(this) —— 即整个指针
      // 交互处理器（节点选择/拖拽/展开收起/滚轮缩放）都不会安装。
      overflowHidden: false,
      before: buildBeforeGuards(() => callbacks.onInvalidDrop()),
      theme: theme === 'dark' ? LINKNEST_DARK_THEME : LINKNEST_LIGHT_THEME,
    })

    this.wireFaviconEvents(container)
    this.wireInputEvents(container)
    this.wireBus()
  }

  /** 加载书签树到画布（首次 init，后续 refresh；并发调用共享首次 init）。 */
  async loadBookmarks(
    roots: BookmarkNode[],
    services?: {
      resolveFavicon?: (url: string) => FaviconTemplateData | undefined
      faviconStore?: { scanAndFill: (scope: ParentNode) => void }
      /** 重载时保留用户展开状态（外部变更刷新后不丢视图）。 */
      expandedOverride?: Record<string, boolean>
      /** 全局显示模式（settings.defaultNodeVariant：compact / detail）。 */
      defaultVariant?: DisplayMode
      /** 默认展开深度（能力 P；仅在无展开快照覆盖时生效）。 */
      defaultExpandDepth?: number
    },
  ): Promise<void> {
    this.closeRename()
    this.resolveFavicon = services?.resolveFavicon
    this.faviconStore = services?.faviconStore
    this.defaultVariant = services?.defaultVariant
    this.defaultExpandDepth = services?.defaultExpandDepth
    const mind = this.requireMind()
    const data = bookmarksToMindElixirData(roots, {
      resolveFavicon: this.resolveFavicon,
      expandedOverride: services?.expandedOverride,
      mode: this.defaultVariant,
      defaultExpandDepth: this.defaultExpandDepth,
    })
    if (!this.initialized) {
      const isFirst = !this.initPromise
      this.initPromise ??= (async () => {
        const error = await mind.init(data)
        if (error) throw new Error(error.message || String(error))
        this.initialized = true
        if (import.meta.env.LINKNEST_HOT_RELOAD) {
          ;(globalThis as Record<string, unknown>).__lnMind = mind
        }
      })()
      await this.initPromise
      if (!isFirst) mind.refresh(data)
    } else {
      mind.refresh(data)
    }
    // 重置撤销基线，避免 undo 回退到已卸载的旧数据（Mind Elixir 文档建议）。
    mind.clearHistory?.()
    // 首次加载后自动适配画布（根节点可见后整棵树更宽，需缩放到可视区域，
    // 避免左右分支被侧栏/属性栏遮挡；后续外部刷新保持用户当前视口）。
    if (!this.firstLoaded) {
      this.firstLoaded = true
      mind.scaleFit()
    }
    this.callbacks?.onRefresh()
    // 渲染完成后扫描 favicon，对未命中本地字节缓存的 host 触发后台填充。
    if (this.faviconStore && this.innerContainer) {
      this.faviconStore.scanAndFill(this.innerContainer)
    }
  }

  /**
   * 应用浏览器书签增量到画布（能力 C 的 ①/② 执行体）。
   *
   * 前置条件：调用方已把 delta 应用到内存书签树（store.roots），这里
   * 传入应用后的整棵新树。画布层策略：
   *  - changed → applyNodeChanged 局部重建节点（保留选中，无闪跳）；
   *  - created/moved/removed/reordered → 重建 ME 数据 + diffRefresh 最小补丁
   *    （ME 自带 diff 算法；无法增量时 ME 内部退回全量 refresh 并返回
   *    'resynced'，画布已是最新，调用方只需跑 GC 对账）；
   *  - 回声事件幂等：画布内容已与 delta 一致 → 跳过（'applied'）；
   *  - invalidate / 校验失败 → 'invalid'，调用方走整树重读兜底。
   *
   * 展开状态保留：重建数据时用当前画布展开状态做 expandedOverride。
   */
  applyDelta(delta: BookmarkDelta, roots: BookmarkNode[]): CanvasDeltaResult {
    const mind = this.requireMind()

    switch (delta.type) {
      case 'invalidate':
        return 'invalid'
      case 'changed':
        return this.applyNodeChanged(delta.id, { title: delta.title, url: delta.url })
      case 'created':
        // 回声幂等：画布已含新节点（自己 create 先行应用）。
        if (mind.getObjById(delta.id, mind.nodeData)) return 'applied'
        return this.applyTreeDiff(roots)
      case 'removed':
        // 回声幂等：画布已不含该节点。
        if (!mind.getObjById(delta.id, mind.nodeData)) return 'applied'
        return this.applyTreeDiff(roots)
      case 'moved': {
        // 回声幂等：节点已在目标父的目标位置（自己拖拽先行移动）。
        const node = mind.getObjById(delta.id, mind.nodeData)
        if (node && this.isNodeAt(node, delta.parentId, delta.index)) return 'applied'
        return this.applyTreeDiff(roots)
      }
      case 'reordered':
        return this.applyTreeDiff(roots)
    }
  }

  /**
   * changed delta 局部应用（复用重命名局部更新链路）：
   * 更新数据层 topic/url → 节点可见则重建 HTML + 重算连线；
   * 折叠节点不在 DOM，仅数据层更新（「数据层匹配」原则）。
   * 幂等：内容已一致 → 跳过。id 不存在 → 'invalid'（数据陈旧，整树重读）。
   */
  applyNodeChanged(
    id: string,
    changes: { title?: string; url?: string },
  ): 'applied' | 'invalid' {
    const mind = this.requireMind()
    const node = mind.getObjById(id, mind.nodeData)
    if (!node) return 'invalid'

    const nextTitle = changes.title !== undefined ? changes.title : node.topic
    const meta = node.metadata
    const nextUrl = changes.url !== undefined ? changes.url : (meta?.url ?? '')

    const titleSame = node.topic === nextTitle
    const urlSame = (meta?.url ?? '') === nextUrl
    if (titleSame && urlSame) return 'applied' // 回声幂等。

    node.topic = nextTitle
    if (meta) meta.url = nextUrl || undefined

    // 折叠节点不在 DOM（findEle 抛错）→ 仅数据层，刷新时自然渲染新内容。
    try {
      const el = mind.findEle(id)
      el.innerHTML = this.renderNodeContent(node)
      mind.linkDiv?.()
    } catch {
      // 折叠/不可见：跳过 DOM 更新。
    }
    // 撤销基线防御清理（allowUndo:false 下幂等安全）。
    mind.clearHistory?.()
    return 'applied'
  }

  /** 画布视口快照（平移 translate + 缩放，供视图状态持久化）。 */
  getViewport(): { x: number; y: number; zoom: number } {
    const mind = this.requireMind()
    const transform = mind.map?.style?.transform ?? ''
    const match = /translate3d\(([-\d.]+)px,\s*([-\d.]+)px/.exec(transform)
    return {
      x: match ? Number(match[1]) : 0,
      y: match ? Number(match[2]) : 0,
      zoom: mind.scaleVal ?? 1,
    }
  }

  /** 恢复视口（加载后应用 view-state 持久化的平移与缩放）。 */
  restoreViewport(viewport: { x: number; y: number; zoom: number }): void {
    const mind = this.requireMind()
    if (viewport.zoom > 0 && viewport.zoom !== mind.scaleVal) {
      mind.scale(viewport.zoom)
    }
    mind.move(viewport.x, viewport.y)
  }

  applyTheme(theme: CanvasTheme): void {
    this.mind?.changeTheme(theme === 'dark' ? LINKNEST_DARK_THEME : LINKNEST_LIGHT_THEME, false)
  }

  zoomIn(): void {
    const mind = this.requireMind()
    mind.scale(Math.min(mind.scaleVal + 0.1, mind.scaleMax))
  }

  zoomOut(): void {
    const mind = this.requireMind()
    mind.scale(Math.max(mind.scaleVal - 0.1, mind.scaleMin))
  }

  resetZoom(): void {
    this.requireMind().scale(1)
  }

  fit(): void {
    this.requireMind().scaleFit()
  }

  /** 当前展开状态快照（供外部重载后恢复视图）。 */
  getExpandedState(): Record<string, boolean> {
    const mind = this.mind
    const root = mind?.nodeData
    // 首次加载前 nodeData 尚未初始化（init 未完成），返回空集。
    if (!mind || !root) return {}
    const out: Record<string, boolean> = {}
    const walk = (node: NodeObj<LinknestNodeMeta>) => {
      out[node.id] = node.expanded !== false
      for (const child of node.children ?? []) walk(child)
    }
    walk(root)
    return out
  }

  /**
   * 打开重命名编辑框（双击节点 / Enter 快捷路径）。
   *
   * ME 原生编辑链路对 dangerouslySetInnerHTML 自定义节点不可用
   * （beginEdit 短路、editTopic 依赖不存在的 .text），因此自建覆盖式
   * 编辑框：定位在节点上方（画布变换空间内），Enter/失焦提交、
   * Esc 取消、空输入不提交；提交后先局部更新画布，再经 onNodeRename
   * 回调同步浏览器，失败回滚。
   */
  startRename(id: string): boolean {
    const mind = this.requireMind()
    try {
      const el = mind.findEle(id)
      const node = el.nodeObj as NodeObj<LinknestNodeMeta>
      // "/" 展示形态的根节点（虚拟根与空标题画布根）不可编辑。
      if (!canRenameNode(node)) return false
      this.closeRename()

      const nodesEl = mind.nodes as HTMLElement
      const nodesRect = nodesEl.getBoundingClientRect()
      const rect = el.getBoundingClientRect()
      const scale = mind.scaleVal || 1

      const input = document.createElement('input')
      input.className = 'ln-rename-input'
      input.value = node.topic
      input.style.left = `${(rect.left - nodesRect.left) / scale}px`
      input.style.top = `${(rect.top - nodesRect.top) / scale}px`
      input.style.width = `${Math.max(rect.width / scale, 120)}px`
      input.style.fontSize = getComputedStyle(el).fontSize
      nodesEl.appendChild(input)
      input.focus()
      input.select()

      const previousTitle = node.topic
      let cancelled = false
      let finished = false

      const finish = (commit: boolean) => {
        if (finished) return
        finished = true
        const title = commit ? normalizeRenameInput(previousTitle, input.value) : null
        input.remove()
        this.renameEditor = undefined
        if (!title) return
        this.applyRename(el, node, previousTitle, title)
      }

      input.addEventListener('keydown', (event) => {
        event.stopPropagation()
        if (event.key === 'Enter') {
          event.preventDefault()
          finish(true)
        } else if (event.key === 'Escape') {
          event.preventDefault()
          cancelled = true
          finish(false)
        }
      })
      // 失焦提交（Escape 取消时由 cancelled 标记跳过）。
      input.addEventListener('blur', () => finish(!cancelled))

      this.renameEditor = input
      return true
    } catch (error) {
      console.warn('[linknest] startRename failed:', id, error)
      return false
    }
  }

  /** 关闭未完成的编辑框（丢弃输入，不提交）。 */
  closeRename(): void {
    if (this.renameEditor) {
      this.renameEditor.remove()
      this.renameEditor = undefined
    }
  }

  /** 局部应用重命名：更新数据 + 重建节点 HTML + 重算连线，然后上报同步回调。 */
  private applyRename(
    el: HTMLElement & { nodeObj: NodeObj<LinknestNodeMeta> },
    node: NodeObj<LinknestNodeMeta>,
    previousTitle: string,
    title: string,
  ): void {
    const mind = this.requireMind()
    const meta = node.metadata
    node.topic = title
    el.innerHTML = this.renderNodeContent(node)
    mind.linkDiv?.()

    const bookmarkId = meta?.bookmarkId
    if (!bookmarkId) return
    this.callbacks?.onNodeRename({
      id: bookmarkId,
      title,
      previousTitle,
      revert: () => {
        // 浏览器同步失败：回滚画布（数据 + 节点 HTML + 连线）。
        node.topic = previousTitle
        el.innerHTML = this.renderNodeContent(node)
        mind.linkDiv?.()
      },
    })
  }

  /**
   * 切换全局显示模式（compact / detail）：更新默认值并重建全部节点 HTML。
   * 根节点两种模式渲染一致（模板层保证）。
   */
  setDefaultVariant(mode: DisplayMode): void {
    this.defaultVariant = mode
    const mind = this.requireMind()
    const visit = (node: NodeObj<LinknestNodeMeta>): void => {
      try {
        const el = mind.findEle(node.id) as HTMLElement | undefined
        if (el) {
          el.innerHTML = this.renderNodeContent(node)
        }
      } catch {
        // 折叠/不可见：下次展开时渲染新内容。
      }
      node.children?.forEach(visit)
    }
    visit(mind.nodeData)
    mind.linkDiv?.()
    mind.clearHistory?.()
  }

  /**
   * 按节点元信息渲染节点内容（显示模式随全局默认走）。
   * 所有局部重建（重命名 / changed）统一经此入口，与初次渲染保持一致的模板逻辑。
   */
  private renderNodeContent(node: NodeObj<LinknestNodeMeta>): string {
    const meta = node.metadata
    return renderLinknestNodeHtml({
      kind: meta?.kind ?? 'bookmark',
      title: node.topic,
      url: meta?.url,
      favicon: meta?.url ? this.resolveFavicon?.(meta.url) : undefined,
      childBookmarkCount: meta?.kind === 'folder' ? countBookmarksInNodeObj(node) : undefined,
      mode: resolveDisplayMode(this.defaultVariant),
      // 画布根目录标题为空（或回滚回空）时保持 "/" 根样式。
      emptyRootStyle: meta?.canvasRoot && !node.topic.trim(),
    })
  }

  /**
   * 定位节点：展开祖先路径后滚动居中并选中。返回是否成功。
   * options.expandAncestors / expandTarget = false 时不展开（用于刷新后恢复
   * 选中：折叠状态优先，目标不可见时静默跳过——视图状态恢复 best-effort）。
   */
  focusNode(
    bookmarkId: string,
    options?: { expandAncestors?: boolean; expandTarget?: boolean; center?: boolean },
  ): boolean {
    const expandAncestors = options?.expandAncestors ?? true
    const expandTarget = options?.expandTarget ?? true
    const center = options?.center ?? true
    const mind = this.requireMind()
    try {
      const target = mind.getObjById(bookmarkId, mind.nodeData)
      if (!target) return false

      if (expandAncestors) {
        // 从根到目标依次展开折叠的祖先（折叠节点不在 DOM 中，必须先展开）。
        const path: NodeObj<LinknestNodeMeta>[] = []
        let cursor: NodeObj<LinknestNodeMeta> | undefined = target.parent
        while (cursor) {
          path.unshift(cursor)
          cursor = cursor.parent
        }
        for (const ancestor of path) {
          if (ancestor.expanded === false) {
            const el = mind.findEle(ancestor.id)
            mind.expandNode(el, true, { silent: true })
          }
        }
      }

      // 目标是折叠的文件夹时也展开它（定位即展示其内容）。
      if (expandTarget && target.children?.length && target.expanded === false) {
        const targetEl = mind.findEle(target.id)
        mind.expandNode(targetEl, true, { silent: true })
      }

      const el = mind.findEle(bookmarkId)
      mind.selectNode(el, true)
      mind.scrollIntoView(el, center)
      return true
    } catch (error) {
      console.warn('[linknest] focusNode failed:', bookmarkId, error)
      return false
    }
  }

  destroy(): void {
    this.closeRename()
    if (this.faviconErrorHandler && this.innerContainer) {
      this.innerContainer.removeEventListener('error', this.faviconErrorHandler, true)
    }
    if (this.faviconLoadHandler && this.innerContainer) {
      this.innerContainer.removeEventListener('load', this.faviconLoadHandler, true)
    }
    if (this.dblClickHandler && this.innerContainer) {
      this.innerContainer.removeEventListener('dblclick', this.dblClickHandler)
    }
    if (this.keyDownHandler) {
      window.removeEventListener('keydown', this.keyDownHandler)
    }
    if (this.contextMenuHandler && this.innerContainer) {
      this.innerContainer.removeEventListener('contextmenu', this.contextMenuHandler)
    }
    this.mind?.destroy()
    this.mind = undefined
    this.initialized = false
    this.host?.replaceChildren()
  }

  // ---------------------------------------------------------------------

  /**
   * 树变化后的局部同步（能力 O：撤销/重做后使用——重读整树但经 diffRefresh
   * 最小补丁更新画布，保留视口/选中/展开，避免整树重建导致的页面跳动）。
   */
  resyncFromTree(roots: BookmarkNode[]): CanvasDeltaResult {
    return this.applyTreeDiff(roots)
  }

  /**
   * 重建 ME 数据（保留展开状态）+ diffRefresh 最小补丁。
   * diffRefresh 返回 false 表示 ME diff 无法增量（已内部全量 refresh，
   * 画布正确）→ 'resynced'；成功 → 'applied'。
   */
  private applyTreeDiff(roots: BookmarkNode[]): CanvasDeltaResult {
    const mind = this.requireMind()
    const data = bookmarksToMindElixirData(roots, {
      resolveFavicon: this.resolveFavicon,
      expandedOverride: this.getExpandedState(),
      mode: this.defaultVariant,
      defaultExpandDepth: this.defaultExpandDepth,
    })
    const applied = mind.diffRefresh(data)
    // 撤销基线防御清理（allowUndo:false 下幂等安全）。
    mind.clearHistory?.()
    return applied ? 'applied' : 'resynced'
  }

  /** 节点是否已在目标父（null=顶层）的目标位置（moved 回声幂等判定）。 */
  private isNodeAt(node: NodeObj<LinknestNodeMeta>, parentId: string | null, index: number): boolean {
    const parent = node.parent as NodeObj<LinknestNodeMeta> | undefined
    if (parentId === null) {
      // 顶层：多根模式下父是虚拟根；单根模式下该节点就是画布根（不可移动）。
      const atTop =
        parent?.metadata?.kind === 'virtual-root' ||
        (parent === undefined && node.metadata?.canvasRoot === true)
      return atTop && indexOfChild(parent, node) === index
    }
    return parent?.id === parentId && indexOfChild(parent, node) === index
  }

  private requireMind(): MindElixir<LinknestNodeMeta> {
    if (!this.mind) throw new Error('EditorController: canvas not mounted')
    return this.mind
  }

  private wireBus(): void {
    const mind = this.requireMind()
    const cb = this.callbacks
    if (!cb) return

    mind.bus.addListener('selectNodes', (nodes) => {
      const last = nodes[nodes.length - 1]
      const meta = last?.metadata
      if (meta?.bookmarkId) {
        cb.onSelectionChange({
          bookmarkId: meta.bookmarkId,
          kind: meta.kind === 'bookmark' ? 'bookmark' : 'folder',
        })
      } else if (meta?.kind === 'virtual-root') {
        cb.onSelectionChange({ virtualRoot: true })
      }
    })

    mind.bus.addListener('selectNewNode', (node) => {
      const meta = node.metadata
      if (meta?.bookmarkId) {
        cb.onSelectionChange({
          bookmarkId: meta.bookmarkId,
          kind: meta.kind === 'bookmark' ? 'bookmark' : 'folder',
        })
      }
    })

    mind.bus.addListener('unselectNodes', (nodes) => {
      const current = cb.getSelectedTarget()
      const removedCurrent = nodes.some((n) => {
        const meta = n.metadata
        if (current && 'virtualRoot' in current) return meta?.kind === 'virtual-root'
        return current && 'bookmarkId' in current && meta?.bookmarkId === current.bookmarkId
      })
      if (removedCurrent) cb.onSelectionChange(undefined)
    })

    mind.bus.addListener('operation', (operation) => {
      // H2：多选拖拽祖先过滤（传入当前内存树）。
      const bookmarkChange = operation.name.startsWith('moveNodes')
        ? operationToBookmarkChange(operation, cb.getRoots())
        : null
      cb.onOperation({ operation, bookmarkChange })
    })

    mind.bus.addListener('scale', (zoom) => cb.onZoom(zoom))

    mind.bus.addListener('move', () => cb.onViewportMove())

    mind.bus.addListener('refresh', () => cb.onSelectionChange(undefined))
  }

  /**
   * favicon 事件委托（捕获阶段，兼容 MV3 CSP——节点 HTML 由 innerHTML 注入，
   * 内联 onerror/onload 会被 CSP 拦截）：
   *  - error：按候选链逐级兜底，全部失败 → 默认图标；
   *  - load：记录 host 的可用远端 URL。
   */
  private wireFaviconEvents(container: HTMLElement): void {
    const faviconError = (target: HTMLImageElement) => {
      const store = this.faviconStore as
        | { handleImgError?: (img: HTMLImageElement) => void }
        | undefined
      if (store?.handleImgError) {
        store.handleImgError(target)
      } else if (!target.dataset.faviconFallbackApplied) {
        // 无 favicon 服务时的最简兜底（防御路径）。
        target.dataset.faviconFallbackApplied = '1'
        target.src = DEFAULT_BOOKMARK_ICON
      }
    }

    this.faviconErrorHandler = (event) => {
      const target = event.target
      if (target instanceof HTMLImageElement && target.classList.contains('ln-favicon')) {
        faviconError(target)
      }
    }
    this.faviconLoadHandler = (event) => {
      const target = event.target
      if (target instanceof HTMLImageElement && target.classList.contains('ln-favicon')) {
        const store = this.faviconStore as
          | { handleImgLoad?: (img: HTMLImageElement) => void }
          | undefined
        store?.handleImgLoad?.(target)
      }
    }
    container.addEventListener('error', this.faviconErrorHandler, true)
    container.addEventListener('load', this.faviconLoadHandler, true)
  }

  /**
   * 鼠标/键盘操作行为：
   *  - 双击节点（文件夹/书签）→ 快速重命名；虚拟根节点不可重命名；
   *  - Enter → 重命名当前选中节点（快速键盘路径）；
   *  - 单击节点 → 选中；单击圆点（.me-epd）→ 收起/展开（ME 原生）；
   *  - 左键拖动 → 移动节点；右键拖动 → 平移画布（ME 原生）。
   */
  private wireInputEvents(container: HTMLElement): void {
    this.dblClickHandler = (event) => {
      const target = event.target as HTMLElement | null
      if (target?.closest?.('.ln-rename-input')) return
      // 能力 F：双击空白 → 顶层新建文件夹（编辑中防连击忽略）。
      const tpc = target?.closest?.('.me-tpc')
      const epd = target?.closest?.('.me-epd')
      if (!tpc && !epd) {
        if (this.renameEditor) return
        if (event.button === 2) return // 右键平移未结束时忽略。
        const position = resolveInlineCreatePosition(
          this.callbacks?.getSelectedTarget(),
          'blank',
        )
        if (position) this.callbacks?.onInlineCreate(position)
        return
      }
      if (!tpc || epd) return
      const node = (tpc as { nodeObj?: NodeObj<LinknestNodeMeta> }).nodeObj
      // "/" 展示形态的根节点（虚拟根与空标题画布根）双击不弹编辑窗。
      if (!canRenameNode(node)) return
      this.startRename(node.id)
    }
    container.addEventListener('dblclick', this.dblClickHandler)

    this.keyDownHandler = (event) => {
      const target = event.target as HTMLElement | null
      if (!target) return
      // 焦点在输入控件/交互元素上时不拦截（对话框 Enter 提交、按钮激活、
      // select 展开等保持原生行为）；覆盖自建重命名输入框。
      if (
        target.closest?.('input, textarea, select, button, [role="button"], [contenteditable]') ||
        target.isContentEditable
      ) {
        return
      }

      // 能力 F：Tab / Shift+Enter 内联新建。
      if (event.key === 'Tab' || (event.key === 'Enter' && event.shiftKey)) {
        if (this.renameEditor) return
        const position = resolveInlineCreatePosition(
          this.callbacks?.getSelectedTarget(),
          event.key === 'Tab' ? 'tab' : 'shift-enter',
        )
        if (!position) return
        event.preventDefault()
        this.callbacks?.onInlineCreate(position)
        return
      }

      // 能力 N：`/` 或 Ctrl/Cmd+F 聚焦搜索框（浏览器保留组合不劫持）。
      if (
        event.key === '/' ||
        (event.key.toLowerCase() === 'f' && (event.ctrlKey || event.metaKey))
      ) {
        event.preventDefault()
        this.callbacks?.onFocusSearch()
        return
      }

      if (event.key !== 'Enter') return
      if (this.renameEditor) return
      const selected = this.callbacks?.getSelectedTarget()
      if (selected && 'bookmarkId' in selected && selected.bookmarkId) {
        this.startRename(selected.bookmarkId)
      }
    }
    // window 级挂载：画布节点无 tabindex，点击后焦点常在 body，
    // 容器级监听收不到按键（Tab/Enter 内联操作会失效）。
    window.addEventListener('keydown', this.keyDownHandler)

    // 右键菜单：命中节点 → 阻止浏览器默认菜单并回调（空白处保留 ME 右键平移）。
    this.contextMenuHandler = (event) => {
      const target = event.target as HTMLElement | null
      const tpc = target?.closest?.('.me-tpc')
      if (!tpc) return
      const node = (tpc as { nodeObj?: NodeObj<LinknestNodeMeta> }).nodeObj
      const meta = node?.metadata
      if (!meta) return
      event.preventDefault()
      this.callbacks?.onContextMenu({
        x: event.clientX,
        y: event.clientY,
        ...(meta.kind === 'virtual-root'
          ? { virtualRoot: true }
          : {
              bookmarkId: meta.bookmarkId as string,
              kind: (meta.kind === 'bookmark' ? 'bookmark' : 'folder') as
                | 'folder'
                | 'bookmark',
            }),
      })
    }
    container.addEventListener('contextmenu', this.contextMenuHandler)
  }
}
