/** 材料顺序。到头时返回 null，调用方不必再提交。 */
export function moveMaterial(ids: readonly string[], contentId: string, direction: -1 | 1): string[] | null {
  const index = ids.indexOf(contentId);
  const next = index + direction;
  if (index < 0 || next < 0 || next >= ids.length) return null;
  const copy = [...ids];
  const swapped = copy[next];
  const current = copy[index];
  if (swapped === undefined || current === undefined) return null;
  copy[index] = swapped;
  copy[next] = current;
  return copy;
}
