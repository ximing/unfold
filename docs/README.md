# 开发说明

给要改这个仓库的人。怎么使用 Unfold，写在仓库根目录的 [README](../README.md)。产品行为以 [prd/2026-11-24-canvas-rebuild.md](prd/2026-11-24-canvas-rebuild.md) 为准，实现以 [tech/2026-11-24-canvas-rebuild.md](tech/2026-11-24-canvas-rebuild.md) 为准。

## 本地

需要 Node.js ≥ 22、pnpm 10.30.3、PostgreSQL。

```bash
pnpm install
cp apps/server/.env.example apps/server/.env
```

在 `apps/server/.env` 里填写真实值。口令、密钥只放在这个文件里，不写进代码、测试和文档。启动至少要有：

- `DATABASE_URL`
- `SESSION_SECRET`
- `UNFOLD_ENV`（本地用 `development`）
- `ATTACHMENT_S3_BUCKET`
- `ATTACHMENT_S3_ACCESS_KEY_ID`
- `ATTACHMENT_S3_SECRET_ACCESS_KEY`
- `ATTACHMENT_S3_REGION`

`SEED_USERNAME` 和 `SEED_PASSWORD` 给种子账号和服务端集成测试用。变量说明见 `apps/server/.env.example`。

```bash
pnpm --filter @unfold/server migrate
pnpm --filter @unfold/server seed
pnpm dev
```

浏览器打开 <http://localhost:5173>。页面由 Vite 提供，`/api` 代理到 `127.0.0.1:3000`。地址用 `localhost`。登录后进入 `/boards`。

桌面壳需要本机的 Rust，并且上面的页面和接口已经在跑：

```bash
pnpm --filter @unfold/desktop dev
```

开发窗口打开 `http://localhost:5173`。安装包打开 `https://unfold.aimo.plus`，不包含前端构建产物。本次重构没有发布安装包，也没有部署线上。

## 目录

```
apps/server     Fastify、Drizzle、PostgreSQL，画布 API 在 /api/canvas
apps/web        React、Vite、画布库与画布页
apps/desktop    Tauri 2 远程页面壳
apps/prototype  不接后端的交互原型
packages/dto    前后端共用的 Zod 契约
packages/canvas-core  不依赖界面的画布领域函数
docs/prd        产品语义
docs/tech       与代码一致的实现
docs/deploy.md  发布说明（本次未执行）
docs/images     旧界面截图，不是现行画布
```

各目录里的 `CLAUDE.md` 是改那一块代码时的约束。

## 文档

| 文件 | 写什么 |
| --- | --- |
| [prd/2026-11-24-canvas-rebuild.md](prd/2026-11-24-canvas-rebuild.md) | 现行产品：画布、内容、材料、知识关系 |
| [tech/2026-11-24-canvas-rebuild.md](tech/2026-11-24-canvas-rebuild.md) | 现行边界：分层、切换、风险 |
| [tech/2026-11-24-canvas-contracts.md](tech/2026-11-24-canvas-contracts.md) | HTTP 与备份契约 |
| [tech/2026-11-25-canvas-history.md](tech/2026-11-25-canvas-history.md) | 撤销与逻辑修订 |
| [tech/2026-11-24-canvas-server.md](tech/2026-11-24-canvas-server.md) | 服务端落地 |
| [tech/2026-11-24-canvas-web.md](tech/2026-11-24-canvas-web.md) | Web 落地 |
| [verification/2026-11-24-canvas-rebuild.md](verification/2026-11-24-canvas-rebuild.md) | 正式切换后的验收记录 |
| [prd/2026-10-25-graph.md](prd/2026-10-25-graph.md) | 已停用，只指向现行基准 |
| [tech/2026-10-25-graph.md](tech/2026-10-25-graph.md) | 已停用，只指向现行基准 |
| [deploy.md](deploy.md) | 主机、镜像、迁移、桌面安装包 |
| [design/2026-11-17-mindmap-canvas.md](design/2026-11-17-mindmap-canvas.md) | 历史草稿。脑图已是画布上的局部区域 |

改产品语义或接口时，先改现行基准，再改代码。

内容、知识关系和材料属于账号，可以跨画布引用。位置、尺寸、展示和脑图层级属于具体画布。已经去掉的领域、扇区、固定关系词表、能力、证据、复习、一跳星图，不再写回文档和代码。旧数据库表和历史资产保留。

## 检查

```bash
pnpm test
pnpm typecheck
pnpm lint
pnpm --filter @unfold/web build
```

服务端集成测试打到 `DATABASE_URL` 指向的库，登录用 `SEED_USERNAME` 和 `SEED_PASSWORD`。用例创建的画布和内容在结束前删掉。迁移要能连续跑两次。

桌面壳的契约测试不要求本机安装 Rust，也不构建安装包：

```bash
pnpm --filter @unfold/desktop test
```
