import { describe, expect, it } from 'vitest'
import { CommandStack } from './command-stack'
import {
  buildCreateCommand,
  buildMoveCommand,
  buildUpdateCommand,
} from './command-factory'
import { getBookmarkApi, resetBookmarkApiForTest } from '../../platform/browser'
import type { BookmarkNode } from '../../types/bookmarks'

describe('CommandStack', () => {
  it('入栈 / 撤销 / 重做 / 清空 redo', async () => {
    const stack = new CommandStack()
    const calls: string[] = []
    const cmd = {
      label: 'x',
      undo: async () => {
        calls.push('undo')
      },
      redo: async () => {
        calls.push('redo')
      },
    }
    stack.push(cmd)
    expect(stack.canUndo()).toBe(true)
    expect(stack.canRedo()).toBe(false)
    expect(await stack.undo()).toBe(true)
    expect(calls).toEqual(['undo'])
    expect(stack.canRedo()).toBe(true)
    expect(await stack.redo()).toBe(true)
    expect(calls).toEqual(['undo', 'redo'])
  })

  it('undo 失败保留栈顶并返回 false', async () => {
    const stack = new CommandStack()
    stack.push({
      label: 'x',
      undo: async () => {
        throw new Error('gone')
      },
      redo: async () => {},
    })
    expect(await stack.undo()).toBe(false)
    expect(stack.canUndo()).toBe(true)
  })

  it('深度上限 50：淘汰最旧命令', async () => {
    const stack = new CommandStack()
    for (let i = 0; i < 55; i++) {
      stack.push({ label: `c${i}`, undo: async () => {}, redo: async () => {} })
    }
    // 只能撤销 50 次（最旧 5 条被淘汰）。
    let count = 0
    while (stack.canUndo() && (await stack.undo())) count += 1
    expect(count).toBe(50)
  })

  it('新命令入栈清空 redo（行业共识）', async () => {
    const stack = new CommandStack()
    const a = { label: 'a', undo: async () => {}, redo: async () => {} }
    const b = { label: 'b', undo: async () => {}, redo: async () => {} }
    stack.push(a)
    await stack.undo()
    expect(stack.canRedo()).toBe(true)
    stack.push(b)
    expect(stack.canRedo()).toBe(false)
  })

  it('subscribe 通知入栈 / 撤销 / 重做', async () => {
    const stack = new CommandStack()
    let notified = 0
    stack.subscribe(() => (notified += 1))
    stack.push({ label: 'x', undo: async () => {}, redo: async () => {} })
    await stack.undo()
    await stack.redo()
    expect(notified).toBe(3)
  })
})

describe('command-factory（mock 书签 API 集成）', () => {
  it('create → undo 删除 → redo 重建（新 id，引用随链更新）', async () => {
    resetBookmarkApiForTest()
    const api = getBookmarkApi()
    const created = (await api.create({
      parentId: 'bar',
      title: 'X',
      url: 'https://x.dev',
    })) as BookmarkNode
    const stack = new CommandStack()
    stack.push(buildCreateCommand(created, { parentId: 'bar' }))

    expect(await stack.undo()).toBe(true)
    expect(flatten(await api.getTree()).map((n) => n.id)).not.toContain(created.id)

    expect(await stack.redo()).toBe(true)
    expect(
      flatten(await api.getTree()).some((n) => n.title === 'X' && n.url === 'https://x.dev'),
    ).toBe(true)
  })

  it('move 命令 undo 移回原位', async () => {
    resetBookmarkApiForTest()
    const api = getBookmarkApi()
    await api.move('bm-github', { parentId: 'other' })
    const stack = new CommandStack()
    stack.push(
      buildMoveCommand(
        [{ id: 'bm-github', parentId: 'other', index: 0 }],
        [{ id: 'bm-github', parentId: 'bar', index: 0 }],
      ),
    )
    expect(await stack.undo()).toBe(true)
    expect(findInTree(await api.getTree(), 'bm-github')?.parentId).toBe('bar')
  })

  it('update 命令 undo 写回原值', async () => {
    resetBookmarkApiForTest()
    const api = getBookmarkApi()
    const stack = new CommandStack()
    stack.push(buildUpdateCommand('bm-github', { title: 'GitHub' }, { title: 'GH' }))
    await api.update('bm-github', { title: 'GH' })
    expect(await stack.undo()).toBe(true)
    expect(findInTree(await api.getTree(), 'bm-github')?.title).toBe('GitHub')
  })
})

function flatten(nodes: BookmarkNode[]): BookmarkNode[] {
  const out: BookmarkNode[] = []
  const walk = (list: BookmarkNode[]) => {
    for (const node of list) {
      out.push(node)
      if (node.children) walk(node.children)
    }
  }
  walk(nodes)
  return out
}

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
