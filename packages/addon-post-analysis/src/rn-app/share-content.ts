/**
 * share-content — the three things the entry detail sends out of the app, through what the host already
 * has: the system clipboard where there is one (the web; the kit and the host's react-native expose none on
 * a phone), the react-native share sheet for text, and a Blob download for a JSON file on the web. Each says
 * whether it worked, so the caller tells the person; none throws.
 */
import { Share } from 'react-native'

export type SendOutcome = 'copied' | 'shared' | 'saved' | 'failed'

/** The system clipboard, where the host has one. */
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || navigator.clipboard === undefined) return false
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** The share sheet; where it is not offered (a desktop browser without `navigator.share`), the clipboard. */
export async function shareText(text: string, title: string): Promise<SendOutcome> {
  try {
    await Share.share({ message: text, title })
    return 'shared'
  } catch {
    return (await copyText(text)) ? 'copied' : 'failed'
  }
}

/**
 * A JSON file. The web saves a real `.json` (a Blob link); a phone has no file-from-data share in the kit,
 * so it shares the JSON as text and the share sheet's own "copy" / "save to files" take it from there.
 */
export async function shareJsonFile(fileName: string, json: string): Promise<SendOutcome> {
  if (typeof document !== 'undefined' && typeof URL !== 'undefined' && typeof Blob !== 'undefined') {
    try {
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = fileName
      link.click()
      URL.revokeObjectURL(url)
      return 'saved'
    } catch {
      return shareText(json, fileName)
    }
  }
  return shareText(json, fileName)
}
