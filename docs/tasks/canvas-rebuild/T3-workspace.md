# T3：正式画布与状态（Grok）

你是 T3 worker，依赖 T1。用户接受 apps/prototype 的交互和暖绿视觉，要求正式重构。读根、apps/web 及相关路径 AGENTS.md、React/测试规则、新 PRD/技术方案/契约附录。必要时使用 rab-react 技能与官方库文档；CodeGraph 优先。

## 文件边界

修改 apps/web 的新 features/workspace、features/canvas、路由/壳层、foundation、必要共享 UI、apps/web/package.json，以及 pnpm-lock.yaml。可写 `docs/tech/2026-11-24-canvas-web.md` 和匹配的新目录指令。禁止修改 server、DTO/core、apps/prototype、任务总表；T2 同时开发后端。锁文件由你独占。确需契约变更通过 Orca ask。

## 目标

把原型交互接入正式应用架构与真实 API，而非复制一个 IndexedDB 单例原型。

1. 新 `/boards` 画布库和 `/b/:id` 画布页；保留登录/账号/头像；开发期可有明确新入口，T5 才统一移除旧入口。创建、改名、切换、删除画布、board_ref 打开/返回。
2. React Flow 自定义内容/区域/关系，适配 DTO/core，不把 React Flow Node 传给后端。自由放置、拖动、平移、缩放、框选、多选、resize、普通连线、局部脑图和分组、折叠、加入/移出/解散、快捷键全部可用。
3. text/code/formula/image 三种展示模式；基础预览可用，复杂编辑器交给 T4。内容与展示独立，跨画布引用的内容缓存一致；更改一个展示不改变另一个的位置/模式。
4. WorkspaceService/ContentService 使用项目 @rabjs/react 模式；瞬态拖动在组件，提交在 Service。账号切换/注销清理全部订阅和状态，过期请求不能写回。
5. 真实 API client 严格对齐 DTO。内容串行队列与布局队列、debounce/blur/⌘S、失败保留草稿与重试、409 冲突交互、同账号 live 通知/掉线补拉。不能留下最终只连接 mock 的页面。后端尚未完成时测试 mock fetch，但正式路径必须调用真实 API。
6. 语义命令/逆操作历史，40步，手势合并、已保存操作的服务端撤销，禁止整画布快照覆盖共享内容；编辑器焦点保护。核心保存和历史不能留给集成任务临时发明。
7. 知识关系全球共享、画布级隐藏/样式/端点选择，使用 core 投影防止多引用连线爆炸。关系详情/材料面板为 T4 提供真实扩展点。
8. 保持原型视觉与交互尺度；生产 CSS 共置，颜色进入 foundation token。清晰的 loading/error/empty/save 状态，图标 aria-label，窗口缩放后仍可使用。大型正文预览不挂载全量编辑器。

## 测试与交接

Service 测试覆盖乱序响应、连续保存、账号切换、冲突草稿、手势撤销、多画布引用和远端事件。运行 web test/typecheck/build、修改文件 ESLint；后端尚未就绪的真实集成验证必须明确留给 T4/T5，不假称已验证。

worker_done 给出修改文件、扩展点、API绑定状态、命令及退出码、T4需要接入的媒介/面板入口。禁止修改 T2 文件、commit/push/deploy 或另行调度 worker。
