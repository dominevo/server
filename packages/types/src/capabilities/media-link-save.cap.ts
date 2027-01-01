import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `media-link-save`: somebody who can turn the address of a video on the web into a file in a
 * folder of the library. A singleton: the addon that provides it is picked through the binding
 * (System, Capabilities). Media asks; it never fetches a video itself and knows no provider by name
 * (D1351).
 *
 * The request carries the address, where the file goes and what the person chose. It carries no
 * credential: the asker's API keys and account sign-ins are not part of the contract, and a
 * provider that needs one of its own keeps it in its own settings.
 *
 * Not the door a followed film or series uses: that one is pulled by the downloader
 * (`media-library.wanted` and `destination`) and has no provider to ask or to find missing.
 */

export const MEDIA_LINK_SAVE_QUALITIES = [
  'best',
  '2160p',
  '1080p',
  '720p',
  '480p',
  'audio',
] as const
export const MediaLinkSaveQualitySchema = z.enum(MEDIA_LINK_SAVE_QUALITIES)
export type MediaLinkSaveQuality = z.infer<typeof MediaLinkSaveQualitySchema>

export const MediaLinkSaveRequestSchema = z.object({
  /** The public address of the video, https only. */
  url: z.string().min(1).max(2048),
  /** The folder the file goes in: an absolute path inside a library folder. The provider creates it when missing. */
  folder: z.string().min(1).max(4096),
  /**
   * The title to name the file after, as the asker knows it; the provider may prefer its own.
   * UNTRUSTED TEXT from the site the video is on, with control and bidirectional characters
   * removed: a provider makes its own safe file name from it and never uses it as a path or in a command.
   */
  title: z.string().max(300).optional(),
  quality: MediaLinkSaveQualitySchema,
  /** Also save the subtitles the site offers, as sidecar files. */
  subtitles: z.boolean(),
  /** The person who asked, for the provider's own log and limits. */
  requestedBy: z.string().min(1),
})
export type MediaLinkSaveRequest = z.infer<typeof MediaLinkSaveRequestSchema>

export const MEDIA_LINK_SAVE_REFUSALS = [
  /** The provider does not save from this site. */
  'unsupported-link',
  /** The folder is outside what the provider may write. */
  'folder-refused',
  /** Too many requests wait already. */
  'busy',
  'unavailable',
] as const

export const MediaLinkSaveAnswerSchema = z.discriminatedUnion('accepted', [
  z.object({ accepted: z.literal(true), requestId: z.string().min(1) }),
  z.object({ accepted: z.literal(false), reason: z.enum(MEDIA_LINK_SAVE_REFUSALS) }),
])
export type MediaLinkSaveAnswer = z.infer<typeof MediaLinkSaveAnswerSchema>

export const MediaLinkSaveStatusSchema = z.object({
  state: z.enum(['waiting', 'saving', 'done', 'failed', 'unknown']),
  /** 0 to 100 while saving; `null` when not known. */
  percent: z.number().min(0).max(100).nullable(),
  /** The file written, once `done`. Shown to administrators only. */
  path: z.string().nullable(),
  /** Why it failed, in the provider's short words; never a credential. Shown to administrators only. */
  detail: z.string().nullable(),
})
export type MediaLinkSaveStatus = z.infer<typeof MediaLinkSaveStatusSchema>

export const mediaLinkSaveCapability = {
  name: 'media-link-save',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** Whether the provider can work now. A caller that finds no provider at all treats saving as absent. */
    describe: method(
      z.object({}),
      z.object({
        ready: z.boolean(),
        qualities: z.array(MediaLinkSaveQualitySchema).readonly(),
        subtitles: z.boolean(),
      }),
      { auth: 'admin', role: 'admin' },
    ),
    /** Take one request. The answer comes at once; the work goes on and `status` follows it. */
    save: method(MediaLinkSaveRequestSchema, MediaLinkSaveAnswerSchema, {
      auth: 'admin',
      role: 'admin',
      kind: 'mutation',
    }),
    /** Where one accepted request is. A request the provider no longer remembers is `unknown`. */
    status: method(z.object({ requestId: z.string().min(1) }), MediaLinkSaveStatusSchema, {
      auth: 'admin',
      role: 'admin',
    }),
  },
  vocabulary: {
    notOperatorFacing: 'saving a link is asked by the Media app, not a device action',
  },
} as const satisfies CapabilityDefinition

export type IMediaLinkSaveProvider = InferProvider<typeof mediaLinkSaveCapability>
