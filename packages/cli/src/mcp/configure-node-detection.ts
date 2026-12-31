/**
 * `configure_node_detection`: which inference devices of a node detect, and whether the node
 * detects at all.
 *
 * Administrators only, through the two-step gate. The hub stores the devices of a node as one map
 * that a write replaces whole, so the map is read again at the write and only the asked entries
 * change (models, weights and session limits stay). Every read this rests on must answer: a node
 * that did not is unknown, never a node with nothing on it, and then nothing is applied (D315).
 */
import {
  type DryRunOutcome,
  type GatedToolSpec,
  type HubClient,
  StateChangedError,
} from '@dominevo/develop'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { safeMessage } from './api-tools.js'
import {
  type AdminGatedResult,
  adminGated,
  administratorHub,
  ConfirmTokenSchema,
  failedWrite,
} from './configure-common.js'
import type { McpContext, ToolTextResult } from './context.js'
import { NODE_DETECTION_TOOL } from './inference-device-step.js'
import {
  brokenStepTarget,
  cameraEffect,
  type DeviceRow,
  DeviceRowSchema,
  type DeviceSwitches,
  detectingDevices,
  isCpuClass,
  mayDetect,
  mergedDevices,
  type NodeCamera,
  OTHER_NODE,
  StoredDeviceSchema,
  type StoredDevices,
} from './node-detection-plan.js'
import { type NoSessionResult, type Read, type RefusedResult, readQuery } from './ops-hub.js'
import { mapLimit, READ_CONCURRENCY } from './setup-assist-common.js'
import { type CameraStatusSlice, readCameraRows, readCameraStatuses } from './setup-camera-reads.js'
import { text } from './tool-result.js'

const DEVICES = 'inference devices'
const ROLE = 'detection role'

const WHEN =
  'It applies the next time cameras are placed: one already running there may keep running until then.'

const LoadSchema = z.array(z.looseObject({ nodeId: z.string(), online: z.boolean() }))
const SettingsSchema = z.array(
  z.looseObject({
    nodeId: z.string(),
    settings: z.looseObject({
      detect: z.boolean().optional(),
      inferenceDevices: z.record(z.string(), StoredDeviceSchema).optional(),
    }),
  }),
)
const DevicesSchema = z.looseObject({ reachable: z.boolean(), devices: z.array(DeviceRowSchema) })
const AssignmentsSchema = z.array(
  z.looseObject({ deviceId: z.number(), agentNodeId: z.string(), pinned: z.boolean() }),
)

export interface NodeDetectionArgs {
  readonly nodeId: string
  /** The detection role of the node. */
  readonly detect?: boolean
  /** Device key to on/off; a device left out is not touched. */
  readonly devices?: DeviceSwitches
  readonly allowNoDetection?: boolean
}

interface NodeState {
  readonly role: boolean
  readonly rows: readonly DeviceRow[]
  readonly stored: StoredDevices
  /** The other online nodes whose detection role is on. */
  readonly others: readonly string[]
}

async function readRows(client: HubClient, nodeId: string): Promise<Read<readonly DeviceRow[]>> {
  const read = await readQuery(
    client,
    'pipelineOrchestrator.getNodeInferenceDevices',
    { nodeId },
    DevicesSchema,
  )
  if (!read.ok) return read
  return read.value.reachable
    ? { ok: true, value: read.value.devices }
    : { ok: false, reason: `${nodeId} did not answer, so its inference devices are not known` }
}

async function readNode(client: HubClient, nodeId: string): Promise<Read<NodeState>> {
  const [load, settings] = await Promise.all([
    readQuery(client, 'pipelineOrchestrator.getAgentLoad', undefined, LoadSchema),
    readQuery(client, 'pipelineOrchestrator.listAgentSettings', undefined, SettingsSchema),
  ])
  if (!load.ok) return load
  if (!settings.ok) return settings
  const stored = new Map(settings.value.map((s) => [s.nodeId, s.settings]))
  const known = [...new Set([...load.value.map((n) => n.nodeId), ...stored.keys()])].toSorted()
  if (!known.includes(nodeId)) {
    return {
      ok: false,
      reason: `no such node: ${nodeId}; the ones this hub knows: ${known.join(', ')}`,
    }
  }
  const rows = await readRows(client, nodeId)
  if (!rows.ok) return rows
  // A role nobody set is on: only a stored `false` switches it off.
  const roleOn = (id: string): boolean => stored.get(id)?.detect !== false
  return {
    ok: true,
    value: {
      role: roleOn(nodeId),
      rows: rows.value,
      stored: stored.get(nodeId)?.inferenceDevices ?? {},
      others: load.value
        .filter((n) => n.online && n.nodeId !== nodeId && roleOn(n.nodeId))
        .map((n) => n.nodeId),
    },
  }
}

/** The key of the device a camera runs on, spelled as the hub lists devices, or null. */
function deviceKeyOf(status: CameraStatusSlice | undefined, rows: readonly DeviceRow[]) {
  const engine = status?.detection?.engine
  if (engine === undefined || engine.backend === '') return null
  const hit = rows.find(
    (d) =>
      d.backend === engine.backend &&
      (d.device === engine.device || (d.backend === 'cpu' && engine.device === '')),
  )
  return hit?.key ?? null
}

/** The cameras placed on the node whose detection is not already switched off. */
async function readNodeCameras(
  client: HubClient,
  nodeId: string,
  rows: readonly DeviceRow[],
): Promise<Read<readonly NodeCamera[]>> {
  const [assignments, cameras, statuses] = await Promise.all([
    readQuery(client, 'pipelineOrchestrator.getPipelineAssignments', undefined, AssignmentsSchema),
    readCameraRows(client),
    readCameraStatuses(client),
  ])
  if (!assignments.ok) return assignments
  if (!cameras.ok) return cameras
  if (!statuses.ok) return statuses
  const byId = new Map(cameras.value.map((c) => [c.id, c]))
  const isOff = (id: number): boolean =>
    byId.get(id)?.disabled === true ||
    (statuses.value.get(id)?.switchedOff ?? []).some(
      (f) => f === 'object-detection' || f === 'stream-broker',
    )
  return {
    ok: true,
    value: assignments.value
      .filter((a) => a.agentNodeId === nodeId && !isOff(a.deviceId))
      .map((a) => ({
        deviceId: a.deviceId,
        name: byId.get(a.deviceId)?.name ?? `camera ${a.deviceId}`,
        pinned: a.pinned,
        deviceKey: deviceKeyOf(statuses.value.get(a.deviceId), rows),
      })),
  }
}

/** Which of the other nodes detect, and which could not be asked. */
async function readElsewhere(client: HubClient, nodeIds: readonly string[]) {
  const reads = await mapLimit(nodeIds, READ_CONCURRENCY, async (nodeId) => ({
    nodeId,
    rows: await readRows(client, nodeId),
  }))
  return {
    detects: reads.some(({ rows }) => rows.ok && detectingDevices(rows.value).certain.length > 0),
    unread: reads.filter(({ rows }) => !rows.ok).map(({ nodeId }) => nodeId),
  }
}

const onOff = (on: boolean): 'on' | 'off' => (on ? 'on' : 'off')

function describeState(role: boolean, rows: readonly DeviceRow[], switches: DeviceSwitches = {}) {
  const { certain, unverified } = detectingDevices(rows, switches)
  return {
    detectionRole: onOff(role),
    devices: rows.map((d) => {
      const on = switches[d.key] ?? d.enabled
      const detects = role && certain.includes(d.key)
      return {
        device: d.key,
        state: onOff(on),
        detects: role && unverified.includes(d.key) ? 'not verified until it is on' : detects,
        ...(on && !detects && d.exclusion !== null && d.exclusion !== 'disabled'
          ? { why: d.exclusion }
          : {}),
      }
    }),
  }
}

interface Plan {
  /** Only what really changes. */
  readonly role?: boolean
  readonly switches: DeviceSwitches
  readonly stored: StoredDevices
  readonly describe: Record<string, unknown>
  readonly basis: unknown
}

type Planned =
  | { readonly ok: true; readonly plan: Plan }
  | { readonly ok: false; readonly describe: Record<string, unknown> }

const problem = (reason: string, more: Record<string, unknown> = {}): Planned => ({
  ok: false,
  describe: { problem: reason, ...more },
})

function checkDevices(state: NodeState, asked: DeviceSwitches): string | null {
  for (const [key, on] of Object.entries(asked)) {
    const row = state.rows.find((d) => d.key === key)
    if (row === undefined) {
      return `no inference device ${key} on this node; it has: ${state.rows.map((d) => d.key).join(', ') || 'none'}`
    }
    if (on && row.presence === 'absent') {
      return `${key} is not on the node any more (only its settings are), so it cannot be switched on`
    }
  }
  return null
}

function warningsOf(
  state: NodeState,
  role: boolean,
  switches: DeviceSwitches,
  after: { readonly certain: readonly string[]; readonly unverified: readonly string[] },
): string[] {
  const devicesChange = Object.keys(switches).length > 0
  return [
    ...(role && after.unverified.length > 0
      ? [
          `The hub can only say whether ${after.unverified.join(', ')} takes cameras once it is on: read the node again after this.`,
        ]
      : []),
    ...state.rows
      .filter((d) => switches[d.key] === true && !d.available)
      .map((d) => `${d.key} is not usable right now: switched on, it detects only once it is.`),
    ...(!role && devicesChange
      ? ['The detection role of this node is off: its devices detect nothing until it is on.']
      : []),
    ...(role && after.certain.length === 0 && state.rows.some((d) => isCpuClass(d) && d.available)
      ? [
          'With every device off the node may still fall back on its CPU. To be sure it does not detect, switch its detection role off (detect: false).',
        ]
      : []),
  ]
}

async function planNode(client: HubClient, args: NodeDetectionArgs): Promise<Planned> {
  const read = await readNode(client, args.nodeId)
  if (!read.ok) return problem(`${safeMessage(read.reason)}. Nothing is applied.`)
  const state = read.value
  const asked = args.devices ?? {}
  const wrong = checkDevices(state, asked)
  if (wrong !== null) return problem(wrong)

  const switches = Object.fromEntries(
    Object.entries(asked).filter(
      ([key, on]) => state.rows.find((d) => d.key === key)?.enabled !== on,
    ),
  )
  const role = args.detect ?? state.role
  const before = describeState(state.role, state.rows)
  const changes = [
    ...(role === state.role ? [] : [`detection role: ${onOff(state.role)} -> ${onOff(role)}`]),
    ...Object.entries(switches).map(([key, on]) => `${key}: ${onOff(!on)} -> ${onOff(on)}`),
  ]
  if (changes.length === 0) {
    return problem('nothing to change: the node is already like that', { before })
  }
  const broken = brokenStepTarget(state.stored, switches)
  if (broken !== null) return problem(broken)

  const cameras = await readNodeCameras(client, args.nodeId, state.rows)
  if (!cameras.ok) {
    return problem(
      `which cameras this touches is not known (${safeMessage(cameras.reason)}). Nothing is applied.`,
    )
  }

  const certainBefore = state.role && detectingDevices(state.rows).certain.length > 0
  const after = detectingDevices(state.rows, switches)
  // Something goes off: the role, or a device.
  const goesOff = (state.role && !role) || Object.values(switches).includes(false)
  const mayBefore = certainBefore || (state.role && mayDetect(state.rows))
  const stops = goesOff && mayBefore && (!role || after.certain.length === 0)
  const elsewhere = goesOff
    ? await readElsewhere(client, state.others)
    : { detects: true, unread: [] }
  const effect = cameraEffect({
    cameras: cameras.value,
    detectsBefore: certainBefore || (goesOff && mayBefore),
    after,
    roleAfter: role,
    elsewhere: elsewhere.detects,
    switchesDeviceOff: Object.values(switches).includes(false),
  })
  const leavesNone = stops && !elsewhere.detects
  const unread =
    elsewhere.unread.length > 0
      ? [
          `These nodes could not be read: ${elsewhere.unread.join(', ')}. They are not counted as detecting.`,
        ]
      : []
  const describe = {
    action: `change detection on node ${args.nodeId}`,
    changes,
    before,
    after: describeState(role, state.rows, switches),
    cameras: effect,
    warnings: [
      ...(leavesNone
        ? [
            'The cluster is left with NO detecting device: no camera detects anything until one is on.',
          ]
        : []),
      ...unread,
      ...warningsOf(state, role, switches, after),
    ],
    when: WHEN,
  }
  if (leavesNone && args.allowNoDetection !== true) {
    const swap =
      role && after.unverified.length > 0
        ? ` To swap devices, switch ${after.unverified.join(', ')} on first, read the node again to see that it detects, then switch the other off.`
        : ''
    return problem(
      `this would leave the cluster with no detecting device.${swap} If that is really wanted, ask for it with allowNoDetection: true.`,
      describe,
    )
  }
  return {
    ok: true,
    plan: {
      ...(role === state.role ? {} : { role }),
      switches,
      stored: state.stored,
      describe,
      basis: {
        role: state.role,
        devices: state.rows.map((d) => [d.key, d.enabled, d.available, d.exclusion]),
        elsewhere: elsewhere.detects,
        loseDetection: effect.loseDetection.map((c) => c.deviceId).toSorted((a, b) => a - b),
        // Only moves to another node: which device of this one runs a camera changes by itself.
        moveAway: effect.move
          .filter((c) => c.to === OTHER_NODE)
          .map((c) => c.deviceId)
          .toSorted((a, b) => a - b),
      },
    },
  }
}

export function nodeDetectionSpec(client: HubClient): GatedToolSpec<NodeDetectionArgs> {
  return {
    tool: NODE_DETECTION_TOOL,
    async dryRun(args): Promise<DryRunOutcome> {
      const planned = await planNode(client, args)
      return planned.ok
        ? { confirmable: true, describe: planned.plan.describe, basis: planned.plan.basis }
        : { confirmable: false, describe: planned.describe }
    },
    async execute(args, preview) {
      const planned = await planNode(client, args)
      if (!planned.ok) throw new StateChangedError(planned.describe)
      const { role, switches, stored, describe, basis } = planned.plan
      // The writes are built on this read, so this read is the one compared.
      preview?.requireUnchanged(basis, describe)
      const devicesChange = Object.keys(switches).length > 0
      if (devicesChange) {
        try {
          await client.call('POST', 'pipelineOrchestrator.setAgentInferenceDevices', {
            agentNodeId: args.nodeId,
            inferenceDevices: mergedDevices(stored, switches),
          })
        } catch (err) {
          const notAttempted = role === undefined ? [] : [ROLE]
          throw failedWrite(NODE_DETECTION_TOOL, { what: DEVICES, applied: [], notAttempted }, err)
        }
      }
      if (role !== undefined) {
        try {
          await client.call('POST', 'pipelineOrchestrator.setAgentCapabilities', {
            agentNodeId: args.nodeId,
            detect: role,
          })
        } catch (err) {
          const applied = devicesChange ? [DEVICES] : []
          throw failedWrite(NODE_DETECTION_TOOL, { what: ROLE, applied, notAttempted: [] }, err)
        }
      }
      return { node: args.nodeId, applied: describe['changes'], when: WHEN }
    },
  }
}

export type NodeDetectionResult =
  | AdminGatedResult
  | NoSessionResult
  | RefusedResult
  | {
      readonly status: 'ok'
      readonly node: string
      readonly state: ReturnType<typeof describeState>
      readonly next: string
    }
  | { readonly status: 'unavailable'; readonly reason: string }

export async function nodeDetection(
  ctx: McpContext,
  args: NodeDetectionArgs,
  confirmToken: string | undefined,
): Promise<NodeDetectionResult> {
  const hub = await administratorHub(ctx, NODE_DETECTION_TOOL)
  if (!hub.ok) return hub.result
  if (args.detect !== undefined || Object.keys(args.devices ?? {}).length > 0) {
    return adminGated(ctx, nodeDetectionSpec, args, confirmToken)
  }
  const read = await readNode(hub.client, args.nodeId)
  if (!read.ok) return { status: 'unavailable', reason: safeMessage(read.reason) }
  return {
    status: 'ok',
    node: args.nodeId,
    state: describeState(read.value.role, read.value.rows),
    next: 'Nothing was changed. Name `devices` or `detect` for a preview of a change.',
  }
}

export function registerNodeDetectionTool(server: McpServer, ctx: McpContext): void {
  server.tool(
    NODE_DETECTION_TOOL,
    "Switch a node's inference devices on or off (`devices`: device key to true/false) and its detection role (`detect`). With only `nodeId` it reads what is on now. Two steps: call without confirm_token for a preview with the state before and after and the cameras that would lose detection or move, plus a one-shot token, then call again with the SAME arguments and that token. Refused if the present state cannot be read, and if it would leave the cluster with no detecting device unless `allowNoDetection` is true. Models, weights and limits of the devices are kept. Administrators only.",
    {
      nodeId: z.string().min(1),
      devices: z
        .record(z.string(), z.boolean())
        .optional()
        .describe('Device key, as this tool lists it, to true (on) or false (off)'),
      detect: z.boolean().optional().describe('Whether this node detects at all'),
      allowNoDetection: z
        .boolean()
        .optional()
        .describe('Only when the user asked to leave the whole cluster without detection'),
      confirm_token: ConfirmTokenSchema,
    },
    async ({ nodeId, devices, detect, allowNoDetection, confirm_token }): Promise<ToolTextResult> =>
      text(
        await nodeDetection(
          ctx,
          {
            nodeId,
            ...(devices === undefined ? {} : { devices }),
            ...(detect === undefined ? {} : { detect }),
            ...(allowNoDetection === undefined ? {} : { allowNoDetection }),
          },
          confirm_token,
        ),
      ),
  )
}
