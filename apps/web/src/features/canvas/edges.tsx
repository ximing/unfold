import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@xyflow/react';
import type { CanvasEdge } from './flow.js';

const colors = { gray: '#91a497', blue: '#6d8f9d', green: '#2f5d4a', red: '#b25f4b' } as const;
const widths = { thin: 1.5, medium: 2, thick: 3 } as const;
const dashes = { solid: undefined, dashed: '7 5', dotted: '2 4' } as const;

export function RelationEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps<CanvasEdge>) {
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const appearance = data?.appearance;
  const color = selected ? 'var(--board-green)' : colors[appearance?.color ?? 'gray'];
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        style={{
          stroke: color,
          strokeWidth: widths[appearance?.width ?? 'thin'] + (selected ? 0.5 : 0),
          strokeDasharray: dashes[appearance?.dash ?? 'solid'],
        }}
        markerEnd={appearance?.arrow === 'none' ? undefined : selected ? 'url(#canvas-arrow-selected)' : 'url(#canvas-arrow)'}
      />
      {data?.label ? (
        <EdgeLabelRenderer>
          <span
            className={selected ? 'relation-label selected' : 'relation-label'}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {data.label}
          </span>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

export function TreeEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition }: EdgeProps<CanvasEdge>) {
  const [path] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  return <BaseEdge id={id} path={path} style={{ stroke: '#a9b9ac', strokeWidth: 1.5 }} />;
}
