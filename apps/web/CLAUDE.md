# 前端应用指令

## 职责与放置边界

- React 19 + Vite 6 + React Router 7 + `@rabjs/react`。登录后进入 `/boards` 画布库，`/b/:id` 是无限画布。没有合集全貌或 `/c/:id`。
- `src/foundation/` 放全局 CSS 令牌、重置、工具类与动效。组件和功能样式就近共置，不恢复根级巨型样式表。
- `src/shared/ui/` 放无业务耦合的基础组件，统一 `U` 前缀。
- `src/shared/save/` 放草稿登记、提交与写入计数。基础 UI 可以登记草稿，不能依赖 `SessionService` 或画布业务类型。
- `src/shared/live/` 提供页面客户端标识。画布通知在 `features/workspace/live.ts` 连接 `/api/live`。`features/save/` 订阅保存状态。
- `src/features/` 按业务归属组织。`session/` 管账号。`shell/` 只留账号菜单和弹层总线，样式给画布壳复用。
- `workspace/` 管画布 API 与状态，`canvas/` 管 React Flow 适配，`content/` 管正文、材料、关系和导入，`cards/` 是仍被复用的编辑内核。各自有局部 `CLAUDE.md`。

## 跨功能约定

- `SessionService` 在 `main.tsx` 全局注册。`WorkspaceService` 与 `ContentService` 绑定在 `CanvasShell`。组件订阅方式见路径规则 `react-components.md`。
- 页面私有逻辑留在所属 feature；不要仅为复用一个函数就把业务状态移入 `shared/ui/`。
- 保存通过 `shared/save/` 接入统一草稿与写入状态，保留失焦和 ⌘S 提交；同步回声不得覆盖用户更新的本地草稿。
- Web 不检测 Tauri、不依赖桌面 IPC；同一份页面服务浏览器与桌面壳。

## 指令文件双向同步

- 同目录的 `AGENTS.md` 与 `CLAUDE.md` 是同一份项目规则，内容必须保持完全一致。
- 后续 Agent 修改任意一方时，必须在同一次变更中同步更新另一方；新增、移动或删除项目级指令文件时也要成对处理。
- 完成前逐对检查内容一致；若已有差异，先核对实际代码与用户要求再合并，不能直接覆盖另一方独有的有效规则。
