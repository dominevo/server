/**
 * What the catalogue says of the dashboards: `dashboard-manifest.json`, written from the code by
 * `npm run design:catalogue -- --update-manifest` and committed, so that a new widget, style or size
 * shows in the change that brings it. The guard compares it with the code.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import type { DashboardWidgetVariants } from './code-registry.js'
import { duplicatesIn } from './model.js'

export const DASHBOARD_MANIFEST_FILE = 'scripts/design/catalogue/dashboard-manifest.json'

const SizeSchema = z.string().regex(/^\d+x\d+$/)
const ManifestSchema = z.object({
  about: z.string(),
  widgets: z.array(
    z.object({
      id: z.string(),
      placedOnly: z.boolean(),
      variants: z.array(
        z.object({
          style: z.string().nullable(),
          kind: z.string().nullable(),
          sizes: z.array(SizeSchema),
        }),
      ),
    }),
  ),
})

const ABOUT =
  'Written from the code by `npm run design:catalogue -- --update-manifest`; checked by scripts/check-design-catalogue.ts.'

/** As the formatter leaves it: a list of sizes stays on one line. */
export const manifestText = (widgets: readonly DashboardWidgetVariants[]): string =>
  `${JSON.stringify({ about: ABOUT, widgets }, null, 2).replace(
    /\[\s+("[^\]{}]*")\s+\]/g,
    (_all, words: string) => `[${words.replace(/\s+/g, ' ')}]`,
  )}\n`

export function parseDashboardManifest(text: string): readonly DashboardWidgetVariants[] {
  return ManifestSchema.parse(JSON.parse(text)).widgets
}

export const readDashboardManifest = (root: string): readonly DashboardWidgetVariants[] =>
  parseDashboardManifest(readFileSync(path.join(root, DASHBOARD_MANIFEST_FILE), 'utf8'))

/** One line for each thing a dashboard can hold: `device-tile, style control, light, 2x3`. */
export function linesOf(widgets: readonly DashboardWidgetVariants[]): readonly string[] {
  return widgets.flatMap(({ id, placedOnly, variants }) => [
    `widget "${id}"${placedOnly ? ' (only on existing pages)' : ''}`,
    ...variants.flatMap(({ style, kind, sizes }) =>
      sizes.map((size) =>
        [
          `widget "${id}"`,
          style === null ? 'no style' : `style "${style}"`,
          ...(kind === null ? [] : [`kind "${kind}"`]),
          `size ${size}`,
        ].join(', '),
      ),
    ),
  ])
}

export interface ManifestDifference {
  /** In the code and not in the manifest. */
  readonly missing: readonly string[]
  /** In the manifest, and the code does not have it any more. */
  readonly gone: readonly string[]
  readonly twice: readonly string[]
}

export function differenceOf(
  code: readonly DashboardWidgetVariants[],
  manifest: readonly DashboardWidgetVariants[],
): ManifestDifference {
  const inCode = linesOf(code)
  const inManifest = linesOf(manifest)
  const codeSet = new Set(inCode)
  const manifestSet = new Set(inManifest)
  return {
    missing: inCode.filter((line) => !manifestSet.has(line)),
    gone: inManifest.filter((line) => !codeSet.has(line)),
    twice: duplicatesIn(inManifest),
  }
}
