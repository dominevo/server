/** camera-link — the hub's signed link to a camera's picture, read field by field. Pure. */
import type { CameraPicture } from './home-looks.js'

export interface PictureLink {
  /** `null`: the hub has none to show. */
  readonly url: string | null
  readonly capturedAt: number | null
  readonly expiresAt: number
  readonly picture: CameraPicture['picture']
  readonly why: CameraPicture['why']
}

/** Past this age a picture is one kept from before. */
const NOW_MS = 20_000

function field(value: unknown, name: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, name) : undefined
}
const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

function whyOf(state: unknown): CameraPicture['why'] {
  switch (state) {
    case 'disabled':
      return 'switched_off'
    case 'sleeping':
      return 'asleep'
    case 'offline':
    case 'unreachable':
      return 'offline'
    default:
      return null
  }
}

/** A path of this hub and nothing else: an address of another place is not a picture of the home. */
const isPath = (value: unknown): value is string =>
  typeof value === 'string' && /^\/(?![/\\])/.test(value)

/** `null`: no link to this camera's picture. */
export function readPictureLink(
  value: unknown,
  deviceId: number,
  hubUrl: (path: string) => string,
): PictureLink | null {
  const [said] = Array.isArray(value) ? value : []
  if (field(said, 'deviceId') !== deviceId) return null
  const url = field(said, 'url')
  const expiresAt = field(said, 'expiresAt')
  const capturedAt = field(said, 'capturedAt')
  const ageMs = field(said, 'ageMs')
  if (!isPath(url) || !isNumber(expiresAt)) return null
  const why = whyOf(field(said, 'stateReason'))
  if (why === 'switched_off' || !isNumber(capturedAt)) {
    return { url: null, capturedAt: null, expiresAt, picture: 'none', why: why ?? 'no_picture' }
  }
  const isNow = why === null && isNumber(ageMs) && ageMs <= NOW_MS
  return { url: hubUrl(url), capturedAt, expiresAt, picture: isNow ? 'now' : 'kept', why }
}
