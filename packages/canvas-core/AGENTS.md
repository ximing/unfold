# 画布领域核心 (`packages/canvas-core`)

## 这个目录负责什么

- `@unfold/canvas-core` 提供不依赖界面的画布领域函数：坐标、脑图布局、材料图、关系投影、命令与逆操作、备份 JSON 转换。
- 契约以 `@unfold/dto` 为准。这里不定义第二套请求形状。
- 正文 `plain` 只在 `deriveRichPlain` 派生。服务端和前端都调用这一份。

## 放置约束

- **放什么**：纯 TypeScript、Vitest 单测、本目录说明。
- **不放什么**：React、React Flow、DOM、Fastify、数据库、文件系统和网络。导入原型文档时只接收已经读入的 JSON。
- 包内相对导入带 `.js`。类型用 `import type`。

## 开发偏好

- 输入账号不被原地修改。失败结果丢弃拷贝。
- 撤销记录命令、逆操作和资源修订，不保存整份账号快照。
- 核心账号只有活动行。tombstone 由服务端保存。新建前服务端用 `createIdConflict` 同时检查活动行和 tombstone。`revert_created_content` 的逆操作是 `restore_deleted_content`，沿用原来的内容 id。
- `create_content` 和 `create_board` 的 inverse 分别是修订为 1 的 `delete_content`、`delete_board`。`patch_board` 的 inverse 改回原来的标题或外观，`expectedRevision` 是执行后的修订。
- 脑图布局沿用原型的单根向右算法。树状连线不是知识关系。
- 删除内容时，脑图根展示解散区域并保留其他成员的全局坐标；非根展示把子项交给原父级。不删除子项内容。
- 删除画布不删除内容或知识关系。其他画布上指向它的引用先按同样规则拆出脑图，再移除。逆操作带回画布、展示、引用，以及被拆动的展示，并检查这些画布的修订。

## 指令文件双向同步

- 同目录的 `AGENTS.md` 与 `CLAUDE.md` 是同一份项目规则，内容必须保持完全一致。
- 后续 Agent 修改任意一方时，必须在同一次变更中同步更新另一方。
- 完成前逐对检查内容一致。
