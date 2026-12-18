# 安全策略（Security Policy）

## 报告漏洞

如果你发现 Linknest 存在安全漏洞，请**不要**在公开 Issue 中披露。

推荐方式：

1. 使用 GitHub 的
   [Private Vulnerability Reporting](https://github.com/b1tzer/linknest/security/advisories/new)
   功能（Security → Report a vulnerability），信息仅维护者可见；
2. 或发送邮件至 bltzer@outlook.com，主题注明 `[Linknest Security]`。

请在报告中尽量包含：

- 受影响版本与环境（Chrome / Edge 版本、扩展版本）
- 复现步骤
- 影响评估
- 建议修复方案（可选）

我们会尽快确认并回复，在修复发布后与你协调公开披露的时间。

## 支持版本

| 版本 | 支持状态 |
|---|---|
| 最新发布版本 | 支持（安全修复优先） |
| 历史版本 | 不提供安全修复，请升级到最新版 |

## 数据与隐私说明

- Linknest 是纯本地浏览器扩展：书签数据只读写自浏览器自身的
  `chrome.bookmarks` 存储，**不上传任何数据到任何服务器**。
- 除书签网站 favicon 请求（`google.com/s2/favicons`、`gstatic.com/faviconV2`，
  见 `public/manifest.json` 的 `host_permissions`）外，扩展不发起任何外部网络请求。
- 应用配置与视图状态保存在 `chrome.storage.local`，卸载扩展即清除。

## 已知安全设计

- 扩展遵循最小权限原则：仅申请 `bookmarks`、`storage` 两项权限。
- 所有书签写操作（创建 / 更新 / 移动）均以浏览器 API 执行结果为唯一准绳，
  失败时自动回滚本地视图状态。
