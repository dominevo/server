/**
 * Stored generated automations stop reading the whole device listing on every
 * reconcile (#799).
 *
 * An automation generated before this read `deviceManager.listAll({})` — every
 * device, with its config — every 15 s to rebuild its stable-id map, twice when
 * it had guards with a `for`. The generator now holds the map in memory
 * (`StableIdDirectory`): one slim read, repeated only after a registry event.
 * This regenerates each stored automation from the recipe its code embeds; the
 * rules for what is left alone are in `regenerate-automations.ts`.
 */
import type { MigrationProcedureResult } from '@dominevo/types'
import type { CoreBlocksMigrationPorts } from './pump-cycle-split.js'
import {
  type GeneratorEdits,
  regenerateStoredAutomations,
  withoutGeneratorEdits,
} from './regenerate-automations.js'

export const AUTOMATION_STABLE_ID_DIRECTORY_ID =
  'core-blocks/2026-11-29-automation-stable-id-directory'

const SLICE_READ =
  'ctx.api.deviceState.getCapSlice.query({ deviceId, capName: cap, confirmed: true })'

const OLD_STABLE_FETCH =
  '      fetchStableIds: async () => {\n' +
  '        const all = await ctx.api.deviceManager.listAll.query({})\n' +
  '        return stableIdMapOf(all)\n' +
  '      },\n'

/** What this change edited in the generated code: [before, after]. */
const STABLE_ID_DIRECTORY_EDITS: GeneratorEdits = [
  ['  stableIdMapOf,\n', '  STABLE_ID_INVALIDATION_EVENTS,\n  StableIdDirectory,\n'],
  [
    '  async function refreshMirror(): Promise<void> {\n' +
      '    const report = await mirror.refresh({\n' +
      `      fetchSlice: (deviceId, cap) => ${SLICE_READ},\n` +
      OLD_STABLE_FETCH +
      '    })\n',
    '  // stable id → device id: read once and held; a registry event marks it stale and the\n' +
      '  // next reconcile reads it again (never the whole listing every 15 s, never its config)\n' +
      "  const stableIds = new StableIdDirectory(() => ctx.api.deviceManager.listAll.query({ projection: 'slim' }))\n" +
      '  async function refreshMirror(): Promise<void> {\n' +
      '    const report = await mirror.refresh(mirrorFetchers())\n',
  ],
  [OLD_STABLE_FETCH, '      fetchStableIds: () => stableIds.read(),\n'],
  [
    '    const mirrorReconcile = setInterval(() => {',
    '    for (const category of STABLE_ID_INVALIDATION_EVENTS) {\n' +
      '      disposers.push(ctx.eventBus.subscribe({ category }, () => stableIds.invalidate()))\n' +
      '    }\n' +
      '    const mirrorReconcile = setInterval(() => {',
  ],
]

/** The code the generator wrote for the same recipe before this change. */
export function beforeStableIdDirectory(current: string): string {
  return withoutGeneratorEdits(current, STABLE_ID_DIRECTORY_EDITS)
}

export function regenerateAutomationsStableIdDirectory(
  ports: CoreBlocksMigrationPorts,
): Promise<MigrationProcedureResult> {
  return regenerateStoredAutomations(ports, {
    earlier: (fresh) => [beforeStableIdDirectory(fresh)],
    leftMessage: 'automation left as it was: it still reads the whole device listing every 15 s',
    doneMessage: 'automation regenerated: it holds its stable-id map in memory',
  })
}
