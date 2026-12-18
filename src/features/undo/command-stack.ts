/**
 * 命令模式撤销/重做（能力 O）。
 *
 * 仅覆盖书签结构操作（create / remove / move / update），展开收起与元数据
 * 编辑不进栈（阶段三 I 已隔离 ME 撤销栈：allowUndo: false）。
 *
 * 语义：
 *  - 每条命令携带 undo / redo 成对闭包（内部维护「当前 id 引用」以支持
 *    ID 变化的 create/remove 链：撤销删除重建节点产生新 id，重做时引用更新）；
 *  - 新命令入栈清空 redo 栈（行业共识）；
 *  - 深度上限 50（FIFO 淘汰最旧）；
 *  - undo/redo 执行失败（目标已被外部改动）→ 栈顶保留 + 返回 false，
 *    调用方提示「无法撤销：项目已变更」。
 */

export interface Command {
  /** 状态栏 / toast 文案（已完成时态）。 */
  label: string
  undo: () => Promise<void>
  redo: () => Promise<void>
}

const MAX_DEPTH = 50

export class CommandStack {
  private undoStack: Command[] = []
  private redoStack: Command[] = []
  private listeners = new Set<() => void>()

  /** 入栈（清空 redo 栈；深度上限 FIFO 淘汰最旧）。 */
  push(command: Command): void {
    this.undoStack.push(command)
    if (this.undoStack.length > MAX_DEPTH) this.undoStack.shift()
    this.redoStack = []
    this.notify()
  }

  canUndo(): boolean {
    return this.undoStack.length > 0
  }

  canRedo(): boolean {
    return this.redoStack.length > 0
  }

  /** 撤销栈顶：成功返回 true；失败栈顶保留返回 false。 */
  async undo(): Promise<boolean> {
    const command = this.undoStack[this.undoStack.length - 1]
    if (!command) return false
    try {
      await command.undo()
    } catch (error) {
      console.warn('[linknest] undo failed:', error)
      return false
    }
    this.undoStack.pop()
    this.redoStack.push(command)
    this.notify()
    return true
  }

  /** 重做栈顶：失败返回 false（栈顶保留）。 */
  async redo(): Promise<boolean> {
    const command = this.redoStack[this.redoStack.length - 1]
    if (!command) return false
    try {
      await command.redo()
    } catch (error) {
      console.warn('[linknest] redo failed:', error)
      return false
    }
    this.redoStack.pop()
    this.undoStack.push(command)
    this.notify()
    return true
  }

  /** 清空（测试 / 极端重置）。 */
  clear(): void {
    this.undoStack = []
    this.redoStack = []
    this.notify()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener()
  }
}
