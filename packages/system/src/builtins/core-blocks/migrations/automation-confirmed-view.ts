/**
 * Stored generated automations move to the CONFIRMED view (D1061).
 *
 * An automation generated before D1061 read a device's slice in the effective
 * view: a command the hub still holds read as already done, so a condition on
 * it could pass before the device acted. The generator now asks for the
 * device's word. This regenerates each stored automation from the recipe its
 * code embeds (`AUTOMATION_RECIPE`), exactly as saving it in the editor would.
 *
 * What is regenerated and what is left alone: `regenerate-automations.ts`. The
 * code this migration recognises is what the generator wrote before D1061 —
 * which is also before every later generator change, so those are taken back
 * out first (`beforeStableIdDirectory`).
 */
import type { MigrationProcedureResult } from '@dominevo/types'
import { beforeStableIdDirectory } from './automation-stable-id-directory.js'
import type { CoreBlocksMigrationPorts } from './pump-cycle-split.js'
import {
  type GeneratorEdits,
  regenerateStoredAutomations,
  withoutGeneratorEdits,
} from './regenerate-automations.js'

export const AUTOMATION_CONFIRMED_VIEW_ID = 'core-blocks/2026-11-17-automation-confirmed-view'

/** What D1061 changed in the generated code: [before, after]. */
const D1061_EDITS: GeneratorEdits = [
  [
    'ctx.api.deviceState.getCapSlice.query({ deviceId, capName: cap })',
    'ctx.api.deviceState.getCapSlice.query({ deviceId, capName: cap, confirmed: true })',
  ],
  [
    "          mirror.apply(deviceId, capName, data['slice'])\n" +
      "          guardMirror.apply(deviceId, capName, data['slice'])",
    '          // what the device reported: a held command is never a condition (D1061)\n' +
      "          const slice = data['confirmed'] ?? data['slice']\n" +
      '          mirror.apply(deviceId, capName, slice)\n' +
      '          guardMirror.apply(deviceId, capName, slice)',
  ],
]

/** The code the generator wrote for the same recipe before D1061. */
export function beforeConfirmedView(current: string): string {
  return withoutGeneratorEdits(beforeStableIdDirectory(current), D1061_EDITS)
}

export function regenerateAutomationsConfirmedView(
  ports: CoreBlocksMigrationPorts,
): Promise<MigrationProcedureResult> {
  return regenerateStoredAutomations(ports, {
    earlier: (fresh) => [beforeConfirmedView(fresh)],
    leftMessage: 'automation left as it was: not moved to the confirmed view',
    doneMessage: 'automation regenerated: it reads the confirmed view (D1061)',
  })
}
