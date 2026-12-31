# 无限画布契约附录

状态：T1 冻结边界。请求和响应以 `packages/dto/src/canvas/` 为准，领域计算以 `packages/canvas-core` 为准。后续任务按本附录接线，不再另起形状。

产品范围仍是 `docs/prd/2026-11-24-canvas-rebuild.md`。本附录只补齐技术方案 API 表的契约，并写明撤销所需要的三条恢复接口。

## 1. 领域边界

账号级资源与画布级展示分开。

| 资源 | 归属 | 职责 |
| --- | --- | --- |
| Content | 账号 | 媒介、正文、摘要、模板属性、修订 |
| KnowledgeRelation | 账号 | 两份内容之间的知识关系，带标签和说明 |
| MaterialLink | 账号 | 内容或关系的直接材料，有顺序 |
| Board | 账号 | 画布标题、外观、修订 |
| BoardItem | 一块画布 | 坐标、尺寸、展示方式、分组和脑图层级 |
| BoardRelationView | 一块画布 | 一条知识关系在这块画布上的端点和显隐 |
| Asset | 账号 | 图片字节。展示被删掉时不删除资产 |

内容媒介是 `text | code | formula | image`。展示方式是 `compact | summary | full`。`board_ref` 只表示另一块画布，展示固定 `compact`，样式为空。区域布局是 `free | mindmap`。区域不能嵌套。脑图连线不是知识关系。

响应不带 `userId`。标识由客户端生成 UUID。同一账号的活动或已软删除行若占用该 id，返回 409 `这个标识已经用过了`。别人的 id、不存在的 id、已软删除后的读取，都返回 404 `没有找到`。

时间是 UTC `YYYY-MM-DDTHH:mm:ss.SSS Z`。修订从 1 起，只加不减。核心里的 `CanvasAccount` 只含活动行；软删除的 `deleted_at` 由服务端保存。

## 2. 错误、限额和请求头

错误体沿用 `{ error: { code, message } }`。画布错误码是 `unauthenticated`、`not_found`、`invalid_body`、`conflict`、`payload_too_large`。

| 核心结果 | HTTP |
| --- | --- |
| `not_found` | 401 只来自未登录；其余 `not_found` 是 404 |
| `conflict` | 409 |
| 文案 `图片不能超过 10 MB` 或 `备份不能超过 40 MB` | 413 `payload_too_large` |
| 其余，包括 `这篇文稿太大了` 和 `这张画布的关系太多了` | 400 `invalid_body` |

全部接口都要登录。写请求是 strict object，未知字段拒绝。可选请求头 `x-unfold-client` 去掉空白后为 1–80 字，写入实时事件；缺省则事件里的 `clientId` 为 null。

| 限制 | 值 |
| --- | --- |
| 标题 | 1–160 字。旧图谱标题仍是 1–80，两套互不影响 |
| 摘要、图片说明 | 0–500 字 |
| 关系标签 | 0–80 字。活动唯一是账号 + 起点 + 终点 + 标签 |
| 关系说明 | 0–2000 字 |
| 代码、公式 | 源码 20 万字，LaTeX 8000 字 |
| 正文 JSON | UTF-8 1 MiB |
| 单张图片、整份备份 | 10 MB、40 MB |
| 一块画布的展示、关系投影 | 2000、5000 |
| 直接材料、材料深度 | 200 条；最长边路径 100 |
| 历史 | 当前会话 40 步 |
| 列表、搜索 | 默认 50/20，最大 100/50 |
| 坐标 | 闭区间 ±1_000_000 |
| 展示尺寸 | 宽 80–100_000，高 40–200_000 |
| 命令回执 | 7 天 |

实时事件是 `canvasLiveEventSchema`：`canvas_changed`，资源为 `content | board | relation | asset`，删除时 `revision` 为 null。服务端提交成功后发送。核心不发事件。

## 3. 接口

前缀 `/api/canvas`。下表的 schema 名都能从 `@unfold/dto` 导入。

| 名称 | 方法与路径 | 请求 | 成功 | 响应 | 修订与重试 |
| --- | --- | --- | --- | --- | --- |
| listBoards | GET `/boards` | `listBoardsQuerySchema` | 200 | `boardListResponseSchema` | 只读 |
| createBoard | POST `/boards` | `createBoardBodySchema` | 201 | `boardMutationResponseSchema` | 新行修订为 1。响应含 history，tombstone 为 null。重复 id 409 |
| getBoard | GET `/boards/:id` | 无 | 200 | `boardResponseSchema` | 只读。没有 history |
| updateBoard | PATCH `/boards/:id` | `updateBoardBodySchema` | 200 | `boardMutationResponseSchema` | `expectedRevision` 匹配后 +1。响应含 history。无 mutationId |
| deleteBoard | DELETE `/boards/:id` | `deleteRevisionBodySchema` | 200 | `deletedBoardResponseSchema` | 响应含 `history` 与打开的 tombstone。见第 6 节。再删是 404 |
| restoreBoard | POST `/boards/:id/restore` | `restoreCredentialSchema` | 200 | `restoreBoardResponseSchema` | 凭据见第 6 节。路径 id 等于 tombstone 的 `resourceId` |
| getSnapshot | GET `/boards/:id/snapshot` | 无 | 200 | `boardSnapshotSchema` | 只读 |
| boardCommands | POST `/boards/:id/commands` | `boardCommandRequestSchema` | 200 | `boardCommandResultSchema` | 见第 4 节。响应含 `history` |
| exportBoard | GET `/boards/:id/export` | 无 | 200 | `canvasBackupSchema` | 见第 8 节 |
| listContents | GET `/contents` | `listContentsQuerySchema` | 200 | `contentListResponseSchema` | 只读 |
| createContent | POST `/contents` | `contentCreateSchema` | 201 | `contentResponseSchema` | 服务端补 `plain` 和修订 1。响应含 history，tombstone 为 null |
| getContent | GET `/contents/:id` | 无 | 200 | `contentDetailResponseSchema` | 只读。含直接材料。没有 history |
| updateContent | PATCH `/contents/:id` | `contentPatchBodySchema` | 200 | `contentResponseSchema` | 内容修订 +1。响应含 history。不改画布，不改展示 |
| deleteContent | DELETE `/contents/:id` | `deleteContentBodySchema` | 200 | `deletedContentResponseSchema` | 响应含 `history` 与打开的 tombstone。见第 6 节。再删是 404 |
| restoreContent | POST `/contents/:id/restore` | `restoreCredentialSchema` | 200 | `restoreContentResponseSchema` | 凭据见第 6 节。路径 id 等于 tombstone 的 `resourceId` |
| contentUsage | GET `/contents/:id/usage` | 无 | 200 | `contentUsageSchema` | 只读 |
| duplicateContent | POST `/contents/:id/duplicate` | `duplicateContentBodySchema` | 201 | `duplicateContentResponseSchema` | 复制正文和内容材料。新内容修订 1。响应含 history，tombstone 为 null |
| putContentMaterials | PUT `/contents/:id/materials` | `materialsPutBodySchema` | 200 | `contentMaterialsResponseSchema` | 内容修订 +1。响应含 history。检查无环、深度和顺序 |
| createRelation | POST `/relations` | `createRelationBodySchema` | 201 | `relationResponseSchema` | 可选 `board` 在同一事务写视图并推进该画布。响应含 history |
| getRelation | GET `/relations/:id` | 无 | 200 | `relationDetailResponseSchema` | 只读。含直接材料。没有 history |
| updateRelation | PATCH `/relations/:id` | `patchRelationBodySchema` | 200 | `relationResponseSchema` | 关系修订 +1。响应含 history。`view` 为 null |
| deleteRelation | DELETE `/relations/:id` | `deleteRevisionBodySchema` | 200 | `deletedResponseSchema` | 响应含 `history`、`affectedBoardIds` 与打开的 tombstone。再删 404 |
| restoreRelation | POST `/relations/:id/restore` | `restoreCredentialSchema` | 200 | `restoreRelationResponseSchema` | 凭据见第 6 节。路径 id 等于 tombstone 的 `resourceId` |
| putRelationMaterials | PUT `/relations/:id/materials` | `materialsPutBodySchema` | 200 | `relationMaterialsResponseSchema` | 关系修订 +1。响应含 history。不进入内容材料图 |
| createAsset | POST `/assets` | multipart，见下 | 201 | `assetResponseSchema` | 暂存上传。不进入历史，不能撤销 |
| getAsset | GET `/assets/:id` | 无 | 200 | 原始字节，Content-Type 为 mime | 只读。别人的资产 404 |
| applyHistory | POST `/history/:id/apply` | `historyApplyBodySchema` | 200 | `historyApplyResponseSchema` | 撤销和重做都走这条。见第 6 节 |
| search | GET `/search` | `searchQuerySchema` | 200 | `canvasSearchResponseSchema` | 只读 |
| importCanvas | POST `/import` | `canvasImportBodySchema` | 201 | `canvasImportResultSchema` | 整份成功或整份失败。这一轮不返回 history，不能撤销 |

`unplaced` 只能是查询字符串 `true` 或 `false`。列表和搜索的 `limit` 是数字字符串。

上传是 `multipart/form-data`：文件字段 `file`，JSON 字段 `meta`，形状为 `assetCreateFieldsSchema`（只有 `id`）。服务端核对魔数和字节数。用户上传只允许 PNG、JPEG、WebP、GIF。

三条 restore 的公开正文都是 `restoreCredentialSchema`：`historyId` 和 `tombstoneRevision`。`restoreContentBodySchema`、`restoreRelationBodySchema`、`restoreBoardBodySchema` 是它的别名。领域操作 `restore_deleted_content`、`restore_deleted_relation`、`restore_deleted_board` 只出现在已保存历史的 inverse 里，不能当请求体提交。撤销和重做都走 `POST /history/:id/apply`。规则见第 6 节。

## 4. 画布命令、mutationId 和 expectedRevision

`boardCommandRequestSchema` 是 `{ expectedRevision, mutationId, command }`。`command` 是 `boardCommandSchema` 判别联合。

回执只用于同一账号、同一画布的命令。键是用户 + 画布 + `mutationId`。保存 `commandRequestFingerprint` 的结果，也就是解析后请求的规范 JSON，键顺序无关。过期时间 7 天。不能只放在进程内存里。

服务端处理顺序：

1. 找到未过期回执，且指纹相同：直接返回当时的 200，`replayed: true`。不再检查 `expectedRevision`，不再执行命令。
2. 找到回执，但指纹不同：409 `同一次操作的内容变了`。
3. 没有回执：用 `expectedRevision` 对比画布修订。不一致则 409 `画布已经在别处改过，请刷新`。一致则在一个事务里执行，修订 +1，写入回执。

`mutationId` 不进入核心。核心的 `applyBoardCommand` 在调用方传入 `expectedBoardRevision` 时才检查画布修订；服务端必须传入。核心返回 patch、snapshot、inverse、resources。服务端补历史 id 和时间，装进 `historyRecordSchema`，连同可为 null 的 tombstone 放进 `boardCommandResultSchema`，并填上 `mutationId` 和 `replayed`。顶层 `patch` 与 `history.patch` 是同一份。新建时 tombstone 为 null。`mutationId` 重放返回当时保存的同一条 history。撤销这条命令不重放 forward，而是 apply 响应里的 history。见第 6 节。

内容、关系、画布元信息的 PATCH 和 DELETE 都没有 mutationId，也不走命令回执。成功响应仍然带 history。见第 6 节。修订不匹配是 409。成功后的删除重试是 404，因为行已经软删除。不要把删除做成“再删一次仍返回 200”。

修订冲突的文案：画布 `画布已经在别处改过，请刷新`，内容 `内容已经在别处改过，请刷新`，关系 `关系已经在别处改过，请刷新`。

命令类型：

| type | 作用 | 逆操作 |
| --- | --- | --- |
| `create_content_and_place` | 新建内容并放上当前画布 | `revert_created_content` |
| `place_content` | 放置已有内容 | `revert_items` |
| `move_resize` | 批量移动或缩放 | 对等的 `move_resize` |
| `group` | 自由分组或收成脑图 | `revert_items` |
| `dissolve_region` | 解散区域 | `revert_items` |
| `add_mindmap_item` | 新建内容并成为子项或同级 | `revert_created_content` |
| `reparent_mindmap` | 改父级 | `revert_items` |
| `join_mindmap` | 把画布上已有展示接进脑图 | `revert_items` |
| `detach_mindmap` | 移出脑图 | `revert_items` |
| `set_collapsed` | 折叠或展开 | `revert_items` |
| `remove_items` | 移除展示，不删内容 | `revert_items` |
| `place_board_ref` | 放置画布引用 | `revert_items` |
| `set_relation_view` / `clear_relation_view` | 端点、显隐、外观 | 原来没有视图则 clear，否则 set 回原值 |
| `set_item_presentation` | 展示方式和文字样式 | 对等命令 |
| `update_region` | 区域标题 | 对等命令 |
| `revert_created_content` | 撤销新建 | 返回 `restore_deleted_content`，沿用原来的内容 id。恢复后修订 +1，可以再删 |
| `restore_items` / `restore_grouped_region` / `restore_item_fields` / `revert_items` | 结构撤销 | 再执行时 inverse 仍是 `revert_items`。调用方把它记成下一条历史 |

分组、解散、改父级、加入、移出、折叠、移除展示和放置引用的 inverse 都是 `revert_items`：删掉执行后新出现的展示，放回只在执行前存在的展示，替换规范 JSON 变了的展示。`restore_grouped_region` 和 `restore_item_fields` 可以执行，但核心的 inverse 不发出它们。差异只含变动的展示，不是整账号快照。执行 `revert_created_content` 时，返回的 inverse 是 `restore_deleted_content`，不是再 POST 创建，也不是 `revert_items`。内容 id 不变。恢复后的修订是删除前修订 +1。`historyEntrySchema` 没有 snapshot 字段。线上历史用 `historyRecordSchema`，多一个 `patch`，仍然没有 snapshot。核心只返回 inverse，不把历史写入账号。

脑图内部节点不能 `move_resize`。脑图区域可以改原点，不能改尺寸。根主题不能新增同级，文案 `根主题没有同级`。根主题不能改父级，文案 `根主题要留在原处`。把父级接到后代下面是 `脑图里有环`。移出非根时，子项交给原父级，该展示放到区域右侧 70。移出根主题等于解散整张脑图。移除展示会带上脑图后代；移除根展示时连区域一起移除。内容都留下。

解散时不传 `placements` 就用全局坐标。成员坐标等于区域原点加相对坐标。自由分组的内边距是左 28、上 76、下 28。

脑图布局常量：左边距 30，层距 64，同级距 26，根顶部 82，区域额外高度 120，最小宽 360，折叠占位 340×116。折叠节点的子项仍参加布局，投影时用 `isItemHidden` 隐藏。

文字样式 `card | sticky | free_text` 只能用在文字内容上。

## 5. 分页和搜索

游标是规范 JSON `{ v: 1, sort, id }` 的 base64url，不透明。排序是 `sort` 降序，再按 `id` 降序。坏游标没有下一页，接口返回 400 `页码已经失效`。实现用 `paginate`。

| 接口 | sort | 过滤 |
| --- | --- | --- |
| 画布列表 | `updatedAt` | 无关键词 |
| 内容列表 | `updatedAt` | `q` 匹配 `contentSearchText`。`kind` 精确匹配。`unplaced=true` 表示没有活动展示 |
| 搜索 | 命中资源的 `updatedAt` | `q` 必填。画布匹配标题。内容匹配 `contentSearchText`。关系匹配标签和说明。`boardId` 只留这块画布、放在这块画布上的内容，以及两端都在这块画布上有展示的关系 |

`contentSearchText` 按顺序拼接标题、摘要、正文和模板属性的值，空值跳过，段与段之间用换行。正文：文字取 `plain`，代码取源码，公式取 LaTeX，图片取说明。属性只取字符串值：人物 `identity`、`note`，事件 `when`、`where`、`summary`，地点和团体 `note`，时期 `start`、`end`、`note`。不搜索字段名，也不搜索 JSON。匹配是 `includesQuery`，大小写不敏感子串。空查询不算命中。

这一轮没有相关度打分。摘录最多 240 字。查询命中某个属性值时，摘录取该值，截到 240 字；否则取标题或正文字段中的命中片段。命中含 `boardId` 和 `itemId`：内容取该范围内最早创建的展示，没有则为 null。

## 6. 删除、恢复和历史

可撤销的写操作都在成功响应里返回服务端生成的 `history`，类型是 `historyRecordSchema`。客户端只保存这条历史的 id。它不从当前画布 snapshot 反推 inverse，也不自己提交 inverse。GET、列表、搜索、导出、用法和 snapshot 保持原形状，不返回 history。

进入历史的写操作，以及核心已经能生成的 inverse：

| 路由 | 响应 | forward | inverse |
| --- | --- | --- | --- |
| createBoard | `boardMutationResponseSchema` | `create_board` | `delete_board`，期望修订 1 |
| updateBoard | `boardMutationResponseSchema` | `patch_board` | 对等的 `patch_board`，只带回改过的标题或外观，期望修订为执行后的修订 |
| deleteBoard / restoreBoard | 删除或恢复响应 | 删除或 `restore_deleted_board` | 见下文 |
| boardCommands | `boardCommandResultSchema` | 请求中的画布命令 | 核心返回的 inverse。移动、分组、脑图和关系视图都在这里，布局必须可撤销 |
| createContent | `contentResponseSchema` | `create_content` | `delete_content`，期望修订 1，指纹是新建后的 `contentUsageOf` |
| updateContent | `contentResponseSchema` | `patch_content` | 对等的 `patch_content`，只带回改过的字段，期望修订 +1 |
| deleteContent / restoreContent | 删除或恢复响应 | 删除或 `restore_deleted_content` | 见下文 |
| duplicateContent | `duplicateContentResponseSchema` | `duplicate_content` | `delete_content`，期望修订 1，指纹是副本的 `contentUsageOf` |
| putContentMaterials | `contentMaterialsResponseSchema` | `put_content_materials` | 同一操作，`materialIds` 是改前顺序，期望修订 +1 |
| createRelation | `relationResponseSchema` | `create_relation` | `delete_relation`，期望修订 1。带了 `board` 时该画布修订 +1 |
| updateRelation | `relationResponseSchema` | `patch_relation` | 对等的 `patch_relation`，期望修订 +1 |
| deleteRelation / restoreRelation | 删除或恢复响应 | 删除或 `restore_deleted_relation` | 见下文 |
| putRelationMaterials | `relationMaterialsResponseSchema` | `put_relation_materials` | 改前的 `materialIds`，期望修订 +1 |
| applyHistory | `historyApplyResponseSchema` | 本次执行的 inverse | 核心再返回的 inverse，作为下一步 |

`GET /boards/:id` 仍是 `boardResponseSchema`，只有 `board`。创建和编辑画布才用 `boardMutationResponseSchema`。

这些变更响应都有资源字段、`history`、`tombstone` 和 `affectedBoardIds`。没有把资源删掉时 `tombstone` 为 null。变更的 patch 在 `history.patch` 里，这些响应不再另放一份顶层 patch。画布命令响应仍有顶层 `patch`，并且与 `history.patch` 相同。内容补丁、内容材料和关系材料不推进画布，`affectedBoardIds` 为空。创建关系如果写了视图，`affectedBoardIds` 包含那块画布。

这一轮不进入历史，也不能撤销：

- `createAsset` 是资产暂存上传。响应仍是 `assetResponseSchema`。上传不是画布正文、材料、关系或布局。
- `importCanvas` 整份成功或整份失败。响应仍是 `canvasImportResultSchema`，只有 `boardIds`、`contentCount`、`relationCount`、`assetCount`。这一轮导入不支持撤销。这不缩小画布正文、材料、关系和布局的撤销；那些写操作必须返回 history。

T2 组 history 时调用 `applyDomainOperation` 或 `applyBoardCommand`。用返回的 `inverse`、`resources`、`label` 和 `patch`，再补历史 id 与时间，装进 `historyRecordSchema`。核心不入栈。`forward` 不是原始 HTTP 正文，而是带 `type` 的领域操作。创建内容把 `contentCreateSchema` 放进 `{ type: 'create_content', content }`，因为创建体本身是联合，不能直接当判别成员。创建画布是 `{ type: 'create_board', id, title, appearance? }`，缺省外观是 `{ background: 'warm' }`。编辑画布是 `{ type: 'patch_board', boardId, expectedRevision, title?, appearance? }`，至少有一个字段。路径上的 id 写进操作。

`create_content` 和 `create_board` 执行前，服务端先调用 `createIdConflict(live, tombstone)`。核心只看见活动行。新建成功时 tombstone 为 null。`patch_board` 只改标题或外观，不改展示。布局撤销走画布命令，不走这条补丁。

撤销普通补丁、材料排序、关系编辑和画布元信息时，服务端先 `canUndo`。为假则 409，不执行 inverse。为真再执行 inverse。inverse 自己的 `expectedRevision` 仍要等于活动修订，不一致也是 409。两个检查都要做。别的操作推进修订后，`canUndo` 为假，旧的 `expectedRevision` 也对不上。

撤销和重做共用 `POST /api/canvas/history/:id/apply`。正文是 `historyApplyBodySchema` 的 `{ tombstoneRevision }`。没有 direction，也没有历史列表。服务端读出已保存的历史，把 `history.inverse` 交给核心执行，不执行请求体里的命令。响应里的新 `history` 是下一步。重做就是再 apply 这一条，不是重放原来的 `forward`。原来的 forward 会过期：软删除过的 id 不能再次创建，资源修订也已经前进。

`history.inverse` 是 `restore_deleted_*` 时，`tombstoneRevision` 必填。服务端加载持久 tombstone，调用 `matchTombstone`。没有记录、已经关闭、`historyId` 不一致或修订不一致，都是 409 `这次删除已经失效，请刷新`。路径 id 必须等于 `tombstone.resourceId`，否则 400。成功后执行保存的 inverse，再 `closeTombstone`。关闭后修订 +1，旧凭据不能再用。响应里的 tombstone 是关闭后的那一版。

inverse 是删除、`revert_created_content` 或其他画布命令时，`tombstoneRevision` 必须是 null，否则 400。服务端用 `canUndo` 对照活动修订。资源从活动变成不存在时 `openTombstone`。同一条历史再 apply 一次，此时 `canUndo` 已为假，返回 409，不会第二次恢复。成功的 DELETE 再试仍是 404，不是 200。

删除响应 `deletedContentResponseSchema`、`deletedResponseSchema`、`deletedBoardResponseSchema` 形状相同：`id`、`affectedBoardIds`、`history`、打开的 tombstone（`open: true`）。恢复响应在 `content`、`relation` 或 `board` 之外，带上下一条 `history`、可为 null 的 tombstone 和 `affectedBoardIds`。命令响应同样带 `history` 和可为 null 的 tombstone。新建时 tombstone 为 null。撤销把资源删掉时，tombstone 是新打开的那一版。

服务端不相信客户端带来的旧修订或旧资源。恢复正文只有凭据。

核心的 `CanvasAccount` 只有活动行。tombstone 和历史 id 由服务端在同一事务里保存。核心不取随机数。活动行或任意 tombstone（打开或已关闭）已经占用该 id 时，新建是 409 `这个标识已经用过了`。`placeNew` 只看见活动账号，撤销之后再调用它仍会成功。服务端必须先调用 `createIdConflict(live, tombstone)`，再决定是否插入。不要把 tombstone 塞进 `placeNew`。重做不是再次 POST 创建，而是 apply 上一步返回的历史。

`openTombstone`：已有打开的记录则冲突；否则修订是 `(previous?.revision ?? 0) + 1`，`open: true`，记下新的 `historyId`。`closeTombstone` 把 `open` 设为 false，修订 +1。

历史资源的 `before` 为 null 表示当时不存在；`after` 为 null 表示撤销时它必须仍然不存在。`canUndo` 要求每个资源的活动修订仍等于 `after`，或者 `after` 为 null 时它仍然不存在。别的操作推进了修订，就不能撤销。最多保留 40 条，丢掉最旧的。调用方把返回的 inverse 记成下一条历史。核心不自动入栈。不要用整份旧账号覆盖来模拟撤销。

删除内容：

- 比对内容修订和 `contentUsageOf` 的指纹。指纹是规范 JSON，包含有展示的画布 id 与展示 id、相关关系 id、把这份内容当作材料的所有者 `kind:id`。不是哈希，也不含标题。
- 引用已变时 409 `这份内容的引用已经变了`。
- 脑图根展示先解散区域，其他成员保留全局坐标。非根展示把子项交给原父级后再排版。只去掉这份内容自己的展示，不删子项内容。
- 删掉以它为端点的关系、这些关系的视图和相关材料。推进受影响画布。
- inverse 是 `restore_deleted_content`。`items` 只含被删或被改写的展示。资源记下内容 `before=旧修订, after=null`、每条被删关系，以及每块被推进的画布 `before=旧, after=旧+1`。
- 响应里的 `history.patch` 就是这次 `accountPatch`。`deleteRelationViewIds` 的每一项是 `{ boardId, relationId }`。

恢复内容把内容修订设为旧值 +1，关系同样 +1。已有同 id 展示且在同一画布则替换，没有则插入。同 id 出现在别的画布是 `引用越过了画布`。然后校验列出的画布，再推进它们。inverse 是 `delete_content`，指纹用恢复后的 `contentUsageOf`，于是可以再删一次。

`revert_created_content` 的逆操作也是 `restore_deleted_content`，内容 id 不变。正文来自删除前的内容，修订仍是删除前的值。`items` 是规范 JSON 有变化的展示，含删除后消失的展示。关系和视图为空。材料只含这份内容拥有的、删除后不在的链接。`boards` 用撤销后的画布修订做期望值。恢复时内容修订变为旧值 +1。

删除画布不删除内容，也不删除知识关系。它软删除画布行，移除这块画布上的展示和关系视图，并移除其他画布上 `targetBoardId` 指向它的 `board_ref`。引用若是脑图根，先解散该区域并保留其余成员的全局坐标；若是非根，先把子项交给原父级。这些连带变化记在 inverse 的 `removedItems` 和 `changedItems` 里，不是整板快照。其他被改动的画布修订 +1。资源：被删画布 `before=旧, after=null`；每块被推进的画布 `before=旧, after=旧+1`。响应 `affectedBoardIds` 只含这些其他画布。

恢复画布要求那些画布的修订仍等于 inverse 里的 `expectedRevision`。恢复后的画布修订是删除前修订 +1。展示 id 冲突是 409。校验通过后才推进其他画布。

删除关系保留两端内容，删除它的视图和关系材料，并推进有视图的画布。inverse 是 `restore_deleted_relation`。

## 7. 投影和材料

一块画布上一条知识关系最多投影一条边，不做笛卡尔积。默认端点是可见展示里 `createdAt` 最早的，相同则取 id 较小者。显式端点只在它属于这份内容且可见时使用，否则回退。两端都不可见，或视图 `hidden`，则不投影。写入显式端点时，端点必须属于对应内容，否则 `端点不是这份内容`。

同一条关系可以在多块画布上各有一条投影。

内容材料是有向图。深度是最长边上的边数，与数组顺序无关。100 合法，101 拒绝，文案 `材料嵌套太深了`。环、自己指向自己、重复都拒绝。关系的材料不进入这张图，也不因此推进画布；只有关系修订 +1。

snapshot 含这块画布、它的展示、展示用到的完整内容、两端都在板上的关系、这些关系的视图、直接材料摘要，以及算好的投影。材料摘要不是递归展开。命令 patch 里，单画布命令用 `board` 表示这一张画布的新元信息，`upsertBoards` 和 `deleteBoardIds` 为空。账号级操作用后两项表示画布行变化，`board` 缺省。`deleteRelationViewIds` 的每一项是 `{ boardId, relationId }`。单画布 patch 和账号 patch 都用这个形状。只带 relationId 不能区分同一关系在不同画布上的视图。

## 8. 备份、导入和原型

正式备份是 `format: unfold-canvas`、`version: 1`。字段为 `exportedAt`、`contents`、`materials`、`boards`、`items`、`relations`、`relationViews`、`assets`。没有 `userId`、磁盘路径或任意 URL。

单板导出必须能通过 `validateBackup`，并按引用闭合：

1. 从路径中的画布开始，纳入它的展示和关系视图。
2. 纳入这些展示上的内容；两端都在其中的知识关系；这些关系在已纳入画布上的视图。
3. 纳入这些内容和关系的直接材料。材料指向的内容记录要纳入，不因此纳入该内容在其他画布上的展示。
4. `board_ref` 的目标画布整板纳入，再重复以上步骤。
5. 纳入正文和图片引用的资产。`/inspiration.svg` 这类内置资源写成 `{ source: builtin, builtinKey: inspiration, mime: image/svg+xml, byteSize: 0 }`。

嵌入资产是 base64。解码后的长度必须等于 `byteSize`。魔数为 PNG `89 50 4E 47`、JPEG `FF D8 FF`、GIF `47 49 46 38`、WebP 的 `RIFF` 加偏移 8 的 `WEBP`。文件超过 40 MB 在解析前返回 413。校验失败不写一半数据。

`remapBackup` 重映射内容、画布、展示、关系、材料所有者和资产 id。几何、修订和时间保持备份里的值。新 id 由调用方的 `IdAllocator` 提供，核心不取随机数，也不读写文件。`stableAllocator` 保证同一个旧 id 在一次导入里得到同一个新 id。服务端分配的 id 若撞上当前账号已有行，返回 409，并回滚数据库和本次新建的文件。

原型 v2 从 `source: prototype-v2` 进入，先经 `adaptPrototypeV2` 再按正式备份校验。`note` 和 `text` 按换行拆成 RichDoc 段落。代码语言固定 `text`。data URL 变成嵌入资产。`/inspiration.svg` 映射内置资产。视野和 tone 丢弃。整份原型文档变成一块画布，标题用文档标题。缺尺寸时用 280×200。同级顺序保留。边通过节点上的内容 id 变成知识关系。两端是同一内容时整份拒绝，文案 `这两端是同一份内容，不能导入`，不返回半份备份。外部图片 URL 拒绝。

文字写入体只有 `{ doc }`。存储体另有服务端 `plain`。`plain` 只能来自 `deriveRichPlain`，不要在服务端再写一份。

## 9. 后续实现要守住的决定

- 旧的合集、点、边、卡片契约仍从 `@unfold/dto` 导出，正式 HTTP 不再挂这些路由。新代码不要再扩展旧模型。
- 画布 schema 只从包根导入。
- 核心不导入 React、React Flow、DOM、Fastify 或数据库。输入账号不被原地修改；失败丢弃拷贝。
- 服务端执行画布命令时必须传当前 `expectedBoardRevision`。回执命中且指纹相同才跳过这条检查。
- 内容 PATCH 不推进画布修订，也不重写展示。
- 创建关系时若带了 `board`，视图和关系同一事务提交。
- 画布正文、材料、关系、布局和画布元信息的成功写操作都返回 `history`。读取不返回。资产暂存上传和这一轮导入不进入历史。撤销和重做都是 `POST /api/canvas/history/:id/apply`。服务端先 `canUndo`，再执行保存的 inverse，并用持久 tombstone 修订校验恢复凭据。
- 账号级 `applyDomainOperation` 的 snapshot 为 null，变化在 patch 里。
