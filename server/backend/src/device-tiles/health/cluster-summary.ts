/** The nodes and the video analysis, for an administrator (planning#1667). Pure. */
import {
  type ClusterSummary,
  type ClusterSummaryNode,
  type NcStandingState,
  NODE_CPU_ATTENTION_PERCENT,
  NODE_MEMORY_ATTENTION_PERCENT,
  type NodeDirectory,
  nodeLoadState,
  SYSTEM_WIDGET_ROWS_MAX,
} from '@dominevo/types'
import { NO_FIGURES, type NodeFigures } from './node-resources.js'
import { downSinceOf } from './system-summary.js'
import { widgetText } from './widget-text.js'

/** What is read of the orchestrator's load report. */
export interface AgentLoadFacts {
  readonly online: boolean
  readonly load: {
    readonly attachedCameras: number
    /** Of the node's cameras TOGETHER, despite its name: the runner adds them up. */
    readonly avgInferenceFps: number
  }
}

export interface ClusterSummaryInput {
  readonly directory: NodeDirectory | null
  readonly standing: NcStandingState | null
  readonly figuresOf: (nodeId: string) => NodeFigures
  readonly loads: readonly AgentLoadFacts[] | null
  /** Cameras that are not switched off; `null` = the devices could not be read. */
  readonly camerasTotal: number | null
}

type Ok = Extract<ClusterSummary, { status: 'ok' }>

const whole = (value: number | null): number | null => (value === null ? null : Math.round(value))

export function clusterSummary(
  input: ClusterSummaryInput,
): Pick<Ok, 'nodes' | 'analysis' | 'hottest'> {
  return {
    nodes: nodesOf(input),
    analysis: { ...analysisOf(input.loads), camerasTotal: input.camerasTotal },
    hottest: hottestOf(input),
  }
}

function nodesOf({ directory, standing, figuresOf }: ClusterSummaryInput): Ok['nodes'] {
  if (directory === null) return { state: 'unread' }
  const since = downSinceOf(standing)
  const rows = directory.nodes.map(({ id, name, isHub, isOnline }): ClusterSummaryNode => {
    // The figures of a node that is off are of when it was on.
    const figures = isOnline ? figuresOf(id) : NO_FIGURES
    const cpuPercent = whole(figures.cpuPercent)
    const memoryPercent = whole(figures.memoryPercent)
    return {
      nodeId: id,
      name: widgetText(name),
      isHub,
      online: isOnline,
      downSince: isOnline ? null : since(id),
      cpuPercent,
      cpuState: nodeLoadState(cpuPercent, NODE_CPU_ATTENTION_PERCENT),
      memoryPercent,
      memoryState: nodeLoadState(memoryPercent, NODE_MEMORY_ATTENTION_PERCENT),
    }
  })
  return {
    state: 'read',
    total: rows.length,
    online: rows.filter(({ online }) => online).length,
    complete: directory.complete,
    rows: rows
      .toSorted(
        (a, b) =>
          Number(a.online) - Number(b.online) ||
          Number(b.isHub) - Number(a.isHub) ||
          a.name.localeCompare(b.name),
      )
      .slice(0, SYSTEM_WIDGET_ROWS_MAX),
  }
}

/** No node that answered is "not known": a cluster at rest answers 0 by itself. */
function analysisOf(
  loads: readonly AgentLoadFacts[] | null,
): Pick<Ok['analysis'], 'framesPerSecond' | 'camerasAnalysed'> {
  const answered = (loads ?? []).filter(({ online }) => online)
  if (answered.length === 0) return { framesPerSecond: null, camerasAnalysed: null }
  const frames = answered.reduce((sum, { load }) => sum + load.avgInferenceFps, 0)
  return {
    framesPerSecond: Math.round(frames * 10) / 10,
    camerasAnalysed: answered.reduce((sum, { load }) => sum + load.attachedCameras, 0),
  }
}

function hottestOf({ directory, figuresOf }: ClusterSummaryInput): Ok['hottest'] {
  let hottest: Ok['hottest'] = null
  for (const { id, name, isOnline } of directory?.nodes ?? []) {
    const celsius = isOnline ? figuresOf(id).celsius : null
    if (celsius === null || (hottest !== null && hottest.celsius >= celsius)) continue
    hottest = { celsius, nodeName: widgetText(name) }
  }
  return hottest === null ? null : { ...hottest, celsius: Math.round(hottest.celsius) }
}
