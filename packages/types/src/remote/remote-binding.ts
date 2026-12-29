/**
 * A binding: a raw cap call (a cap method called on ONE device with arguments).
 * It is the one way a role or a source is reached on a device that does not do
 * it natively, and it lives in the command map (`media-commands.ts`), never in
 * the remote's layout.
 */
import { z } from 'zod'
import { timedRunSeconds, TimedRunUnitSchema } from '../capabilities/timed-run.cap.js'

const RemoteBindingCallSchema = z.object({
  kind: z.literal('cap'),
  deviceId: z.number().int().nonnegative(),
  cap: z.string().min(1),
  method: z.string().min(1),
  args: z.record(z.string(), z.unknown()).optional(),
  /** The unit the person picked per arg (display only); `args` always hold the cap's own unit. */
  argUnits: z.record(z.string(), z.string().min(1)).optional(),
})
export type RemoteBindingAction = z.infer<typeof RemoteBindingCallSchema>

const RunForArgsSchema = z.object({
  duration: z.number().positive().finite(),
  unit: TimedRunUnitSchema,
})

/** A button that ran a device for a time, as "Turn on" with its time; any other call as it is. */
function withTurnOnTime(call: RemoteBindingAction): RemoteBindingAction {
  if (call.cap !== 'timed-run' || call.method !== 'runFor') return call
  const run = RunForArgsSchema.safeParse(call.args)
  if (!run.success) return call
  const { argUnits: _units, ...rest } = call
  const seconds = timedRunSeconds(run.data.duration, run.data.unit)
  return { ...rest, method: 'turnOnFor', args: { seconds } }
}

/**
 * A binding holds a call, so the old "Run for" of a button is read as today's "Turn on" with a
 * time HERE (D1315): a stored map and a save from an older page meet the same schema.
 */
export const RemoteBindingActionSchema = RemoteBindingCallSchema.overwrite(withTurnOnTime)

export const RemoteBindingSchema = z.object({
  action: RemoteBindingActionSchema,
  /**
   * The pause between two sends while the key is HELD (ms). Absent: the hub's
   * default, a physical remote's repeat period. A protocol that repeats slower
   * or faster says so here.
   */
  holdPeriodMs: z.number().int().min(40).max(1000).optional(),
})
export type RemoteBinding = z.infer<typeof RemoteBindingSchema>
