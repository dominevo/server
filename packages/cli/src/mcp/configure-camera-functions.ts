/**
 * `configure_camera_functions`: switch the functions of one camera (detection, recording, sound,
 * notifications ... whatever the system has for it) on or off.
 *
 * Administrators only, through the two-step gate. Reads and writes go through the authority of each
 * function (`camera-function-authorities.ts`). One function that cannot be switched refuses the
 * whole call, so what was previewed is always what is applied.
 */
import {
  type DryRunOutcome,
  type GatedToolSpec,
  type HubClient,
  StateChangedError,
} from '@dominevo/develop'
import type { CameraSwitch, CameraSwitchId } from '@dominevo/types'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { safeMessage } from './api-tools.js'
import {
  type CameraFunctionState,
  readCameraFunctions,
  writeCameraFunction,
} from './camera-function-authorities.js'
import {
  type AdminGatedResult,
  adminGated,
  administratorHub,
  ConfirmTokenSchema,
  failedWrite,
} from './configure-common.js'
import type { McpContext, ToolTextResult } from './context.js'
import type { NoSessionResult, RefusedResult } from './ops-hub.js'
import { text } from './tool-result.js'

export const CAMERA_FUNCTIONS_TOOL = 'configure_camera_functions'

export interface CameraFunctionsArgs {
  readonly deviceId: number
  /** Function id to on/off; a function left out is not touched. */
  readonly functions?: Readonly<Record<string, boolean>>
}

interface FunctionChange {
  readonly target: CameraSwitch
  readonly enabled: boolean
}

const onOff = (on: boolean): 'on' | 'off' => (on ? 'on' : 'off')

/** Why a function is not offered for this camera, in words. */
function whyNot(state: CameraFunctionState, s: CameraSwitch): string {
  switch (s.unavailableReason) {
    case 'device-disabled':
      return 'the camera is switched off, so it cannot be asked: switch the camera on (stream-broker) first'
    case 'source-unreachable':
      return `its present state could not be read (${safeMessage(state.unread.get(s.id) || 'no answer')})`
    default:
      return 'this camera does not have it, or nothing on this system provides it'
  }
}

function listFunctions(state: CameraFunctionState) {
  return state.switches.map((s) => ({
    function: s.id,
    label: s.label,
    ...(s.available
      ? { state: onOff(s.enabled), ...(s.warning === undefined ? {} : { warning: s.warning }) }
      : { state: null, notOffered: whyNot(state, s) }),
    effect: s.costWhenOff,
  }))
}

/** Whether a function is on once the changes are applied; undefined when it is not known. */
function onAfter(
  state: CameraFunctionState,
  changes: readonly FunctionChange[],
  id: CameraSwitchId,
): boolean | undefined {
  const change = changes.find((c) => c.target.id === id)
  if (change !== undefined) return change.enabled
  const current = state.switches.find((s) => s.id === id)
  return current?.available === true ? current.enabled : undefined
}

/** The camera's own switch is offered whatever else is not: off means nothing is produced. */
const cameraOnAfter = (state: CameraFunctionState, changes: readonly FunctionChange[]) =>
  onAfter(state, changes, 'stream-broker') !== false

/** What the change does, in plain words. */
function effectOf(
  name: string,
  { target, enabled }: FunctionChange,
  state: CameraFunctionState,
  cameraOn: boolean,
) {
  if (target.id === 'recording') {
    if (!enabled) {
      return `Recording of "${name}" STOPS: no new video of this camera is saved from now on. ${target.costWhenOff}`
    }
    if (!cameraOn) {
      return `Recording of "${name}" is switched on, but the camera is off, so nothing is recorded until the camera is on.`
    }
    return state.recording?.bands.length === 0
      ? `Recording of "${name}" is switched on, but it has no schedule, so nothing is saved until one is set.`
      : `Recording of "${name}" starts again on its own schedule.`
  }
  // The mask reads the other way round: its text says what both positions do.
  if (!enabled || target.id === 'privacy-mask') return target.costWhenOff
  return `${target.label} of "${name}" is switched on again.`
}

/** What a camera's picture reaches besides live view and recordings, by the function that does it. */
const PICTURE_REACH: readonly (readonly [CameraSwitchId, string])[] = [
  ['object-detection', 'detection'],
  ['event-saving', 'saved events'],
  ['notifications', 'notification pictures'],
]

/** Like {@link onAfter}; a function nothing provides for this camera is off, not unknown. */
function reachesAfter(
  state: CameraFunctionState,
  changes: readonly FunctionChange[],
  id: CameraSwitchId,
): boolean | undefined {
  const absent = state.switches.find((s) => s.id === id)?.unavailableReason === 'no-provider'
  return absent ? false : onAfter(state, changes, id)
}

/** What a preview that takes the privacy mask off says before anything else. */
function uncovered(
  name: string,
  state: CameraFunctionState,
  changes: readonly FunctionChange[],
): string | null {
  const mask = changes.find((c) => c.target.id === 'privacy-mask' && !c.enabled)
  if (mask === undefined) return null
  if (mask.target.warning === 'no-privacy-zones') {
    return `The privacy mask of "${name}" goes OFF. No zone is drawn on it, so nothing more becomes visible.`
  }
  const recording = reachesAfter(state, changes, 'recording')
  const scheduled = (state.recording?.bands.length ?? 0) > 0
  const reach: readonly (readonly [boolean | undefined, string])[] = [
    ...PICTURE_REACH.map(([id, what]) => [reachesAfter(state, changes, id), what] as const),
    [recording === true ? scheduled : recording, 'recordings'],
  ]
  const on = reach.filter(([is]) => is === true).map(([, what]) => what)
  const unread = reach.filter(([is]) => is === undefined).map(([, what]) => what)
  const where = ['live view', ...on].join(', ')
  const video =
    recording === false
      ? ' Recording is off, so no video is saved until recording is on.'
      : recording === true && !scheduled
        ? ' Recording has no schedule, so no video is saved until one is set.'
        : ''
  const unsure =
    unread.length === 0
      ? ''
      : ` Whether it also reaches these could not be read: ${unread.join(', ')}.`
  const recorded = (when: string): string =>
    on.includes('recordings') ? ` It is RECORDED from ${when} on.` : ''
  return cameraOnAfter(state, changes)
    ? `The privacy mask of "${name}" goes OFF: what it hid becomes VISIBLE in: ${where}.${recorded('now')}${video}${unsure}`
    : `The privacy mask of "${name}" goes OFF and the camera is off after this call, so nothing is shown or saved now. Once the camera is on, what the mask hid is VISIBLE in: ${where}.${recorded('then')}${video}${unsure}`
}

type Planned =
  | {
      readonly ok: true
      readonly state: CameraFunctionState
      readonly changes: readonly FunctionChange[]
      readonly describe: Record<string, unknown>
      readonly basis: unknown
    }
  | { readonly ok: false; readonly describe: Record<string, unknown> }

/** The camera itself goes off last (its own controls need it) and comes on first. */
function writeOrder(a: FunctionChange, b: FunctionChange): number {
  const rank = (c: FunctionChange): number =>
    c.target.id !== 'stream-broker' ? 0 : c.enabled ? -1 : 1
  return rank(a) - rank(b)
}

async function planFunctions(client: HubClient, args: CameraFunctionsArgs): Promise<Planned> {
  const read = await readCameraFunctions(client, args.deviceId)
  if (!read.ok) {
    return { ok: false, describe: { problem: `${safeMessage(read.reason)}. Nothing is applied.` } }
  }
  const state = read.value
  const problems: string[] = []
  const unchanged: string[] = []
  const changes: FunctionChange[] = []
  for (const [id, enabled] of Object.entries(args.functions ?? {})) {
    const target = state.switches.find((s) => s.id === id)
    if (target === undefined) {
      problems.push(
        `${id}: there is no such function; the functions are ${state.switches.map((s) => s.id).join(', ')}`,
      )
    } else if (!target.available) {
      problems.push(`${id}: ${whyNot(state, target)}`)
    } else if (target.enabled === enabled) {
      unchanged.push(`${id} is already ${onOff(enabled)}`)
    } else {
      changes.push({ target, enabled })
    }
  }
  const camera = { deviceId: args.deviceId, name: state.name }
  if (problems.length > 0) {
    return { ok: false, describe: { camera, problems, note: 'Nothing is applied.' } }
  }
  if (changes.length === 0) {
    return {
      ok: false,
      describe: { camera, problem: `nothing to change: ${unchanged.join('; ')}` },
    }
  }
  const ordered = changes.toSorted(writeOrder)
  const cameraOn = cameraOnAfter(state, ordered)
  const revealed = uncovered(state.name, state, ordered)
  return {
    ok: true,
    state,
    changes: ordered,
    describe: {
      ...(revealed === null ? {} : { privacy: revealed }),
      action: `switch functions of "${state.name}"`,
      camera,
      changes: ordered.map((c) => ({
        function: c.target.id,
        label: c.target.label,
        from: onOff(c.target.enabled),
        to: onOff(c.enabled),
        effect: effectOf(state.name, c, state, cameraOn),
        ...(c.target.warning === undefined ? {} : { warning: c.target.warning }),
      })),
      ...(unchanged.length === 0 ? {} : { unchanged }),
    },
    basis: {
      name: state.name,
      cameraOn,
      // The whole stored config: the write sends it back, and the schedule decides what is saved.
      recording: state.recording,
      asked: state.switches
        .filter((s) => args.functions?.[s.id] !== undefined)
        .map((s) => [s.id, s.enabled, s.warning ?? null]),
    },
  }
}

export function cameraFunctionsSpec(client: HubClient): GatedToolSpec<CameraFunctionsArgs> {
  return {
    tool: CAMERA_FUNCTIONS_TOOL,
    async dryRun(args): Promise<DryRunOutcome> {
      const planned = await planFunctions(client, args)
      return planned.ok
        ? { confirmable: true, describe: planned.describe, basis: planned.basis }
        : { confirmable: false, describe: planned.describe }
    },
    async execute(args, preview) {
      const planned = await planFunctions(client, args)
      if (!planned.ok) throw new StateChangedError(planned.describe)
      // The writes are built on this read, so this read is the one compared.
      preview?.requireUnchanged(planned.basis, planned.describe)
      const applied: string[] = []
      for (const [index, { target, enabled }] of planned.changes.entries()) {
        try {
          await writeCameraFunction(client, args.deviceId, planned.state, target, enabled)
        } catch (err) {
          const notAttempted = planned.changes.slice(index + 1).map((c) => c.target.id)
          throw failedWrite(CAMERA_FUNCTIONS_TOOL, { what: target.id, applied, notAttempted }, err)
        }
        applied.push(`${target.id} ${onOff(enabled)}`)
      }
      return { camera: { deviceId: args.deviceId, name: planned.state.name }, applied }
    },
  }
}

export type CameraFunctionsResult =
  | AdminGatedResult
  | NoSessionResult
  | RefusedResult
  | {
      readonly status: 'ok'
      readonly camera: { readonly deviceId: number; readonly name: string }
      readonly functions: ReturnType<typeof listFunctions>
      readonly next: string
    }
  | { readonly status: 'unavailable'; readonly reason: string }

export async function cameraFunctions(
  ctx: McpContext,
  args: CameraFunctionsArgs,
  confirmToken: string | undefined,
): Promise<CameraFunctionsResult> {
  const hub = await administratorHub(ctx, CAMERA_FUNCTIONS_TOOL)
  if (!hub.ok) return hub.result
  if (Object.keys(args.functions ?? {}).length > 0) {
    return adminGated(ctx, cameraFunctionsSpec, args, confirmToken)
  }
  const read = await readCameraFunctions(hub.client, args.deviceId)
  if (!read.ok) return { status: 'unavailable', reason: safeMessage(read.reason) }
  return {
    status: 'ok',
    camera: { deviceId: args.deviceId, name: read.value.name },
    functions: listFunctions(read.value),
    next: 'Nothing was changed. Name `functions` for a preview of a change.',
  }
}

export function registerCameraFunctionsTool(server: McpServer, ctx: McpContext): void {
  server.tool(
    CAMERA_FUNCTIONS_TOOL,
    'Switch the functions of one camera on or off: the camera itself (stream-broker), object-detection, privacy-mask, device-audio (the microphone of the camera), broker-audio (sound in live view and recordings), audio-analysis, event-saving, recording, notifications. With only `deviceId` it lists them, whether each is on, and why one is not offered for this camera. Two steps: call without confirm_token for a preview that says what each change does and a one-shot token, then call again with the SAME arguments and that token. A function this camera does not have, or whose present state cannot be read, refuses the call. The recording schedule and the drawn mask zones are kept. Administrators only.',
    {
      deviceId: z.number().int().positive(),
      functions: z
        .record(z.string(), z.boolean())
        .optional()
        .describe('Function id, as this tool lists it, to true (on) or false (off)'),
      confirm_token: ConfirmTokenSchema,
    },
    async ({ deviceId, functions, confirm_token }): Promise<ToolTextResult> =>
      text(
        await cameraFunctions(
          ctx,
          { deviceId, ...(functions === undefined ? {} : { functions }) },
          confirm_token,
        ),
      ),
  )
}
