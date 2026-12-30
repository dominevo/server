/**
 * The live picture over the hub's own media protocol. It takes the place of the WebRTC player in a
 * page and looks the same: a picture on black, the still of the camera until it moves. A failure keeps
 * the last picture and is tried again here. For what is missing here it hands over, once, and its
 * owner draws the other player over the last picture.
 */
import type { MediaQuality, MediaViewSize } from '@dominevo/types/media-protocol'
import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react'
import type { HubLink } from '../connection'
import type { DecoderAnswers } from '../sink'
import type { TalkNews, TalkOptions } from '../talk'
import type { ClimbReport } from './climb'
import type { ClipNews } from './clip-news'
import { lastPictureOf } from './last-picture'
import { LiveSession } from './live-session'
import type { HandOverReason } from './reasons'
import type { LiveViewState, OpeningReport } from './session-types'
import type { SoundNews } from './sound-news'
import type { TimelineNews, ViewStart } from './timeline-news'
import type { Trouble } from './trouble-log'
import type { OpenedPicture } from './view-stream'

export interface MediaLivePlayerProps {
  /** The connection of the page. It outlives this player. */
  readonly link: HubLink
  /** The numeric device id. */
  readonly camera: number
  readonly quality: MediaQuality
  /**
   * Read once, when the view starts. Default: live. Later it is `timeline` of the session, or `clip`. A
   * clip is opened for a person only, and once: a new `link` with the same one does not open it again.
   */
  readonly start?: ViewStart
  /** Asked only on a hub that does not decide "Automatic" itself. */
  readonly measureLink: () => Promise<number | undefined>
  /**
   * The one switch for the sound. Default: muted. In the touch that unmutes it, call `setMuted` of the
   * session as well: a browser may want that, and this arrives a moment later.
   */
  readonly isMuted?: boolean
  /** Read once, when the view starts: `talk` of the session talks with it, in the touch itself. */
  readonly talk?: TalkOptions
  /** Shared by the players of a page. */
  readonly answers?: DecoderAnswers
  /** Shown until the first picture is drawn. */
  readonly posterUrl?: string | null
  /** Each new value asks for the picture again. */
  readonly reconnectSignal?: number
  /**
   * A person opened this view, or sent the newest `reconnectSignal`: a camera that sleeps on its battery
   * is woken for them. `false`: the page does it by itself. Default: a person.
   */
  readonly isAsked?: boolean
  readonly className?: string
  readonly onVideoElement?: (video: HTMLVideoElement | null) => void
  readonly onSession?: (session: LiveSession | null) => void
  readonly onState?: (state: LiveViewState) => void
  readonly onServed?: (picture: OpenedPicture) => void
  readonly onDrawn?: (report: OpeningReport) => void
  readonly onClimb?: (report: ClimbReport) => void
  readonly onSound?: (news: SoundNews) => void
  readonly onTalk?: (news: TalkNews) => void
  readonly onTimeline?: (news: TimelineNews) => void
  readonly onClip?: (news: ClipNews) => void
  readonly onTrouble?: (trouble: Trouble) => void
  readonly onHandOver: (
    reason: HandOverReason,
    detail: string | null,
    report: OpeningReport,
  ) => void
}

const surfaceOf = (video: HTMLVideoElement): number | null => {
  const { width, height } = video.getBoundingClientRect()
  return width > 0 ? Math.max(width, height) * window.devicePixelRatio : null
}

const sizeOf = (video: HTMLVideoElement): MediaViewSize | null => {
  const { width, height } = video.getBoundingClientRect()
  return width > 0 && height > 0 ? { width, height } : null
}

const isSameClip = (one: ViewStart | undefined, other: ViewStart | undefined): boolean =>
  one?.kind === 'clip' &&
  other?.kind === 'clip' &&
  one.clipId === other.clipId &&
  one.provider === other.provider &&
  one.camera === other.camera &&
  one.offsetMs === other.offsetMs

/** The last is WebKit's own, for both ways. */
const OUTSIDE_EVENTS = [
  'enterpictureinpicture',
  'leavepictureinpicture',
  'webkitpresentationmodechanged',
] as const

const isWatchedOutside = (video: HTMLVideoElement): boolean =>
  document.pictureInPictureElement === video ||
  Reflect.get(video, 'webkitPresentationMode') === 'picture-in-picture'

export function MediaLivePlayer(props: MediaLivePlayerProps): ReactElement {
  const { link, camera, quality, posterUrl, reconnectSignal = 0, className = '' } = props
  const isMuted = props.isMuted !== false
  const latest = useRef(props)
  latest.current = props
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const sessionRef = useRef<LiveSession | null>(null)
  const signalRef = useRef(reconnectSignal)
  /** The hub was asked for this one. */
  const openedRef = useRef<ViewStart | undefined>(undefined)
  const [isDrawn, setDrawn] = useState(false)
  /** The last picture of a video element that was emptied. */
  const [still, setStill] = useState<string | null>(null)
  /** Until a picture comes again: not even the still from before. */
  const [isDenied, setDenied] = useState(false)

  const holdVideo = useCallback((video: HTMLVideoElement | null): void => {
    // React writes `muted` as a property only: a page may not start a picture that could be heard.
    if (video !== null) video.muted = true
    videoRef.current = video
    latest.current.onVideoElement?.(video)
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (video === null) return undefined
    setDrawn(false)
    setStill(null)
    setDenied(false)
    const { answers, start, talk } = latest.current
    const session = new LiveSession({
      link,
      video,
      camera,
      quality: latest.current.quality,
      isMuted: latest.current.isMuted !== false,
      isAsked: latest.current.isAsked !== false && !isSameClip(start, openedRef.current),
      ...(answers === undefined ? {} : { answers }),
      ...(start === undefined ? {} : { start }),
      ...(talk === undefined ? {} : { talk }),
      measureLink: () => latest.current.measureLink(),
      surfacePx: () => surfaceOf(video),
      viewSize: () => sizeOf(video),
      events: {
        state: (state) => {
          if (state.state === 'playing') {
            setStill(null)
            setDenied(false)
          }
          latest.current.onState?.(state)
        },
        served: (picture) => latest.current.onServed?.(picture),
        drawn: (report) => {
          setDrawn(true)
          latest.current.onDrawn?.(report)
        },
        sound: (news) => latest.current.onSound?.(news),
        talk: (news) => latest.current.onTalk?.(news),
        timeline: (news) => latest.current.onTimeline?.(news),
        clip: (news) => latest.current.onClip?.(news),
        climbed: (report) => latest.current.onClimb?.(report),
        trouble: (trouble) => latest.current.onTrouble?.(trouble),
        // Emptied twice before a new picture: the first still is the last picture.
        blanked: () => setStill((before) => before ?? lastPictureOf(video)),
        denied: () => {
          setStill(null)
          setDenied(true)
        },
        handOver: (...said) => latest.current.onHandOver(...said),
      },
    })
    sessionRef.current = session
    latest.current.onSession?.(session)
    const onVisibility = (): void => {
      if (document.hidden) session.pageHidden()
      if (!document.hidden) session.visible()
      else if (!isWatchedOutside(video)) session.hidden()
    }
    // The small window opens and closes over a page that stays hidden: nothing else tells.
    const onOutside = (): void => {
      if (document.hidden && isWatchedOutside(video)) session.visible()
      else onVisibility()
    }
    const listeners = new AbortController()
    const { signal } = listeners
    document.addEventListener('visibilitychange', onVisibility, { signal })
    for (const event of OUTSIDE_EVENTS) video.addEventListener(event, onOutside, { signal })
    const sizes =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => session.resized())
    sizes?.observe(video)
    window.addEventListener('online', () => session.tryNow(), { signal })
    onVisibility()
    session.start()
    return () => {
      listeners.abort()
      sizes?.disconnect()
      sessionRef.current = null
      latest.current.onSession?.(null)
      if (session.hasAskedForClip) openedRef.current = start
      session.close()
    }
  }, [link, camera])

  useEffect(() => sessionRef.current?.setQuality(quality), [quality])

  useEffect(() => sessionRef.current?.setMuted(isMuted), [isMuted])

  useEffect(() => {
    if (signalRef.current === reconnectSignal) return
    signalRef.current = reconnectSignal
    sessionRef.current?.reconnect(latest.current.isAsked !== false)
  }, [reconnectSignal])

  const cover = isDenied ? null : (still ?? (isDrawn ? null : posterUrl))

  return (
    <div className={`relative isolate bg-black overflow-hidden ${className}`}>
      <video
        ref={holdVideo}
        className="w-full h-full object-contain relative z-0"
        autoPlay
        muted
        playsInline
      />
      {cover != null && cover !== '' && (
        <img
          src={cover}
          alt=""
          className="absolute inset-0 w-full h-full object-contain z-[5] transform-gpu pointer-events-none"
        />
      )}
    </div>
  )
}
