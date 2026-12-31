import type { BoardItem, Point, RegionItem } from '@unfold/dto';

export const GROUP_LAYOUT = {
  padX: 28,
  padTop: 76,
  padBottom: 28,
} as const;

export function absolutePosition(item: BoardItem, items: readonly BoardItem[]): Point {
  if (item.regionId === null) return { ...item.position };
  const region = items.find((candidate) => candidate.id === item.regionId);
  if (!region) return { ...item.position };
  return { x: region.position.x + item.position.x, y: region.position.y + item.position.y };
}

export function relativePosition(absolute: Point, origin: Point): Point {
  return { x: absolute.x - origin.x, y: absolute.y - origin.y };
}

export function groupFrame(items: readonly BoardItem[]): { origin: Point; width: number; height: number } {
  const minX = Math.min(...items.map((item) => item.position.x)) - GROUP_LAYOUT.padX;
  const minY = Math.min(...items.map((item) => item.position.y)) - GROUP_LAYOUT.padTop;
  const maxX = Math.max(...items.map((item) => item.position.x + item.size.width));
  const maxY = Math.max(...items.map((item) => item.position.y + item.size.height));
  return {
    origin: { x: minX, y: minY },
    width: maxX - minX + GROUP_LAYOUT.padX,
    height: maxY - minY + GROUP_LAYOUT.padBottom,
  };
}

export function isRegion(item: BoardItem): item is RegionItem {
  return item.kind === 'region';
}
