/**
 * 阶段二落地三种存储的其余两种：view-state 与 settings（能力 D）。
 *
 *  - view-state:v1：expandedNodeIds / zoom / viewport / selectedNodeId。
 *    加载时恢复展开/视口/选中；变更时防抖写入（缩放/平移节流 ~500ms）。
 *  - settings:v1：theme / locale / showFavicon / confirmDeleteBookmark。
 *    Toolbar 主题语言切换即存即生效；chrome.storage.onChanged 跨标签页同步。
 *
 * mock 模式降级为 localStorage（键带 mock- 前缀，与 mock 书签同模式）。
 * 多标签页 LWW 窗口尽量小：先读最新（内存）+ 合并 + 写回（防抖）。
 */

import { DocumentStore, defaultStorageLike, mockStorageLike } from './document-store'
import type { StorageLike } from './document-store'
import type { AppSettings, ViewState } from '../../types/bookmarks'
import { DEFAULT_SETTINGS, DEFAULT_VIEW_STATE } from '../../types/bookmarks'

export const VIEW_STATE_STORAGE_KEY = 'linknest:view-state:v1'
export const SETTINGS_STORAGE_KEY = 'linknest:settings:v1'

const SCHEMA_VERSION = 1

export interface ViewStateDocument extends ViewState {
  version: number
}

export interface SettingsDocument {
  version: number
  settings: AppSettings
}

export class ViewStateStore {
  private readonly document: DocumentStore<ViewStateDocument>

  constructor(storage?: StorageLike, debounceMs?: number) {
    this.document = new DocumentStore<ViewStateDocument>({
      key: VIEW_STATE_STORAGE_KEY,
      version: SCHEMA_VERSION,
      defaultDoc: () => ({ version: SCHEMA_VERSION, ...cloneViewState(DEFAULT_VIEW_STATE) }),
      storage,
      debounceMs,
    })
  }

  init(): Promise<void> {
    return this.document.init()
  }

  get(): ViewState {
    const { version: _version, ...state } = this.document.get()
    return cloneViewState(state)
  }

  /** 部分更新（合并语义）。 */
  update(patch: Partial<ViewState>): void {
    this.document.update((doc) => ({ ...doc, ...patch, version: SCHEMA_VERSION }))
  }

  /** 被删 id 过滤（幽灵 id 清理：expandedNodeIds / selectedNodeId）。 */
  filterDeleted(removedIds: Set<string>): void {
    this.document.update((doc) => {
      const selected =
        doc.selectedNodeId && removedIds.has(doc.selectedNodeId) ? undefined : doc.selectedNodeId
      return {
        ...doc,
        version: SCHEMA_VERSION,
        expandedNodeIds: doc.expandedNodeIds.filter((id) => !removedIds.has(id)),
        selectedNodeId: selected,
      }
    })
  }

  flush(): Promise<void> {
    return this.document.flush()
  }

  subscribe(listener: (state: ViewState) => void): () => void {
    return this.document.subscribe((doc) => {
      const { version: _version, ...state } = doc
      listener(cloneViewState(state))
    })
  }

  set onPersistError(handler: ((error: unknown) => void) | undefined) {
    this.document.onPersistError = handler
  }
}

export class SettingsStore {
  private readonly document: DocumentStore<SettingsDocument>

  constructor(storage?: StorageLike, debounceMs?: number) {
    this.document = new DocumentStore<SettingsDocument>({
      key: SETTINGS_STORAGE_KEY,
      version: SCHEMA_VERSION,
      defaultDoc: () => ({
        version: SCHEMA_VERSION,
        settings: { ...DEFAULT_SETTINGS, panelState: { ...DEFAULT_SETTINGS.panelState } },
      }),
      storage,
      debounceMs,
    })
  }

  init(): Promise<void> {
    return this.document.init()
  }

  get(): AppSettings {
    // 旧文档缺新字段（defaultExpandDepth 等）时回落默认值（非破坏性兜底）。
    const raw = this.document.get().settings
    return {
      ...cloneSettings(raw),
      ...{ panelState: { ...DEFAULT_SETTINGS.panelState, ...raw.panelState } },
      defaultExpandDepth: raw.defaultExpandDepth ?? DEFAULT_SETTINGS.defaultExpandDepth,
      confirmDeleteBookmark: raw.confirmDeleteBookmark ?? DEFAULT_SETTINGS.confirmDeleteBookmark,
    }
  }

  /** 部分更新（合并语义）。 */
  update(patch: Partial<AppSettings>): void {
    this.document.update((doc) => ({
      version: SCHEMA_VERSION,
      settings: { ...doc.settings, ...patch },
    }))
  }

  flush(): Promise<void> {
    return this.document.flush()
  }

  subscribe(listener: (settings: AppSettings) => void): () => void {
    return this.document.subscribe((doc) => listener(cloneSettings(doc.settings)))
  }

  set onPersistError(handler: ((error: unknown) => void) | undefined) {
    this.document.onPersistError = handler
  }
}

function cloneViewState(state: ViewState): ViewState {
  return { ...state, expandedNodeIds: [...state.expandedNodeIds], viewport: { ...state.viewport } }
}

function cloneSettings(settings: AppSettings): AppSettings {
  return { ...settings, panelState: { ...settings.panelState } }
}

// ---------------------------------------------------------------------
// 应用级单例（编辑器页面初始化时配置；测试经工厂函数注入 fake storage）
// ---------------------------------------------------------------------

let viewStateSingleton: ViewStateStore | undefined
let settingsSingleton: SettingsStore | undefined

/** 编辑器页面初始化入口：按环境选择 chrome.storage.local 或 mock localStorage。 */
export function initAppStores(isExtension: boolean): {
  viewState: ViewStateStore
  settings: SettingsStore
} {
  const storage = isExtension ? defaultStorageLike() : mockStorageLike()
  viewStateSingleton = new ViewStateStore(storage)
  settingsSingleton = new SettingsStore(storage)
  return { viewState: viewStateSingleton, settings: settingsSingleton }
}

export function getViewStateStore(): ViewStateStore {
  viewStateSingleton ??= new ViewStateStore()
  return viewStateSingleton
}

export function getSettingsStore(): SettingsStore {
  settingsSingleton ??= new SettingsStore()
  return settingsSingleton
}

/** 仅测试用：重置单例。 */
export function resetAppStoresForTest(): void {
  viewStateSingleton = undefined
  settingsSingleton = undefined
}
