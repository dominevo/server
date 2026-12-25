import { isAbsolute, join } from 'node:path'
import type { ConfigUISchema } from '@dominevo/types'
import { z } from 'zod'

/** The capability that owns the cluster-scoped settings. */
export const SETTINGS_CAP = 'media-transcode'

/** The one folder this addon writes in and empties at start, in whichever place was chosen. */
const OWN_FOLDER = 'sessions'
const OWN_FOLDER_ELSEWHERE = 'dominevo-conversion'

export const ConversionSettingsSchema = z.object({
  enabled: z.boolean().default(true),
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
