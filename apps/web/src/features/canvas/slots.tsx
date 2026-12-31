import type { ComponentType } from 'react';

export type ContentEditorSlotProps = {
  contentId: string;
  active: boolean;
};

export type MaterialPanelSlotProps = {
  ownerKind: 'content' | 'relation';
  ownerId: string;
};

export type RelationPanelSlotProps = {
  relationId: string;
  boardId: string;
};

type SlotMap = {
  contentEditor: ComponentType<ContentEditorSlotProps> | null;
  materialPanel: ComponentType<MaterialPanelSlotProps> | null;
  relationPanel: ComponentType<RelationPanelSlotProps> | null;
};

const slots: SlotMap = {
  contentEditor: null,
  materialPanel: null,
  relationPanel: null,
};

/** T4 在启动时登记。未登记时画布使用基础预览和关系/材料面板。 */
export function registerCanvasSlot<K extends keyof SlotMap>(key: K, component: NonNullable<SlotMap[K]>): void {
  slots[key] = component;
}

export function ContentEditorSlot(props: ContentEditorSlotProps) {
  const Editor = slots.contentEditor;
  if (!Editor) return null;
  return <Editor {...props} />;
}

export function MaterialPanelSlot(props: MaterialPanelSlotProps) {
  const Panel = slots.materialPanel;
  if (!Panel) return null;
  return <Panel {...props} />;
}

export function RelationPanelSlot(props: RelationPanelSlotProps) {
  const Panel = slots.relationPanel;
  if (!Panel) return null;
  return <Panel {...props} />;
}

export function contentEditorSlot(): ComponentType<ContentEditorSlotProps> | null {
  return slots.contentEditor;
}

export function materialPanelSlot(): ComponentType<MaterialPanelSlotProps> | null {
  return slots.materialPanel;
}

export function relationPanelSlot(): ComponentType<RelationPanelSlotProps> | null {
  return slots.relationPanel;
}
