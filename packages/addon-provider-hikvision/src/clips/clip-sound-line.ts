/**
 * The sound of a clip without holes, on the clock of its pictures.
 *
 * The mux reads whichever input is behind, by its stamps. Raw µ-law has none of its own: a sample is
 * where the ones before it end. So a packet that does not come moves all that follow, and an input
 * that goes quiet holds the pictures until it ends. What is missing is therefore written as silence:
 *
 * - **between two packets**, as long as their RTP timestamps are apart (one tick is one sample);
 * - **while none comes**, up to {@link SOUND_WAIT_MS} behind the pictures. What the camera then still
 *   sends for that time is left out, so the sound is where it was;
 * - **when it falls behind although it comes**: the rate of the pictures is measured, and may be off.
 *
 * Timestamps are believed for as long as sound is heard. A camera may pause without its clock telling, or
 * set that clock back: when packets keep coming and {@link SOUND_UNHEARD_MS} later the sound is still not
 * back at the pictures, the next packet begins anew where they are. It may be placed too late then, if
 * the camera was only slow: what comes more than {@link SOUND_WAIT_MS} early after that is left out.
 *
 * None of it goes more than {@link SOUND_AHEAD_MS} past the pictures, whatever a timestamp says.
 */
export const SOUND_RATE_HZ = 8_000
/** How long the pictures wait for sound that is late. */
export const SOUND_WAIT_MS = 500
/** How far silence may go past the pictures: packets of the two do not alternate evenly. */
export const SOUND_AHEAD_MS = 200
/** Over so many pictures' time the sound has to have been behind all along to be moved. */
export const SOUND_DRIFT_WINDOW_MS = 1_000
/** By less than this it is not moved. */
export const SOUND_DRIFT_MS = 250
/** A packet up to so much older than the newest one is late or doubled; an older one begins a new clock. */
export const SOUND_LATE_MS = 5_000

/** For so long packets may come and be left out before one begins anew. */
export const SOUND_UNHEARD_MS = 500

/** µ-law of an amplitude of zero. */
const SILENCE = 0xff

const samplesOf = (ms: number): number => Math.round((ms * SOUND_RATE_HZ) / 1_000)

export interface SoundLineFacts {
  /** Silence written in place of sound that did not come. */
  readonly filledMs: number
  /** Packets that came doubled or after a newer one. */
  readonly latePackets: number
  /** Sound that came after silence had been written for its time, or too early after a new beginning. */
  readonly overtakenMs: number
  /** How often the sound was moved to the pictures against its own clock. */
  readonly moves: number
}

export interface SoundLine {
  /** One packet from the camera. */
  sound(payload: Buffer, timestamp: number): void
  /** The pictures given to the mux last until here. */
  pictures(untilMs: number): void
  /** Nothing comes any more: the sound ends with the pictures. */
  finish(): void
  facts(): SoundLineFacts
}

interface Packet {
  readonly timestamp: number
  readonly samples: number
}

/** @param onMoved the sound was moved against its own clock, for the first time. */
export function createSoundLine(
  write: (bytes: Buffer) => void,
  onMoved: () => void = () => {},
): SoundLine {
  /** Samples written, and samples the pictures last. */
  let written = 0
  let shown = 0
  let newest: Packet | null = null
  /** Silence written while no packet came, that none has accounted for yet. */
  let owed = 0
  /** The pictures there were when packets began to be left out. `null`: the sound is with the pictures. */
  let unheardFrom: number | null = null
  /** Its place is where the pictures were when a packet came, and not what its clock said. */
  let isPlacedByArrival = false
  let leastBehind = Infinity
  let windowFrom = 0
  let filled = 0
  let latePackets = 0
  let overtaken = 0
  let moves = 0

  const behind = (): number => shown - written

  const fill = (samples: number): number => {
    const count = Math.min(samples, behind() + samplesOf(SOUND_AHEAD_MS))
    if (count <= 0) return 0
    written += count
    filled += count
    write(Buffer.alloc(count, SILENCE))
    return count
  }

  const newWindow = (): void => {
    leastBehind = Infinity
    windowFrom = shown
  }

  const moved = (): void => {
    moves += 1
    if (moves === 1) onMoved()
  }

  /** @returns whether packets have been left out for too long. */
  const isUnheard = (): boolean =>
    unheardFrom !== null && shown - unheardFrom >= samplesOf(SOUND_UNHEARD_MS)

  const beginAnew = (): void => {
    fill(behind())
    owed = 0
    newest = null
    unheardFrom = null
    isPlacedByArrival = true
    moved()
  }

  /** How much of a packet is not heard, from its start. */
  const cutOf = (samples: number): number => {
    const early = isPlacedByArrival ? samples - behind() - samplesOf(SOUND_WAIT_MS) : 0
    return Math.min(samples, Math.max(owed, early))
  }

  /** What is missing before a packet. `null`: it is not to be heard at all. */
  const missingBefore = (timestamp: number): number | null => {
    if (newest === null)
      return behind() > samplesOf(SOUND_WAIT_MS) || owed > 0 ? behind() + owed : 0
    // The clock is 32 bits wide, and goes on from 0.
    const step = (timestamp - newest.timestamp) | 0
    if (step <= -samplesOf(SOUND_LATE_MS)) return owed
    if (step <= 0) return null
    return Math.max(0, step - newest.samples)
  }

  return {
    sound(payload, timestamp) {
      if (isUnheard()) beginAnew()
      const missing = missingBefore(timestamp)
      if (missing === null) {
        latePackets += 1
        unheardFrom ??= shown
        return
      }
      newest = { timestamp, samples: payload.byteLength }
      const wasOwed = owed
      owed = Math.max(0, wasOwed - missing)
      fill(missing - wasOwed)
      const cut = cutOf(payload.byteLength)
      owed = Math.max(0, owed - cut)
      overtaken += cut
      if (cut > 0) unheardFrom ??= shown
      if (cut < payload.byteLength) {
        written += payload.byteLength - cut
        write(cut === 0 ? payload : payload.subarray(cut))
      }
      if (behind() <= samplesOf(SOUND_DRIFT_MS)) unheardFrom = null
    },
    pictures(untilMs) {
      shown = samplesOf(untilMs)
      const late = behind() - samplesOf(SOUND_WAIT_MS)
      if (late > 0) {
        owed += fill(late)
        newWindow()
        return
      }
      if (owed > 0) return
      leastBehind = Math.min(leastBehind, behind())
      if (shown - windowFrom < samplesOf(SOUND_DRIFT_WINDOW_MS)) return
      if (leastBehind > samplesOf(SOUND_DRIFT_MS)) {
        fill(leastBehind)
        moved()
      }
      newWindow()
    },
    finish() {
      fill(behind())
    },
    facts: () => ({
      filledMs: Math.round((filled * 1_000) / SOUND_RATE_HZ),
      latePackets,
      overtakenMs: Math.round((overtaken * 1_000) / SOUND_RATE_HZ),
      moves,
    }),
  }
}
