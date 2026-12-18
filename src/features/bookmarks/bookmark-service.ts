/**
 * 书签服务。
 *
 * 浏览器原生书签是唯一事实数据源；这里做读取、归一化、统计与写操作
 * （create/update/move/remove），不维护任何书签副本。写操作以浏览器 API
 * 执行结果为准，失败必须 reject（调用方回滚画布 / 提示）。
 */

import { getBookmarkApi } from '../../platform/browser'
import type { BookmarkNode } from '../../types/bookmarks'
import { bookmarkKind } from '../../types/bookmarks'
import type { BookmarkDelta } from './bookmark-events'

export interface BookmarkTreeStats {
  roots: number
  folders: number
  bookmarks: number
}

/** 读取整棵书签树。 */
export async function loadBookmarkTree(): Promise<BookmarkNode[]> {
  const api = getBookmarkApi()
  const roots = await api.getTree()
  return normalizeBookmarkTree(roots)
}

/**
 * 重命名书签/文件夹标题（同步浏览器原生书签）。
 *
 * 浏览器 API 执行结果为准：成功 resolve 更新后的节点，失败 reject
 * （调用方必须回滚画布，不允许 UI 假装成功）。
 */
export async function updateBookmarkTitle(id: string, title: string): Promise<BookmarkNode> {
  return updateBookmark(id, { title })
}

/** updateBookmark 的可选字段（能力 K：属性面板标题 / URL 编辑）。 */
export interface UpdateBookmarkInput {
  title?: string
  url?: string
}

/**
 * 更新书签标题 / URL（同步浏览器原生书签，能力 K）。
 *
 * 服务层校验：标题 trim 非空；URL 复用能力 A 的协议白名单校验。
 * 浏览器最终裁决：校验通过仍可能被拒（节点已删、托管节点）→ reject 透传。
 */
export async function updateBookmark(id: string, changes: UpdateBookmarkInput): Promise<BookmarkNode> {
  const patch: { title?: string; url?: string } = {}

  if (changes.title !== undefined) {
    const title = changes.title.trim()
    if (!title) throw new Error('Bookmark title must not be empty')
    patch.title = title
  }
  if (changes.url !== undefined) {
    const url = changes.url.trim()
    if (!url) throw new Error('Bookmark URL must not be empty')
    const error = validateBookmarkUrl(url)
    if (error) throw new Error(`Invalid bookmark URL: ${url}`)
    patch.url = url
  }
  if (patch.title === undefined && patch.url === undefined) {
    throw new Error('Nothing to update')
  }

  const api = getBookmarkApi()
  return api.update(id, patch)
}

/**
 * 按名称排序（locale 感知，能力 L「按名称排序」）：
 * 返回按标题排序后的子节点 id 序列（供 moveBookmarks 批量重排）。
 */
export function sortChildrenByName(children: BookmarkNode[], locale?: string): string[] {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })
  return [...children]
    .sort((a, b) => collator.compare(a.title, b.title))
    .map((child) => child.id)
}

/** 单条书签移动指令（parentId 为 null 表示移动到顶层）。 */
export interface BookmarkMoveSpec {
  id: string
  parentId: string | null
  index: number
}

/**
 * 批量移动书签（同步浏览器原生书签）。
 *
 * ids 必须按「目标父中的最终顺序」传入（adapter 已保证）。移动策略：
 *  - 单节点：直接 move；
 *  - 全部节点源父 === 目标父（同级重排）：按最终 index 降序逐个 move
 *    （chrome 语义先移除后插入，降序可避免前序插入干扰后续位置）；
 *  - 全部节点源父 !== 目标父（跨父）：按最终 index 升序逐个 move；
 *  - 混合（部分同父部分跨父）：拒绝执行（浏览器逐条 move 无法同时
 *    保持两组 index 语义），抛错由调用方回滚画布。
 *
 * @returns 实际按序执行的移动指令（H4：调用方按此顺序先行更新内存树，
 *  与浏览器逐条 move 的收敛结果一致）。
 */
export async function moveBookmarks(specs: BookmarkMoveSpec[]): Promise<BookmarkMoveSpec[]> {
  if (specs.length === 0) return []
  const api = getBookmarkApi()

  if (specs.length === 1) {
    const spec = specs[0]
    await api.move(spec.id, { parentId: spec.parentId ?? undefined, index: spec.index })
    return [spec]
  }

  // 查源父：同父判定。
  const tree = await api.getTree()
  const sourceParent = new Map<string, string | null>()
  for (const node of flattenBookmarks(tree)) {
    sourceParent.set(node.id, node.parentId ?? null)
  }
  const targetParent = specs[0].parentId
  const sameParentCount = specs.filter((s) => sourceParent.get(s.id) === targetParent).length

  if (sameParentCount !== 0 && sameParentCount !== specs.length) {
    throw new Error('Mixed same-parent and cross-parent batch moves are not supported')
  }

  const ordered = sameParentCount === specs.length ? [...specs].reverse() : [...specs]
  for (const spec of ordered) {
    await api.move(spec.id, { parentId: spec.parentId ?? undefined, index: spec.index })
  }
  return ordered
}

// ---------------------------------------------------------------------------
// 能力 A：创建书签/文件夹
// ---------------------------------------------------------------------------

/** chrome.bookmarks.create 允许的书签 URL 协议（对齐 Chrome 实际接受范围）。 */
export const BOOKMARK_URL_PROTOCOLS = new Set([
  'http:',
  'https:',
  'ftp:',
  'file:',
  'chrome:',
  'edge:',
  'javascript:',
  'about:',
])

export interface CreateBookmarkInput {
  /** 父节点 ID；省略 = 顶层（与各根目录并列）。 */
  parentId?: string
  /** 插入下标；省略 = 追加末尾。 */
  index?: number
  title: string
  /** 有 url = 书签；无 = 文件夹。 */
  url?: string
}

/** URL 宽松校验：可解析且协议在白名单内。返回错误文案 key，合法返回 null。 */
export function validateBookmarkUrl(url: string): 'invalid' | 'protocol' | null {
  const trimmed = url.trim()
  if (!trimmed) return 'invalid'
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return 'invalid'
  }
  if (!BOOKMARK_URL_PROTOCOLS.has(parsed.protocol)) return 'protocol'
  return null
}

/**
 * 创建书签/文件夹（同步浏览器原生书签，能力 A）。
 *
 * 服务层校验：标题 trim 非空；URL（仅书签）宽松校验。
 * 浏览器最终裁决：校验通过仍可能被拒（parentId 已删、托管节点下新建）
 * → reject 透传，调用方提示。
 */
export async function createBookmark(input: CreateBookmarkInput): Promise<BookmarkNode> {
  const title = input.title.trim()
  if (!title) throw new Error('Bookmark title must not be empty')

  const url = input.url?.trim()
  if (url !== undefined && url !== '') {
    const error = validateBookmarkUrl(url)
    if (error) throw new Error(`Invalid bookmark URL: ${url}`)
  }

  const api = getBookmarkApi()
  return api.create({
    parentId: input.parentId,
    index: input.index,
    title,
    url: url === '' ? undefined : url,
  })
}

// ---------------------------------------------------------------------------
// 能力 B：删除书签/文件夹
// ---------------------------------------------------------------------------

export interface RemoveBookmarksResult {
  /** 实际移除的 id 集合（供元数据/视图状态清理与画布回滚判定）。 */
  removedIds: string[]
}

/** 浏览器 not found 错误（删除瞬间被外部先删 / 祖先已被删除）。 */
export function isBookmarkNotFoundError(error: unknown): boolean {
  return error instanceof Error && /no bookmark node with id/i.test(error.message)
}

/**
 * 批量删除书签/文件夹（同步浏览器原生书签，能力 B）。
 *
 * Chrome 无批量 remove → 逐个 api.remove(id)。
 *  - 祖先过滤：ids 中某节点的祖先也在 ids 中 → 只删最顶层选中项
 *    （避免「父已删 → 删子报 not found」）；
 *  - 容错：No bookmark node with id 视为已删除（竞态），不报错；
 *    其余错误（托管节点等）reject；
 *  - 返回实际移除的 id 集合。
 */
export async function removeBookmarks(ids: string[]): Promise<RemoveBookmarksResult> {
  if (ids.length === 0) return { removedIds: [] }
  const api = getBookmarkApi()

  // 祖先过滤：以当前树快照为准（删除瞬间的最新事实状态）。
  const tree = normalizeBookmarkTree(await api.getTree())
  const idSet = new Set(ids)
  const parentOf = new Map<string, string | undefined>()
  const nodeById = new Map<string, BookmarkNode>()
  for (const node of flattenBookmarks(tree)) {
    parentOf.set(node.id, node.parentId)
    nodeById.set(node.id, node)
  }

  const removable: string[] = []
  for (const id of ids) {
    let ancestor = parentOf.get(id)
    let dropped = false
    while (ancestor !== undefined) {
      if (idSet.has(ancestor)) {
        dropped = true
        break
      }
      ancestor = parentOf.get(ancestor)
    }
    if (!dropped) removable.push(id)
  }

  const removedIds: string[] = []
  for (const id of removable) {
    // Chrome 语义：remove 支持书签与空文件夹；非空文件夹走 removeTree
    // （递归删除子树）。快照中已不存在的节点按书签处理（not-found 容错）。
    const isFolder = (nodeById.get(id)?.children?.length ?? 0) > 0
    try {
      if (isFolder) await api.removeTree(id)
      else await api.remove(id)
      removedIds.push(id)
    } catch (error) {
      if (isBookmarkNotFoundError(error)) continue
      throw error
    }
  }
  return { removedIds }
}

// ---------------------------------------------------------------------------
// 能力 G：删除后选中转移（纯函数，可单测）
// ---------------------------------------------------------------------------

/** 删除选中转移锚点：从被删节点位置逐层向上的 (父 id, 位置) 链。 */
export interface DeleteFocusAnchor {
  /** 第一层为被删节点的 (父, index)；随后逐层上溯（父的父……直到顶层）。 */
  chain: { id: string | null; index: number }[]
}

/**
 * G1 锚点计算：仅「单选中且非根目录」删除时返回锚点；
 * 多选删除 / 根目录删除 → null（清空选中）。
 */
export function buildDeleteFocusAnchor(
  roots: BookmarkNode[],
  ids: string[],
): DeleteFocusAnchor | null {
  if (ids.length !== 1) return null
  const node = findBookmarkById(roots, ids[0])
  if (!node) return null
  if (node.parentId === undefined) return null // 根目录删除 → 清空选中。

  const parentOf = new Map<string, BookmarkNode>()
  for (const n of flattenBookmarks(roots)) parentOf.set(n.id, n)

  const chain: { id: string | null; index: number }[] = []
  let parentId: string | null = node.parentId ?? null
  let index = node.index ?? 0
  while (true) {
    chain.push({ id: parentId, index })
    if (parentId === null) break
    const parent = parentOf.get(parentId)
    if (!parent) break
    index = parent.index ?? 0
    parentId = parent.parentId ?? null
  }
  return { chain }
}

/**
 * G1 转移目标解析（删除后按新树）：
 *  1. 同下标兄弟（删除后占据该位置的节点）；
 *  2. 越界（删的是末尾）→ 原父最后一个孩子；
 *  3. 无兄弟 → 父节点；
 *  4. 父也被删（级联/并发）→ 逐层上溯到第一个存活祖先；
 *  5. 全部删光 → null。
 */
export function resolveDeleteFocusTarget(
  roots: BookmarkNode[],
  anchor: DeleteFocusAnchor,
): string | null {
  for (const level of anchor.chain) {
    const siblings =
      level.id === null
        ? roots
        : (findBookmarkById(roots, level.id)?.children ?? undefined)
    if (siblings && siblings.length > 0) {
      if (level.index < siblings.length) return siblings[level.index].id
      return siblings[siblings.length - 1].id
    }
    // 无兄弟 → 父节点存活则选父；否则继续上溯。
    if (level.id === null) return null
    const parent = findBookmarkById(roots, level.id)
    if (parent) return parent.id
  }
  return null
}

// ---------------------------------------------------------------------------
// 能力 C：增量 delta 的内存树应用（纯函数，幂等）
// ---------------------------------------------------------------------------

/** delta 应用结果。 */
export type DeltaApplyResult = 'applied' | 'noop' | 'invalid'

export interface ApplyDeltaOutcome {
  result: DeltaApplyResult
  /** applied 时为应用后的新树（新引用）；noop / invalid 时为原引用。 */
  roots: BookmarkNode[]
}

/**
 * 把单个 delta 应用到内存书签树（不可变：返回新树引用）。
 *
 *  - applied：树发生了变化；
 *  - noop：回声事件幂等（内容已一致，跳过）；
 *  - invalid：校验失败（parentId / 目标 id 不在树中），调用方降级整树重读。
 */
export function applyDeltaToTree(roots: BookmarkNode[], delta: BookmarkDelta): ApplyDeltaOutcome {
  switch (delta.type) {
    case 'invalidate':
      return { result: 'invalid', roots }
    case 'created':
      return applyCreated(roots, delta)
    case 'removed':
      return applyRemoved(roots, delta)
    case 'changed':
      return applyChanged(roots, delta)
    case 'moved':
      return applyMoved(roots, delta)
    case 'reordered':
      return applyReordered(roots, delta)
  }
}

/** 深拷贝树（delta 应用不可变的代价；书签树规模有限，阶段六再压测）。 */
function cloneTree(roots: BookmarkNode[]): BookmarkNode[] {
  return JSON.parse(JSON.stringify(roots)) as BookmarkNode[]
}

/** 在树中查找节点所在列表（父 children 或 roots）与下标。 */
function locateInTree(
  roots: BookmarkNode[],
  id: string,
): { parentList: BookmarkNode[]; index: number; node: BookmarkNode } | undefined {
  const scan = (list: BookmarkNode[]): { parentList: BookmarkNode[]; index: number; node: BookmarkNode } | undefined => {
    for (let i = 0; i < list.length; i++) {
      const node = list[i]
      if (node.id === id) return { parentList: list, index: i, node }
      if (node.children) {
        const hit = scan(node.children)
        if (hit) return hit
      }
    }
    return undefined
  }
  return scan(roots)
}

function applyCreated(roots: BookmarkNode[], delta: Extract<BookmarkDelta, { type: 'created' }>): ApplyDeltaOutcome {
  if (findBookmarkById(roots, delta.id)) return { result: 'noop', roots }

  // 目标父列表：顶层（roots）或指定父的 children。
  let parentList: BookmarkNode[] | undefined
  let parentId: string | undefined
  if (delta.node.parentId) {
    const parent = findBookmarkById(roots, delta.node.parentId)
    if (!parent || bookmarkKind(parent) !== 'folder') return { result: 'invalid', roots }
    parentList = parent.children
    parentId = parent.id
  } else {
    parentList = roots
  }
  if (!parentList) return { result: 'invalid', roots }

  const next = cloneTree(roots)
  const target = parentId ? findBookmarkById(next, parentId) : undefined
  const targetList = parentId ? target?.children : next
  if (!targetList) return { result: 'invalid', roots }

  const node = normalizeBookmarkTree([delta.node], parentId)[0]
  const at = Math.min(Math.max(delta.node.index ?? targetList.length, 0), targetList.length)
  targetList.splice(at, 0, node)
  return { result: 'applied', roots: normalizeBookmarkTree(next) }
}

function applyRemoved(roots: BookmarkNode[], delta: Extract<BookmarkDelta, { type: 'removed' }>): ApplyDeltaOutcome {
  const located = locateInTree(roots, delta.id)
  if (!located) return { result: 'noop', roots }
  const next = cloneTree(roots)
  const hit = locateInTree(next, delta.id)
  if (!hit) return { result: 'noop', roots }
  hit.parentList.splice(hit.index, 1)
  return { result: 'applied', roots: normalizeBookmarkTree(next) }
}

function applyChanged(roots: BookmarkNode[], delta: Extract<BookmarkDelta, { type: 'changed' }>): ApplyDeltaOutcome {
  const located = locateInTree(roots, delta.id)
  if (!located) return { result: 'invalid', roots }
  const { node } = located
  const titleSame = delta.title === undefined || node.title === delta.title
  const urlSame = delta.url === undefined || node.url === delta.url
  if (titleSame && urlSame) return { result: 'noop', roots }
  const next = cloneTree(roots)
  const target = findBookmarkById(next, delta.id)
  if (!target) return { result: 'invalid', roots }
  if (delta.title !== undefined) target.title = delta.title
  if (delta.url !== undefined) target.url = delta.url
  return { result: 'applied', roots: normalizeBookmarkTree(next) }
}

function applyMoved(roots: BookmarkNode[], delta: Extract<BookmarkDelta, { type: 'moved' }>): ApplyDeltaOutcome {
  const located = locateInTree(roots, delta.id)
  if (!located) return { result: 'invalid', roots }

  // 目标父列表存在性校验（null = 顶层）。
  let targetList: BookmarkNode[] | undefined
  let targetParentId: string | undefined
  if (delta.parentId === null) {
    targetList = roots
  } else {
    const parent = findBookmarkById(roots, delta.parentId)
    if (!parent || bookmarkKind(parent) !== 'folder') return { result: 'invalid', roots }
    targetList = parent.children
    targetParentId = parent.id
  }
  if (!targetList) return { result: 'invalid', roots }

  // 幂等：已在目标父的目标位置（含「追加到末尾」等价情形）。
  const sameParent = located.node.parentId === (targetParentId ?? undefined)
  const alreadyThere =
    sameParent &&
    (located.index === delta.index ||
      (delta.index >= targetList.length && located.index === targetList.length - 1))
  if (alreadyThere) return { result: 'noop', roots }

  const next = cloneTree(roots)
  const hit = locateInTree(next, delta.id)
  if (!hit) return { result: 'invalid', roots }
  const [node] = hit.parentList.splice(hit.index, 1)

  const target = targetParentId ? findBookmarkById(next, targetParentId) : undefined
  const dest = targetParentId ? target?.children : next
  if (!dest) return { result: 'invalid', roots }
  const at = Math.min(Math.max(delta.index, 0), dest.length)
  dest.splice(at, 0, node)
  return { result: 'applied', roots: normalizeBookmarkTree(next) }
}

function applyReordered(roots: BookmarkNode[], delta: Extract<BookmarkDelta, { type: 'reordered' }>): ApplyDeltaOutcome {
  const located = locateInTree(roots, delta.id)
  if (!located) return { result: 'invalid', roots }
  const children = located.node.children ?? []
  const currentOrder = children.map((c) => c.id).join('\u0000')
  const nextOrder = delta.childIds.join('\u0000')
  if (currentOrder === nextOrder) return { result: 'noop', roots }

  // H9 陈旧防御：childIds 与内存子 id 集合不一致（多 / 少 / 含未知 id）→
  // 排序数据源已不可信，返回 invalid 走 ③ 兜底重读（重读最稳）。
  const currentIds = new Set(children.map((c) => c.id))
  const nextIds = new Set(delta.childIds)
  const setsMatch =
    currentIds.size === nextIds.size && [...currentIds].every((id) => nextIds.has(id))
  if (!setsMatch) return { result: 'invalid', roots }

  const next = cloneTree(roots)
  const target = findBookmarkById(next, delta.id)
  if (!target?.children) return { result: 'invalid', roots }
  const byId = new Map(target.children.map((c) => [c.id, c]))
  target.children = delta.childIds.map((id) => byId.get(id) as BookmarkNode)
  return { result: 'applied', roots: normalizeBookmarkTree(next) }
}

/** 归一化：确保文件夹节点携带 children 数组、补齐 parentId/index。 */
export function normalizeBookmarkTree(
  nodes: BookmarkNode[],
  parentId?: string,
): BookmarkNode[] {
  return nodes.map((node, index) => {
    const children =
      bookmarkKind(node) === 'folder'
        ? normalizeBookmarkTree(node.children ?? [], node.id)
        : undefined
    return { ...node, parentId, index, children }
  })
}

/** 统计整棵树的根/文件夹/书签数量。 */
export function countBookmarkStats(roots: BookmarkNode[]): BookmarkTreeStats {
  let folders = 0
  let bookmarks = 0
  const walk = (nodes: BookmarkNode[]) => {
    for (const node of nodes) {
      if (bookmarkKind(node) === 'folder') {
        folders += 1
        if (node.children) walk(node.children)
      } else {
        bookmarks += 1
      }
    }
  }
  walk(roots)
  return { roots: roots.length, folders, bookmarks }
}

/** 按 ID 查找节点（广度优先，书签 ID 全局唯一）。 */
export function findBookmarkById(roots: BookmarkNode[], id: string): BookmarkNode | undefined {
  for (const root of roots) {
    if (root.id === id) return root
    if (root.children) {
      const hit = findBookmarkById(root.children, id)
      if (hit) return hit
    }
  }
  return undefined
}

/** 扁平化整棵树（保持先序）。 */
export function flattenBookmarks(roots: BookmarkNode[]): BookmarkNode[] {
  const out: BookmarkNode[] = []
  const walk = (nodes: BookmarkNode[]) => {
    for (const node of nodes) {
      out.push(node)
      if (node.children) walk(node.children)
    }
  }
  walk(roots)
  return out
}

/** 计算文件夹子树中的书签总数（用于节点角标）。 */
export function countDescendantBookmarks(node: BookmarkNode): number {
  if (bookmarkKind(node) === 'bookmark') return 1
  return (node.children ?? []).reduce((sum, child) => sum + countDescendantBookmarks(child), 0)
}
