/**
 * Which remote roles a code-library file can serve. It is decided by running
 * the SAME draft the whole-file import runs (`smartIrDraft`, with
 * `flipperRole` for a Flipper file), so the on/off power rule, the SmartIR
 * source handling and a code that cannot be sent all answer exactly as an
 * import of that file would bind them. PURE and browser-safe.
 */
import type { z } from 'zod'
import type { IrLibraryFormatSchema } from '../capabilities/ir-library.cap.js'
import type { IrPayload } from '../ir/ir-payload.js'
import type { RemoteCommandGroup } from '../ir/smartir.js'
import { flipperRole } from './flipper-ir-draft.js'
import { smartIrDraft } from './smartir-draft.js'

export type IrLibraryFormat = z.infer<typeof IrLibraryFormatSchema>

export interface IrLibraryCommand {
  readonly name: string
  readonly group: RemoteCommandGroup
  readonly code: IrPayload
}

export interface IrLibraryCoverage {
  /** The asked roles the file serves, in the order they were asked. */
  readonly served: string[]
  /** The asked roles it does not. */
  readonly missing: string[]
}

/** Every role an import of the file would bind (a transmitter is not needed to ask). */
export function irLibraryRoles(
  format: IrLibraryFormat,
  commands: readonly IrLibraryCommand[],
): Set<string> {
  const draft = smartIrDraft(
    {
      commands: commands.map((c) => ({ name: c.name, group: c.group, payload: c.code })),
      interCommandDelayMs: 0,
    },
    { transmitterDeviceId: 0 },
    format === 'flipper' ? { roleOf: flipperRole } : {},
  )
  return new Set(Object.keys(draft.bindings))
}

export function irLibraryCoverage(
  format: IrLibraryFormat,
  commands: readonly IrLibraryCommand[],
  roleNames: readonly string[],
): IrLibraryCoverage {
  const roles = irLibraryRoles(format, commands)
  return {
    served: roleNames.filter((r) => roles.has(r)),
    missing: roleNames.filter((r) => !roles.has(r)),
  }
}
