# 无限画布正式重构：开发任务与编排

状态：T1–T5 及审查修正全部完成，正式无限画布已切换并通过本地验收。实现由 Orca 编排的 Grok worker 完成，协调者完成契约、代码与验收证据复核；未提交、推送或部署。验证范围与限制见[最终验收报告](../verification/2026-11-24-canvas-rebuild.md)。

## 已确认输入

- [产品规格](../prd/2026-11-24-canvas-rebuild.md)
- [技术方案](../tech/2026-11-24-canvas-rebuild.md)
- 参考原型：`apps/prototype`，用户已确认其交互方向。
- 用户确认保留现有内容能力，普通知识关系跨画布共享；此前确认可不做历史业务兼容。

## 任务依赖

```mermaid
flowchart LR
  T1["T1 契约与纯领域核心"] --> T2["T2 后端与持久化"]
  T1 --> T3["T3 正式画布与状态"]
  T2 --> T4["T4 全内容能力与业务闭环"]
  T3 --> T4
  T4 --> T5["T5 集成验收与正式切换"]
```

| 任务 | 依赖 | 写入范围 | 完成门槛 | 状态 |
| --- | --- | --- | --- | --- |
| [T1](canvas-rebuild/T1-contracts.md) | 无 | packages/dto、packages/canvas-core、契约附录；必要 lockfile | 公共契约/核心算法及测试，旧包仍可编译 | 完成，含两轮审查修正，84 项测试通过 |
| [T2](canvas-rebuild/T2-server.md) | T1 | apps/server、专属后端说明 | 所有 API、迁移、持久化、隔离/事务测试 | 实现及历史修正通过，124 项测试通过 |
| [T3](canvas-rebuild/T3-workspace.md) | T1 | apps/web 新 workspace/canvas、路由与 foundation、apps/web/package.json、lockfile | 真实 API 适配与画布主交互，Service 测试 | 完成；审查修正及 T4/T5 真实联调通过 |
| [T4](canvas-rebuild/T4-content.md) | T2、T3 | apps/web content/editor/material/search/import、必要集成修正 | 全部媒介、模板、共享材料/关系、复用与搜索闭环 | 完成；内容闭环及 T5 集成验证通过，模拟事件范围见报告 |
| [T5](canvas-rebuild/T5-acceptance.md) | T4 | 全局集成、文档/指令、旧入口清理、验收记录 | 全检查及浏览器证据，正式入口切换，无未披露阻塞 | 完成；根检查及最终交互/保存复核通过 |

## 调度规则

1. 使用本机 Orca，agent 固定 `grok`，不指定用户未指定的 model/effort。
2. 当前工作区已有用户确认的原型与未提交文件。使用 current 工作区，保留这些改动；不清理 `.agents`/`.archify`，不自动 commit/push/reset/stash。
3. T1 先执行并冻结 DTO。之后 T2/T3 目录不重叠，可同时启动；两个任务不能修改对方目录或共享契约。接口问题用 Orca ask，由协调者决定/安排变更。
4. T2 不改 lockfile 或前端依赖；T3 独占 lockfile。T4 在二者完成并被审查后才能开始。T5 独占最终集成和正式基准更新。
5. 每个任务的非零检查退出码是未通过，不得只记录后宣称完成。worker_done 必须列出检查命令、退出码、结果摘要、仍未验证的范围。
6. 不要求生产发布。不得删除真实数据、复制/输出凭据、触发生产部署。数据库目标不明确时由 worker 通过 Orca ask 上报。
7. 协调者收到 worker_done 后审查证据；缺失或失败发回 Grok 修复。所有依赖完成才启动后续任务；不通过提前标记完成解锁任务。

## 回执

Run：`run_8f4979cd2962`（本机 Orca，当前 Unfold 工作区，agent `grok`）。

| 阶段 | Task ID | Dispatch ID |
| --- | --- | --- |
| T1 | task_2a25de6596c4 | ctx_8dd2b0daec94 |
| T1 审查修正 | task_b7e61427ad5f | ctx_349fcf1424e2 |
| T1 历史响应补齐 | task_50a73aabb208 | ctx_0f1ddb265e6e |
| T2 | task_0470a0fec794 | ctx_21f7edac0ca5 |
| T2 一致性与契约审查修正 | task_a787c6092ae0 | ctx_356dfe5c9d08 |
| T2 历史设计复核 | task_23ee67b4f2ec | ctx_33b41f705708 |
| T3 | task_a78648f82d40 | ctx_d25d8c15cd18 |
| T3 异步边界审查修正 | task_c0415638baea | ctx_bbb698e1f646 |
| T3 失败恢复审查修正 | task_49dce29df5b4 | ctx_dd0e235b4a81 |
| T4 | task_69872e4fbb3c | ctx_378648cf1f60 |
| T4 内容边界审查修正 | task_5929d63fb015 | ctx_99f0eb31491c |
| T5 | task_9cdab6b9ac9e | ctx_3d1c3ef443e6 |
| T5 最终交互与保存复核 | task_13d9c1718d37 | ctx_b42ffeb09b1b |

运行记录和临时回执存放于 `/tmp/unfold-canvas-orca/`；持久验收报告由 T5 写入 `docs/verification/2026-11-24-canvas-rebuild.md`。

协调门禁：`task_50a73aabb208` 已完成并核验，T2/T3 可以启动。删除历史/redo、关系 view 复合键、模板属性搜索及普通 mutation 的 history 响应均已补齐。DTO 52 项、core 32 项测试通过；DTO/core/server/web 类型检查及修改文件 ESLint 通过。实际 API 以 `docs/tech/2026-11-24-canvas-contracts.md` 为准。资产上传与导入不进入撤销历史，其余用户内容/画布/关系/材料写操作使用服务端历史。

并行准备：协调者在启动前为 server/web 注册 `@unfold/canvas-core` workspace 依赖并同步安装。启动后锁文件仍由 T3 独占。审查明细见 `/tmp/unfold-canvas-orca/t1-review.md`、`t1-history-response-review.md` 与 `t1-history-response-report.md`。

T4 门禁：T3 初版已通过 web test/typecheck/build 及修改文件 ESLint，但代码审查发现排队命令/响应未绑定画布、内容 ingest 可回退 revision、撤销未串行的问题。修正任务 `task_c0415638baea` 必须完成并核验后，连同 T2 交付一起解锁 T4；不能仅依据原 T3 的 succeeded 提前启动。具体复现要求见 `/tmp/unfold-canvas-orca/t3-review.md`。真实 API 和浏览器联调尚未验证。

T2 初版提供 29 条真实持久化路由、102 项服务端测试、两次幂等迁移及 typecheck/lint 成功证据。审查要求修复上传 meta 字段契约、多表读取一致性、材料传递闭包导出、跨账号同 asset ID 并发文件所有权，并验证真正连续两步 undo/redo。修正任务 `task_a787c6092ae0` 同样是 T4 的人工审查门禁；详情见 `/tmp/unfold-canvas-orca/t2-review.md`。

2026-11-25：T3 异步边界修正已交付并核验，按画布隔离命令/快照/历史，正文 revision 单调，历史请求串行；相关测试 28 项、typecheck/build/修改文件 ESLint 通过。复核发现失败命令可能被后续命令覆盖、网络重试未保留原 expectedRevision、正文 flush 失败仍可能撤销。新增 `task_49dce29df5b4`，其完成核验也是 T4 门禁；详情见 `/tmp/unfold-canvas-orca/t3-retry-review.md`。

2026-11-25 后续：`task_49dce29df5b4` 已交付并核验。失败处停住队列并保留后续操作；网络失败按完整原请求重放，明确 409 后由用户选择重读重试；正文仍脏或保存失败时阻止撤销。相关测试 35 项、typecheck/build/修改文件 ESLint 通过，workspace 成对指令一致，diff 空白检查通过。T3 审查门禁解除；T4 仍需等待 T2 修正 `task_a787c6092ae0` 完成并核验，尤其是真实 API 的连续多步撤销证据。前端 mock 测试不代表真实接口联调通过。

2026-11-25 T2 复核：上传、读取一致性、导出闭包和资产竞争修正接受，server 107 项测试及 typecheck/lint 通过。但多步历史依赖命令内容相等推断来源、全账号单栈、时间戳排序，仅调整画布命令修订，不能满足按画布历史、通用内容撤销及远端冲突保护。`task_23ee67b4f2ec` 先交历史设计与复现证据，由协调者审查后实施；详情见 `/tmp/unfold-canvas-orca/t2-history-review.md`。T4 门禁继续保持，不能把此次 worker_done succeeded 当成后端最终验收。

历史设计审查：Grok 已交 `docs/tech/2026-11-25-canvas-history.md` 和 11 条复现（10 条预期失败，远端冲突保护 1 条通过）。协调者回复 `msg_2f7891b6c41d`，授权该 worker 在原任务内继续 server 实施，保持 HTTP/DTO/core/web 不变。显式 seq/origin/applied_history_id 保留，但禁止仅按在效行 seq 判断；改为逐资源持久逻辑状态标识与物理修订配对校验，准确表达多步 undo/redo 起点并拒绝跳步及远端覆盖。先更新设计再实施，迁移/元数据表属于已授权 server 范围。完整决定见 `/tmp/unfold-canvas-orca/history-design-decision.md`。当前新增复现尚未全部通过，T2/T4 门禁保持。

2026-11-25 最终依赖审查：`task_23ee67b4f2ec` 已实施显式逻辑状态历史并通过代码复核，旧账号重放逻辑已替换；server 124 项测试、typecheck、修改文件 ESLint 通过。协调者补验 `pnpm --filter @unfold/server migrate` 连续两次均退出 0（含 0021），成对 server 指令一致、diff 空白检查通过。T2 与 T3 审查门禁全部解除，授权启动 T4。历史实现以 `docs/tech/2026-11-25-canvas-history.md` 为准；迁移前无 effect 的旧历史保守拒绝，后续业务链可正常撤销。T4 接入必须沿用已修正的按画布队列、失败保留、完整请求重试和真实历史 API，不能回退为整快照保存。T4/T5 负责真实前后端与浏览器证据，前序单测不替代联调。

T4 初版：Web 320 项测试及 typecheck/lint/build 通过，真实本机 API 与浏览器证据见 `docs/verification/2026-11-24-canvas-content.md`（明确标注 DOM 模拟与未验路径）。代码审查发现新增材料/关系 async 写未绑定发起账号，响应可能写入当前画布；关系草稿/材料串行未闭合；内容库及未放置仅第一页，文内图片拖放/粘贴未单独验证。已派修正 `task_5929d63fb015`，要求补齐上述边界及测试/浏览器证据，见 `/tmp/unfold-canvas-orca/t4-review.md`。T5 人工门禁保持，不能仅按原T4 succeeded启动。按冻结契约关系端点创建时确定，不临时扩展反转API；搜索定位到内容/关系符合本轮范围，不要求字符级滚动。

T4 修正复核：`task_5929d63fb015` 已完成。WriteScope/内容代际保护、关系草稿、owner串行、游标分页与重复定位已核验；文内图片经事件模拟验证完整资产/正文/换账号/导入链路。Web 341 项测试、typecheck/build/相关 ESLint 通过，content/cards 成对指令一致、diff 空白检查通过。T5 门禁解除。最终集成仍须实测真实画布输入、关系线、双窗口同步/冲突/多步历史、分页按钮，并修复材料失败恢复等集成缺口；具体清单附于 T4 验收报告末尾，不以 mock 单测替代最终浏览器验收。

2026-11-25 T5：正式入口已是 `/boards` 与 `/b/:id`。根 `pnpm typecheck`、`pnpm test`、`pnpm lint`、`pnpm --filter @unfold/web build` 退出码都是 0。`pnpm --filter @unfold/server migrate` 对 `unfold_dev` 连续两次打印 `migrated`。浏览器证据和未点击的边界写在 `docs/verification/2026-11-24-canvas-rebuild.md`。没有 commit、push 或部署。

T5 协调者最终复核仍阻塞两项：快照更新丢失节点选择并影响连续编辑；关系草稿/owner写入尚未纳入顶栏、⌘S、离开提示与撤销等待/失败保护。派修正 `task_13d9c1718d37`，要求补回归与浏览器证据，见 `/tmp/unfold-canvas-orca/t5-final-review.md`。上述 worker 初次完成不等于最终验收通过，尚不能宣布重构全部完成。

2026-11-25 最终验收：`task_13d9c1718d37` 已完成并经协调者复核，上述两项门禁解除。节点按展示 ID 合并客户端选择；浏览器验证跨两次自动保存持续输入、拖动/框选后保持选择、无关远端更新保留编辑焦点、删除后清除选择。关系草稿及材料写入进入统一保存状态、⌘S、离开保护和历史等待/失败保护；真实接口验证关系保存后撤销/重做，材料关联 503 后重试成功。最后修正后 web 161 项测试、根 typecheck/lint、web build 均退出 0；此前根 test、开发库两次迁移及桌面路由测试通过，本次只改 web/文档，不重复运行未受影响检查。T1–T5 全部接受，前述段落保留为阶段审查记录。桌面安装包未构建，部分上传/粘贴使用浏览器事件模拟；完整边界与构建体积提示见最终验收报告。
