# @unfold/canvas-core

无限画布的纯领域函数。请求和响应形状在 `@unfold/dto`，说明见 `docs/tech/2026-11-24-canvas-contracts.md`。

公开入口是包根。常用函数：

- `applyBoardCommand`、`applyDomainOperation`：执行命令并给出逆操作、资源修订、patch。画布命令同时给出 snapshot。
- `layoutMindmap`、`validateBoard`、`projectBoardRelations`、`inspectContentMaterials`、`contentUsageOf`
- `deriveRichPlain`：正文纯文本只从这里派生。
- `validateBackup`、`remapBackup`、`adaptPrototypeV2`：只处理 JSON。文件读写留在服务端。
- `canUndo`、`pushHistory`、`commandRequestFingerprint`、`httpStatusFor`、`paginate`
- `contentSearchText`、`includesQuery`：搜索文本只含可读的值，含模板属性，不含字段名。
- `openTombstone`、`matchTombstone`、`closeTombstone`、`createIdConflict`：删除凭据。核心账号里没有已删行。

不依赖 React、React Flow、DOM 或数据库。
