# 让思考先发生，结构随后形成 {#unfold-next}

Unfold 新版建议围绕主题工作台设计。直接放入想法和材料，按需组织，最后保存值得复用的内容。

- 内容直接可见，编辑不必经过节点详情。
- 自动排列承担排版工作，用户决定分组与顺序。
- 临时想法可以逐步整理为可引用的知识。

@answer scope="产品提案与交互原型；示例数据；未接入现有应用"
@meta locale=zh-CN style=product

## 从一段想法到可复用的知识 {#journey}

@workflow id=thinking-flow title="逐步整理的过程"
| capture | 随手记录 | frontend |
| organize | 分组比较 | frontend |
| conclude | 写下结论 | frontend |
| reuse | 引用到新主题 | frontend |
| capture > organize | 整理 |
| organize > conclude | 提炼 |
| conclude > reuse | 复用 | emphasis |

@steps id=thinking-steps
| capture-step | 随手记录 | 写一句话即可，不要求标题、类型或关系。 | thinking-flow | capture |
| organize-step | 分组比较 | 将相关材料放在一起，系统自动排列。 | thinking-flow | organize |
| conclude-step | 写下结论 | 保留材料上下文，将成熟解释保存为知识。 | thinking-flow | conclude |
| reuse-step | 引用到新主题 | 原内容保持一份，主题批注各自独立。 | thinking-flow | reuse |

## 同一个主题，内容可以怎样摆放？ {#forms}

| 思考任务 | 表达方式 | 系统承担的工作 |
| --- | --- | --- |
| 解释与推导 | 连续阅读、原处编辑 | 文字自动排版 |
| 方案比较 | 并排分栏 | 卡片自动排列 |
| 拆解问题 | 可折叠大纲 | 维护层级与顺序 |
| 探索联系 | 自由画布与连线 | 按需对齐 |

@callout level=note title="先验证分组与阅读"
| 原型实现分组工作台和线性阅读。大纲、自由画布和图片导入留待后续验证。 |
| 不承诺不同布局无损互转；文章顺序、层级与空间位置分别保存。 |

## 内容复用时，什么会一起改变？ {#reuse-rules}

| 操作 | 影响范围 |
| --- | --- |
| 编辑已保存知识 | 所有引用更新 |
| 添加主题批注 | 只影响当前主题 |
| 移动卡片 | 只影响当前工作台 |
| 移除一次引用 | 保留原知识及其他引用 |

知识导航使用主题入口和精选解释。关系图用于查看局部联系。临时分组和空间靠近不自动转成知识关系。

## 用真实材料验证哪些事情？ {#validation}

- [ ] 新想法能直接输入，无需先建命名节点。
- [ ] 阅读和比较时，无需反复打开详情。
- [ ] 自动排列减少手动摆放工作。
- [ ] 修改原知识后，另一主题引用同步更新。
- [ ] 隔一周打开主题，仍能理解结论及其上下文。

@callout level=open-question title="需要实际使用来决定"
| 目前以图文资料和方案比较为设计假设。下一步用真实主题验证内容类型与布局需求。 |
