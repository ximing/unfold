# 画布历史因果

撤销和重做由服务端持久化的逻辑状态决定。不重放历史正文，不用正文相等判断来源，也不用 `created_at` 或 `id` 排序。HTTP、`@unfold/dto`、`@unfold/canvas-core` 不改。

产品语义不变：当前会话撤销和重做，客户端最多 40 步，只提交历史 id 和 `{ tombstoneRevision }`。重做是再 apply 上一次响应里的新历史 id。远端改过同一资源则 409，并留下远端内容。上传和导入不进历史。不把整份账号快照写回去当撤销。服务端日志这一步不裁成 40 条。

## 不采用的规则

不采用「比目标 `seq` 更大、且仍在效的 `command` 或 `redo` 共用资源时拒绝」。反例：A（seq 1）和 B（seq 2）改同一资源，接着 undo B（seq 3）、undo A（seq 4）、redo A（seq 5）。下一步合法的是 redo B，它应用的是 seq 3。那条规则会因为 redo A 更晚而拒绝。只比较根命令的 `seq` 也不够：undo B、undo A 之后跳过 redo A 直接 redo B，必须拒绝。

证明的是：每个目标资源的当前逻辑状态，正好等于这条历史记录当时结束后的逻辑状态。不数修订差，不数在效行。

## 持久化

下一次迁移是 `0021_canvas_history_causality`，journal `idx` 21，`when` 1793900000000。只追加，不改 `0020_canvas_workspace`。迁移可重复执行。

`canvas_history` 增加：

| 列 | 约束 | 含义 |
| --- | --- | --- |
| `seq` | `bigint not null`，`(user_id, seq)` 唯一 | 该用户在咨询锁里的顺序。`max(seq) + 1`。不是 `created_at`，不是 `id` |
| `origin` | `command`、`undo`、`redo` | 业务命令、撤销或重做 |
| `applied_history_id` | 可空，引用 `canvas_history(id)`，非空时唯一 | `command` 必须为空。`undo` 和 `redo` 必须指向被应用的那一行 |
| `client_id` | 可空，最长 80 | 请求头 `x-unfold-client`。只记录来源，不是访问凭据 |

`canvas_resource_heads` 的主键是用户、资源种类、资源 id。字段是 `logical_id`、`present`、`revision`。存在时 `revision >= 1`。不存在时 `revision` 为空。没有指向内容、画布或关系的外键，因为行可以已经被软删除。

`canvas_history_effects` 的主键是历史 id、资源种类、资源 id。每行有 `before_logical_id` 和 `after_logical_id`，两者都非空且不同。`history_id` 引用 `canvas_history`。

逻辑标识只在服务端。`historyRecordSchema` 不加字段。

旧行回填为 `origin = command`、`applied_history_id` 和 `client_id` 为空，`seq` 按 `created_at, id` 在每个用户内编号。不猜测撤销链接，不补 effect。没有 effect 的行 apply 时 409，沿用内容、关系、画布或 tombstone 的现有文案。迁移之后新写的链可以完整撤销和重做。已有资源上第一次新命令可以写下基线前标识和新的后标识，这不是把旧历史接回去。

## 命令

业务命令总是分配新的后标识。用户把文字或坐标改回原样也一样，所以拖回原位置仍是新命令。

对 `resources` 里的每个内容、关系和画布：

- 已有 head 时，存在性和修订必须等于这条 `resources` 的 `before`。不等则 409，不写。
- 没有 head 时，前标识是新分配的基线，不把它当成某一条旧历史。
- 后标识总是新的。删除使用新的缺席标识。缺席不是所有删除共用的空值。
- 成功后 head 改为后标识。存在性和修订等于这次 `resources` 的 `after`。物理修订只增加。

一条历史的 effect 集合必须等于 core 返回的 `resources`。对不上则 409，不写一半。

上传只写资产，不写内容、画布、关系，也不写 head，不写历史。导入只创建，不写历史；同一把用户锁里给新建的内容、画布和关系写下 head（存在，修订取备份上的值，新的逻辑标识）。这些 id 已重映射，本来不该有 head，有则 409。命令回执命中后直接返回，不写历史，也不改 head。

## 应用

apply 在用户咨询锁里做完这些事，锁的盐仍是 421。

1. 历史不存在则 404。恢复删除仍先 `matchTombstone`。修订号该空不空、不该空却空，仍是 400。
2. 已有子行（`applied_history_id` 指向它）则 409。唯一索引是并发兜底。同一条历史并发 apply，只有一个成功。
3. 没有 effect，或 effect 和 `resources` 的资源集合不同，则 409。
4. 每个目标的 head 必须存在，`logical_id` 等于该 effect 的后标识，并且 head 的存在性和修订等于锁内读到的活动资源。不等则 409，不把活动修订填进比较字段。
5. 通过之后，复制 inverse，只替换下面的比较字段，值用已经对上的活动修订。然后交给 core。画布命令（`isBoardCommand`，含 `move_resize` 和 `revert_items`）没有嵌入修订，必须把活动画布修订放进 `expectedBoardRevision`。漏传会跳过 core 的比较，因此不允许漏传。
6. core 成功后，head 的逻辑标识回到被应用行的前标识。物理修订仍只增加。新行的 effect 是这次交换：前标识是父行的后标识，后标识是父行的前标识。`applied_history_id` 指向父行。父行是 `command` 或 `redo` 时新行是 `undo`，父行是 `undo` 时新行是 `redo`。`forward` 保存实际执行的副本。父行的 inverse 不更新。`seq` 比父行大，因为它在父行提交之后分配。`client_id` 取这次请求。

因此 A、B、undo B、undo A、redo A、redo B 按这个顺序可以通过。undo B 和 undo A 之后直接 redo B，head 仍是 A 的前标识，对不上 undo B 的后标识，409，数据不变。另一窗口再写一次，即使正文和原来一样，也会分配新的后标识，旧 undo 409，远端内容留下。两块画布的 head 各自独立，后发生的另一块移动不挡住这一块。

删除、恢复、再删除会分配另一个缺席标识。第一次的历史 id 和 tombstone 修订不能再恢复。撤销最初的创建仍然占用该资源 id。

## 执行副本上的比较字段

只替换下表。不递归替换所有 `expectedRevision`。不改 `fingerprint`、`usageFingerprint`，不改 inverse 里嵌着的正文、画布或关系快照。`restore_deleted_*` 里对象自己的 `revision` 保持不动，core 会把它加一后写回。

| inverse.type | 替换位置 |
| --- | --- |
| `patch_content`、`put_content_materials`、`delete_content` | `expectedRevision` |
| `patch_relation`、`put_relation_materials`、`delete_relation` | `expectedRevision` |
| `patch_board`、`delete_board` | `expectedRevision` |
| `duplicate_content` | `expectedRevision` |
| `revert_created_content` | `expectedContentRevision` |
| `restore_deleted_content`、`restore_deleted_relation`、`restore_deleted_board` | `boards[].expectedRevision` |

`patch_board` 不是画布命令。比较在 inverse 的 `expectedRevision` 上。

恢复删除不绕过逻辑状态。`POST /contents/:id/restore` 仍提交删除那条历史。tombstone 匹配，并且 head 对得上，才执行。

## 代码

- `apps/server/drizzle/0021_canvas_history_causality.sql`、`apps/server/drizzle/meta/_journal.json`
- `apps/server/src/db/schema.ts`
- `apps/server/src/canvas-workspace/history-chain.ts` 做纯证明和比较字段替换
- `apps/server/src/canvas-workspace/store.ts` 读写 seq、effect 和 head
- `apps/server/src/canvas-workspace/operation.ts` 在原有用户锁里调用证明。删除 `replayHistory` 和 `boardRevisionForUndo`
- `apps/server/src/canvas-workspace/catalog.ts` 的导入写下 head
- `docs/tech/2026-11-24-canvas-server.md` 的撤销段改为本文

不改 `packages/dto`、`packages/canvas-core`、`apps/web` 和 lockfile。

## 验证

集成测试在 `apps/server/src/canvas-workspace/canvas.integration.test.ts`。在 `apps/server` 下执行：

`node --env-file=.env --import tsx ./node_modules/vitest/vitest.mjs run src/canvas-workspace/canvas.integration.test.ts -t "历史|两次移动"`

要通过的行为：

- 拖回原位置后，先撤销更晚的移动，再撤销拖回那条，坐标回到 160。
- 另一块画布的移动不挡住这一块。新进程读到的仍是同一结果。
- `moveA`、`moveB`、撤销两条、用返回的 id 重做两条、再用重做返回的 id 撤销，坐标依次为 160、40、160、320、160。每一步画布修订都比上一步大。
- 撤销两条之后，跳过 redo A 直接 apply undo B 的 id，409，坐标和修订不变。
- 正文、关系、材料、画布改名都可以连续撤销两次，并回到原值。相关修订严格增加。
- 编辑、删除、恢复之后，仍能撤销那次编辑。
- 另一窗口把同一正文改掉之后，旧撤销 409，远端标题留下。改回同一个字也一样。
- 两条历史的 `created_at` 相同，或后一条被写成更早，仍能撤销后提交的那条。测试不改历史主键。
- 同一条历史并发 apply，恰好一个 200。再 apply 同 id 仍是 409。
- 删除、恢复、再删除之后，用第一次的历史 id 和 tombstone 修订恢复得到 409，读取是 404。
- 连续两次正文修改并都撤销之后，第一条历史里的 inverse 仍是 `expectedRevision: 2` 和标题「原标题」。
- `migrate` 连续执行两次都成功。

已有「历史可以撤销再重做」和「两次移动可以连续撤销再连续重做」保持原断言。

2026-11-25 落地后，上面的过滤命令 19 条通过，退出码 0。整份 `canvas.integration.test.ts` 32 条通过，退出码 0。`pnpm --filter @unfold/server test` 20 个文件、124 条通过，退出码 0。`pnpm --filter @unfold/server typecheck` 退出码 0。修改过的服务端文件 ESLint 退出码 0。
