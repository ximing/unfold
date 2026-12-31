# 无限画布原型规则

- 本目录是独立的 Vite + React + TypeScript 原型。它不接正式后端，实验语义不写入正式应用。仍遵循根目录 TypeScript、ESM 与安全规则。
- 产品基准：`docs/prd/2026-11-24-canvas-prototype.md`；技术基准：`docs/tech/2026-11-24-canvas-prototype.md`。更改行为先同步对应原型文档，不把实验语义写入正式应用。
- 不连接后端、不读取账号和真实凭据。文档与图片只保存在原型专用 IndexedDB。维持可导入导出的版本化格式。
- React Flow 只处理画布基础交互。脑图父子层级与普通关系分开；分组归属使用 parentId，脑图父级使用 treeParentId。
- 业务操作集中在 domain 纯函数；撤销、写入串行化在 state；存储格式验证在 storage；组件只负责呈现与交互。
- 新功能保留键盘操作、失败反馈与撤销。加入新的内容形式时扩展组件与契约，不堆进单一大文件。
- 检查：`pnpm --filter @unfold/prototype test`、`pnpm --filter @unfold/prototype typecheck`、`pnpm --filter @unfold/prototype build`，修改文件遵循根 ESLint。测试同时读取 `.claude/rules/testing.md`。
- 同目录 AGENTS.md 与 CLAUDE.md 保持完全一致。
