import { join } from 'node:path'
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

/** Never the chosen folder itself: other things live there. */
export function sessionsFolderOf(settings: ConversionSettings, dataDir: string): string {
  const chosen = settings.tempFolder.trim()
  return chosen === '' ? join(dataDir, OWN_FOLDER) : join(chosen, OWN_FOLDER_ELSEWHERE)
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
            'The film is repackaged while it plays, and its sound converted when needed. The picture is not touched and the file is not changed. Off: such a film cannot be played on that device.',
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
