# 画布服务端实现说明

本文描述 `apps/server` 里 `/api/canvas` 的落地方式。产品语义以 `docs/tech/2026-11-24-canvas-contracts.md` 为准。旧合集、点、边、卡片和旧搜索路由不再注册。对应表留在数据库里，迁移不得删除它们。

## 数据

迁移 `0020_canvas_workspace` 和 `0021_canvas_history_causality` 只新增表、列、约束和索引。不删除、不清空 `users` 或旧业务表。开发库名是 `unfold_dev`。

表：`canvas_contents`、`canvas_boards`、`canvas_relations`、`canvas_board_items`、`canvas_material_links`、`canvas_relation_views`、`canvas_assets`、`canvas_asset_refs`、`canvas_command_receipts`、`canvas_history`、`canvas_history_effects`、`canvas_resource_heads`、`canvas_tombstones`。

内容、画布、关系用 `deleted_at` 软删除，标识继续占用。展示、关系视图、材料链接物理删除。同一账号的引用用 `(id, user_id)` 复合外键。区域和树父级不设自引用外键，避免删除顺序和快照不一致。

## 写入

每个写请求先取该用户的事务级咨询锁，再按需 `FOR UPDATE` 锁定画布。材料成环和脑图结构都在这把锁里由 `@unfold/canvas-core` 判断。布局、加入和移出脑图不在服务端重算，只持久化 core 返回的 patch。

`plain` 使用 core 写入内容时生成的值。服务端不另算一遍。

命令回执存在 `canvas_command_receipts`，键是用户、画布、`mutationId`，保留 7 天。相同指纹返回已保存的 200，并标 `replayed`，不再发实时事件。指纹不同返回 409。过期回执删掉后按新命令执行。

删除内容会在同一事务里清理关系、展示和材料，并推进受影响画布的修订。删展示或删画布不删正文。恢复走历史里的 inverse，不接受客户端重放旧资源。

导入先校验，再重映射标识，然后写文件和数据库。事务失败时只删除这次写入、且数据库里还没有主人的文件。不读原型本地库。原型 v2 只从请求体显式导入。这一步不回收无人引用的资产文件。

撤销和重做不重放历史正文。`canvas_history` 保存 `seq`、`origin`、`applied_history_id`、`client_id`。`canvas_resource_heads` 保存每个资源当前的逻辑标识，以及物理修订或一次缺席。`canvas_history_effects` 保存该行每个资源的前后逻辑标识。业务命令总是分配新的后标识。apply 要求每个目标的当前逻辑标识等于该行的后标识，活动修订或是否存在等于 head，tombstone 仍然匹配。通过之后才在 inverse 的副本上替换比较字段。成功后逻辑标识回到前标识，物理修订只增加。新行的 `applied_history_id` 指向被应用的行，响应里的 id 是下一步。已经有子行的历史不能再 apply。上传不写历史，也不改 head。导入不写历史，但会给新建的内容、画布和关系写下 head。迁移前没有逻辑标识的旧行直接拒绝。检查、执行和插入都在同一把用户咨询锁里。`seq` 在锁内递增。详见 `docs/tech/2026-11-25-canvas-history.md`。

## 读取

快照、搜索和导出用同一条只读可重复读事务。事务读完内容、画布、展示、关系、视图、材料和资产。快照从第一条查询开始，读到一半时提交的创建、删除、关系或材料不会混进这一次结果。调用方看到的是完整旧状态，或下一次读取看到的完整新状态。

## 导出范围

导出先沿 `board_ref` 收齐选定画布，再只取这些画布上的展示。内容材料和关系材料按传递闭包继续纳入正文、关系和资产。关系要两端都已经在闭包里才纳入。不带走其他画布上的展示，也不因为材料正文在别处露过面就把它的展示带进来。

## 资产与通知

上传是 `file` 加上 JSON 字段 `meta`，`meta` 只有 `{id}`。文件放在 `ASSET_DIR/canvas/<uuid>`，和旧的点、卡片文件分开。读取要登录，并且只返回当前账号的资产。内置灵感图复制服务端自带的 SVG，不访问外网。

资产标识是全局主键。写入先拿用户锁，再按标识排序拿资产锁（盐 422）。文件用独占链接创建，不覆盖已有路径。锁冲突或主键冲突的一方不会删除胜出方的文件。

`/api/canvas` 不走旧的 `{ client }` 通知。成功提交后按 `canvas_changed` 发送资源 id、revision、clientId、mutationId。连接上的 client 与 clientId 相同时跳过发送方。账号之间不互通。资产事件的 revision 和 mutationId 都是 null。

## 搜索

列表和搜索在当前账号的活动行上用 core 的文本匹配，不把 JSON 丢给 `ILIKE`。未放置内容可以在全局搜索里找回。属性名不参与匹配。
