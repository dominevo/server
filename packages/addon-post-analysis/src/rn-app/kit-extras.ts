/**
 * kit-extras — the optional text and hand-over exports of the viewer kit, resolved ONCE at module scope so a
 * hook that may be absent is never called conditionally. A viewer that has them gets the kit's rich text, its
 * native clipboard and a real file share; an older one keeps the app's own fallback (stripped text, the web
 * clipboard, the JSON shared as text).
 */
import * as kit from '@dominevo/viewer-kit'
import type { KitSendTestCall, KitShareMedia } from '@dominevo/viewer-kit'
import {
  supportsClipboard,
  supportsGallery,
  supportsShareMedia,
  supportsRichText,
  supportsSelector,
  supportsShareFile,
  supportsTestCall,
} from './nc-kit-gate.js'
import { copyText, shareJsonFile } from './share-content.js'

/** The kit hook never returns 'copied'; the fallback does, when the share sheet failed and the clipboard took it. */
export type ShareFileOutcome = 'shared' | 'downloaded' | 'copied' | 'failed'

export interface ClipboardApi {
  copy(text: string): Promise<boolean>
}

export interface ShareFileApi {
  share(file: { name: string; mimeType: string; text: string }): Promise<ShareFileOutcome>
}

function useFallbackClipboard(): ClipboardApi {
  return { copy: copyText }
}

function useFallbackShareFile(): ShareFileApi {
  return {
    share: async (file) => {
      const outcome = await shareJsonFile(file.name, file.text)
      return outcome === 'saved' ? 'downloaded' : outcome
    },
  }
}

/** The kit's rich text, or `undefined` on a viewer that has none (the caller draws the stripped text). */
export const KitRichText = supportsRichText(kit) ? kit.KitRichText : undefined

export const useClipboard: () => ClipboardApi =
  supportsClipboard(kit) && kit.useKitClipboard !== undefined
    ? kit.useKitClipboard
    : useFallbackClipboard

export const useShareFile: () => ShareFileApi =
  supportsShareFile(kit) && kit.useKitShareFile !== undefined
    ? kit.useKitShareFile
    : useFallbackShareFile

/** The viewer's one selector (host API 14), or `undefined` on a viewer that has none (the caller keeps its own list). */
export const KitSelector = supportsSelector(kit) ? kit.Selector : undefined

/** Host API 17: the test panel's group picker and call simulation exist. Resolved once, so the hook below is never called conditionally. */
export const HAS_TEST_CALL = supportsTestCall(kit)

function useAbsentTestCall(): KitSendTestCall {
  return { send: async () => ({ status: 'failed', error: '' }) }
}

/** The kit's `useKitSendTestCall`; on an older viewer a stand-in the page never reaches (it renders only when `HAS_TEST_CALL`). */
export const useSendTestCall: () => KitSendTestCall =
  HAS_TEST_CALL && kit.useKitSendTestCall !== undefined ? kit.useKitSendTestCall : useAbsentTestCall

/** The viewer's media gallery (host API 19), or `undefined` on a viewer that has none (the caller says so). */
export const KitMediaGallery = supportsGallery(kit) ? kit.MediaGallery : undefined

function useAbsentShareMedia(): KitShareMedia {
  return { share: async () => 'failed' }
}

/** The kit's `useKitShareMedia` (a file by URL through the share sheet); on an older viewer a stand-in that fails, so the gallery says it could not share. */
export const useShareMedia: () => KitShareMedia =
  supportsShareMedia(kit) && kit.useKitShareMedia !== undefined
    ? kit.useKitShareMedia
    : useAbsentShareMedia
