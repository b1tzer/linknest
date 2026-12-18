/**
 * 界面文案集中管理（zh-CN / en），为国际化做准备。
 * 新增文案必须同时补齐两种语言；测试会校验 key 完全对齐。
 */

const zhCN = {
  'app.name': 'Linknest',
  'app.tagline': '可视化书签管理器',

  // 工具栏
  'toolbar.searchPlaceholder': '搜索书签（阶段五提供）',
  'toolbar.zoomIn': '放大',
  'toolbar.zoomOut': '缩小',
  'toolbar.resetZoom': '重置缩放',
  'toolbar.fit': '适配画布',
  'toolbar.reload': '重新加载书签',
  'toolbar.theme.light': '切换为深色主题',
  'toolbar.theme.dark': '切换为浅色主题',
  'toolbar.locale': 'Switch to English',
  'toolbar.newBookmark': '新建书签',
  'toolbar.newFolder': '新建文件夹',

  // 侧栏
  'sidebar.title': '书签目录',
  'sidebar.roots': '根目录',
  'sidebar.empty': '没有找到书签',
  'sidebar.item.bookmark': '书签',
  'sidebar.item.folder': '文件夹',
  'sidebar.focus': '在画布中定位',

  // 属性面板
  'inspector.title': '属性',
  'inspector.empty': '选中一个节点以查看属性',
  'inspector.type.folder': '文件夹',
  'inspector.type.bookmark': '书签',
  'inspector.type.root': '根节点',
  'inspector.field.title': '名称',
  'inspector.field.url': '网址',
  'inspector.field.id': '浏览器书签 ID',
  'inspector.field.children': '子节点',
  'inspector.field.bookmarks': '书签数',
  'inspector.openUrl': '打开网址',
  'inspector.rootHint':
    '画布虚拟根节点（"/"），不代表浏览器书签；所有书签根目录都挂在它下面，不可编辑、不可删除。',
  'inspector.readonly': '阶段四将支持在此编辑名称、URL、颜色、图标、标签与备注。',

  // 拖拽约束
  'drop.bookmarkNoChildren': '书签不能包含子节点，只能拖入文件夹',

  // 创建对话框（能力 A）
  'create.bookmarkTitle': '新建书签',
  'create.folderTitle': '新建文件夹',
  'create.field.title': '名称',
  'create.field.url': '网址',
  'create.submit': '创建',
  'create.cancel': '取消',
  'create.error.titleEmpty': '名称不能为空',
  'create.error.urlEmpty': '书签需要网址',
  'create.error.urlInvalid': '网址无效',
  'create.error.urlProtocol': '不支持该协议（支持 http/https/ftp/file/chrome/edge/javascript/about）',
  'create.failedParentGone': '创建失败，目标位置已变化',
  'create.failedManaged': '该位置由您的组织管理，无法创建',
  'create.failed': '创建失败',
  'create.inlineDefault': '新建文件夹',

  // 右键菜单（能力 A / B；落点语义不写入文案，由菜单项区分）
  'menu.newBookmark': '新建书签',
  'menu.newFolder': '新建文件夹',
  'menu.newSubFolder': '新建子文件夹',
  'menu.newSiblingFolder': '新建同级文件夹',
  'menu.rename': '重命名',
  'menu.delete': '删除',

  // 删除确认（能力 B）
  'delete.confirmBookmark': '删除书签 “{name}”？',
  'delete.confirmFolder': '删除文件夹 “{name}”？将删除 {bookmarks} 个书签、{folders} 个文件夹',
  'delete.confirmRoot': '将删除整个 “{name}”，共 {bookmarks} 个书签、{folders} 个文件夹，不可恢复',
  'delete.confirmMulti': '将删除 {count} 项（含 {folders} 个文件夹）',
  'delete.neverAsk': '不再询问',
  'delete.submit': '删除',
  'delete.cancel': '取消',
  'delete.failedManaged': '由您的组织管理，无法删除',
  'delete.failed': '删除失败',
  'delete.nothingSelected': '没有可删除的选中项',

  // 状态栏 / 提示
  'status.loading': '正在读取浏览器书签…',
  'status.ready': '已就绪',
  'status.error': '加载书签失败',
  'status.mockHint': '演示数据模式（未检测到扩展环境，拖拽与视图操作仅作用于画布）',
  'status.roots': '根目录',
  'status.folders': '文件夹',
  'status.bookmarks': '书签',
  'status.lastOp': '最近操作',
  'status.noOp': '尚未操作',
  'status.op.expand': '展开',
  'status.op.collapse': '收起',
  'status.op.moveIn': '移入',
  'status.op.moveBefore': '移到之前',
  'status.op.moveAfter': '移到之后',
  'status.op.other': '操作',
  'status.op.rename': '重命名',
  'status.op.renameDetail.synced': '（已同步浏览器书签）',
  'status.op.renameDetail.mock': '（演示模式）',
  'status.op.moveDetail.pending': '（同步浏览器书签中…）',
  'status.op.moveDetail.failed': '（同步失败，画布已还原）',
  'status.dragHint':
    '提示：双击节点重命名 · 单击圆点收起/展开 · 右键拖动平移 · 左键拖动节点',
  'status.externalChange': '检测到浏览器书签变化，已重新加载',
  'status.deleted': '已删除 {count} 项',
  'status.created': '已创建 “{name}”',

  // 空态
  'empty.title': '画布为空',
  'empty.hint': '浏览器中还没有书签，或读取失败。',

  // 错误
  'error.title': '发生错误',
  'error.reload': '重试',
  'error.renameFailed': '重命名失败（浏览器操作未成功），已恢复原名',
  'error.moveFailed': '移动失败（浏览器操作未成功），画布已还原',
  'error.moveMixed': '包含同级重排与跨文件夹移动的混合选择暂不支持，请分开拖动',
  'error.movePartial': '移动未完全完成，画布已还原为浏览器当前状态',

  // 存储（能力 D）
  'storage.quota': '存储空间不足，部分设置可能不会保留',

  // 设置面板（阶段五实现，先占位文案）
  'settings.title': '设置',
} as const

const en: Record<MessageKey, string> = {
  'app.name': 'Linknest',
  'app.tagline': 'Visual Bookmark Manager',

  'toolbar.searchPlaceholder': 'Search bookmarks (Phase 5)',
  'toolbar.zoomIn': 'Zoom in',
  'toolbar.zoomOut': 'Zoom out',
  'toolbar.resetZoom': 'Reset zoom',
  'toolbar.fit': 'Fit canvas',
  'toolbar.reload': 'Reload bookmarks',
  'toolbar.theme.light': 'Switch to dark theme',
  'toolbar.theme.dark': 'Switch to light theme',
  'toolbar.locale': '切换为中文',
  'toolbar.newBookmark': 'New bookmark',
  'toolbar.newFolder': 'New folder',

  'sidebar.title': 'Bookmark Tree',
  'sidebar.roots': 'Roots',
  'sidebar.empty': 'No bookmarks found',
  'sidebar.item.bookmark': 'bookmark',
  'sidebar.item.folder': 'folder',
  'sidebar.focus': 'Locate on canvas',

  'inspector.title': 'Properties',
  'inspector.empty': 'Select a node to inspect',
  'inspector.type.folder': 'Folder',
  'inspector.type.bookmark': 'Bookmark',
  'inspector.type.root': 'Root node',
  'inspector.field.title': 'Title',
  'inspector.field.url': 'URL',
  'inspector.field.id': 'Browser bookmark ID',
  'inspector.field.children': 'Children',
  'inspector.field.bookmarks': 'Bookmarks',
  'inspector.openUrl': 'Open URL',
  'inspector.rootHint':
    'Canvas virtual root ("/") — it is not a browser bookmark. All bookmark roots hang under it. It cannot be edited or deleted.',
  'inspector.readonly':
    'Phase 4 will support editing title, URL, color, icon, tags and notes here.',

  'drop.bookmarkNoChildren': 'Bookmarks cannot contain children — drop into a folder instead',

  'create.bookmarkTitle': 'New bookmark',
  'create.folderTitle': 'New folder',
  'create.field.title': 'Title',
  'create.field.url': 'URL',
  'create.submit': 'Create',
  'create.cancel': 'Cancel',
  'create.error.titleEmpty': 'Title must not be empty',
  'create.error.urlEmpty': 'A bookmark needs a URL',
  'create.error.urlInvalid': 'Invalid URL',
  'create.error.urlProtocol': 'Unsupported protocol (http/https/ftp/file/chrome/edge/javascript/about)',
  'create.failedParentGone': 'Create failed — the target location has changed',
  'create.failedManaged': 'This location is managed by your organization and cannot be modified',
  'create.failed': 'Create failed',
  'create.inlineDefault': 'New folder',

  'menu.newBookmark': 'New bookmark',
  'menu.newFolder': 'New folder',
  'menu.newSubFolder': 'New subfolder',
  'menu.newSiblingFolder': 'New sibling folder',
  'menu.rename': 'Rename',
  'menu.delete': 'Delete',

  'delete.confirmBookmark': 'Delete bookmark "{name}"?',
  'delete.confirmFolder': 'Delete folder "{name}"? {bookmarks} bookmark(s) and {folders} folder(s) will be deleted',
  'delete.confirmRoot': 'This will delete the entire "{name}": {bookmarks} bookmark(s), {folders} folder(s). This cannot be undone',
  'delete.confirmMulti': 'Delete {count} item(s) (including {folders} folder(s))?',
  'delete.neverAsk': 'Don\'t ask again',
  'delete.submit': 'Delete',
  'delete.cancel': 'Cancel',
  'delete.failedManaged': 'Managed by your organization and cannot be deleted',
  'delete.failed': 'Delete failed',
  'delete.nothingSelected': 'Nothing selected to delete',

  'status.loading': 'Reading browser bookmarks…',
  'status.ready': 'Ready',
  'status.error': 'Failed to load bookmarks',
  'status.mockHint':
    'Demo data mode (no extension environment detected; drag & view actions affect the canvas only)',
  'status.roots': 'roots',
  'status.folders': 'folders',
  'status.bookmarks': 'bookmarks',
  'status.lastOp': 'Last action',
  'status.noOp': 'None yet',
  'status.op.expand': 'expanded',
  'status.op.collapse': 'collapsed',
  'status.op.moveIn': 'moved into',
  'status.op.moveBefore': 'moved before',
  'status.op.moveAfter': 'moved after',
  'status.op.other': 'action',
  'status.op.rename': 'renamed',
  'status.op.renameDetail.synced': '(synced to browser bookmarks)',
  'status.op.renameDetail.mock': '(demo mode)',
  'status.op.moveDetail.pending': '(syncing to browser bookmarks…)',
  'status.op.moveDetail.failed': '(sync failed, canvas restored)',
  'status.dragHint':
    'Tip: double-click a node to rename · click the dot to collapse/expand · right-drag to pan · left-drag to move',
  'status.externalChange': 'Browser bookmarks changed, reloaded',
  'status.deleted': 'Deleted {count} item(s)',
  'status.created': 'Created "{name}"',

  'empty.title': 'Canvas is empty',
  'empty.hint': 'No bookmarks in this browser, or reading failed.',

  'error.title': 'Something went wrong',
  'error.reload': 'Retry',
  'error.renameFailed': 'Rename failed (browser operation failed), original name restored',
  'error.moveFailed': 'Move failed (browser operation failed), canvas restored',
  'error.moveMixed': 'Mixed selection (reorder + cross-folder move) is not supported yet — please drag them separately',
  'error.movePartial': 'Move did not complete — canvas restored to the browser\'s current state',

  'storage.quota': 'Storage quota exceeded — some settings may not be saved',

  'settings.title': 'Settings',
}

export type Locale = 'zh-CN' | 'en'
export type MessageKey = keyof typeof zhCN

export const messages: Record<Locale, Record<MessageKey, string>> = {
  'zh-CN': zhCN,
  en,
}

export const DEFAULT_LOCALE: Locale = 'zh-CN'
