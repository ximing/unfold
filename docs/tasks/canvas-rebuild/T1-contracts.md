# T1：领域契约与纯核心（Grok）

你是 Unfold 正式无限画布重构的 T1 worker。用户已接受 `apps/prototype`，明确要求由 Orca 调度 Grok 完成重构。阅读根及路径 AGENTS.md，产品 `docs/prd/2026-11-24-canvas-rebuild.md`、技术 `docs/tech/2026-11-24-canvas-rebuild.md` 与任务总表。新的重构规格优先于旧模型约束。仓库有 CodeGraph，先用它理解/定位代码。

## 目标

实现正式共享 DTO 与不依赖 UI 的 `packages/canvas-core`，作为后端与前端并行开发的冻结边界。这里只实现契约和领域逻辑，不碰正式前后端功能。

## 可以修改

- packages/dto：新增 canvas 领域请求/响应/导出 schema、类型、单测与 exports。保留旧导出直到最终切换，避免现有 web/server 在过渡阶段无法编译。
- packages/canvas-core：新 workspace 包、纯 TypeScript 模型操作、布局/投影/验证、单测、README 和成对 AGENTS.md/CLAUDE.md。
- 必要 pnpm-lock.yaml；仅 workspace 接入需要才修改根配置。技术方案契约细节追加到 `docs/tech/2026-11-24-canvas-contracts.md`，不改任务总表或产品范围。

## 必须完成

1. 账号共享 Content/KnowledgeRelation，与 BoardItem/Region/BoardRelationView 分离。媒介 text/code/formula/image、RichDoc、模板属性、材料、board_ref、三种展示。定义完整严格写请求和可推导类型。
2. 技术方案 API 表的每个接口有命名明确的请求/响应 schema。补齐 URL、方法、请求、状态、CAS/幂等和分页规则到契约附录，使后续 worker 不需要自行设计接口。明确删除 expectedRevision、mutationId 重试语义。若发现方案内在矛盾用 Orca ask，不自行缩减范围。
3. board commands 用判别联合，覆盖创建并放置、引用放置、批量移动/缩放、分组/解散、脑图增项/改父级/加入/移出/折叠、移除展示、board_ref 和关系展示设置。定义实际可执行的逆操作/历史元数据，不能仅留 TODO。
4. core 纯函数：绝对/相对坐标、混合媒介脑图布局、无环单根校验、加入/移出提升子项、解散保留全局坐标、关系跨画布投影/重复引用端点选择、材料 DAG 检查。不得导入 React、React Flow、DOM、服务端依赖。
5. 备份格式与原型 v2 适配契约、资产限制、ID 重映射边界明确。core 可处理纯 JSON 转换，文件 I/O 留后端。
6. 测试覆盖 invalid/cross-board references、循环、重复根、删除/解散、同内容多展示关系投影、材料深度及顺序、逆操作 roundtrip。复杂逆操作必须说明涉及资源版本；不能靠整账号旧快照覆盖模拟撤销。

## 证据与约束

运行 DTO/core test/typecheck，确认旧 server/web typecheck 仍通过；根 ESLint 检查修改文件。命令失败必须修复或上报阻塞，不算完成。不要执行数据库迁移、发布、push、commit 或清理用户文件。

完成时通过 worker_done 汇报改动文件、契约入口/附录、测试命令与退出码、任何后续实现须注意的决定。协调者审查通过后才解锁 T2/T3。不要自己调度其他 worker。
