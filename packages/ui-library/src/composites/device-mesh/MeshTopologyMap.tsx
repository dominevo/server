/**
 * The topology map of one mesh as a dependency-free SVG, so an addon page (a Module Federation
 * remote, which cannot carry the admin's flow library) can draw it: nodes laid out by role, links
 * coloured by link quality, a click or Enter selects a node. Colours are theme tokens only.
 */
import { useMemo, type KeyboardEvent, type ReactNode } from 'react'
import type { MeshNode, MeshTopology } from '@dominevo/types'
import { useUiText } from '../../contexts/ui-text'
import { layoutMesh, meshEdges, type MapPoint } from './mesh-map-model'

const NODE_H = 26
const CHAR_W = 6.6
const PAD_X = 10
const MARGIN = 24

export interface MeshTopologyMapProps {
  readonly topology: MeshTopology
  readonly selectedKey: string | null
  readonly onSelect: (nodeKey: string) => void
}

interface Placed {
  readonly node: MeshNode
  readonly point: MapPoint
  readonly width: number
}

function nodeClass(selected: boolean, online: boolean | null): string {
  if (selected) return 'fill-surface stroke-primary'
  if (online === false) return 'fill-surface stroke-border-subtle'
  return 'fill-surface stroke-border'
}

function textClass(online: boolean | null): string {
  if (online === false) return 'fill-foreground-disabled'
  if (online === null) return 'fill-foreground-muted'
  return 'fill-foreground'
}

export function MeshTopologyMap({
  topology,
  selectedKey,
  onSelect,
}: MeshTopologyMapProps): ReactNode {
  const t = useUiText()
  const placed = useMemo<readonly Placed[]>(() => {
    const points = new Map(layoutMesh(topology.nodes).map((p) => [p.nodeKey, p]))
    return topology.nodes.flatMap((node) => {
      const point = points.get(node.nodeKey)
      return point === undefined
        ? []
        : [{ node, point, width: node.label.length * CHAR_W + PAD_X * 2 }]
    })
  }, [topology.nodes])
  const edges = useMemo(() => meshEdges(topology), [topology])
  const byKey = new Map(placed.map((p) => [p.node.nodeKey, p]))
  const minX = Math.min(0, ...placed.map((p) => p.point.x - p.width / 2)) - MARGIN
  const maxX = Math.max(0, ...placed.map((p) => p.point.x + p.width / 2)) + MARGIN
  const minY = Math.min(0, ...placed.map((p) => p.point.y - NODE_H / 2)) - MARGIN
  const maxY = Math.max(0, ...placed.map((p) => p.point.y + NODE_H / 2)) + MARGIN
  const onKey = (e: KeyboardEvent, nodeKey: string): void => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onSelect(nodeKey)
    }
  }
  return (
    <svg
      className="h-full min-h-72 w-full"
      viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`}
      role="group"
      aria-label={t('uiLibrary.deviceMesh.mapLabel', 'Mesh topology map')}
    >
      {edges.map((e) => {
        const a = byKey.get(e.source)
        const b = byKey.get(e.target)
        if (a === undefined || b === undefined) return null
        return (
          <line
            key={e.id}
            x1={a.point.x}
            y1={a.point.y}
            x2={b.point.x}
            y2={b.point.y}
            stroke={e.stroke}
            strokeWidth={2}
          />
        )
      })}
      {placed.map(({ node, point, width }) => {
        const selected = node.nodeKey === selectedKey
        return (
          <g
            key={node.nodeKey}
            role="button"
            tabIndex={0}
            aria-pressed={selected}
            aria-label={node.label}
            className="cursor-pointer"
            onClick={() => onSelect(node.nodeKey)}
            onKeyDown={(e) => onKey(e, node.nodeKey)}
          >
            <rect
              x={point.x - width / 2}
              y={point.y - NODE_H / 2}
              width={width}
              height={NODE_H}
              rx={6}
              strokeWidth={selected ? 2 : 1}
              className={nodeClass(selected, node.online)}
            />
            <text
              x={point.x}
              y={point.y}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={12}
              className={textClass(node.online)}
            >
              {node.label}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
