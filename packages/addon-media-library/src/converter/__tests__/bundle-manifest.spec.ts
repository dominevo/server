/**
 * Media and its converter are one package with two entries and one runner (D1342).
 *
 * The converter keeps the addon id it had as a package of its own: settings, choices per node,
 * capability bindings and its data folder are keyed by that id, so nothing is migrated. A hub that
 * still holds the retired package beside this one must see it as superseded, by the rule the
 * loader applies.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { supersededBy } from '@dominevo/server/system'
import { resolveRunnerId } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

const EntrySchema = z.object({
  id: z.string(),
  entry: z.string(),
  execution: z.object({
    placement: z.enum(['hub-only', 'any-node', 'agent-only']),
    group: z.string().optional(),
  }),
  capabilities: z.array(z.object({ name: z.string() })),
  dataFolders: z
    .array(z.object({ path: z.string(), policy: z.string(), label: z.string() }))
    .optional(),
})
const ManifestSchema = z.object({
  name: z.string(),
  dominevo: z.object({ addons: z.array(EntrySchema) }),
})

const manifest = ManifestSchema.parse(
  JSON.parse(
    readFileSync(fileURLToPath(new URL('../../../package.json', import.meta.url)), 'utf8'),
  ),
)
const entryOf = (id: string): z.infer<typeof EntrySchema> => {
  const entry = manifest.dominevo.addons.find((addon) => addon.id === id)
  if (entry === undefined) throw new Error(`the package declares no "${id}"`)
  return entry
}

/** What the retired package declared in its last published version. */
const RETIRED = { name: '@dominevo/addon-media-transcode', addonIds: ['media-transcode'] }

describe('the media package', () => {
  it('ships the library and the converter, under the ids they always had', () => {
    expect(manifest.dominevo.addons.map((addon) => addon.id)).toEqual([
      'media-library',
      'media-transcode',
    ])
    expect(entryOf('media-transcode').capabilities).toEqual([{ name: 'media-transcode' }])
    expect(entryOf('media-transcode').entry).toBe('./dist/converter/media-transcode.addon.js')
  })

  it('runs both in one runner, which is neither addon', () => {
    const runners = manifest.dominevo.addons.map((addon) => resolveRunnerId(addon, addon.id))
    expect(new Set(runners).size).toBe(1)
    // A runner named after an addon would be taken for that addon by a caller stamp.
    expect(manifest.dominevo.addons.map((addon) => addon.id)).not.toContain(runners[0])
  })

  it('keeps the data folders of the converter out of a backup, as its own package did', () => {
    expect(entryOf('media-transcode').dataFolders).toEqual([
      { path: 'sessions', policy: 'never', label: expect.any(String) },
      { path: 'identity', policy: 'never', label: expect.any(String) },
      { path: 'offline', policy: 'never', label: expect.any(String) },
    ])
  })

  it('supersedes the retired converter package on a hub that holds both', () => {
    const bundle = {
      name: manifest.name,
      addonIds: manifest.dominevo.addons.map((addon) => addon.id),
    }
    expect(supersededBy(RETIRED, [RETIRED, bundle])).toBe('@dominevo/addon-media-library')
    expect(supersededBy(bundle, [RETIRED, bundle])).toBeNull()
  })
})
