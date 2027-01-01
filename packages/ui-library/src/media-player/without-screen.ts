/**
 * The parts of the player that need no screen and no browser: the connection of a page to its hub,
 * the sound that moves to a connection of its own on a weak line, and what the player uses to judge
 * that sound arrives late for its picture. They are the player's own: who runs them elsewhere, as
 * the hub does for its test of the live protocol, runs what a page runs.
 */
export {
  type CarrierEvents,
  type ConnectionPurpose,
  type DialCarrier,
  HubLink,
  type HubLinkDeps,
  type MediaCarrier,
  type MediaConnection,
  type MediaStreamHandle,
  SOUND_SIGN_APART_MS,
  type StreamMessage,
} from './connection'
export { PictureHold } from './sink/picture-hold'
export { RESTART_FROM_MS, SoundDelay } from './sink/sound-steering'
export { type PlayRange, steer } from './sink/steering'
export type { PicturePart } from './sink/timeline'
export { SoundApart, type SoundApartInput } from './view/sound-apart'
export type { LiveClock, SoundPlace } from './view/view-stream'
