/** What a view is asked about talking, and what it says. A page never gets a word of the hub to show. */
import type { MicrophoneTrouble, OpenMicrophone } from './microphone'
import type { AskForTalkSession } from './talk-request'

/** What a page has to give for its views to talk. */
export interface TalkOptions {
  /** The gated request of the talk plane. Only the page knows the address of the hub and the login. */
  readonly askForSession: AskForTalkSession
  /**
   * Default: the browser's microphone, which a page on plain http does not have. A page, or an app
   * around it, that has another one gives it here.
   */
  readonly openMicrophone?: OpenMicrophone
}

/** Call `start` in the touch itself: a browser gives its microphone only there. None of them throws. */
export interface TalkCommands {
  start(): void
  /** On release. The microphone is given back in this call, whatever the talk was doing. */
  stop(): void
}

/** Why a press would do nothing now. */
export type TalkObstacle =
  /** The page gave the view no `TalkOptions`. */
  | 'not-asked'
  /** This browser has no microphone for this page: it is not a secure one, or it is an old browser. */
  | 'no-microphone-access'
  /** The hub is too old. */
  | 'hub'
  /** The camera has no speaker, or this person may not talk through it: the hub does not say which. */
  | 'camera'
  /** The camera is not open yet, or not any more. */
  | 'not-open'
  /** It shows a recording. */
  | 'recording'

/** Why a press led to no talk. */
export type TalkRefusal =
  /** There was an obstacle, and `obstacle` names it. */
  | 'not-possible'
  /** Somebody else talks through the camera; also this person, on another device or in another tab. */
  | 'busy'
  | 'no-right'
  /** The camera cannot be talked to. */
  | 'camera'
  /** It sleeps on its battery. */
  | 'camera-asleep'
  /** The hub or the camera did not manage. */
  | 'failed'
  | 'no-answer'
  | MicrophoneTrouble

/** Why a talk that was on, or on its way, is over. */
export type TalkEnd =
  | 'released'
  /** Nothing was heard for some seconds. */
  | 'silence'
  /** The hub ends every talk after some minutes. */
  | 'time-limit'
  /** The hub does not know the talk any more. */
  | 'session-lost'
  | 'no-right'
  | 'connection-lost'
  | 'microphone-lost'
  | 'page-hidden'
  /** The view went into a recording. */
  | 'recording'
  /** The picture comes from another stream now, as after a change of quality. */
  | 'stream-changed'
  | 'view-closed'
  | 'failed'

/** For one line in the log. */
export interface TalkReport {
  /** The numeric device id. */
  readonly camera: number
  /** From the press to the word of the hub that it talks. `null`: it never did. */
  readonly startedAfterMs: number | null
  /** Frames of 40 ms. */
  readonly sent: number
  /** What a slow link did not take in time. */
  readonly dropped: number
  /** What the hub or the browser said, in its own words. Never for a person. */
  readonly detail: string | null
}

export type TalkState =
  | { readonly state: 'idle' }
  /** Pressed. Nothing is heard yet. */
  | { readonly state: 'starting' }
  /** What is said now is heard at the camera. */
  | { readonly state: 'talking' }
  | { readonly state: 'ended'; readonly reason: TalkEnd; readonly report: TalkReport }
  | {
      readonly state: 'refused'
      readonly reason: TalkRefusal
      /** When it is worth another try, at the latest. `null`: the hub did not say. */
      readonly retryAfterS: number | null
      readonly report: TalkReport
    }

/**
 * Told when either changes: the state of the last press, and whether another one would do something. Each
 * press ends with one `ended` or `refused`, told once: that is the line for the log. What a person is to
 * read of it the page keeps by itself, because an `idle` may follow at once.
 */
export type TalkNews = TalkState & {
  /** `null`: a press starts a talk. */
  readonly obstacle: TalkObstacle | null
}

/** An ending without the numbers. */
export type TalkOutcome =
  | { readonly state: 'ended'; readonly reason: TalkEnd }
  | { readonly state: 'refused'; readonly reason: TalkRefusal; readonly retryAfterS: number | null }
