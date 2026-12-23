/**
 * use-authed-source — the image source of a hub picture, the SAME object for as long as the
 * picture and its credential are the same. The web image fetches a source that carries headers
 * again whenever the object changes, and a second load during its fade leaves it invisible: a
 * card that redraws for another reason must not hand it a new one.
 */
import { useMemo } from 'react'
import { authedSource, type MediaUrls } from './media-urls.js'

export type AuthedSource = ReturnType<typeof authedSource>

export function useAuthedSource(
  uri: string | null,
  headersFor: MediaUrls['headersFor'],
): AuthedSource | null {
  // the credential is compared by value: the kit may answer a new object for the same header
  const headers = uri === null ? undefined : headersFor(uri)
  const key = headers === undefined ? '' : JSON.stringify(headers)
  return useMemo(
    () => (uri === null ? null : headers === undefined ? { uri } : { uri, headers }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is the headers, by value
    [uri, key],
  )
}
