# 无限画布正式切换验收

2026-11-25。页面是 `http://localhost:5173`，接口是 `http://127.0.0.1:3000`。浏览器是 CSI 会话 `unfold-t5d`，同一 Chrome 配置里另开 `unfold-t5e` 作第二窗口。两边都先登录种子账号。本文不记录口令。

没有 commit、push、合并或发布。没有删除数据库，也没有删除旧表和历史资产。原型、`.agents`、`.archify` 和凭据都留着。

## 最终范围

正式 Web 入口是 `/boards` 和 `/b/:id`，都挂在 `CanvasShell` 上。登录后进入画布库。合集、点、边、旧卡片和旧搜索的页面与 API 注册已去掉。认证、账号、头像、`PATCH /api/me/canvas`、画布工作区和 `/api/live` 还在。富文本编辑内核留在 `features/cards/`。

服务端在 `apps/server/src/app.ts` 注册头像、画布偏好和 `registerCanvasWorkspaceRoutes`。画布接口前缀是 `/api/canvas`。桌面壳仍是远程页面：开发地址 `http://localhost:5173`，安装包地址是站点根。导航按协议放行 http/https，不改资源的相对地址。`/library` 仍会落到 SPA 的 `index.html`，应用内没有旧路由。

顶栏 `.board-header` 设了 `position: relative` 和 `z-index: 30`。账号菜单原先落在 React Flow 画布下面，点不到「登出」。修正后菜单可以点到。

## 启动

按 `docs/README.md`：配置 `apps/server/.env`，`pnpm --filter @unfold/server migrate`，`pnpm --filter @unfold/server seed`，`pnpm dev`。浏览器打开 `http://localhost:5173`。本次验收时开发服务已经在跑。

## 检查命令

都在仓库根执行，退出码都是 0。

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `pnpm typecheck` | 0 | dto、canvas-core、server、web、prototype 通过 |
| `pnpm test` | 0 | desktop 14，prototype 31，dto 52，canvas-core 33，web 23 个文件 150 项，server 11 个文件 61 项 |
| `pnpm lint` | 0 | 根 ESLint |
| `pnpm --filter @unfold/web build` | 0 | 18.54s。有大于 500 kB 的 chunk 警告 |
| `pnpm --filter @unfold/server migrate` | 0 | 打印 `migrated` |
| 再跑一次 migrate | 0 | 再次打印 `migrated` |
| `pnpm --filter @unfold/desktop test` | 0 | 14 项。没有构建安装包 |
| `git diff --check` | 0 | 报告写入后再跑一次，仍是 0 |

迁移打到 `apps/server/.env` 的 `DATABASE_URL`，库名 `unfold_dev`。生产库是 `unfold_prod`，这次没有对它迁移，也没有部署。

`AGENTS.md` 与同目录 `CLAUDE.md` 逐对比较，11 对内容相同。包括根目录、server、web、desktop、prototype、dto、canvas-core，以及 web 的 canvas、cards、content、workspace。

## 浏览器里代替真实输入的地方

这些不是产品行为，验收时必须写明。

- 文件选择：CDP `DOM.setFileInputFiles` 返回 Not allowed。导入用 `DataTransfer` 给 `input[aria-label="选择画布文件"]` 派发 `change`。
- 导入确认：先把 `window.confirm` 换成记录原文并返回 true，否则 CSI 会被确认框卡住。原文是「这份文件会新建画布，不改当前内容和已有画布。」
- 摘要和注册、登录输入：用输入框原型上的 value setter 再派发 `input`。CSI 的 `fill` 写不进受控字段。提交按钮是真实点击。
- 冲突的另一侧：第一窗口离线并留着草稿时，第二窗口用已登录的 `fetch` 发 `PATCH /api/canvas/contents/:id`。不是在那个窗口的摘要框里打字。
- 材料关联失败：只把 `PUT .../materials` 的 `window.fetch` 换成 503，随后恢复原来的 `fetch`。整页离线会先失败在创建，到不了「重试关联」。
- 更早的关系线型、引用目标用过 `<select>` 的 `change`。富文本粘贴用过构造的 `ClipboardEvent`。文内图片用过 `DataTransfer`。这些沿用 T4 已记录的输入方式，本轮没有再伪装成操作系统粘贴。

`find_tab` 只按路径匹配，忽略 query 和 hash，不能用来切换同一画布的第二个标签。第二窗口是另一个 CSI 会话。

## 十个验收场景

画布「T5验收」`a2e15c1e-d3b7-4b28-bd21-b719c8451ea4`。引用画布「T5引用」`04efffb8-3fdf-499b-8b83-d19d815db557`。截图在 `docs/verification/shots/`。

1. 登录后在画布上放置文字、代码、公式、图片，编辑并连线，刷新后还在。代码 `const t5 = 1`，公式 `E = mc^2`，图片资产 `b36da2fb-a082-416c-b846-4e0a34241f4b`。截图 `t5-01-boards.webp`、`t5-05-select.webp`、`t5-06-edge.webp`、`t5-07-reload.webp`。
2. 同一标题在两块画布上引用。正文分别是「共享正文甲」和另一块上的对应展示；位置和展示可以不同。截图 `t5-13-second.webp`、`t5-16-second-theme.webp`。
3. 局部脑图含代码、公式、图片。展开、折叠、改父级、移出、解散之后，正文、标识和普通关系还在。截图 `t5-18-mindmap.webp`、`t5-24-branch-folded.webp`、`t5-25-branch-expanded.webp`、`t5-26-region-fold.webp`、`t5-27-region-expand.webp`、`t5-23-dissolved.webp`。
4. 展示按钮是真实点击。条目 `b58f420c-2c97-4950-8ba2-6f4a960c9b9d` 点「展示为主题」后快照 `display` 为 `compact`（`t5-61-topic.webp`），再点「展示为正文」回到 `full`。中间点过「展示为摘要」（`t5-59-summary.webp`）。共享正文是内容 `dce07241-74e2-43e0-990b-a84fdff6d65d` 的「共享正文甲」。独立副本是 `f364663e-bde7-4708-a12d-602d49f3b441` 的「副本正文戊」。两份的材料都指向原内容 `404a57e3-5c2c-4f2e-bc41-3c9444e91b23` 和 `0a2b0160-2d1c-47c6-8e36-79c4e99469cf`，没有另建一份材料正文。面板改到画布上的材料正文，沿用本轮更早的「材料正文丙」。
5. 富文本保存了表格、代码 `const rich = 1`、公式 `a^2+b^2`、Mermaid、图片资产 `4bcd574c-8583-4513-bfa9-d5f725d0c750`，以及粘贴标题和解释模板。截图 `t5-34-template.webp`、`t5-35-focus.webp`。粘贴是构造的剪贴板事件。
6. 知识关系 `bd79a149-1f25-4680-a65c-a366aa122d92`，标签「相关」，从代码内容连到公式内容。T5引用上的视图是隐藏、虚线、灰色箭头；T5验收上的视图不是隐藏。截图 `t5-36-quoted.webp`、`t5-38-local-view.webp`、`t5-39-origin-edge.webp`、`t5-40-hidden.webp`。
7. 移除展示后能再搜索放回。删除内容前有跨画布提示（`t5-42-delete-warning.webp`）。删除画布「T5临时」后，笔记正文 `1ba4c0f2-2fd6-4814-ba56-eaa9e98b50ea` 仍可读取。内容库和未放置都点过「加载更多」，末页标题包括「把推导摊开」。为翻页创建的 55 条 `T5页*` 笔记已全部删除。
8. 两个窗口都能看到标题「T5双窗」（`t5-46-tab-b.webp`、`t5-47-tab-a.webp`）。离线时摘要「冲突草稿庚」留在输入框，状态是「保存失败」（`t5-48-offline.webp`）。第二窗口把修订推进到「服务端壬」之后，第一窗口状态是「有冲突」，输入框仍是「冲突草稿庚」，并出现「用草稿重试 / 采用服务端」（`t5-49-conflict.webp`）。点「用草稿重试」后状态「已保存」，服务端摘要是「冲突草稿庚」。更早一次在线补发把「冲突草稿丙」存成了「已保存」，那次没有 409，说明重试没有丢掉草稿。第二个账号 `t5isoe2d6f8` 是页面上注册的。它的画布列表是 0 条，看不到任何 `T5` 标题（`t5-56-other-account.webp`）。打开 T5验收 时页面是「没有找到」（`t5-57-isolated.webp`）。画布、快照、导出、内容 `0acfa52d-d6ea-4d81-b780-7a9afe7a8263`、关系 `bd79a149-…`、资产 `b36da2fb-…` 都是 404 `not_found`。再从页面登出并登回种子账号，T5验收 快照 200，标题还在（`t5-58-restored.webp`）。这是同一浏览器配置里的先后登录，不是两个配置同时开着。服务端集成测试「跨账号访问和跨账号引用都是 404」同时覆盖了引用和写入。
9. 放大按钮把视口从 `scale(0.801)` 放到 `scale(0.961199)`（`t5-62-zoom.webp`），「适应画面」回到 `0.801`。从空白画布拖出的框选中了「图片」「笔记」「T5共享标题」「T5共享标题」「笔记」「T5双窗」（`t5-63-marquee.webp`）。条目 `d51419f7-fba0-4d3e-b816-00211d2648b8` 从 `matrix(1, 0, 0, 1, 140, 140)` 拖到 `280, 175`（`t5-50-drag.webp`），点一次「撤销」回到 `140, 140`（`t5-51-undo.webp`），两次状态都是「已保存」。摘要从「冲突草稿庚」改成「摘要撤销辛」并保存后，点「撤销」回到「冲突草稿庚」，点「重做」又是「摘要撤销辛」，再点「撤销」回到「冲突草稿庚」（`t5-60-undo-summary.webp`）。关系、材料、脑图结构和连续移动的撤销在 `canvas.integration.test.ts` 的历史用例里通过，包括「连续修改关系都可以撤销」「连续修改材料都可以撤销」「两次移动可以连续撤销再连续重做」。本轮浏览器没有逐个再点这些按钮。
10. 导出 `T5验收.unfold.json` 为 unfold-canvas 版本 1，21175 字节，1 块画布，11 份内容，1 条关系，2 个内嵌 PNG（各 75 字节）。导入新建 `f2202ad3-82eb-4cc4-9f81-beec643249bb`，不是原画布。新快照 9 个展示、5 条材料、1 条关系「相关」。未放置的两份材料正文也能 `GET` 到 200。图片资产换成 `59be1943-a49b-4e8f-a778-9375635d35a9`，文内图片换成 `3d8e26fc-d34e-439a-9fb3-81d897c72379`，两者 `GET` 都是 200 `image/png`。原资产仍然 200。原画布标题仍是「T5验收」。截图 `t5-53-export.webp`、`t5-54-import.webp`。`{` 停在本地，提示「这份文件不是 JSON」，路径不变，确认次数没有增加。原型 v2 自环提示「这两端是同一份内容，不能导入」，没有画布「T5自环拒绝」。外链 `https://example.com/a.png` 提示「不能使用外部图片地址」，没有画布「T5外链拒绝」（`t5-55-rejected.webp`）。40MB 上限没有在浏览器里造文件。`import-file.test.ts` 断言超过上限时是「文件超过大小限制」，服务端导入也有体积上限。

材料关联：同一份内容先创建成功，再让材料 `PUT` 返回 503。重新打开面板时看到「材料已经创建，关联还没写上。再点添加会重试这一份，不会另建一份。」「网络不通」「尚未关联」「重试关联」。恢复网络并重试后，面板里是一条已关联的「笔记」，有上移、下移、放到旁边、定位、解除关联，没有「尚未关联」（`t5-52-material.webp` 是关联完成后的面板）。失败时的那一屏被后面的截图盖住了，文字来自当时的页面读取。

## 架构入口

- 路由：`apps/web/src/main.tsx`
- 画布页与顶栏：`apps/web/src/features/canvas/`、`apps/web/src/features/workspace/`
- 内容、材料、搜索、导入：`apps/web/src/features/content/`
- 编辑内核：`apps/web/src/features/cards/`
- 接口：`apps/server/src/canvas-workspace/`，偏好在 `apps/server/src/canvas/`
- 契约：`packages/dto/src/canvas/`
- 领域函数：`packages/canvas-core/`
- 迁移：`apps/server/drizzle/0020_canvas_workspace.sql`、`0021_canvas_history_causality.sql`
- 桌面：`apps/desktop/src-tauri/src/lib.rs` 的导航测试覆盖 `/boards` 和 `/b/:id`，并仍允许同主机上的 `/library`
- 产品与技术基准：`docs/prd/2026-11-24-canvas-rebuild.md`、`docs/tech/2026-11-24-canvas-rebuild.md`。2026-10-25 的两份图文档只指向这两份。

旧合集、点、边、卡片和旧搜索的前端目录与服务端路由文件已删除。对应的旧表还在 schema 里。

## 补验：选中保持与统一保存

2026-11-25，CSI 会话 `unfold-t5f`，画布 `a2e15c1e-d3b7-4b28-bd21-b719c8451ea4`。本地 API 曾因数据库连接 `EADDRNOTAVAIL` 退出，`tsx --watch` 停在等文件变化。只更新了 `apps/server/src/index.ts` 的修改时间让它重启，`GET /health` 回到 200。文件内容没有改。

`mouse_click` 点元素中心。放下节点、拉高卡片和拖动用的是 CDP `Input.dispatchMouseEvent`，坐标事先用 `elementFromPoint` 对过。

选中与正文：

- 空白处放下自由文字 `c64e71e2-5d44-4c60-b7de-d42891f1a45e`。卡片原高 88，正文被裁切，所以从顶边把它拉到高 214，保存后仍选中。
- 点进正文后输入「甲」。保存完成后编辑器仍聚焦，光标在 1。再输入「乙」，顶栏走「未保存」「保存中」「已保存」，光标停在 2。再输入「丙」，再走完一轮，光标停在 3，正文是「甲乙丙」，节点仍选中。编辑器没有卸载。
- 拖动该节点。顶栏经「保存中」到「已保存」，节点仍选中，编辑器还在，正文仍是「甲乙丙」。
- 框选「公式」「文字」「代码」和这份临时文字，共 4 个。拖动多选框并保存后，4 个仍带 `selected`，编辑器还在。
- 同一登录用页面 `fetch` 发 `move_resize`，不带 `x-unfold-client`，把图片 `5d90fe2b-1334-4fa9-b25f-7bf7330c3eac` 移动 1 像素再移回。图片屏幕横坐标从 `-88.45` 变成 `-89.45`。编辑器 DOM 仍保留事先写下的 `data-t5keep`，焦点还在，光标仍是 1。当时正文是「丁甲乙丙」，「丁」插在开头。节点仍选中。
- 焦点离开编辑器后按 Delete。节点从页面和快照消失，`.selected` 为空，没有残留编辑器。画布回到 9 个展示。未放置内容 `d2608f74-3deb-4601-89a8-7cc654d27754` 随后按删除接口清掉。

关系与材料，关系 `bd79a149-1f25-4680-a65c-a366aa122d92` 就在 T5验收上：

- 点中连线。标签从「相关」改成「验收相关」，输入框仍聚焦时按 ⌘S。顶栏走「未保存」「保存中」「已保存」。`GET /api/canvas/relations/bd79a149-1f25-4680-a65c-a366aa122d92` 的标签是「验收相关」，修订 2。点「撤销」后是「相关」，修订 3。点「重做」后是「验收相关」，修订 4。再点「撤销」回到「相关」。
- `CanvasApi` 构造时记下了 `fetch`，替换 `window.fetch` 拦不到请求。补验改为让这一份实例的下一次 `PUT /materials` 返回 503，正文是 `{error:{code:"unavailable", message:"关联失败"}}`。点「文本材料」后顶栏是「保存失败」，面板有「尚未关联」和「重试关联」，服务端材料列表为空。点「重试关联」后顶栏「已保存」，材料 `731057f8-b6cb-4b5a-8909-ed79ffa25444` 写上关系。随后点「解除关联」并删除这份内容。
- 钩子装上之前误成功的材料 `0163f2d2-a5d9-4550-a37e-4768cb8094a3` 已解除并删除。结束时关系标签是「相关」，材料列表为空，关系修订 9。

这次补验没有再跑根 `pnpm test`、迁移和桌面测试。代码改动只在 web 与文档。此前同一次任务里：`pnpm --filter @unfold/web test` 退出码 0（23 个文件，161 项），`pnpm typecheck` 0，`pnpm lint` 0，`pnpm --filter @unfold/web build` 0（仍有大于 500 kB 的 chunk 警告）。

## 已知限制

- 卡片叠在一起时，坐标点击可能打在别的卡片上。验收点击前用 `elementFromPoint` 确认。
- 脑图布局会改位置。分支折叠按钮在卡片内部。
- 保存失败停在「保存失败」或「有冲突」，没有自动重试。草稿留在本地。冲突要用「用草稿重试」或「采用服务端」。
- 脑图结构的撤销有服务端历史测试。浏览器这次没有再点解散、改父级的撤销。关系标签和材料关联已在上面的补验里点过。
- 第二个测试账号和导入出的画布留在 `unfold_dev`。T4 的画布没有删。
- Web 构建有 chunk 体积警告。Web 测试有 `@rabjs/react` 的 sourcemap 警告。
- 桌面安装包没有构建。线上 `https://unfold.aimo.plus` 没有更新。

## 未部署

这次只改了工作区。没有提交，没有推送，没有打 `desktop-v` 标签，没有构建或上传安装包，没有在生产机上迁移或重启。
