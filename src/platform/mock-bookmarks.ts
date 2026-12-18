/**
 * 内存版书签 API mock。
 *
 * 用途：
 *  - `npm run dev` 在普通浏览器里调试 UI（无 chrome 命名空间）；
 *  - 单元测试注入事件、验证服务层行为。
 *
 * 实现了 BrowserBookmarkApi 的子集：getTree + update + move + create + remove +
 * 全部事件注册，写操作会同步更新内存树并派发对应事件（模拟真实浏览器的广播行为）。
 */

import type {
  BookmarkChangedInfo,
  BookmarkCreateArg,
  BookmarkEventLike,
  BookmarkMovedInfo,
  BookmarkRemovedInfo,
  BookmarkReorderInfo,
  BrowserBookmarkApi,
} from './bookmark-api'
import type { BookmarkNode } from '../types/bookmarks'

/** 简单事件实现（同步派发，语义对齐 chrome.events）。 */
export class SimpleEvent<Args extends unknown[]> implements BookmarkEventLike<Args> {
  private listeners: Array<(...args: Args) => void> = []

  addListener(callback: (...args: Args) => void): void {
    if (!this.listeners.includes(callback)) this.listeners.push(callback)
  }

  removeListener(callback: (...args: Args) => void): void {
    this.listeners = this.listeners.filter((cb) => cb !== callback)
  }

  /** 派发事件（同步）。 */
  fire(...args: Args): void {
    for (const cb of [...this.listeners]) cb(...args)
  }
}

export interface MockBookmarkApi extends BrowserBookmarkApi {
  /** 标记 mock 实例，便于 getMockBookmarkApi 识别。 */
  readonly _mock: true
  /** 重置为演示数据。 */
  reset(): void
  /** 替换整棵树（不派发事件）。 */
  setTree(roots: BookmarkNode[]): void
  /** 手动派发事件（测试 / 演示）。 */
  emitCreated(id: string, node: BookmarkNode): void
  emitRemoved(id: string, info: BookmarkRemovedInfo): void
  emitChanged(id: string, changeInfo: BookmarkChangedInfo): void
  emitMoved(id: string, moveInfo: BookmarkMovedInfo): void
  emitChildrenReordered(id: string, reorderInfo: BookmarkReorderInfo): void
  emitImportBegan(): void
  emitImportEnded(): void
  /** 模拟浏览器书签管理器排序：重排 id 的子节点并派发 onChildrenReordered。 */
  reorderChildren(id: string, childIds: string[]): void
}

/** 生成演示书签树（多根、多层级、含空文件夹与深层目录）。 */
export function buildDemoTree(): BookmarkNode[] {
  return [
    {
      id: 'bar',
      title: '书签栏',
      children: [
        {
          id: 'bar-dev',
          title: '开发工具',
          children: [
            {
              id: 'bar-dev-frontend',
              title: '前端',
              children: [
                { id: 'bm-react', title: 'React 官方文档', url: 'https://react.dev' },
                { id: 'bm-vite', title: 'Vite', url: 'https://vite.dev' },
                { id: 'bm-mdn', title: 'MDN Web Docs', url: 'https://developer.mozilla.org' },
              ],
            },
            {
              id: 'bar-dev-backend',
              title: '后端',
              children: [
                { id: 'bm-node', title: 'Node.js', url: 'https://nodejs.org' },
                { id: 'bm-denofresh', title: 'Deno / Fresh', url: 'https://deno.com' },
              ],
            },
            { id: 'bm-github', title: 'GitHub', url: 'https://github.com' },
            { id: 'bm-stackoverflow', title: 'Stack Overflow', url: 'https://stackoverflow.com' },
          ],
        },
        {
          id: 'bar-daily',
          title: '常用',
          children: [
            { id: 'bm-hn', title: 'Hacker News', url: 'https://news.ycombinator.com' },
            { id: 'bm-zhihu', title: '知乎', url: 'https://www.zhihu.com' },
            { id: 'bm-bilibili', title: '哔哩哔哩', url: 'https://www.bilibili.com' },
          ],
        },
        { id: 'bar-empty', title: '空文件夹', children: [] },
        { id: 'bm-youtube', title: 'YouTube', url: 'https://www.youtube.com' },
      ],
    },
    {
      id: 'other',
      title: '其他书签',
      children: [
        {
          id: 'other-reading',
          title: '阅读清单',
          children: [
            { id: 'bm-rfc', title: 'RFC Editor', url: 'https://www.rfc-editor.org' },
            { id: 'bm-lwn', title: 'LWN.net', url: 'https://lwn.net' },
          ],
        },
        { id: 'bm-dribbble', title: 'Dribbble', url: 'https://dribbble.com' },
      ],
    },
    {
      id: 'mobile',
      title: '移动设备书签',
      children: [
        { id: 'bm-m-wiki', title: 'Wikipedia', url: 'https://www.wikipedia.org' },
        { id: 'bm-m-maps', title: '地图服务', url: 'https://maps.google.com' },
      ],
    },
    {
      id: 'work',
      title: '工作',
      children: [
        {
          id: 'work-design',
          title: '设计参考',
          children: [
            {
              id: 'work-design-ui',
              title: 'UI 灵感',
              children: [
                { id: 'bm-figma', title: 'Figma', url: 'https://www.figma.com' },
                { id: 'bm-mobbin', title: 'Mobbin', url: 'https://mobbin.com' },
              ],
            },
            { id: 'bm-awwwards', title: 'Awwwards', url: 'https://www.awwwards.com' },
          ],
        },
        { id: 'bm-notion', title: 'Notion', url: 'https://www.notion.so' },
      ],
    },
  ]
}

/** 深拷贝并补全 children / parentId / index 字段（chrome 返回形状对齐）。 */
function normalizeTree(nodes: BookmarkNode[], parentId?: string): BookmarkNode[] {
  return nodes.map((node, index) => {
    const children =
      node.children === undefined ? undefined : normalizeTree(node.children, node.id)
    return { ...node, parentId, index, children }
  })
}

/** 在内存树中按 ID 查找节点（深度优先，书签 ID 全局唯一）。 */
function findInTree(nodes: BookmarkNode[], id: string): BookmarkNode | undefined {
  for (const node of nodes) {
    if (node.id === id) return node
    if (node.children) {
      const hit = findInTree(node.children, id)
      if (hit) return hit
    }
  }
  return undefined
}

/** 返回指定父节点（undefined=顶层）的子节点数组；父不存在返回 null。 */
function siblingsOf(nodes: BookmarkNode[], parentId: string | undefined): BookmarkNode[] | null {
  if (!parentId) return nodes
  const parent = findInTree(nodes, parentId)
  if (!parent || parent.children === undefined) return null
  return parent.children
}

/** node 的子树是否包含 id（用于拒绝「移入自身后代」）。 */
function isDescendant(node: BookmarkNode, id: string | undefined): boolean {
  if (!id) return false
  if (id === node.id) return true
  if (!node.children) return false
  return node.children.some((child) => child.id === id || isDescendant(child, id))
}

/** 扫描树中已有 mock-<n> ID 的最大 n，自增计数器从其后开始（刷新后不冲突）。 */
function nextMockIdSeed(nodes: BookmarkNode[]): number {
  let max = 0
  const walk = (list: BookmarkNode[]) => {
    for (const node of list) {
      const match = /^mock-(\d+)$/.exec(node.id)
      if (match) max = Math.max(max, Number(match[1]))
      if (node.children) walk(node.children)
    }
  }
  walk(nodes)
  return max + 1
}

/**
 * 演示模式数据持久化键：mock 树写入 localStorage，使 dev 模式下的
 * 重命名/拖拽在页面刷新后依然保留（更接近真实扩展的持久化体验）。
 * 单元测试（node 环境）无 localStorage，静默降级为内存态。
 */
const MOCK_STORAGE_KEY = 'linknest:mock-bookmarks:v1'

function loadInitialTree(): BookmarkNode[] {
  try {
    if (typeof localStorage === 'undefined') return buildDemoTree()
    const raw = localStorage.getItem(MOCK_STORAGE_KEY)
    if (!raw) return buildDemoTree()
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as BookmarkNode[]) : buildDemoTree()
  } catch {
    return buildDemoTree()
  }
}

function persistTree(tree: BookmarkNode[]): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(MOCK_STORAGE_KEY, JSON.stringify(tree))
  } catch {
    // 存储不可用（配额/隐私模式）：演示数据降级为内存态。
  }
}

export function createMockBookmarkApi(): MockBookmarkApi {
  let tree: BookmarkNode[] = normalizeTree(loadInitialTree())
  // 自增 ID 计数器：从当前树中扫描既有 mock- 前缀 ID 恢复，刷新后不冲突。
  let idCounter = nextMockIdSeed(tree)

  const onCreated = new SimpleEvent<[string, BookmarkNode]>()
  const onRemoved = new SimpleEvent<[string, BookmarkRemovedInfo]>()
  const onChanged = new SimpleEvent<[string, BookmarkChangedInfo]>()
  const onMoved = new SimpleEvent<[string, BookmarkMovedInfo]>()
  const onChildrenReordered = new SimpleEvent<[string, BookmarkReorderInfo]>()
  const onImportBegan = new SimpleEvent<[]>()
  const onImportEnded = new SimpleEvent<[]>()

  /** remove / removeTree 的公共执行体：子树摘除 + 事件 + 持久化。 */
  const removeNodeAndFire = async (id: string) => {
    const node = findInTree(tree, id)
    if (!node) throw new Error(`No bookmark node with id: ${id}`)
    const parentId = node.parentId
    const index = node.index ?? 0
    const siblings = siblingsOf(tree, parentId)
    if (!siblings) throw new Error(`Invalid source parent: ${parentId}`)
    const [removed] = siblings.splice(index, 1)
    if (!removed || removed.id !== id) throw new Error(`Bookmark not found at expected index: ${id}`)
    tree = normalizeTree(tree)
    persistTree(tree)
    onRemoved.fire(id, {
      parentId: parentId ?? '',
      index,
      node: JSON.parse(JSON.stringify(removed)) as BookmarkNode,
    })
  }

  const api: MockBookmarkApi = {
    _mock: true,
    getTree: () => Promise.resolve(JSON.parse(JSON.stringify(tree))),
    // 模拟 chrome.bookmarks.update：改内存树并派发 onChanged（真实浏览器
    // update 同样会触发 onChanged 广播，保持双向链路行为一致）。
    // 阶段四起支持 url 变更（能力 K：属性面板 URL 编辑）。
    update: async (id, changes) => {
      const node = findInTree(tree, id)
      if (!node) throw new Error(`No bookmark node with id: ${id}`)
      if (changes.title !== undefined) node.title = changes.title
      if (changes.url !== undefined) node.url = changes.url
      persistTree(tree)
      onChanged.fire(id, changes)
      return JSON.parse(JSON.stringify(node)) as BookmarkNode
    },
    // 模拟 chrome.bookmarks.move：从旧父移除、插入目标父指定下标，并派发
    // onMoved（真实浏览器 move 同样触发 onMoved，保持双向链路一致）。
    move: async (id, destination) => {
      const node = findInTree(tree, id)
      if (!node) throw new Error(`No bookmark node with id: ${id}`)
      if (destination.parentId === id || isDescendant(node, destination.parentId)) {
        throw new Error('Cannot move a folder into itself or its descendants')
      }
      const oldParentId = node.parentId
      const oldIndex = node.index ?? 0

      // 从旧父移除。
      const oldSiblings = siblingsOf(tree, oldParentId)
      if (!oldSiblings) throw new Error(`Invalid source parent: ${oldParentId}`)
      const [removed] = oldSiblings.splice(oldIndex, 1)
      if (!removed || removed.id !== id) throw new Error(`Bookmark not found at expected index: ${id}`)
      tree = normalizeTree(tree)

      // 插入目标父。
      const targetParentId = destination.parentId
      const targetSiblings = siblingsOf(tree, targetParentId)
      if (!targetSiblings) throw new Error(`Invalid destination parent: ${targetParentId}`)
      const at = Math.min(Math.max(destination.index ?? targetSiblings.length, 0), targetSiblings.length)
      targetSiblings.splice(at, 0, removed)
      tree = normalizeTree(tree)
      persistTree(tree)

      onMoved.fire(id, {
        parentId: targetParentId ?? '',
        index: at,
        oldParentId: oldParentId ?? '',
        oldIndex,
      })
      return JSON.parse(JSON.stringify(removed)) as BookmarkNode
    },
    // 模拟 chrome.bookmarks.create：生成自增 ID（mock- 前缀避免与浏览器 ID
    // 冲突）、插入指定位置、派发 onCreated、持久化。parentId 失效时 reject
    // （模拟浏览器行为：No bookmark node with id）。
    create: async (input: BookmarkCreateArg) => {
      const targetSiblings = siblingsOf(tree, input.parentId)
      if (!targetSiblings) throw new Error(`No bookmark node with id: ${input.parentId}`)
      const node: BookmarkNode = {
        id: `mock-${idCounter++}`,
        title: input.title,
      }
      if (input.url !== undefined) {
        node.url = input.url
      } else {
        node.children = []
      }
      const at = Math.min(
        Math.max(input.index ?? targetSiblings.length, 0),
        targetSiblings.length,
      )
      targetSiblings.splice(at, 0, node)
      tree = normalizeTree(tree)
      persistTree(tree)
      const created = findInTree(tree, node.id) ?? node
      onCreated.fire(created.id, JSON.parse(JSON.stringify(created)) as BookmarkNode)
      return JSON.parse(JSON.stringify(created)) as BookmarkNode
    },
    // 模拟 chrome.bookmarks.remove：仅支持书签与空文件夹（Chrome 语义，
    // 非空文件夹拒绝，必须走 removeTree）。派发 onRemoved（携带完整子树
    // 快照，与真实浏览器一致）、持久化。不存在时 reject（not found）。
    remove: async (id) => {
      const node = findInTree(tree, id)
      if (!node) throw new Error(`No bookmark node with id: ${id}`)
      if (node.children && node.children.length > 0) {
        throw new Error('Cannot remove a non-empty folder. Use removeTree() instead.')
      }
      await removeNodeAndFire(id)
    },
    // 模拟 chrome.bookmarks.removeTree：递归删除文件夹（含全部后代）。
    removeTree: async (id) => {
      const node = findInTree(tree, id)
      if (!node) throw new Error(`No bookmark node with id: ${id}`)
      await removeNodeAndFire(id)
    },
    onCreated,
    onRemoved,
    onChanged,
    onMoved,
    onChildrenReordered,
    onImportBegan,
    onImportEnded,
    reset() {
      tree = normalizeTree(buildDemoTree())
      idCounter = nextMockIdSeed(tree)
      persistTree(tree)
    },
    setTree(roots) {
      tree = normalizeTree(roots)
      persistTree(tree)
    },
    emitCreated: (id, node) => onCreated.fire(id, node),
    emitRemoved: (id, info) => onRemoved.fire(id, info),
    emitChanged: (id, changeInfo) => onChanged.fire(id, changeInfo),
    emitMoved: (id, moveInfo) => onMoved.fire(id, moveInfo),
    emitChildrenReordered: (id, reorderInfo) => onChildrenReordered.fire(id, reorderInfo),
    emitImportBegan: () => onImportBegan.fire(),
    emitImportEnded: () => onImportEnded.fire(),
    // 模拟浏览器书签管理器排序：完整重排 + 派发 onChildrenReordered。
    reorderChildren(id, childIds) {
      const node = findInTree(tree, id)
      if (!node?.children) throw new Error(`No folder node with id: ${id}`)
      const byId = new Map(node.children.map((c) => [c.id, c]))
      if (childIds.length !== node.children.length) {
        throw new Error('childIds must cover all children')
      }
      const ordered: BookmarkNode[] = []
      for (const childId of childIds) {
        const child = byId.get(childId)
        if (!child) throw new Error(`No child with id: ${childId}`)
        ordered.push(child)
      }
      node.children = ordered
      tree = normalizeTree(tree)
      persistTree(tree)
      onChildrenReordered.fire(id, { childIds: [...childIds] })
    },
  }
  // e2e 验证用：暴露 mock 实例以注入外部事件（验证增量响应链路）。
  ;(globalThis as Record<string, unknown>).__lnMockBookmarks = api
  return api
}
