import { isAbsolute, join } from 'node:path'
import type { ConfigUISchema } from '@dominevo/types'
import { z } from 'zod'

/** The capability that owns the cluster-scoped settings. */
export const SETTINGS_CAP = 'media-transcode'

/** The one folder this addon writes in and empties at start, in whichever place was chosen. */
const OWN_FOLDER = 'sessions'
const OWN_FOLDER_ELSEWHERE = 'dominevo-conversion'

/** Two at once do not slow the detection of a node that shares its graphics chip with it (D1282). */
export const DEFAULT_CONVERSIONS = 2
export const MOST_CONVERSIONS = 8
const ConversionsSchema = z.number().int().min(1).max(MOST_CONVERSIONS)
/**
 * Smaller pictures made at once (D1347). Measured in software on eight threads: three of the
 * heaviest kind (4K HDR to 720p) still run faster than the film plays, four do not. Two leaves
 * the third for the cameras and for an offline copy.
 */
export const DEFAULT_ENCODES = 2
const EncodesSchema = z.number().int().min(0).max(MOST_CONVERSIONS)

export const ConversionSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  /** A stored value that is no such number must not keep the addon from starting. */
  maxConversions: ConversionsSchema.catch(DEFAULT_CONVERSIONS).default(DEFAULT_CONVERSIONS),
  /** Of `maxConversions`, those that may make a smaller picture; `0`: this hub makes none. */
  maxEncodes: EncodesSchema.catch(DEFAULT_ENCODES).default(DEFAULT_ENCODES),
  /** `''`: the addon's own data folder. */
  tempFolder: z.string().default(''),
})
export type ConversionSettings = z.infer<typeof ConversionSettingsSchema>

/** What this addon remembers about where it writes. */
export const PlacesSchema = z.object({
  /** Names this hub's own folder in a chosen one, which another hub may have chosen too. */
  hubId: z.uuid(),
  /** The data folder the id was made in: with another one this is another hub (`hub-id.ts`). */
  dataDir: z.string(),
  /**
   * The folders somebody chose where files may still be: the next start empties this hub's own
   * folder in each. What was CHOSEN, never a path to delete.
   */
  chosen: z.array(z.string()),
})
export type Places = z.infer<typeof PlacesSchema>

/** This hub's own folder in a chosen one; `null` when `chosen` is not a full path. */
export function ownFolderIn(chosen: string, hubId: string): string | null {
  return isAbsolute(chosen) ? join(chosen, OWN_FOLDER_ELSEWHERE, hubId) : null
}

/** The addon's own folder in its data folder, used when none was chosen. */
export const dataSessionsFolder = (dataDir: string): string => join(dataDir, OWN_FOLDER)

/** Never the chosen folder itself: other things live there, another hub's films among them. */
export function sessionsFolderOf(
  settings: ConversionSettings,
  dataDir: string,
  hubId: string,
): string {
  // A relative path is refused when it is saved; one that got here anyway is not followed.
  return ownFolderIn(settings.tempFolder.trim(), hubId) ?? dataSessionsFolder(dataDir)
}

/** Refuse a folder that would depend on where the addon happens to run. */
export function assertTempFolder(value: unknown): void {
  if (typeof value !== 'string') return
  const chosen = value.trim()
  if (chosen !== '' && !isAbsolute(chosen))
    throw new Error(
      `The folder for temporary files must be a full path, from the root of the disk: "${chosen}" is not one.`,
    )
}

/** Refuse a number of conversions the addon would not follow. */
export function assertMaxConversions(value: unknown): void {
  if (value !== undefined && !ConversionsSchema.safeParse(value).success)
    throw new Error(
      `Conversions at the same time must be a whole number from 1 to ${String(MOST_CONVERSIONS)}.`,
    )
}

/** Refuse a number of smaller pictures the addon would not follow. */
export function assertMaxEncodes(value: unknown): void {
  if (value !== undefined && !EncodesSchema.safeParse(value).success)
    throw new Error(
      `Smaller pictures at the same time must be a whole number from 0 to ${String(MOST_CONVERSIONS)}.`,
    )
}

const KEY = 'media-transcode:mediaTranscodeAddon.clusterSettings.s_conversion'

export const CONVERSION_CLUSTER_SCHEMA: ConfigUISchema = {
  sections: [
    {
      id: 'conversion',
      title: 'Conversion',
      titleKey: `${KEY}.title`,
      description: 'For films a phone or a browser cannot play as they are.',
      descriptionKey: `${KEY}.description`,
      fields: [
        {
          type: 'boolean',
          key: 'enabled',
          label: 'Convert videos when needed',
          labelKey: `${KEY}.enabled.label`,
          description:
            'Repackages the film while it plays and converts its sound when needed. The picture and the file are not changed. Off: such a film can no longer be opened there; one already open goes on to its end.',
          descriptionKey: `${KEY}.enabled.description`,
          default: true,
        },
        {
          type: 'number',
          key: 'maxConversions',
          label: 'Conversions at the same time',
          labelKey: `${KEY}.maxConversions.label`,
          description:
            'For the whole hub; from three up, one person never takes the last one. When they slow the detection of the cameras down, new ones wait and the newest is stopped. A lower number ends no film that is open.',
          descriptionKey: `${KEY}.maxConversions.description`,
          min: 1,
          max: MOST_CONVERSIONS,
          step: 1,
          default: DEFAULT_CONVERSIONS,
        },
        {
          type: 'number',
          key: 'maxEncodes',
          label: 'Smaller pictures at the same time',
          labelKey: `${KEY}.maxEncodes.label`,
          description:
            'How many films may be watched at 720p, 480p or 360p at once: each is made by the processor of this hub while it plays. Of the conversions above, not in addition. 0: this hub makes none, and a film is watched as it is. One that is made slower than it plays is stopped and says so.',
          descriptionKey: `${KEY}.maxEncodes.description`,
          min: 0,
          max: MOST_CONVERSIONS,
          step: 1,
          default: DEFAULT_ENCODES,
        },
        {
          type: 'node-path',
          key: 'tempFolder',
          node: { kind: 'hub' },
          list: false,
          pick: 'directory',
          label: 'Folder for temporary files',
          labelKey: `${KEY}.tempFolder.label`,
          description:
            'Up to 5 GB, deleted when the film ends. Empty: the data folder of this hub. For films being opened from now on.',
          descriptionKey: `${KEY}.tempFolder.description`,
        },
      ],
    },
  ],
}
