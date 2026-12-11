/**
 * Which remote roles a code-library file can serve, by the SAME name → role
 * matching the whole-file import uses (`flipperRole`, SmartIR's command keys
 * and the on/off power rule of `smartIrDraft`). PURE and browser-safe.
 */
import type { IrPayload } from '../ir/ir-payload.js'
import { flipperRole } from './flipper-ir-draft.js'
import { smartIrRole } from './smartir-draft.js'

export type IrLibraryFormat = 'flipper' | 'smartir'

export interface IrLibraryCommand {
  readonly name: string
  readonly code: IrPayload
}

export interface IrLibraryCoverage {
  /** The asked roles the file serves, in the order they were asked. */
  readonly served: string[]
  /** The asked roles it does not. */
  readonly missing: string[]
}

function sameCode(a: IrPayload, b: IrPayload): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** Every role the file's commands fill, as the import would bind them. */
export function irLibraryRoles(
  format: IrLibraryFormat,
  commands: readonly IrLibraryCommand[],
): Set<string> {
  const roles = new Set<string>()
  if (format === 'smartir') {
    const on = commands.find((c) => c.name === 'on')
    const off = commands.find((c) => c.name === 'off')
    if (on !== undefined && off !== undefined && sameCode(on.code, off.code)) roles.add('power')
    else {
      if (on !== undefined) roles.add('power_on')
      if (off !== undefined) roles.add('power_off')
    }
  }
  for (const command of commands) {
    if (format === 'smartir' && (command.name === 'on' || command.name === 'off')) continue
    const role = format === 'flipper' ? flipperRole(command.name) : smartIrRole(command.name)
    if (role !== undefined) roles.add(role)
  }
  return roles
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
