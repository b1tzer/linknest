/**
 * Mind Elixir 适配器（业务数据 ↔ 画布数据）。
 *
 * 职责：
 *  1. 浏览器书签树 → Mind Elixir 数据（虚拟 root 方案，多根适配）；
 *  2. Mind Elixir 数据 → 浏览器书签树（往返校验 / 阶段三写回）；
 *  3. Mind Elixir 操作事件 → 浏览器书签变更描述（拖动落点 → parentId + index）。
 *
 * 关键设计（基于 Mind Elixir 6.0.3 源码验证）：
 *  - NodeObj.id 直接使用浏览器书签 ID（唯一关联标识，不自行生成）；
 *  - 虚拟 root 使用保留 ID，不映射任何真实书签；
 *  - 折叠/展开只写 NodeObj.expanded（视图状态），不属于书签数据；
 *  - 拖动产生的 moveNodesIn/Before/After 操作事件携带 target（被移节点）
 *    与 destination（落点节点），据此可精确计算新 parentId 与 index。
 */

import type { MindElixirData, NodeObj, Operation } from 'mind-elixir'
import type { BookmarkNode } from '../types/bookmarks'
import type { BookmarkMetadata } from '../types/bookmarks'
import { bookmarkKind } from '../types/bookmarks'
import type { FaviconTemplateData } from '../features/favicons/favicon-service'
import {
  buildBookmarkNodeHtml,
  buildFolderNodeHtml,
  buildRootNodeHtml,
  urlDisplayText,
} from './node-templates'

/** 虚拟 root 的保留 ID（不属于任何浏览器书签）。 */
export const VIRTUAL_ROOT_ID = '__linknest__virtual_root'

/** 挂在 NodeObj.metadata 上的节点元信息。 */
export interface LinknestNodeMeta {
  kind: 'folder' | 'bookmark' | 'virtual-root'
  bookmarkId?: string
  url?: string
  /** 自定义图标（metadata.appearance.icon）。 */
  icon?: string
}

export interface AdapterBuildOptions {
  /** 应用自定义元数据（按书签 ID 索引）。 */
  metadataById?: Record<string, BookmarkMetadata>
  /** 外部指定的展开状态（优先于默认展开深度）。 */
  expandedOverride?: Record<string, boolean>
  /** 默认展开深度：0=仅根目录展开；超过该深度的节点默认收起。 */
  defaultExpandDepth?: number
  /** favicon 解析器（favicon 服务），为书签节点生成图标数据。 */
  resolveFavicon?: (url: string) => FaviconTemplateData | undefined
}

const DEFAULT_EXPAND_DEPTH = 2

/**
 * 节点是否允许包含子节点：
 * 只有文件夹与虚拟根节点可以成为拖拽落点容器，书签是叶子节点。
 * （拖拽经 before.moveNodesIn 钩子调用此判定否决「移入书签」操作。）
 */
export function canNodeContainChildren(kind: LinknestNodeMeta['kind'] | undefined): boolean {
  return kind === 'folder' || kind === 'virtual-root'
}

/** 浏览器书签树 → Mind Elixir 数据。 */
export function bookmarksToMindElixirData(
  roots: BookmarkNode[],
  options: AdapterBuildOptions = {},
): MindElixirData<LinknestNodeMeta> {
  const metadataById = options.metadataById ?? {}
  const expandedOverride = options.expandedOverride ?? {}
  const defaultExpandDepth = options.defaultExpandDepth ?? DEFAULT_EXPAND_DEPTH
  const resolveFavicon = options.resolveFavicon

  const buildChildren = (nodes: BookmarkNode[], depth: number): NodeObj<LinknestNodeMeta>[] =>
    nodes.map((node) => buildNode(node, depth))

  const buildNode = (node: BookmarkNode, depth: number): NodeObj<LinknestNodeMeta> => {
    const kind = bookmarkKind(node)
    const meta = metadataById[node.id]
    const appearance = meta?.appearance
    const childCount = node.children?.length ?? 0

    const style: NodeObj['style'] = {}
    if (appearance?.color) {
      style.background = appearance.color
    }

    const expanded =
      expandedOverride[node.id] ??
      (kind === 'folder' && childCount > 0 ? depth < defaultExpandDepth : undefined)

    const metadata: LinknestNodeMeta =
      kind === 'bookmark'
        ? { kind, bookmarkId: node.id, url: node.url, icon: appearance?.icon }
        : { kind, bookmarkId: node.id }

    if (kind === 'folder') {
      return {
        id: node.id,
        topic: node.title,
        dangerouslySetInnerHTML: renderLinknestNodeHtml({
          kind: 'folder',
          title: node.title,
          childBookmarkCount: countBookmarks(node),
        }),
        style,
        expanded,
        metadata,
        children: buildChildren(node.children ?? [], depth + 1),
      }
    }

    return {
      id: node.id,
      topic: node.title,
      dangerouslySetInnerHTML: renderLinknestNodeHtml({
        kind: 'bookmark',
        title: node.title,
        url: node.url,
        icon: appearance?.icon,
        favicon: node.url ? resolveFavicon?.(node.url) : undefined,
      }),
      style,
      metadata,
    }
  }

  // 虚拟根节点以 "/" 呈现：承载全部书签根目录，属于纯画布节点，
  // 不映射任何浏览器书签（不可编辑、不可删除，ME 保证其不可拖动）。
  const totalBookmarks = roots.reduce((sum, root) => sum + countBookmarks(root), 0)
  const virtualRoot: NodeObj<LinknestNodeMeta> = {
    id: VIRTUAL_ROOT_ID,
    topic: '/',
    metadata: { kind: 'virtual-root' },
    children: buildChildren(roots, 0),
    expanded: true,
    dangerouslySetInnerHTML: renderLinknestNodeHtml({
      kind: 'virtual-root',
      title: '/',
      childBookmarkCount: totalBookmarks,
    }),
  }

  return { nodeData: virtualRoot }
}

/**
 * 按节点元信息渲染节点 HTML（根/文件夹/书签三类模板的统一入口）。
 * 重命名后局部重建节点内容时复用（保持与初次渲染完全一致的模板逻辑）。
 */
export function renderLinknestNodeHtml(input: {
  kind: LinknestNodeMeta['kind']
  title: string
  url?: string
  icon?: string
  favicon?: FaviconTemplateData
  childBookmarkCount?: number
}): string {
  switch (input.kind) {
    case 'folder':
      return buildFolderNodeHtml({
        title: input.title,
        childBookmarkCount: input.childBookmarkCount ?? 0,
      })
    case 'bookmark':
      return buildBookmarkNodeHtml({
        title: input.title,
        url: input.url,
        iconUrl: input.icon,
        urlDisplay: input.url ? urlDisplayText(input.url) : undefined,
        favicon: input.favicon,
      })
    case 'virtual-root':
      return buildRootNodeHtml({
        title: '/',
        childBookmarkCount: input.childBookmarkCount ?? 0,
      })
  }
}

/** 统计 NodeObj 子树中的书签节点数（用于文件夹重命名后重建角标）。 */
export function countBookmarksInNodeObj(node: NodeObj<LinknestNodeMeta>): number {
  if (node.metadata?.kind === 'bookmark') return 1
  return (node.children ?? []).reduce((sum, child) => sum + countBookmarksInNodeObj(child), 0)
}

/** 子树书签计数（含自身层级，不含文件夹）。 */
function countBookmarks(node: BookmarkNode): number {
  if (bookmarkKind(node) === 'bookmark') return 1
  return (node.children ?? []).reduce((sum, child) => sum + countBookmarks(child), 0)
}

/** Mind Elixir 数据 → 浏览器书签树（往返转换，用于校验与阶段三写回）。 */
export function mindElixirToBookmarks(data: MindElixirData<LinknestNodeMeta>): BookmarkNode[] {
  const roots: BookmarkNode[] = []
  for (const child of data.nodeData.children ?? []) {
    if (child.id === VIRTUAL_ROOT_ID) continue
    roots.push(meNodeToBookmark(child))
  }
  return roots
}

function meNodeToBookmark(node: NodeObj<LinknestNodeMeta>): BookmarkNode {
  const meta = node.metadata
  const kind = meta?.kind === 'bookmark' ? 'bookmark' : 'folder'
  if (kind === 'bookmark') {
    return { id: node.id, title: node.topic, url: meta?.url }
  }
  return {
    id: node.id,
    title: node.topic,
    children: (node.children ?? []).map(meNodeToBookmark),
  }
}

/** 计算得到的浏览器书签移动描述。 */
export interface BookmarkMoveChange {
  /** 被移动的书签 ID（多选时可能有多个）。 */
  ids: string[]
  /** 目标父节点书签 ID；null 表示移动到顶层（各根目录并列）。 */
  parentId: string | null
  /** 目标父节点中的插入下标。 */
  index: number
}

/**
 * 将 Mind Elixir 操作事件映射为浏览器书签变更。
 *
 * 仅拖动类操作（moveNodesIn/Before/After）返回移动描述；
 * 折叠/展开是纯视图状态，返回 null；
 * 其余操作（增删改）在阶段一被 before 钩子禁用，防御性返回 null。
 *
 * 注意：ME 完成数据层移动后才会触发 operation 事件，此时 destination 的
 * 子树/父节点已反映最新树，可直接据此计算新 parentId 与 index。
 */
export function operationToBookmarkChange(
  operation: Operation,
): BookmarkMoveChange | null {
  if (
    operation.name !== 'moveNodesIn' &&
    operation.name !== 'moveNodesBefore' &&
    operation.name !== 'moveNodesAfter'
  ) {
    return null
  }

  const target = Array.isArray(operation.target) ? operation.target : [operation.target]
  if (target.length === 0) return null
  const ids = target
    .map((t) => t.metadata?.bookmarkId)
    .filter((id): id is string => typeof id === 'string' && id !== VIRTUAL_ROOT_ID)
  if (ids.length === 0) return null

  const destination = operation.destination
  const destinationId = destination?.metadata?.bookmarkId

  let parentId: string | null
  let parentChildren: NodeObj<LinknestNodeMeta>[] | undefined

  if (operation.name === 'moveNodesIn') {
    // 移入 destination 内部。
    if (!destination) return null
    parentId = destinationId === VIRTUAL_ROOT_ID ? null : (destinationId ?? null)
    parentChildren = destination.children
  } else {
    // 移到 destination 之前/之后 → 与 destination 同级。
    const parent = destination?.parent
    if (!parent) return null
    parentId =
      parent.metadata?.bookmarkId && parent.metadata.bookmarkId !== VIRTUAL_ROOT_ID
        ? parent.metadata.bookmarkId
        : null
    parentChildren = parent.children
  }

  // ids 按目标父中的最终顺序输出（ME 的 operation.target 顺序是选中顺序，
  // 批量移动浏览器时需要最终数组顺序来计算插入位置）。
  const idSet = new Set(ids)
  const orderedIds = (parentChildren ?? [])
    .filter((child) => idSet.has(child.id))
    .map((child) => child.id)
  if (orderedIds.length !== ids.length) return null // 防御：位置信息不完整
  const index = (parentChildren ?? []).findIndex((child) => child.id === orderedIds[0])
  return { ids: orderedIds, parentId, index: Math.max(index, 0) }
}
