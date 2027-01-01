/**
 * usePlayerSource — what the player is given to play: the file as the hub serves it, or a signed
 * link on a page of another origin, plus the chosen external subtitle carrying its delay. The
 * source is frozen once playback starts and dropped when playback fails, so a retry builds it anew.
 * It says where to start, so the player goes there by itself as soon as the file can play: an iPhone
 * still opens the top of the file and jumps from it, and may report 0 before it lands
 * (`media-player-wait`). A player reloads on any change of its source: the start is read once per file
 * and subtitle, and the object stays the same while they do. The hub's stream of the film, when it
 * takes over, is given the same start and the same subtitle file.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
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
  /**
   * No source now: something the start depends on has not answered (the saved position), or a TV
   * took the title and this player must let the file go.
   */
  readonly waiting: boolean
  /** Where the picture starts, read when a source is built. */
  readonly startAt: () => number
  readonly externalSub: ExternalSubtitle | null
  readonly delayMs: number
  /** The hub's stream in place of the file: `null` while it has nothing yet, absent for the file. */
  readonly stream?: VideoSource | null | undefined
}

export interface PlayerSource {
  /** False only when the link call itself failed or named no file. */
  readonly supported: boolean
  /** What to hand the player; `null` while there is nothing to play yet. */
  readonly source: VideoSource | null
  /** Where the chosen subtitle file is read, its delay applied; `null` with none or no address yet. */
  readonly subtitleUrl: string | null
  /** Ask for fresh links (a retry); nothing to do when the file is read directly. */
  readonly remint: () => void
  /** The start changed: the source, which may already wait behind a page that asks, is built anew. */
  readonly rebuild: () => void
  /** Playback failed: fresh links, the connected hub as origin, and a source built anew. */
  readonly failed: () => void
}

export function usePlayerSource({
  itemId,
  playPath,
  urls,
  waiting,
  startAt,
  externalSub,
  delayMs,
  stream,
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

  const subtitlePath =
    externalSub === null
      ? null
      : viaLinks
        ? (linkData?.subtitles[externalSub.id] ?? null)
        : externalSub.path
  const subtitleUrl =
    subtitlePath === null ? null : urls.resolve(externalSubtitlePath(subtitlePath, delayMs))

  // The file or the stream, plus the chosen external subtitle carrying its delay.
  const file = useMemo((): VideoSource | null => {
    // A link carries its own proof: a plain src, no headers.
    const own =
      playUrl === null ? null : viaLinks ? { uri: playUrl } : authedSource(playUrl, urls.headersFor)
    const base = stream === undefined ? own : stream
    if (base === null) return null
    if (externalSub === null || subtitleUrl === null) return base
    const track = externalTextTrack(externalSub, subtitleUrl)
    // A stream has a file beside it only in a browser, which sends what it sends with any request.
    if (stream !== undefined) return { ...base, textTracks: [track] }
    return withExternalTrack(base, track, viaLinks ? undefined : urls.headersFor(subtitleUrl))
  }, [playUrl, urls, externalSub, subtitleUrl, viaLinks, stream])
  const given = useRef<{
    readonly key: string
    readonly source: VideoSource
  } | null>(null)
  const key = file === null ? null : JSON.stringify(file)
  if (file === null || key === null) given.current = null
  else if (given.current?.key !== key) {
    const startMs = Math.round(startAt())
    given.current = {
      key,
      source: startMs > 0 ? { ...file, startPosition: startMs } : file,
    }
  }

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
    source: ready || stream !== undefined ? (given.current?.source ?? null) : null,
    subtitleUrl,
    remint,
    rebuild: () => setPlayUrl(null),
    failed: () => {
      // An expired link is the likeliest cause on a cross-origin page: mint a fresh one.
      remint()
      // A failed elected origin falls back to the connected hub at once.
      urls.reportOriginFailure()
      setPlayUrl(null)
    },
  }
}
