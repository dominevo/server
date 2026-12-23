/**
 * usePlayerSource — what the player is given to play: the file as the hub serves it, or a signed
 * link on a page of another origin, plus the chosen external subtitle carrying its delay. The
 * source is frozen once playback starts and dropped when playback fails, so a retry builds it anew.
 */
import { useEffect, useMemo, useState } from 'react'
import { Platform } from 'react-native'
import type { MediaItemDetail } from './media-model.js'
import {
  externalSubtitlePath,
  externalTextTrack,
  type PlayerSource as VideoSource,
  withExternalTrack,
} from './media-subtitles.js'
import {
  authedSource,
  linksNeedRemint,
  pageOrigin,
  playsViaLinks,
  type MediaUrls,
} from './media-urls.js'
import { usePlaybackLinks } from './use-media.js'

type ExternalSubtitle = MediaItemDetail['externalSubtitles'][number]

export interface PlayerSourceInput {
  readonly itemId: string
  /** The file's hub path; `null` until the item answered or when it has none. */
  readonly playPath: string | null
  readonly urls: MediaUrls
  /** Something the start depends on has not answered (the saved position): no source yet. */
  readonly waiting: boolean
  readonly externalSub: ExternalSubtitle | null
  readonly delayMs: number
}

export interface PlayerSource {
  /** False only when the link call itself failed or named no file. */
  readonly supported: boolean
  /** What to hand the player; `null` while there is nothing to play yet. */
  readonly source: VideoSource | null
  /** Ask for fresh links (a retry); nothing to do when the file is read directly. */
  readonly remint: () => void
  /** Playback failed: fresh links, the connected hub as origin, and a source built anew. */
  readonly failed: () => void
}

export function usePlayerSource({
  itemId,
  playPath,
  urls,
  waiting,
  externalSub,
  delayMs,
}: PlayerSourceInput): PlayerSource {
  // A page on another origin than the hub plays from signed links: its <video> can send no credential.
  const viaLinks = playsViaLinks({
    platform: Platform.OS,
    serverUrl: urls.serverUrl,
    pageOrigin: pageOrigin(),
  })
  const links = usePlaybackLinks(itemId, viaLinks)
  const linkData = links.data ?? null
  const supported = !viaLinks || !(links.isError || (links.isSuccess && linkData === null))
  const url = urls.resolve(viaLinks ? (linkData?.video ?? null) : playPath)
  // The picture waits for the saved position so the file never starts at 0 first.
  const ready = url !== null && urls.settled && !waiting
  // The source is frozen once playback starts: the origin election landing late must not restart the picture.
  const [playUrl, setPlayUrl] = useState<string | null>(null)
  useEffect(() => {
    if (playUrl === null && ready) setPlayUrl(url)
  }, [playUrl, ready, url])

  // The file, plus the chosen external subtitle carrying its delay.
  const videoSource = useMemo(() => {
    if (playUrl === null) return null
    // A link carries its own proof: a plain src, no headers.
    const base = viaLinks ? { uri: playUrl } : authedSource(playUrl, urls.headersFor)
    if (externalSub === null) return base
    const subPath = viaLinks ? (linkData?.subtitles[externalSub.id] ?? null) : externalSub.path
    if (subPath === null) return base
    const subUrl = urls.resolve(externalSubtitlePath(subPath, delayMs))
    if (subUrl === null) return base
    return withExternalTrack(
      base,
      externalTextTrack(externalSub, subUrl),
      viaLinks ? undefined : urls.headersFor(subUrl),
    )
  }, [playUrl, urls, externalSub, delayMs, viaLinks, linkData])

  // Links about to expire are replaced before a playback starts on them.
  useEffect(() => {
    if (!viaLinks || playUrl !== null || linkData === null || links.isFetching) return
    if (linksNeedRemint(linkData.expiresAt, Date.now())) void links.refetch()
  }, [viaLinks, playUrl, linkData, links])

  const remint = (): void => {
    if (viaLinks) void links.refetch()
  }
  return {
    supported,
    source: ready ? videoSource : null,
    remint,
    failed: () => {
      // An expired link is the likeliest cause on a cross-origin page: mint a fresh one.
      remint()
      // A failed elected origin falls back to the connected hub at once.
      urls.reportOriginFailure()
      setPlayUrl(null)
    },
  }
}
