# 无限画布正式重构技术方案

状态：工作区已按本文切换正式入口。验收证据见 `../verification/2026-11-24-canvas-rebuild.md`。产品契约见 `../prd/2026-11-24-canvas-rebuild.md`；任务记录见 `../tasks/2026-11-24-canvas-rebuild.md`。

## 1. 结论与边界

在 `apps/web` 和 `apps/server` 实现新正式系统，保留 `apps/prototype` 作为已确认交互样本。使用现有 React/Vite/TypeScript、Fastify/Drizzle/PostgreSQL，画布使用原型已验证的 React Flow。保留 `@rabjs/react`、Tiptap、CodeMirror、KaTeX、Mermaid 等现有基础，避免同时更换账号、存储和编辑器技术栈。

原型的 React Flow Node 格式不能直接成为 HTTP/数据库模型。新领域数据和布局算法放在不依赖 React/DOM/React Flow 的 `packages/canvas-core`；Zod 与 HTTP 契约唯一入口仍为 `packages/dto`。生产 Web 使用适配层生成 React Flow 节点与边。

不把一个画布 JSON 作为完整账号知识库覆盖保存。内容有独立修订号；画布布局有独立修订号；关系有独立修订号。跨对象组合操作在服务端事务中完成。

## 2. 复用与替换

| 保留/适配 | 替换 |
| --- | --- |
| Cookie 认证、账号与头像、Fastify 应用组装 | 合集/点/卡片作为主数据模型 |
| 用户隔离、现有 ASSET_DIR 存储及上传保护 | 图片必须归属于旧 node/card 的限制 |
| RichDoc 校验与服务端 plain 派生 | 内容藏在旧节点卡片栈的主工作流 |
| 富文本扩展、代码编辑器、公式渲染与粘贴清理 | 原 SVG 画布及全局脑图布局假设 |
| 同账号 WebSocket 通知基础、错误响应形状 | LibraryService 中混合内容、布局与旧路由的状态 |
| Tauri 远程页面壳、构建发布入口 | 正式主页与合集路由的用户入口 |

## 3. 领域模型

所有 UUID 由客户端生成以支持乐观创建，服务端校验唯一、归属、存在性。所有业务资源带 userId；API 不接受客户端声明的 userId。软删除资源必须过滤 deletedAt。

### 内容

`Content = {id, title, summary, kind, payload, template, attributes, revision, createdAt, updatedAt}`。

- `kind: text | code | formula | image`。
- text payload 使用 RichDoc，`plain` 由服务端派生，写入拒绝客户端派生字段；旧 note 与 rich 不再维护两份 HTML/JSON 正文。
- code payload 为 `{language, source}`；formula 为 `{latex}`；image 为 `{assetId, caption}`。
- `template: null | person | event | place | period | group`，attributes 按模板严格校验：人物 identity/note，事件 when/where/summary，地点 note，时段 start/end/note，群体 note。全部可选填写，空字段允许；模板不改变正文类型。解释模板生成普通 RichDoc，不增加持久化类型。
- 文本标题 1–160 字，摘要至多 500 字；内容大小保留现有富文本限制或明确统一到不超过 1 MiB 编码 JSON，code source 至多 200,000 字，latex 至多 8,000 字。T1 固化统一限制常量供前后端复用。

### 展示与区域

`Board = {id, title, revision, appearance, timestamps}`。

`BoardItem = {id, boardId, kind: content | region | board_ref, contentId?, targetBoardId?, regionId?, treeParentItemId?, order, position, size, display, style, collapsed}`。

- `display: compact | summary | full`；文本 style 可为 card/sticky/free_text。媒介和外观分离。
- region 使用 `layout: free | mindmap`，有区域标题。区域第一版不嵌套；成员坐标相对区域。brainmap 父级是 item ID，必须同区域、无环、单根。ordinary relation 不参与层级推断。
- 同一 contentId 可有多个 item。contentId 及目标画布是引用，不由 React Flow 临时状态替代。
- board_ref 只展示入口，不递归渲染整张目标画布；不能指向自身。删除目标画布时清除引用入口。
- 视野、选择、悬停、DOM 测量不写入 Board 内容修订；视野按账号+画布保存在本机。

### 关系与材料

`KnowledgeRelation = {id, fromContentId, toContentId, label, description, revision, timestamps}`，属于账号；禁止自身、同向同标签重复。

`MaterialLink = {ownerKind: content | relation, ownerId, contentId, order}`。内容材料构成有向无环图；关系材料不参与内容依赖环。最大深度 100，检查不能依赖数组顺序。正文引用不属于此轮。

`BoardRelationView = {boardId, relationId, fromItemId?, toItemId?, hidden, appearance?}`。没有覆盖记录时，在两端内容均有可见展示的画布中自动投影一次；每端默认选择最早加入且未折叠隐藏的 item（稳定顺序，ID 破同序），不做笛卡尔积。显式端点必须引用正确内容；失效或折叠时回退可见端点，全部不可见时隐藏。删除知识关系清理所有 view 和关系材料；只隐藏 view 不删除知识。

## 4. 数据库

新增独立表，建议统一 `canvas_` 前缀避免旧模型共存开发时误用：

| 表 | 核心列与约束 |
| --- | --- |
| canvas_contents | id PK、user_id FK、kind、title、summary、payload jsonb、plain text、template、attributes jsonb、revision int、timestamps/deleted_at |
| canvas_boards | id PK、user_id FK、title、revision、appearance jsonb、timestamps/deleted_at |
| canvas_board_items | id PK、board_id、user_id、kind、content_id/target_board_id、region_id、tree_parent_item_id、order、x/y/w/h、display/style/layout/collapsed；判别字段约束、同账号同画布校验 |
| canvas_relations | id PK、user_id、from/to_content_id、label、description、revision、timestamps/deleted_at；活动唯一索引(user,from,to,label)、禁止自身 |
| canvas_material_links | user_id、owner_kind/owner_id、content_id、order；唯一(owner_kind,owner_id,content_id) |
| canvas_relation_views | user_id、board_id、relation_id、端点与覆盖设置；唯一(board_id,relation_id) |
| canvas_assets | id PK、user_id、mime、byte_size、storage_key、timestamps；独立资产，不以一个展示的生命周期为所有权 |
| canvas_asset_refs | asset_id、user_id、content_id；跟随正文引用更新，删除展示不删除资产 |

关联表尽量增加复合外键约束，服务端仍检查账号与软删除状态。脑图跨行约束在事务内锁画布后校验；内容材料更新按账号获取固定事务锁，防止两个并发请求各自通过无环校验后形成环。知识关系和材料涉及内容存在性时与删除操作使用一致锁顺序。

布局单次最多 2,000 item、关系投影最多 5,000，内容响应按需求加载；不能无限递归取全部账号材料。大型正文按内容详情按需加载，普通画布 snapshot 仅含需要的内容摘要和可见正文，第一轮可有明确上限后完整返回。

迁移只能新增结构及必要约束，不 DROP/TRUNCATE 旧业务数据，不改 users ID，不复制 .env。迁移日志顺序正确且重复 migrate 幂等。开发测试可以使用已有配置的本地测试库；运行前确认目标，不能对不明确的远端数据库执行迁移。

## 5. API 与事务

统一 `/api/canvas` 前缀，复用 Cookie。写请求 strictObject。鉴权失败 401；他人/不存在/已删资源 404；输入错误 400 invalid_body；修订不匹配或重复关系 409 conflict；文件超限 413。状态与错误形状沿用项目约定。T1 在 DTO 中固定每个请求与响应；后续任务不得自行发明另一套形状。

| 接口 | 行为 |
| --- | --- |
| GET/POST /boards | 列表/创建画布 |
| GET/PATCH/DELETE /boards/:id | 读取元信息、改名/外观、软删除（不删除内容） |
| GET /boards/:id/snapshot | board、items、投影所需 contents、relations、relationViews、直接材料摘要与 board revision |
| POST /boards/:id/commands | `{expectedRevision, mutationId, command}`：放置已有内容、新建内容并放置、移动/缩放批次、区域分组/解散、脑图加入/移出/改父级/增项、折叠、移除展示、关系 view 设置、board_ref；事务成功返回新 revision 及更新 snapshot/patch |
| GET/POST /contents | 按关键词/未放置筛选分页列表，创建独立内容 |
| GET/PATCH/DELETE /contents/:id | 详情（含直接材料）、CAS 更新、影响范围确认后的全局软删除 |
| GET /contents/:id/usage | 引用画布/展示、关系、材料使用范围 |
| POST /contents/:id/duplicate | 独立复制正文及资产引用；材料链接引用原材料 |
| PUT /contents/:id/materials | `{expectedRevision, materialIds}`，事务验证引用/顺序/无环，推进内容 revision |
| POST/GET/PATCH/DELETE /relations[/ :id] | 创建/详情/CAS 编辑/全局删除知识关系；创建可携带当前画布端点设置并事务提交 |
| PUT /relations/:id/materials | 同一套材料引用，推进关系 revision |
| POST /assets; GET /assets/:id | multipart 上传及鉴权读取；PNG/JPEG/WebP/GIF，10 MB；禁止任意远程抓图 |
| GET /search | 全局/当前画布内容、画布与关系搜索，游标分页、定位信息与摘录 |
| GET /boards/:id/export; POST /import | 带版本的完整文档与资产；导入 ID 重映射、验证归属、事务提交 |

mutationId 仅在同一账号/画布范围作幂等标识；保存请求结果摘要，网络失败重试不能重复创建。实现可用有过期清理的命令回执表；不能只靠进程内 Map 假定进程永不重启。

内容更新带 expectedRevision，在 UPDATE WHERE revision 匹配时原子 +1。布局操作检查 board revision。跨内容+布局的创建必须单事务：失败不得留下半个内容或半个 item。全球删除内容先查影响范围，事务更新所有受影响画布 revision/关联状态并发通知。移除展示后的子主题重排与区域解散沿原型语义。

## 6. 前端分层与交互

- `features/workspace/`：画布库、路由 `/boards` 与 `/b/:id`、API 客户端、WorkspaceService/ContentService、保存协调、冲突草稿、搜索与材料。
- `features/canvas/`：React Flow 适配、节点/区域/关系视图、工具与输入；不要复用旧 board-canvas 的 SVG 事件大文件。
- `features/content/`：按媒介注册 renderer/editor、展示模式、模板属性、专注编辑；共享原编辑器内核而非保留旧 owner-card CRUD 包装。
- `packages/canvas-core/`：尺寸/坐标、树布局/验证、分组/移出、知识关系投影、领域命令及逆操作，纯 TypeScript。
- `SessionService` 保留。新 Service 按 Shell/画布生命周期 bindServices，observer/useService 订阅。React Flow 拖动中间帧、弹层、输入草稿保持局部状态，手势结束才提交命令。

采用原型浅暖绿配色、自由画布、浮动工具栏、局部材料面板。生产 CSS 拆分共置，用 foundation 令牌表达颜色；同步更新旧视觉路径规则，避免原型和生产规则相互打架。无产品需要不增加技术字段、ID、版本号到界面。

RichDoc 展示与编辑分离：未激活内容只渲染预览，激活后加载重编辑器。代码/数学/Mermaid 视图复用现有安全渲染与清理；外链协议、HTML 粘贴、图片 URI 按旧规范处理。避免为每个折叠主题挂载一份 Tiptap/CodeMirror。

## 7. 保存、撤销与通知

每个内容有独立串行保存队列，画布结构有单独串行命令队列。编辑停止 debounce，blur/⌘S 提交正文和关系草稿；失败保留草稿并提示；请求序号和 revision 双重防止迟到响应覆盖更新草稿。材料关联失败留在本地，顶栏不算已保存。退出登录/切换画布要提交或保留显式草稿，不能把旧账号请求结果写到新账号。

通知复用 `/api/live`，扩展为按账号的 canvas resource changed 事件，携带资源 ID、revision、clientId/mutationId。收到其他客户端变更只刷新相关资源；未保存草稿不直接替换，冲突进入显式处理。连接失效沿用约五秒补拉，不承诺多进程广播或多人协同。

撤销记录语义命令及其逆操作、涉及内容/画布 revision；当前会话最多 40 步。一次多项拖动一条记录；选择/视野/测量不入历史。快照刷新按展示 id 保留选中，不把选中发给后端。已保存的撤销调用服务端反向命令，而不是回写整份旧 snapshot。撤销先等正文和已经接受的关系、材料写入；这些写入失败或草稿仍在时不发历史。冲突时保留记录和本地草稿，提示刷新/比较；不静默覆盖其他窗口已保存的正文。富文本编辑中的撤销先由编辑器处理，离开编辑后画布快捷键才处理领域历史。

## 8. 导入导出与资产

正式备份 envelope 有 format/version、contents、materials、boards/items、relations/views、assets。资产为受限 base64 与 MIME/大小元数据，不携带磁盘路径或任意 URL。总文件上限 40 MB，单资产 10 MB，解码后再校验 MIME/大小；重新映射全部资源 ID。先验证完整引用图再事务写入；文件写入失败回滚/清理新增文件，数据库提交失败也不能留下活动半成品。

原型 v2 显式导入适配：note/text 转 text RichDoc，code 转 code，image data URL 转上传资产；`/inspiration.svg` 只映射自带示例资产或生成受控替代，不抓远程 URL。原型中 placement 端点关系映射为 content 关系，重复展示导致同内容自环时报告不能导入，禁止静默丢弃。

内容删除后资产引用计数为零才可回收；本轮可保留未引用资产并提供后续清理说明，不能因删除一个展示直接删共享文件。

## 9. 切换与验收

正式入口已经指向新系统。Web 路由是 `/boards` 与 `/b/:id`。旧合集、点、边、卡片和旧搜索的页面与 API 注册已移除。账号、头像、`/api/me/canvas`、画布资产和 `apps/web/src/features/cards/` 编辑内核保留。旧数据库表和历史资产文件不删除。新用户从空画布或自己创建的示例开始。`apps/prototype` 仍独立运行，不读取它的 IndexedDB。

Tauri 壳仍按主机放行远程页面，不按路径区分。本次不构建、不发布安装包。

验收记录在 `docs/verification/2026-11-24-canvas-rebuild.md`。全量验证包含 DTO/core 单测、前端 Service 竞态/撤销测试、服务端两账号隔离与事务集成、两次迁移、根 lint/typecheck/test、正式 Web build。浏览器按 PRD 十个场景记录实际操作与截图，区分真实指针交互和 DOM 事件。没有那份记录里的证据，不能另写「全部通过」。

## 10. 主要风险与处理

- 原型单文档存储不能直接服务跨画布引用：先完成领域契约再接 UI。
- 多人并行修改契约/lockfile：T1 冻结 DTO；后端和画布仅改各自目录；lockfile 由前端任务独占；接口变更走协调者。
- 脑图层级和知识关系混淆：分别建模、验证、渲染与测试。
- 共享资产误删、跨用户 UUID 越权：服务端存在性和归属校验、引用计数、两账号集成测试。
- 撤销覆盖远端修改：细粒度逆操作和 CAS，冲突显式保留草稿。
- 功能名义保留但只有占位按钮：验收必须展示编辑、持久化和读取闭环；未完成如实记为阻塞。
