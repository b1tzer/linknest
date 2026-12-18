/**
 * 四类结构操作的撤销命令工厂（能力 O）。
 *
 *  - create：undo = 删除新节点；redo = 重建（同参，新 id，引用随链更新）；
 *  - remove：undo = 按删除前子树快照递归重建（新 id 集合，元数据从备份
 *    映射写回）；redo = 删除当前引用 id 集合；
 *  - move：undo / redo = 正向与反向 spec 互移（id 不变）；
 *  - update：undo / redo = 原值 / 新值写回（id 不变）。
 *
 * 校验由服务层完成：目标不存在（not-found 容错或 reject）时抛出，
 * CommandStack 捕获后保留栈顶并提示（设计 2.3）。
 */

import {
  createBookmark,
  moveBookmarks,
  removeBookmarks,
  updateBookmark,
  type BookmarkMoveSpec,
} from '../bookmarks/bookmark-service'
import type { BookmarkMetadata, BookmarkNode } from '../../types/bookmarks'
import type { Command } from './command-stack'

/** create 命令：undo 删除、redo 重建（同参新 id）。 */
export function buildCreateCommand(
  created: BookmarkNode,
  input: { parentId?: string; index?: number },
): Command {
  let currentId = created.id
  return {
    label: 'undo.created',
    undo: async () => {
      await removeBookmarks([currentId])
    },
    redo: async () => {
      const recreated = await createBookmark({
        parentId: input.parentId,
        index: input.index,
        title: created.title,
        url: created.url,
      })
      currentId = recreated.id
    },
  }
}

/** 递归重建子树（先序），返回旧 id → 新 id 映射。 */
async function recreateSubtree(
  node: BookmarkNode,
  parentId?: string,
  index?: number,
): Promise<Array<{ oldId: string; newId: string }>> {
  const created = await createBookmark({
    parentId,
    index,
    title: node.title,
    url: node.url,
  })
  const mappings: Array<{ oldId: string; newId: string }> = [
    { oldId: node.id, newId: created.id },
  ]
  for (const child of node.children ?? []) {
    mappings.push(...(await recreateSubtree(child, created.id)))
  }
  return mappings
}

export interface RemoveCommandInput {
  /** 顶层被删项快照（含完整子树；祖先过滤后的结果）。 */
  removedNodes: BookmarkNode[]
  /** 删除时备份的元数据（oldId → meta），undo 重建后映射到新 id。 */
  backupMetadata: Record<string, BookmarkMetadata>
}

/** remove 命令：undo 递归重建 + 元数据映射；redo 删除当前引用集合。 */
export function buildRemoveCommand(
  input: RemoveCommandInput,
  writeMetadata: (mappings: Array<{ oldId: string; newId: string }>) => void,
): Command {
  let currentIds = input.removedNodes.map((node) => node.id)
  return {
    label: 'undo.deleted',
    undo: async () => {
      const mappings: Array<{ oldId: string; newId: string }> = []
      for (const node of input.removedNodes) {
        mappings.push(...(await recreateSubtree(node)))
      }
      currentIds = mappings.map((m) => m.newId)
      writeMetadata(mappings)
    },
    redo: async () => {
      await removeBookmarks(currentIds)
      currentIds = []
    },
  }
}

/** move 命令：undo 移回原位、redo 重放移动（id 不变）。 */
export function buildMoveCommand(
  executed: BookmarkMoveSpec[],
  inverse: BookmarkMoveSpec[],
): Command {
  return {
    label: 'undo.moved',
    undo: async () => {
      await moveBookmarks(inverse)
    },
    redo: async () => {
      await moveBookmarks(executed)
    },
  }
}

/** update 命令：undo 写回原值、redo 写回新值（id 不变）。 */
export function buildUpdateCommand(
  id: string,
  before: { title?: string; url?: string },
  after: { title?: string; url?: string },
): Command {
  return {
    label: 'undo.renamed',
    undo: async () => {
      await updateBookmark(id, before)
    },
    redo: async () => {
      await updateBookmark(id, after)
    },
  }
}
