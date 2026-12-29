#!/usr/bin/env tsx
/**
 * The design catalogue has every widget the code draws, and none it does not (planning#1716).
 *
 * The dashboards: the widgets, styles and sizes of the code (the widget registry and the size tables of the
 * admin UI, read from their source) against `scripts/design/catalogue/dashboard-manifest.json`, then what a
 * person has to write for each: a name in `dashboard-names.ts` and a sample in `dashboard-samples.ts`.
 *
 * The native widgets are drawn by the viewer, which is another repository: `--native <dir>`, with the
 * pictures its render tests wrote, compares them with the names in `native-*.ts`. Without it the guard only
 * sees that no native entry is there twice.
 *
 * To fix: `npm run design:catalogue -- --update-manifest`, then the name and the sample it still asks for.
 * A table of the code that is not written out cannot be read: the guard fails, and says which.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import {
  type DashboardWidgetVariants,
  readDashboardCode,
} from './design/catalogue/code-registry.js'
import { dashboardEntries, staleNames } from './design/catalogue/dashboard-entries.js'
import { differenceOf, readDashboardManifest } from './design/catalogue/dashboard-manifest.js'
import { sampleOf } from './design/catalogue/dashboard-samples.js'
import { duplicatesIn } from './design/catalogue/model.js'
import { NATIVE_ENTRIES, nativeDifference, picturesIn } from './design/catalogue/native-entries.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const all = (lines: readonly string[], why: string): readonly string[] =>
  lines.map((line) => `${line}: ${why}`)

/** What only a person can add: names and samples. A word without a name throws, and says which. */
function dashboardTextProblems(manifest: readonly DashboardWidgetVariants[]): readonly string[] {
  try {
    const entries = dashboardEntries(manifest)
    const ids = [...entries.map(({ entry }) => entry), ...NATIVE_ENTRIES].map(({ id }) => id)
    const unsampled = entries.filter(({ variant }) => sampleOf(variant) === null)
    return [
      ...all(staleNames(manifest), 'in dashboard-names.ts, and the code does not have it any more'),
      ...all(
        unsampled.map(({ entry }) => entry.id),
        'has no sample in dashboard-samples.ts',
      ),
      ...all(duplicatesIn(ids), 'two entries have this id'),
    ]
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)]
  }
}

export function dashboardProblems(
  code: readonly DashboardWidgetVariants[],
  manifest: readonly DashboardWidgetVariants[],
): readonly string[] {
  const { missing, gone, twice } = differenceOf(code, manifest)
  return [
    ...all(missing, 'in the code, and not in the catalogue'),
    ...all(gone, 'in the catalogue, and the code does not have it any more'),
    ...all(twice, 'twice in the catalogue'),
    ...dashboardTextProblems(manifest),
  ]
}

/** `drawn`: the pictures of a render run, or `null` when none were given. */
export function nativeProblems(
  drawn: readonly string[] | null,
  entries = NATIVE_ENTRIES,
): readonly string[] {
  const { missing, gone, twice } = nativeDifference(drawn ?? [], entries)
  return [
    ...all(twice, 'this native picture is in two entries'),
    ...(drawn === null
      ? []
      : [
          ...all(missing, 'the viewer draws this native picture, and no entry has it'),
          ...all(gone, 'in a native entry, and the viewer does not draw it any more'),
        ]),
  ]
}

const UPDATE = 'npm run design:catalogue -- --update-manifest'
const FIX = `Run \`${UPDATE}\`, then add the names and samples it asks for (docs/ui/design-workflow.md).`
const FIX_UNREADABLE =
  'The code is read as text: write that table out in its file, as it was, or teach ' +
  `scripts/design/catalogue/code-registry.ts its new form. Then run \`${UPDATE}\` (docs/ui/design-workflow.md).`

export interface CatalogueVerdict {
  readonly problems: readonly string[]
  readonly fix: string
}

export function catalogueVerdict(
  readCode: () => readonly DashboardWidgetVariants[],
  manifest: readonly DashboardWidgetVariants[],
  drawn: readonly string[] | null,
): CatalogueVerdict {
  let code: readonly DashboardWidgetVariants[]
  try {
    code = readCode()
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error)
    return { problems: [why, ...nativeProblems(drawn)], fix: FIX_UNREADABLE }
  }
  return { problems: [...dashboardProblems(code, manifest), ...nativeProblems(drawn)], fix: FIX }
}

function main(): void {
  const { values } = parseArgs({ options: { native: { type: 'string' } } })
  const drawn = values.native === undefined ? null : picturesIn(values.native)
  const manifest = readDashboardManifest(ROOT)
  const { problems, fix } = catalogueVerdict(() => readDashboardCode(ROOT), manifest, drawn)
  if (problems.length > 0) {
    console.error(
      `check-design-catalogue: the design catalogue is not what the code draws:\n${problems.map((line) => `  ${line}`).join('\n')}\n${fix}`,
    )
    process.exitCode = 1
    return
  }
  const native = drawn === null ? 'native pictures not given' : `${drawn.length} native pictures`
  console.log(
    `check-design-catalogue: ${dashboardEntries(manifest).length} dashboard and ${NATIVE_ENTRIES.length} native entries, ${native}`,
  )
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main()
}
