/** A view with sound in a browser whose tracks can be looked into. */
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import { fakeSpeaker, type FakeSpeaker } from '../../sink/__tests__/fake-speaker'
import { FakeStudio } from '../../sink/__tests__/fake-studio'
import type { LentSound, SoundTrackNews } from '../sound-track-news'
import { accepts, delivers, flush, type Rig, rig, type RigOptions } from './view-rig'

const FRAME_MS = 64
const STEP_MS = 40

export interface Studio {
  readonly view: Rig
  readonly speaker: FakeSpeaker
  readonly studio: FakeStudio
  readonly made: () => number
  readonly goesOn: (ms: number) => Promise<void>
  /** `setAudio` of the newest connection. */
  readonly asked: () => readonly boolean[]
  readonly isInTrack: () => boolean
  readonly news: SoundTrackNews[]
  /** Fails the test when the view has none to lend. */
  readonly borrows: (news?: SoundTrackNews[]) => LentSound
}

export interface StudioOptions extends RigOptions {
  readonly hasSound?: boolean
  readonly mayRun?: boolean
}

export function studioOf({
  hasSound = true,
  mayRun = true,
  ...options
}: StudioOptions = {}): Studio {
  const speaker = fakeSpeaker()
  const studio = new FakeStudio({ mayRun })
  let contexts = 0
  const sent = new Map<FakeSocket, Map<number, boolean>>()
  const starts = (socket: FakeSocket, stream: number, on: boolean): void => {
    const streams = sent.get(socket) ?? new Map<number, boolean>()
    sent.set(socket, streams)
    if ((streams.get(stream) ?? false) === on) return
    streams.set(stream, on)
    socket.say({ t: 'audio', stream, on, reason: on ? null : 'not-asked' })
    if (on) socket.soundConfig(stream)
  }
  const view = rig({
    speaker,
    features: () => ['sound'],
    makeSoundContext: () => {
      contexts += 1
      return studio
    },
    onOpen: (open, socket) => {
      accepts(open, socket, { audio: hasSound })
      delivers(socket, open.stream)
      if (hasSound) starts(socket, open.stream, open.audio)
    },
    onCommand: (message, socket) => {
      if (message.t === 'setAudio') starts(socket, message.stream, message.on)
    },
    ...options,
  })
  const at = new Map<FakeSocket, number>()
  const goesOn = async (ms: number): Promise<void> => {
    for (let passed = 0; passed < ms; passed += STEP_MS) {
      const socket = view.hub.last()
      const now = (at.get(socket) ?? 80) + STEP_MS
      at.set(socket, now)
      for (const stream of view.openStreams()) {
        socket.picture(stream, now)
        const frame = Math.floor(now / FRAME_MS)
        const isDue = frame !== Math.floor((now - STEP_MS) / FRAME_MS)
        if (isDue && sent.get(socket)?.get(stream) === true) socket.sound(stream, frame * FRAME_MS)
      }
      studio.passes(STEP_MS)
      await flush(STEP_MS)
      const { video } = view.screen
      view.screen.draw(video.currentTime + (STEP_MS * video.playbackRate) / 1000)
      speaker.passes(STEP_MS)
    }
  }
  const news: SoundTrackNews[] = []
  return {
    ...{ view, speaker, studio, goesOn, news },
    made: () => contexts,
    asked: () =>
      view.hub
        .last()
        .said('setAudio')
        .map(({ on }) => on),
    isInTrack: () => studio.heardAt(studio.currentTime).length > 0,
    borrows: (told = news) => {
      const lent = view.session.askForSoundTrack((one) => void told.push(one))
      if (!lent.ok) throw new Error(lent.reason)
      return lent
    },
  }
}

/** It has played for a second. */
export const begun = async (options: StudioOptions = {}): Promise<Studio> => {
  const made = studioOf(options)
  made.view.session.start()
  await made.view.drawn()
  await made.goesOn(1_000)
  return made
}
