# T2：后端与持久化（Grok）

你是 T2 worker，依赖 T1 完成。先读根和 apps/server AGENTS.md、测试规则、重构 PRD/技术方案、`docs/tech/2026-11-24-canvas-contracts.md` 及 T1 实际 DTO/core。新重构规格优先旧业务模型约束。CodeGraph 优先。

## 文件边界

仅修改 apps/server（包含 app.ts、db、drizzle、canvas 模块、资产/通知适配、测试和局部成对指令），可写 `docs/tech/2026-11-24-canvas-server.md`。不得修改 DTO/core、apps/web、root package/lockfile、任务总表。T3 同时开发前端。契约问题通过 Orca ask 向协调者提出，不能擅自改公共契约或替换前端工作。

## 目标与验收

1. 依技术方案新增 canvas 表、约束/索引与幂等迁移，保留 users 与旧业务表数据。数据库目标不明确或是未经授权的远端时先 ask，绝不 DROP/TRUNCATE 旧数据。凭据仅来自现有 apps/server/.env，不能输出或提交。
2. 实现 `/api/canvas` 全部约定路由：boards/snapshot/commands、content/detail/usage/duplicate/materials、global relations/materials、relation view、assets、search、export/import。真实持久化闭环，不用静态样例代替。
3. 所有查询/写入按当前账号校验引用和软删除；跨账号返回404。布局命令事务/CAS、内容CAS、关系CAS，mutationId 可在进程重启后重试而不重复创建；相同 key 不同 payload 返回冲突。
4. 材料无环校验与写入串行事务约束，避免并发两条边形成环。混合脑图加入/移出等使用 core 并锁画布；删除展示不删正文，删除画布不删正文；全局删除内容事务清理关系/展示/材料并推进受影响画布版本。
5. 资产使用私有鉴权读取和既有文件存储思路，持久化内容引用；文稿图片与独立图片都能读写。移除展示不能删共享文件。文本 plain 由服务端生成；安全校验 RichDoc/外链/文件。
6. 同账号通知复用现有 live hub，按契约发送资源 ID/revision/clientId/mutationId；不同账号隔离。搜索可命中中文正文、代码、公式、模板与关系，返回可定位位置；未放置内容可找回。
7. 正式备份导入原子校验/ID重映射/资产落盘清理，支持契约规定的原型 v2 显式导入，不读取原型本地库。
8. 双账号集成测试覆盖每类资源越权、非法跨域引用、CAS、幂等重试、事务回滚、材料并发无环、共享资产不误删、搜索和导出导入。测试数据随机隔离并清理。新增 SQL 迁移连续运行两次验证幂等。

过渡期保留旧路由注册，让旧测试可继续运行；T5 统一切换并停用。不要擅自修改登录或桌面协议。

## 完成标准

server test/typecheck、修改文件 lint 通过，新增 API 必须有集成证据。任何缺失数据库环境或失败检查如实上报，不能写「已完成」。worker_done 包含文件、迁移编号、命令/退出码、API 决定、资源隔离证据、未验范围。不要调度其他 worker，不 commit/push/deploy。
