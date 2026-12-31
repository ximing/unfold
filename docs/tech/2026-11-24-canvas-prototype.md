# 无限画布原型技术设计

独立 pnpm workspace 包 `@unfold/prototype`，目录 `apps/prototype`。使用 Vite、React、TypeScript strict；沿用仓库 ESM 与 `.js` 相对导入规范。开发端口 5174，生产预览端口 5194，无 API 代理。

## 画布与模型

画布采用 `@xyflow/react` 12，使用公开的自定义节点、分组、连线、视口和尺寸调整能力。MIT 许可；保留默认 attribution。React Flow 负责交互基础，自有模块负责内容、脑图语义和本地文档。

- `domain/model.ts`：画布文档、内容和关系类型。
- `domain/operations.ts`：创建、删除、分组、解散、脑图组织等纯函数。
- `domain/mindmap.ts`：父子关系、子树、布局、折叠、改父级和分支线。
- `state/`：可观察工作区状态、操作历史、本地加载和保存状态。
- `storage/`：带版本与 Zod 验证的文档编解码、IndexedDB 读写、文件导入导出。
- `canvas/`：React Flow 适配、节点与边组件、工具栏和画布事件。

内容使用 React Flow 节点格式。`parentId` 表示视觉容器；脑图的 `data.treeParentId` 表示逻辑父分支。两者不能混用。分支全部属于同一个脑图容器；分支线从树关系生成，不写入普通关系数组。容器先于成员传给 React Flow。

拖动、调整尺寸与编辑按一次用户操作记录历史，选择和测量不占撤销步骤。历史只保留本次会话。保存与导出清除选择、测量和拖动等临时状态。

## 存储

文档版本从 1 开始。图片保存为 data URL；进入文档前限制类型和大小，导入时校验 URI 类型。IndexedDB 使用独立数据库，不读写正式应用数据。写入串行执行，旧快照不得覆盖更新快照。导出包括内容、图片、关系与视口。

验证唯一 ID、坐标和尺寸、关系端点、父容器存在性、脑图同域父子、单根和无环。损坏文档显示恢复入口，不在加载失败后自动覆盖原存储。

## 验证

纯函数测试覆盖：树布局与折叠、禁止循环改父级、容器移动与解散坐标、删除子树、导入拒绝损坏结构。运行包级 test、typecheck、build 和根 ESLint 对修改文件的检查。浏览器验证内容编辑、脑图快捷键、容器操作与刷新恢复。

选型参考：[React Flow 自定义节点](https://reactflow.dev/learn/customization/custom-nodes)、[子流程与分组](https://reactflow.dev/learn/layouting/sub-flows)、[许可](https://github.com/xyflow/xyflow/blob/main/LICENSE)。

## 第二轮：独立内容与引用

文档升级为 version 2，增加 `contents` 数组。内容记录包含稳定 ID、媒介 kind、标题、正文、图片和 `materialIds`。画布 content 节点只保存 `contentId`、展示方式、尺寸、位置、色调与组织字段。脑图主题是 compact 展示的笔记，取消 topic 内容类型。区域标题继续保存在区域节点。

`domain/content.ts` 负责共享编辑、展示切换、材料关联与放置；`domain/membership.ts` 负责加入脑图与单分支移出。所有操作均为纯函数，通过工作区统一历史与持久化。节点组件及材料面板按 contentId 读取同一内容记录。展开材料优先放在主题或脑图区右侧；被占用时尝试左侧，再向右寻找新列，保持并排且避让已有内容。复制创建新的内容 ID，删除展示不级联删除内容。

导入验证内容 ID 唯一、节点引用与材料引用存在、材料引用无环；原有脑图与边校验继续保留。version 1 通过明确转换逐节点创建内容，topic 转为 compact 笔记，保留旧原型本机内容。该转换仅处理原型格式，不涉及正式应用数据。

测试补充共享编辑、独立副本、展示状态隔离、材料关联循环、删除展示后的引用存活、混合媒介加入/移出脑图、版本升级和导出导入。浏览器验证示例、三种展示、材料双向同步和刷新恢复。
