/**
 * Home's pure model: what a query's answer MEANS for a section, and the small
 * derivations each section draws from the reads the owning pages already use.
 * No React here, so every rule is specced without a render.
 */
import type { Alert, Job, TopologyNode } from '@dominevo/types'
import { resolveLocationMode } from '@dominevo/types'

/** The part of a react-query result Home reads. */
export interface QueryLike<T> {
  readonly data: T | undefined
  readonly isLoading: boolean
  readonly isError: boolean
}

/**
 * pending: not answered, draw a skeleton. failed: the question failed, say
 * unavailable. ready: answered (possibly with nothing). Never `data ?? []`:
 * an unanswered query must not read as an empty answer (D315, D393).
 */
export type Answer<T> =
  | { readonly kind: 'pending' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly data: T }

export function answerOf<T>(query: QueryLike<T>): Answer<T> {
  if (query.data !== undefined) return { kind: 'ready', data: query.data }
  if (query.isError) return { kind: 'failed' }
  return { kind: 'pending' }
}

// ── Nodes ────────────────────────────────────────────────────────────

export interface NodesSummary {
  readonly total: number
  readonly online: number
  readonly offline: readonly TopologyNode[]
  /** Online agents whose server version differs from the hub's. */
  readonly mismatched: readonly { readonly node: TopologyNode; readonly version: string }[]
  readonly hubVersion: string | null
}

export function summariseNodes(nodes: readonly TopologyNode[]): NodesSummary {
  const hub = nodes.find((n) => n.isHub && n.isOnline)
  const hubVersion = hub?.rootPackage?.version ?? null
  const mismatched: { node: TopologyNode; version: string }[] = []
  for (const node of nodes) {
    const version = node.rootPackage?.version
    if (!node.isOnline || node.isHub || hubVersion === null || version === undefined) continue
    if (version !== hubVersion) mismatched.push({ node, version })
  }
  return {
    total: nodes.length,
    online: nodes.filter((n) => n.isOnline).length,
    offline: nodes.filter((n) => !n.isOnline),
    mismatched,
    hubVersion,
  }
}

// ── Cameras ──────────────────────────────────────────────────────────

export interface CameraRow {
  readonly id: number
  readonly name: string
  readonly isCamera: boolean
  readonly online: boolean
  readonly disabled: boolean
}

export interface CamerasSummary {
  /** Cameras that are switched on: the denominator. */
  readonly total: number
  readonly online: number
  readonly offline: readonly CameraRow[]
  /** Switched off on purpose (D62): shown apart, never counted as broken. */
  readonly switchedOff: number
}

export function summariseCameras(devices: readonly CameraRow[]): CamerasSummary {
  const cameras = devices.filter((d) => d.isCamera)
  const active = cameras.filter((d) => !d.disabled)
  return {
    total: active.length,
    online: active.filter((d) => d.online).length,
    offline: active.filter((d) => !d.online),
    switchedOff: cameras.length - active.length,
  }
}

// ── Integrations ─────────────────────────────────────────────────────

export type IntegrationHealth = 'error' | 'stopped' | 'running' | 'disabled'

export interface IntegrationRow {
  readonly id: string
  readonly addonId: string
  readonly name: string
  readonly enabled: boolean
  readonly processState: string
}

const HEALTH_RANK: Readonly<Record<IntegrationHealth, number>> = {
  error: 0,
  stopped: 1,
  running: 2,
  disabled: 3,
}

/** Same source as the `/integrations` pills: `enabled` and the addon's `processState`. */
export function integrationHealth(row: IntegrationRow): IntegrationHealth {
  if (!row.enabled) return 'disabled'
  if (row.processState === 'running') return 'running'
  if (row.processState === 'crashed') return 'error'
  return 'stopped'
}

/** Errors first, then stopped, running, disabled; stable by name inside a group. */
export function sortIntegrations(
  rows: readonly IntegrationRow[],
): readonly { readonly row: IntegrationRow; readonly health: IntegrationHealth }[] {
  return rows
    .map((row) => ({ row, health: integrationHealth(row) }))
    .sort(
      (a, b) =>
        HEALTH_RANK[a.health] - HEALTH_RANK[b.health] || a.row.name.localeCompare(b.row.name),
    )
}

// ── Alerts ───────────────────────────────────────────────────────────

export const HOME_ALERTS_LIMIT = 5

export function openAlerts(alerts: readonly Alert[]): readonly Alert[] {
  return alerts.filter((a) => !a.read).slice(0, HOME_ALERTS_LIMIT)
}

// ── Storage ──────────────────────────────────────────────────────────

export interface LocationRow {
  readonly id: string
  readonly displayName: string
  readonly config: Record<string, unknown>
  readonly enabled?: boolean
  readonly mode?: 'active' | 'readonly' | 'drain' | 'disabled'
  readonly capacity?: { readonly totalBytes: number; readonly availableBytes: number } | null
}

export interface LocationOccupancy {
  readonly id: string
  readonly name: string
  /** 0..100, or null when the location did not report its capacity: unknown, not 0. */
  readonly usedPercent: number | null
}

export function summariseLocations(
  locations: readonly LocationRow[],
): readonly LocationOccupancy[] {
  return locations
    .filter((l) => resolveLocationMode(l) !== 'disabled')
    .map((l) => {
      const capacity = l.capacity
      const usedPercent =
        capacity === undefined || capacity === null || capacity.totalBytes <= 0
          ? null
          : Math.round(
              ((capacity.totalBytes - capacity.availableBytes) / capacity.totalBytes) * 100,
            )
      return { id: l.id, name: l.displayName, usedPercent }
    })
}

// ── Jobs ─────────────────────────────────────────────────────────────

export const HOME_JOBS_TOP = 3

export function runningJobs(jobs: readonly Job[]): readonly Job[] {
  return jobs.filter((j) => j.state === 'running')
}
