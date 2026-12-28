/**
 * `home_camera` (planning#1691): which cameras are meant, and what the hub says of the picture of
 * each. The picture is for the person's screen: whoever asked is told when it was taken and why it is
 * not of now, never what is in it nor where it is.
 */
import {
  HOME_READ_MAX_PICTURES,
  type HomeAnswer,
  type HomeCameraInput,
  type HomePicture,
  normalizeSearchText,
} from '@dominevo/types'
import { answer, momentText, sentences, unreadOf } from './home-answer.js'
import {
  everyPlacedDevice,
  knownNames,
  namedOf,
  noSuch,
  type PlacedDevice,
} from './home-devices.js'
import { findNamed, type Named } from './home-names.js'
import type { HomePictureRead, HomeReads } from './ports.js'

/** The hub takes a new picture past 15 s of age, and answers a moment later. */
const NOW_MS = 20_000
/** A new picture may land just after the answer: it is asked for again, as the pages of the cameras do. */
const ASKS = 3
const ASK_AGAIN_MS = 1_000

const NOT_SEEN =
  'The person sees the picture on their screen. You do not see the picture: never say what is in it, only when it was taken or why there is none.'

export type Wait = (ms: number) => Promise<void>

interface Meant {
  readonly cameras: readonly PlacedDevice[]
  /** What to ask back instead; `null` = these are the ones. */
  readonly hint: string | null
}

const byName = (camera: PlacedDevice): Named => ({ ...namedOf(camera), room: null, kindWords: [] })
const byKind = (camera: PlacedDevice): Named => ({ ...namedOf(camera), name: '', room: null })

function whichOne(cameras: readonly PlacedDevice[]): Meant {
  const names = knownNames(cameras.map(({ name }) => name))
  return { cameras: [], hint: `Ask which camera is meant. There are: ${names}.` }
}

/**
 * The word for cameras means all, unless a camera or a room is called exactly so ("camera" is a
 * bedroom as well); a room, all of its own; a name is one, or it is asked back.
 */
function camerasMeant(all: readonly PlacedDevice[], asked: string | undefined): Meant {
  if (all.length === 0) return { cameras: [], hint: 'There is no camera.' }
  if (asked === undefined) return all.length === 1 ? { cameras: all, hint: null } : whichOne(all)
  const words = normalizeSearchText(asked)
  const isAsked = (name: string | null): boolean =>
    name !== null && normalizeSearchText(name) === words
  const exact = all.filter(({ name }) => isAsked(name))
  if (exact.length === 0 && findNamed(all, asked, byKind).best.length > 0) {
    const inRoom = all.filter(({ room }) => isAsked(room))
    return { cameras: inRoom.length > 0 ? inRoom : all, hint: null }
  }
  const named = findNamed(all, asked, byName).best
  if (named.length === 0) {
    const { best } = findNamed(all, asked, namedOf)
    return {
      cameras: best,
      hint: best.length > 0 ? null : noSuch('camera', all.map(namedOf), asked),
    }
  }
  const meant = exact.length > 0 ? exact : named
  return meant.length === 1 ? { cameras: meant, hint: null } : whichOne(named)
}

const isOld = ({ ageMs }: HomePictureRead): boolean => ageMs === null || ageMs > NOW_MS

/** A battery camera is asked once: only its own waking brings a new picture. */
async function settledPicture(
  reads: HomeReads,
  cameraId: number,
  wait: Wait,
): Promise<HomePictureRead | null> {
  let read = await reads.picture(cameraId)
  for (let asks = 1; asks < ASKS; asks += 1) {
    if (read === null || read.state !== null || read.battery || !isOld(read)) return read
    await wait(ASK_AGAIN_MS)
    read = await reads.picture(cameraId)
  }
  return read
}

function whyNotNow({ state, capturedAt }: HomePictureRead): HomePicture['why'] {
  switch (state) {
    case 'sleeping':
      return 'asleep'
    case 'offline':
    case 'unreachable':
      return 'offline'
    case 'disabled':
      return 'switched_off'
    case 'waking':
    case null:
      return capturedAt === null ? 'no_picture' : null
  }
}

function pictureOf(camera: PlacedDevice, read: HomePictureRead, nowMs: number): HomePicture {
  const { id: deviceId, name, room } = camera
  const shown = { deviceId, name, room }
  const why = camera.disabled ? 'switched_off' : whyNotNow(read)
  // One that is switched off shows nothing: what it saw before is not offered in its place.
  if (why === 'switched_off' || read.capturedAt === null) {
    return { ...shown, picture: 'none', takenAt: null, why }
  }
  return {
    ...shown,
    picture: read.state === null && !isOld(read) ? 'now' : 'kept',
    takenAt: momentText(read.capturedAt, nowMs),
    why,
  }
}

type Asked =
  | { readonly kind: 'read'; readonly read: HomePictureRead }
  /** This person may not see it: for them there is no such camera. */
  | { readonly kind: 'refused' }
  | { readonly kind: 'silent' }

export async function homeCamera(
  reads: HomeReads,
  question: HomeCameraInput,
  now: () => number,
  wait: Wait,
): Promise<HomeAnswer> {
  const all = (await everyPlacedDevice(reads)).filter((device) => device.isCamera)
  const { cameras, hint } = camerasMeant(all, question.camera)
  if (cameras.length === 0) return answer({ count: 0, hint })

  const first = cameras
    .toSorted((a, b) => Number(a.disabled) - Number(b.disabled))
    .slice(0, HOME_READ_MAX_PICTURES)
  const asked = await Promise.all(
    first.map(async (camera): Promise<{ camera: PlacedDevice; end: Asked }> => {
      try {
        const read = await settledPicture(reads, camera.id, wait)
        return { camera, end: read === null ? { kind: 'refused' } : { kind: 'read', read } }
      } catch {
        return { camera, end: { kind: 'silent' } }
      }
    }),
  )
  const refused = new Set(
    asked.filter(({ end }) => end.kind === 'refused').map(({ camera }) => camera.id),
  )
  const seen = cameras.filter(({ id }) => !refused.has(id))
  if (seen.length === 0) {
    return answer({
      count: 0,
      hint: camerasMeant(
        all.filter(({ id }) => !refused.has(id)),
        question.camera,
      ).hint,
    })
  }
  const nowMs = now()
  const pictures = asked.flatMap(({ camera, end }) =>
    end.kind === 'read' ? [pictureOf(camera, end.read, nowMs)] : [],
  )
  if (pictures.length === 0) throw new Error('The pictures of the cameras could not be read')
  const more = seen.length - asked.filter(({ end }) => end.kind !== 'refused').length
  const [only] = seen
  return answer({
    place: seen.length === 1 ? (only?.name ?? null) : null,
    count: seen.length,
    block: { type: 'pictures', cameras: pictures },
    more,
    hint: sentences(
      NOT_SEEN,
      more > 0 && `Only ${pictures.length} of ${seen.length} cameras are shown: say so.`,
    ),
    unread: unreadOf(
      asked.map(({ camera, end }) =>
        end.kind === 'silent' ? { name: camera.name, reason: 'no_answer', sinceMs: null } : null,
      ),
      nowMs,
    ),
  })
}
