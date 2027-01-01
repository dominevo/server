/**
 * The administrator's YouTube settings: a form of its own, under the `media-youtube` capability, so
 * the library's form and the pages the app draws from it are not touched. The key and the client secret are declared secret by TYPE, so they live in
 * the keychain and the form shows only that they are set.
 */
import type { ConfigUISchema, YoutubeKeyCheck } from '@dominevo/types'
import { z } from 'zod'
import type { YoutubeSettings } from './reads.js'

const K = 'media-library:mediaLibraryAddon.clusterSettings'

/** The capability the YouTube settings belong to. */
export const YOUTUBE_SETTINGS_CAP = 'media-youtube'

export const YoutubeSettingsSchema = z.object({
  /** The home's own Google API key (YouTube Data API v3). One key is in use at a time. */
  youtubeApiKey: z.string().meta({ secret: true }).default(''),
  /** Which Google OAuth client the id and secret below belong to. */
  youtubeClientKind: z.enum(['tv', 'web']).default('tv'),
  youtubeClientId: z.string().default(''),
  youtubeClientSecret: z.string().meta({ secret: true }).default(''),
  /** Off by default: YouTube's terms forbid an API client to download. */
  youtubeSaveToLibrary: z.boolean().default(false),
})
export type YoutubeStoredSettings = z.infer<typeof YoutubeSettingsSchema>

export function youtubeSettingsOf(settings: YoutubeStoredSettings): YoutubeSettings {
  return {
    apiKey: settings.youtubeApiKey.trim(),
    clientKind: settings.youtubeClientKind,
    clientId: settings.youtubeClientId.trim(),
    clientSecret: settings.youtubeClientSecret.trim(),
    saveEnabled: settings.youtubeSaveToLibrary,
  }
}

/** The key check in words, for the settings button. Never holds the key. */
export function keyCheckMessage(check: YoutubeKeyCheck): string {
  const because = check.detail === null ? '' : ` (${check.detail})`
  switch (check.result) {
    case 'works':
      return 'The key works: Google answered.'
    case 'no-key':
      return 'No key is saved yet. Paste the key, save, then check again.'
    case 'key-refused':
      return `Google refused the key${because}. Check that it was copied whole, that it has not expired, and that it is not restricted to other addresses or apps.`
    case 'api-not-enabled':
      return `The key is accepted, but "YouTube Data API v3" is not enabled in its Google project${because}. Enable it at console.cloud.google.com (APIs and services, Library), wait a few minutes, then check again.`
    case 'reads-finished':
      return `The key works, but its reads for today are used up${because}. They come back at midnight Pacific Time.`
    case 'unreachable':
      return `Google could not be reached${because}. Nothing can be said about the key: try again later.`
  }
}

export const YOUTUBE_CLUSTER_SCHEMA: ConfigUISchema = {
  sections: [
    {
      id: 'youtube',
      title: 'YouTube',
      titleKey: `${K}.s_youtube.title`,
      description:
        'YouTube inside the Media app, through your own free Google API key: create a project at console.cloud.google.com, enable "YouTube Data API v3" and make an API key. Google gives each key 100 searches and 10,000 other reads a day for the whole home. Use one key: several keys to get more searches are against Google’s terms.',
      descriptionKey: `${K}.s_youtube.description`,
      fields: [
        {
          type: 'password',
          key: 'youtubeApiKey',
          label: 'Google API key',
          labelKey: `${K}.s_youtube.youtubeApiKey.label`,
          description:
            'Stored in the keychain. It can be replaced at any time: followed channels and what was already read stay, and each key keeps its own counts of the day.',
          descriptionKey: `${K}.s_youtube.youtubeApiKey.description`,
        },
        {
          type: 'addon-action-button',
          addonId: 'media-library',
          key: '__youtube-check-key',
          label: 'Check the key',
          labelKey: `${K}.s_youtube.__youtube-check-key.label`,
          description:
            'Asks Google one thing with the saved key and says whether it works. Save first. Costs one read.',
          descriptionKey: `${K}.s_youtube.__youtube-check-key.description`,
          buttonLabel: 'Check',
          action: 'youtubeCheckKey',
          successMessage: '{message}',
        },
        {
          type: 'boolean',
          key: 'youtubeSaveToLibrary',
          label: 'Allow "Save to the library"',
          labelKey: `${K}.s_youtube.youtubeSaveToLibrary.label`,
          description:
            'Off by default. YouTube’s terms forbid downloading its videos, and Google may block your key if you do. When on, the Media app offers to save a video to the library, and the copy is made by the addon that saves links (System, Capabilities, "media-link-save"). With no such addon installed nothing is offered.',
          descriptionKey: `${K}.s_youtube.youtubeSaveToLibrary.description`,
        },
      ],
    },
    {
      id: 'youtubeAccount',
      title: 'YouTube: sign in with Google (optional)',
      titleKey: `${K}.s_youtubeAccount.title`,
      description:
        'Only for people who want to see their own YouTube subscriptions in Media; each person links their own account, read-only. Create an OAuth client in the same Google project as the key. If this server has a public https address (Network page), create a "Web application" client and paste the return address the Media app shows in its YouTube settings: people then sign in on Google’s page. Without a public address, create a "TVs and Limited Input devices" client: people type a short code on google.com/device. The two types are not interchangeable. Publish the project’s consent screen, or Google ends every sign-in after 7 days.',
      descriptionKey: `${K}.s_youtubeAccount.description`,
      fields: [
        {
          type: 'select',
          key: 'youtubeClientKind',
          label: 'Client type',
          labelKey: `${K}.s_youtubeAccount.youtubeClientKind.label`,
          default: 'tv',
          options: [
            {
              value: 'tv',
              label: 'TVs and Limited Input devices (a code)',
              labelKey: `${K}.s_youtubeAccount.youtubeClientKind.o_tv`,
            },
            {
              value: 'web',
              label: 'Web application (needs a public https address)',
              labelKey: `${K}.s_youtubeAccount.youtubeClientKind.o_web`,
            },
          ],
        },
        {
          type: 'text',
          key: 'youtubeClientId',
          label: 'Client ID',
          labelKey: `${K}.s_youtubeAccount.youtubeClientId.label`,
        },
        {
          type: 'password',
          key: 'youtubeClientSecret',
          label: 'Client secret',
          labelKey: `${K}.s_youtubeAccount.youtubeClientSecret.label`,
          description: 'Stored in the keychain.',
          descriptionKey: `${K}.s_youtubeAccount.youtubeClientSecret.description`,
        },
      ],
    },
  ],
}
