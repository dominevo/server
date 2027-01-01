/**
 * The state a screen spec drives and reads: what the fake hub answers, what the shell was told
 * (header claims, immersive), and which navigation calls the screens made. One module instance is
 * shared by the stand-ins for the kit and for react-navigation.
 */
import type { ReactNode } from 'react'

export type HubAnswer = unknown | ((input: Readonly<Record<string, unknown>>) => unknown)

export interface HeaderClaim {
  readonly form?: 'root' | 'inner'
  readonly title?: string
  readonly overlay?: boolean
  readonly actions?: readonly {
    readonly id: string
    readonly icon: string
    readonly label: string
    readonly onPress: () => void
  }[]
}

export interface NavCall {
  readonly method: string
  readonly args: readonly unknown[]
}

/** The callbacks of one gesture recogniser, as the screen gave them. */
export interface PanConfig {
  readonly onStartShouldSetPanResponderCapture?: () => boolean
  readonly onPanResponderGrant?: (e: {
    nativeEvent: { locationX: number; locationY: number; pageY?: number }
  }) => void
  readonly onPanResponderMove?: (
    e: { nativeEvent?: { pageY?: number } },
    g: { dx: number; dy: number },
  ) => void
  readonly onPanResponderRelease?: (e: unknown, g: { dx: number; dy: number }) => void
  readonly onPanResponderTerminate?: () => void
  readonly onPanResponderTerminationRequest?: () => boolean
}

export interface FakeHost {
  /** `mediaLibrary.getItem` → value, or a function of the input (a thrown error fails the call). */
  hub: Record<string, HubAnswer>
  mutations: { method: string; input: Readonly<Record<string, unknown>> }[]
  header: HeaderClaim | null
  /** Every distinct spec object a screen claimed the bar with (identity matters to the shell). */
  claims: HeaderClaim[]
  immersive: boolean
  navCalls: NavCall[]
  hostBack: (() => boolean) | null
  /** Set while a screen holds its own removal: call it with the action that would remove it. */
  removalGuard: ((action: unknown) => void) | null
  confirms: { title: string }[]
  /** What the last question said under its title. */
  confirmMessage: string | null
  /** What the person answers a question with (yes unless a spec says no). */
  confirmAnswer: boolean
  notices: { title: string; dismissLabel: string | null; message?: string }[]
  mediaOrigin: { origin: string | null; ready: boolean; reportFailure: () => void }
  focused: boolean
  /** What the last `<AppSections>` was given (the stand-in renders only the active section). */
  appSections: { ids: string[]; labels: string[]; icons: string[]; initial: string | null } | null
  /** What the hub says about the signed-in user (`auth.me`); the kit's `useKitIsAdmin` reads it. */
  isAdmin: boolean
  /** The props of the last `<Video>` the player rendered, and every source uri it was given. */
  video: {
    onError?: (e: unknown) => void
    onLoad?: (data: {
      duration: number
      audioTracks: readonly unknown[]
      textTracks: readonly unknown[]
    }) => void
    onProgress?: (data: { currentTime: number }) => void
    onEnd?: () => void
    onBuffer?: (data: { isBuffering: boolean }) => void
    onAudioBecomingNoisy?: () => void
    onPictureInPictureStatusChanged?: (data: { isActive: boolean }) => void
    source?: { uri?: string; startPosition?: number; textTracks?: readonly unknown[] }
    selectedTextTrack?: unknown
    paused?: boolean
    volume?: number
    muted?: boolean
  } | null
  /** Every position the player asked its picture to jump to, in seconds. */
  seeks: number[]
  /** The gesture recognisers the screens created, in order (the stand-in runs none). */
  panResponders: PanConfig[]
  videoSources: string[]
  /** How many players were ever put on the page, and how many are there now. */
  videosMounted: number
  videosOpen: number
  /** What the app wrote to the shell's log. */
  logs: { level: string; message: string; data: unknown }[]
  /** The kit's per-hub, per-person store on this device (`useKitStorage`), every namespace in one map. */
  kitStorage: Map<string, string>
  /** The name the hub knows this phone by (`useKitPushStatus`); `null` when the shell has none. */
  deviceName: string | null
}

export function freshHost(): FakeHost {
  return {
    hub: {},
    mutations: [],
    header: null,
    claims: [],
    immersive: false,
    navCalls: [],
    hostBack: null,
    removalGuard: null,
    confirms: [],
    confirmMessage: null,
    confirmAnswer: true,
    notices: [],
    mediaOrigin: { origin: 'https://hub.example', ready: true, reportFailure: () => undefined },
    focused: true,
    appSections: null,
    isAdmin: false,
    video: null,
    seeks: [],
    panResponders: [],
    videoSources: [],
    videosMounted: 0,
    videosOpen: 0,
    logs: [],
    kitStorage: new Map(),
    deviceName: null,
  }
}

export const fakeHost: FakeHost = freshHost()

export function resetFakeHost(): void {
  Object.assign(fakeHost, freshHost())
}

export type Children = { readonly children?: ReactNode }
