import { describe, expect, it } from 'vitest'
import type { NodeObj, Operation } from 'mind-elixir'
import type { BookmarkNode, BookmarkMetadata } from '../types/bookmarks'
import {
  VIRTUAL_ROOT_ID,
  bookmarksToMindElixirData,
  canNodeContainChildren,
  canRenameNode,
  countBookmarksInNodeObj,
  mindElixirToBookmarks,
  operationToBookmarkChange,
  renderLinknestNodeHtml,
  type LinknestNodeMeta,
} from './mind-elixir-adapter'

function sampleTree(): BookmarkNode[] {
  return [
    {
      id: 'bar',
      title: '书签栏',
      children: [
        { id: 'bm-1', title: 'GitHub', url: 'https://github.com' },
        {
          id: 'dev',
          title: '开发',
          children: [
            {
              id: 'frontend',
              title: '前端',
              children: [{ id: 'bm-2', title: 'React', url: 'https://react.dev' }],
            },
          ],
        },
      ],
    },
    { id: 'other', title: '其他书签', children: [] },
    { id: 'bm-top', title: '顶层书签', url: 'https://example.com' },
  ]
}

describe('bookmarksToMindElixirData（多根节点适配）', () => {
  it('使用虚拟 root 承载多个独立根目录', () => {
    const data = bookmarksToMindElixirData(sampleTree())
    expect(data.nodeData.id).toBe(VIRTUAL_ROOT_ID)
    expect(data.nodeData.children).toHaveLength(3)
    expect(data.nodeData.children?.map((c) => c.id)).toEqual(['bar', 'other', 'bm-top'])
  })

  it('虚拟根节点以 "/" 呈现（topic、模板与元信息）', () => {
    const data = bookmarksToMindElixirData(sampleTree())
    expect(data.nodeData.topic).toBe('/')
    expect(data.nodeData.metadata?.kind).toBe('virtual-root')
    expect(data.nodeData.dangerouslySetInnerHTML).toContain('ln-node-root')
    expect(data.nodeData.dangerouslySetInnerHTML).toContain('/')
    expect(data.nodeData.expanded).toBe(true)
    // 只展示 "/"，不渲染图标与角标。
    expect(data.nodeData.dangerouslySetInnerHTML).not.toContain('ln-node-badge')
    expect(data.nodeData.dangerouslySetInnerHTML).not.toContain('ln-node-icon-root')
  })

  it('节点 id 直接使用浏览器书签 ID，不自行生成', () => {
    const data = bookmarksToMindElixirData(sampleTree())
    const all = collectNodes(data.nodeData)
    const ids = all.map((n) => n.id)
    expect(ids).toContain('bar')
    expect(ids).toContain('dev')
    expect(ids).toContain('frontend')
    expect(ids).toContain('bm-1')
    expect(ids).toContain('bm-2')
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('保持原有文件夹层级与同级排序', () => {
    const data = bookmarksToMindElixirData(sampleTree())
    const bar = data.nodeData.children?.[0]
    expect(bar?.id).toBe('bar')
    expect(bar?.children?.map((c) => c.id)).toEqual(['bm-1', 'dev'])
    const dev = bar?.children?.[1]
    expect(dev?.children?.map((c) => c.id)).toEqual(['frontend'])
  })

  it('正确区分文件夹与书签，书签是叶子节点', () => {
    const data = bookmarksToMindElixirData(sampleTree())
    const bar = data.nodeData.children?.[0]
    expect(bar?.metadata?.kind).toBe('folder')
    expect(bar?.children?.[0].metadata?.kind).toBe('bookmark')
    expect(bar?.children?.[0].children).toBeUndefined()
    expect(bar?.children?.[0].metadata?.url).toBe('https://github.com')
  })

  it('文件夹与书签都渲染自定义 HTML 模板', () => {
    const data = bookmarksToMindElixirData(sampleTree())
    const bar = data.nodeData.children?.[0]
    expect(bar?.dangerouslySetInnerHTML).toContain('ln-node-folder')
    expect(bar?.children?.[0].dangerouslySetInnerHTML).toContain('ln-node-bookmark')
  })

  it('书签节点注入 favicon 解析结果（src 与候选链数据属性）', () => {
    const resolveFavicon = (url: string) => ({
      src: `chrome://favicon/size/32@2x/${url}`,
      host: 'github.com',
      candidates: [`chrome://favicon/size/32@2x/${url}`, `https://s2/${encodeURIComponent(url)}`],
    })
    const data = bookmarksToMindElixirData(sampleTree(), { resolveFavicon })
    const github = data.nodeData.children?.[0]?.children?.[0]
    expect(github?.metadata?.kind).toBe('bookmark')
    expect(github?.dangerouslySetInnerHTML).toContain('ln-favicon')
    expect(github?.dangerouslySetInnerHTML).toContain('data-favicon-host="github.com"')
    expect(github?.dangerouslySetInnerHTML).toContain('data-favicon-step="0"')
    expect(github?.dangerouslySetInnerHTML).toContain('data-favicon-candidates="[')
    expect(github?.dangerouslySetInnerHTML).toContain('chrome://favicon/size/32@2x/https://github.com')
  })

  it('无 favicon 解析器时书签节点使用默认图标', () => {
    const data = bookmarksToMindElixirData(sampleTree())
    const github = data.nodeData.children?.[0]?.children?.[0]
    expect(github?.dangerouslySetInnerHTML).toContain('data:image/svg+xml')
    expect(github?.dangerouslySetInnerHTML).not.toContain('data-favicon-host')
  })

  it('默认展开深度内展开、更深层折叠（视图状态）', () => {
    // 默认深度 2：roots(0) 与 开发(1) 展开，前端(2) 折叠。
    const data = bookmarksToMindElixirData(sampleTree())
    const bar = data.nodeData.children?.[0]
    const dev = bar?.children?.[1]
    const frontend = dev?.children?.[0]
    expect(bar?.expanded).toBe(true)
    expect(dev?.expanded).toBe(true)
    expect(frontend?.expanded).toBe(false)
  })

  it('expandedOverride 优先于默认展开深度', () => {
    const data = bookmarksToMindElixirData(sampleTree(), {
      expandedOverride: { frontend: true, dev: false },
    })
    const bar = data.nodeData.children?.[0]
    const dev = bar?.children?.[1]
    const frontend = dev?.children?.[0]
    expect(dev?.expanded).toBe(false)
    expect(frontend?.expanded).toBe(true)
  })

  it('空文件夹保留 children 空数组', () => {
    const data = bookmarksToMindElixirData(sampleTree())
    const other = data.nodeData.children?.[1]
    expect(other?.metadata?.kind).toBe('folder')
    expect(other?.children).toEqual([])
  })

  it('自定义颜色写入节点 style', () => {
    const metadataById: Record<string, BookmarkMetadata> = {
      dev: { bookmarkId: 'dev', appearance: { color: '#ff0000' } },
    }
    const data = bookmarksToMindElixirData(sampleTree(), { metadataById })
    const dev = data.nodeData.children?.[0]?.children?.[1]
    expect(dev?.style?.background).toBe('#ff0000')
  })
})

describe('bookmarksToMindElixirData（单根节点模式）', () => {
  it('仅一个根目录时不创建 "/" 虚拟根，直接用该根作为画布根节点', () => {
    const tree: BookmarkNode[] = [sampleTree()[0]]
    const data = bookmarksToMindElixirData(tree)
    expect(data.nodeData.id).toBe('bar')
    expect(data.nodeData.metadata?.kind).toBe('folder')
    expect(data.nodeData.topic).toBe('书签栏')
    expect(data.nodeData.dangerouslySetInnerHTML).toContain('ln-node-folder')
    expect(data.nodeData.dangerouslySetInnerHTML).not.toContain('ln-node-root')
    // 根节点自身默认展开。
    expect(data.nodeData.expanded).toBe(true)
  })

  it('单根模式下的层级结构保持一致', () => {
    const tree: BookmarkNode[] = [sampleTree()[0]]
    const data = bookmarksToMindElixirData(tree)
    expect(data.nodeData.children?.map((c) => c.id)).toEqual(['bm-1', 'dev'])
    expect(data.nodeData.children?.[1]?.children?.[0]?.id).toBe('frontend')
  })

  it('唯一的根也可以是顶层书签（防御：叶子根节点）', () => {
    const tree: BookmarkNode[] = [{ id: 'bm-top', title: '顶层书签', url: 'https://example.com' }]
    const data = bookmarksToMindElixirData(tree)
    expect(data.nodeData.id).toBe('bm-top')
    expect(data.nodeData.metadata?.kind).toBe('bookmark')
    expect(data.nodeData.children).toBeUndefined()
  })

  it('根目录没有名字时按 "/" 虚拟根样式展示（仍是可重命名的真实文件夹）', () => {
    const tree: BookmarkNode[] = [
      {
        id: 'bar',
        title: '',
        children: [
          { id: 'bm-1', title: 'GitHub', url: 'https://github.com' },
          { id: 'dev', title: '开发', children: [{ id: 'bm-2', title: 'React', url: 'https://react.dev' }] },
        ],
      },
    ]
    const data = bookmarksToMindElixirData(tree)
    // 展示走 "/" 根样式模板（只显示 "/"，无图标与角标）。
    expect(data.nodeData.dangerouslySetInnerHTML).toContain('ln-node-root')
    expect(data.nodeData.dangerouslySetInnerHTML).toContain('/')
    expect(data.nodeData.dangerouslySetInnerHTML).not.toContain('ln-node-badge')
    expect(data.nodeData.dangerouslySetInnerHTML).not.toContain('ln-node-icon-root')
    // 数据层仍是真实文件夹：kind、canvasRoot 标记、topic 保持原值（空）。
    expect(data.nodeData.metadata?.kind).toBe('folder')
    expect(data.nodeData.metadata?.canvasRoot).toBe(true)
    expect(data.nodeData.topic).toBe('')
  })

  it('只有空白字符的根标题同样按 "/" 样式展示', () => {
    const tree: BookmarkNode[] = [{ id: 'bar', title: '   ', children: [] }]
    const data = bookmarksToMindElixirData(tree)
    expect(data.nodeData.dangerouslySetInnerHTML).toContain('ln-node-root')
    expect(data.nodeData.topic).toBe('   ')
  })

  it('根目录有名字时不使用 "/" 样式（canvasRoot 标记仍存在）', () => {
    const tree: BookmarkNode[] = [{ id: 'bar', title: '书签栏', children: [] }]
    const data = bookmarksToMindElixirData(tree)
    expect(data.nodeData.dangerouslySetInnerHTML).toContain('ln-node-folder')
    expect(data.nodeData.dangerouslySetInnerHTML).not.toContain('ln-node-root')
    expect(data.nodeData.metadata?.canvasRoot).toBe(true)
  })

  it('空根列表仍使用虚拟根承载（空树画布）', () => {
    const data = bookmarksToMindElixirData([])
    expect(data.nodeData.id).toBe(VIRTUAL_ROOT_ID)
    expect(data.nodeData.children).toEqual([])
  })
})

describe('mindElixirToBookmarks（往返转换）', () => {
  it('书签树 → Mind Elixir 数据 → 书签树保持一致', () => {
    const tree = sampleTree()
    const data = bookmarksToMindElixirData(tree)
    const back = mindElixirToBookmarks(data)
    expect(back).toHaveLength(3)
    expect(back.map((r) => r.id)).toEqual(['bar', 'other', 'bm-top'])
    expect(back[0].title).toBe('书签栏')
    expect(back[0].children?.[0]).toMatchObject({ id: 'bm-1', title: 'GitHub', url: 'https://github.com' })
    expect(back[2]).toMatchObject({ id: 'bm-top', title: '顶层书签', url: 'https://example.com' })
  })

  it('单根模式往返：画布根节点即唯一的浏览器根目录', () => {
    const tree: BookmarkNode[] = [sampleTree()[0]]
    const data = bookmarksToMindElixirData(tree)
    const back = mindElixirToBookmarks(data)
    expect(back).toHaveLength(1)
    expect(back[0]).toMatchObject({ id: 'bar', title: '书签栏' })
    expect(back[0].children?.map((c) => c.id)).toEqual(['bm-1', 'dev'])
    expect(back[0].children?.[0]).toMatchObject({
      id: 'bm-1',
      title: 'GitHub',
      url: 'https://github.com',
    })
  })

  it('空标题根目录往返："/" 仅为展示样式，不写入真实标题', () => {
    const tree: BookmarkNode[] = [{ id: 'bar', title: '', children: [] }]
    const data = bookmarksToMindElixirData(tree)
    const back = mindElixirToBookmarks(data)
    expect(back).toHaveLength(1)
    expect(back[0]).toMatchObject({ id: 'bar', title: '' })
  })
})

describe('operationToBookmarkChange（拖动 → 浏览器书签移动）', () => {
  // 模拟 Mind Elixir 运行时：parent 引用由 ME 布局阶段维护（addParents）。
  const mkNode = (id: string, children?: NodeObj<LinknestNodeMeta>[]): NodeObj<LinknestNodeMeta> => {
    const node: NodeObj<LinknestNodeMeta> = {
      id,
      topic: id,
      metadata: { kind: 'folder', bookmarkId: id },
      children,
    }
    for (const child of children ?? []) {
      child.parent = node
    }
    return node
  }

  it('moveNodesIn：计算目标父节点与末尾 index', () => {
    const b = mkNode('b', [mkNode('c'), mkNode('d')])
    const op: Operation = {
      name: 'moveNodesIn',
      target: [b.children![0]],
      destination: b,
    }
    expect(operationToBookmarkChange(op)).toEqual({ ids: ['c'], parentId: 'b', index: 0 })
  })

  it('moveNodesBefore：与落点同级，index 为落点位置', () => {
    const root = mkNode(VIRTUAL_ROOT_ID, [mkNode('a'), mkNode('c'), mkNode('b')])
    const op: Operation = {
      name: 'moveNodesBefore',
      target: [root.children![1]],
      destination: root.children![2],
    }
    expect(operationToBookmarkChange(op)).toEqual({ ids: ['c'], parentId: null, index: 1 })
  })

  it('moveNodesAfter：与落点同级，index 为落点后一位', () => {
    const root = mkNode(VIRTUAL_ROOT_ID, [mkNode('a'), mkNode('b'), mkNode('c')])
    const op: Operation = {
      name: 'moveNodesAfter',
      target: [root.children![2]],
      destination: root.children![1],
    }
    expect(operationToBookmarkChange(op)).toEqual({ ids: ['c'], parentId: null, index: 2 })
  })

  it('目标父节点为虚拟 root 时 parentId 为 null（顶层移动）', () => {
    const root = mkNode(VIRTUAL_ROOT_ID, [mkNode('a')])
    const op: Operation = {
      name: 'moveNodesIn',
      target: [root.children![0]],
      destination: root,
    }
    const change = operationToBookmarkChange(op)
    expect(change?.parentId).toBeNull()
    expect(change?.ids).toEqual(['a'])
  })

  it('展开/收起与增删改操作不产生书签移动', () => {
    const root = mkNode(VIRTUAL_ROOT_ID, [mkNode('a')])
    expect(operationToBookmarkChange({ name: 'expandNode', target: root.children![0] })).toBeNull()
    expect(operationToBookmarkChange({ name: 'collapseNode', target: root.children![0] })).toBeNull()
    expect(operationToBookmarkChange({ name: 'addChild', target: root.children![0] })).toBeNull()
    expect(operationToBookmarkChange({ name: 'removeNodes', target: root.children! })).toBeNull()
  })

  it('被移动节点不是书签节点时返回 null（防御）', () => {
    const root = mkNode(VIRTUAL_ROOT_ID, [mkNode('a')])
    const op: Operation = {
      name: 'moveNodesIn',
      target: [{ id: VIRTUAL_ROOT_ID, topic: '', metadata: { kind: 'virtual-root' } }],
      destination: root.children![0],
    }
    expect(operationToBookmarkChange(op)).toBeNull()
  })

  it('批量移动：ids 按目标父中的最终顺序输出（不依赖选中顺序）', () => {
    // ME 数据层移动后：p.children 最终顺序 [x, b, a, y]。
    const a = mkNode('a')
    const y = mkNode('y')
    const p = mkNode('p', [mkNode('x'), mkNode('b'), a, y])
    mkNode(VIRTUAL_ROOT_ID, [p])
    const op: Operation = {
      name: 'moveNodesIn',
      target: [y, a], // 选中顺序（乱序）
      destination: p,
    }
    expect(operationToBookmarkChange(op)).toEqual({ ids: ['a', 'y'], parentId: 'p', index: 2 })
  })

  it('单根模式：移入画布根节点 → parentId 为该根的真实书签 ID', () => {
    // 单根模式下没有虚拟根，画布根节点就是浏览器根目录（如“书签栏”）。
    const root = mkNode('bar', [mkNode('a')])
    const op: Operation = {
      name: 'moveNodesIn',
      target: [root.children![0]],
      destination: root,
    }
    expect(operationToBookmarkChange(op)).toEqual({ ids: ['a'], parentId: 'bar', index: 0 })
  })

  it('单根模式：根节点的直接子节点同级移动 → parentId 为该根的真实书签 ID', () => {
    const root = mkNode('bar', [mkNode('a'), mkNode('c'), mkNode('b')])
    const op: Operation = {
      name: 'moveNodesBefore',
      target: [root.children![1]],
      destination: root.children![2],
    }
    expect(operationToBookmarkChange(op)).toEqual({ ids: ['c'], parentId: 'bar', index: 1 })
  })
})

describe('canRenameNode（"/" 根节点不可重命名）', () => {
  it('虚拟根与空标题画布根不可编辑，其余节点可编辑', () => {
    expect(canRenameNode(undefined)).toBe(false)
    expect(
      canRenameNode({ id: VIRTUAL_ROOT_ID, topic: '/', metadata: { kind: 'virtual-root' } }),
    ).toBe(false)
    expect(
      canRenameNode({ id: 'bar', topic: '', metadata: { kind: 'folder', canvasRoot: true } }),
    ).toBe(false)
    expect(
      canRenameNode({ id: 'bar', topic: '   ', metadata: { kind: 'folder', canvasRoot: true } }),
    ).toBe(false)
    // 有名字的画布根与普通文件夹/书签可编辑。
    expect(
      canRenameNode({ id: 'bar', topic: '书签栏', metadata: { kind: 'folder', canvasRoot: true } }),
    ).toBe(true)
    expect(canRenameNode({ id: 'dev', topic: '开发', metadata: { kind: 'folder' } })).toBe(true)
    expect(
      canRenameNode({ id: 'bm-1', topic: 'GitHub', metadata: { kind: 'bookmark' } }),
    ).toBe(true)
  })
})

describe('canNodeContainChildren（书签是叶子节点的落点判定）', () => {
  it('文件夹与虚拟根节点允许包含子节点', () => {
    expect(canNodeContainChildren('folder')).toBe(true)
    expect(canNodeContainChildren('virtual-root')).toBe(true)
  })

  it('书签（及未知类型）不允许包含子节点', () => {
    expect(canNodeContainChildren('bookmark')).toBe(false)
    expect(canNodeContainChildren(undefined)).toBe(false)
  })
})

describe('renderLinknestNodeHtml（重命名局部重建的统一模板入口）', () => {
  it('文件夹模板包含新标题与角标', () => {
    const html = renderLinknestNodeHtml({
      kind: 'folder',
      title: '新文件夹名',
      childBookmarkCount: 7,
    })
    expect(html).toContain('ln-node-folder')
    expect(html).toContain('新文件夹名')
    expect(html).toContain('7')
  })

  it('书签模板包含新标题、URL 展示与 favicon 链', () => {
    const html = renderLinknestNodeHtml({
      kind: 'bookmark',
      title: '新书签名',
      url: 'https://example.com/a',
      favicon: {
        src: 'data:image/png;base64,AAA',
        host: 'example.com',
        candidates: ['data:image/png;base64,AAA', 'https://s2/x'],
      },
    })
    expect(html).toContain('ln-node-bookmark')
    expect(html).toContain('新书签名')
    expect(html).toContain('example.com')
    expect(html).toContain('data-favicon-host="example.com"')
  })

  it('根节点模板固定 "/" 标题', () => {
    const html = renderLinknestNodeHtml({ kind: 'virtual-root', title: '/' })
    expect(html).toContain('ln-node-root')
    expect(html).toContain('/')
    expect(html).not.toContain('ln-node-icon-root')
  })

  it('emptyRootStyle：空标题画布根目录按 "/" 根样式渲染', () => {
    const html = renderLinknestNodeHtml({
      kind: 'folder',
      title: '',
      childBookmarkCount: 5,
      emptyRootStyle: true,
    })
    expect(html).toContain('ln-node-root')
    expect(html).toContain('/')
    expect(html).not.toContain('5')
    expect(html).not.toContain('ln-node-folder')
  })

  it('emptyRootStyle 未启用时仍走普通文件夹模板', () => {
    const html = renderLinknestNodeHtml({
      kind: 'folder',
      title: '书签栏',
      childBookmarkCount: 5,
      emptyRootStyle: false,
    })
    expect(html).toContain('ln-node-folder')
    expect(html).toContain('书签栏')
    expect(html).not.toContain('ln-node-root')
  })
})

describe('countBookmarksInNodeObj（重命名后重建文件夹角标）', () => {
  it('统计 NodeObj 子树书签数', () => {
    const node: NodeObj<LinknestNodeMeta> = {
      id: 'f',
      topic: 'F',
      metadata: { kind: 'folder', bookmarkId: 'f' },
      children: [
        { id: 'a', topic: 'A', metadata: { kind: 'bookmark', bookmarkId: 'a' } },
        {
          id: 's',
          topic: 'S',
          metadata: { kind: 'folder', bookmarkId: 's' },
          children: [{ id: 'b', topic: 'B', metadata: { kind: 'bookmark', bookmarkId: 'b' } }],
        },
      ],
    }
    expect(countBookmarksInNodeObj(node)).toBe(2)
  })
})

function collectNodes(node: NodeObj<LinknestNodeMeta>): NodeObj<LinknestNodeMeta>[] {
  return [node, ...(node.children ?? []).flatMap(collectNodes)]
}

describe('operationToBookmarkChange（H2 多选拖拽祖先过滤）', () => {
  const roots: BookmarkNode[] = [
    {
      id: 'bar',
      title: '书签栏',
      parentId: undefined,
      index: 0,
      children: [
        {
          id: 'f',
          title: 'F',
          parentId: 'bar',
          index: 0,
          children: [{ id: 'a', title: 'A', url: 'https://a', parentId: 'f', index: 0 }],
        },
        { id: 'b', title: 'B', url: 'https://b', parentId: 'bar', index: 1 },
      ],
    },
  ]

  function meNode(id: string, kind: 'folder' | 'bookmark'): NodeObj<LinknestNodeMeta> {
    return { id, topic: id, metadata: { kind, bookmarkId: id } } as NodeObj<LinknestNodeMeta>
  }

  function moveOp(
    name: 'moveNodesIn' | 'moveNodesBefore' | 'moveNodesAfter',
    targets: NodeObj<LinknestNodeMeta>[],
    destination: NodeObj<LinknestNodeMeta>,
    destinationParentChildren: NodeObj<LinknestNodeMeta>[],
  ): Operation {
    const dest = { ...destination, children: destinationParentChildren }
    for (const child of destinationParentChildren) {
      ;(child as { parent?: unknown }).parent = dest
    }
    return { name, target: targets, destination: dest } as unknown as Operation
  }

  it('选中集含「父文件夹 + 其后代」→ 只移动最顶层选中项（父）', () => {
    const f = meNode('f', 'folder')
    const a = meNode('a', 'bookmark')
    const bar = meNode('bar', 'folder')
    const op = moveOp('moveNodesIn', [f, a], bar, [f, a])
    const change = operationToBookmarkChange(op, roots)
    expect(change).not.toBeNull()
    expect(change?.ids).toEqual(['f'])
    expect(change?.parentId).toBe('bar')
  })

  it('不提供 roots → 不过滤（保持原有行为）', () => {
    const f = meNode('f', 'folder')
    const a = meNode('a', 'bookmark')
    const bar = meNode('bar', 'folder')
    const op = moveOp('moveNodesIn', [f, a], bar, [f, a])
    const change = operationToBookmarkChange(op)
    expect(change?.ids).toEqual(['f', 'a'])
  })

  it('纯同级多选（无祖先关系）→ 全部保留并按目标父最终顺序输出', () => {
    const b = meNode('b', 'bookmark')
    const a = meNode('a', 'bookmark')
    const bar = meNode('bar', 'folder')
    const op = moveOp('moveNodesIn', [b, a], bar, [a, b])
    const change = operationToBookmarkChange(op, roots)
    expect(change?.ids).toEqual(['a', 'b'])
  })
})
