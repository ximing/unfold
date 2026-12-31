# 服务端指令 (`apps/server`)

## 这个目录负责什么

- 承载 `@unfold/server` 单进程后端服务（Fastify 5 + Drizzle ORM + PostgreSQL）。
- 提供 Cookie 会话认证（`/api/register`、`/api/login`、`/api/logout`、`/api/me`）、账号管理（改名、头像、`/api/me/canvas`）和 `/api/canvas` 画布工作区。旧合集、点、边、卡片和旧搜索路由不再注册。
- 管理 PostgreSQL 表结构（`src/db/schema.ts`）、SQL 迁移（`drizzle/`）与种子用户脚本（`src/seed.ts`）。旧表留在库里，迁移不删除它们。

## 放置约束

- **放什么**：
  - `src/app.ts`：Fastify 实例组装、Cookie/限流插件注册、登录会话校验与路由模块挂载。
  - `src/web-static.ts`：`UNFOLD_ENV=production` 且 `apps/web/dist/index.html` 存在时托管前端构建结果。开发与测试不注册。
  - `src/http.ts`：路由公共参数 schema、统一错误响应构造器与数据库唯一约束冲突判断。
  - `src/avatar/`：头像 multipart 解析、S3 读写与预签名临时地址（`ATTACHMENT_S3_*`，私有桶每次现签）。
  - `src/assets/upload.ts`：全站 multipart 的图片大小上限。画布图片本身在 `src/canvas-workspace/`。
  - `src/canvas/`：账号画布偏好 `PATCH /api/me/canvas`。
  - `src/sync/`：同一账号两处打开时的变更通知。只在当前进程的内存里转发，不落库。画布事件由 `canvas-workspace` 显式发布，通用钩子不再转发 `/api/canvas`。
  - `src/canvas-workspace/`：`/api/canvas` 的画布、内容、关系、材料、资产、搜索、导入导出与历史。富文本 `plain` 用 `@unfold/canvas-core` 的 `deriveRichPlain`。
  - `src/db/`：数据库连接池（`client.ts`）与 Drizzle 表定义（`schema.ts`）。`Database` 类型从 `client.ts` 导出。
- **不放什么**：
  - 前后端共享的请求体/响应体 Zod schema（画布在 `packages/dto/src/canvas/`，账号在 `api.ts`，富文本形状在 `rich-doc.ts`）。
  - 已停用的合集、点、边、卡片和旧搜索路由。不要把它们重新注册进来。
  - 外部检索引擎、向量召回或定时复习任务逻辑。

## 开发偏好

- **用户隔离与存在性校验**：所有业务查询与变更必须校验当前用户归属。跨用户访问统一返回 `404`（`not_found`），不泄露资源存在性。
- **HTTP 与错误契约**：
  - 请求体统一使用 `@unfold/dto` 的 schema 做 `safeParse`。账号接口校验失败通过 `http.ts` 的 `invalidBody` 返回 `400 invalid_body`。画布接口以 `docs/tech/2026-11-24-canvas-contracts.md` 和 `docs/tech/2026-11-25-canvas-history.md` 为准。
  - 状态码约定：创建 `201`，读取/更新 `200`。画布删除返回契约里的 `200` 和 tombstone，不是旧图谱的 `204`。
- **数据库迁移**：新增或修改表结构需保持 `drizzle/meta/_journal.json` 顺序一致，确保 `pnpm --filter @unfold/server migrate` 具备幂等性（可连续执行两次）。不写删除旧表的迁移。

## 指令文件双向同步

- 同目录的 `AGENTS.md` 与 `CLAUDE.md` 是同一份项目规则，内容必须保持完全一致。
- 后续 Agent 修改任意一方时，必须在同一次变更中同步更新另一方；新增、移动或删除项目级指令文件时也要成对处理。
- 完成前逐对检查内容一致；若已有差异，先核对实际代码与用户要求再合并，不能直接覆盖另一方独有的有效规则。
