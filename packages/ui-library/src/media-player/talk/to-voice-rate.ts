/**
 * From the rate of a microphone down to the 8 kHz of the voice. What 8 kHz cannot carry is taken out
 * first: it would come back as another, lower tone.
 */
export const VOICE_RATE = 8_000

/** Speech up to here is kept whole; from half the voice rate on nothing is left. */
const KEPT_HZ = 3_400
const GONE_HZ = VOICE_RATE / 2
/** How much quieter what is taken out becomes. */
const STOP_DB = 60
const KAISER_BETA = 0.1102 * (STOP_DB - 8.7)

const commonDivisor = (a: number, b: number): number => (b === 0 ? a : commonDivisor(b, a % b))

function besselI0(x: number): number {
  let term = 1
  let sum = 1
  for (let k = 1; term > sum * 1e-10; k += 1) {
    term *= (x / (2 * k)) ** 2
    sum += term
  }
  return sum
}

const sinc = (x: number): number => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x))

/** One microphone, from its first sample on. */
export class ToVoiceRate {
  /** `step / parts` samples of the microphone are one of the voice. */
  private readonly parts: number
  private readonly step: number
  private readonly length: number
  /** The filter for each position between two samples, made when it is needed. */
  private readonly filters = new Map<number, Float32Array>()
  private past: Float32Array
  /** Where the next voice sample is: whole samples into the next block, and `part / parts` of one. */
  private whole = 0
  private part = 0

  constructor(private readonly rate: number) {
    if (!Number.isInteger(rate) || rate < VOICE_RATE) {
      throw new RangeError(`no voice from ${String(rate)} Hz`)
    }
    const divisor = commonDivisor(rate, VOICE_RATE)
    this.parts = VOICE_RATE / divisor
    this.step = rate / divisor
    const width = (2 * Math.PI * (GONE_HZ - KEPT_HZ)) / rate
    this.length = Math.ceil((STOP_DB - 8) / (2.285 * width)) + 1
    this.past = new Float32Array(this.length - 1)
  }

  take(samples: Float32Array): Float32Array {
    const { length, parts, step } = this
    const all = new Float32Array(this.past.length + samples.length)
    all.set(this.past)
    all.set(samples, this.past.length)
    const left = samples.length - this.whole
    const voice = new Float32Array(Math.max(0, Math.ceil((left * parts - this.part) / step)))
    for (let made = 0; made < voice.length; made += 1) {
      const filter = this.filterAt(this.part)
      const newest = this.past.length + this.whole
      let sum = 0
      for (let k = 0; k < length; k += 1) sum += (all[newest - k] ?? 0) * (filter[k] ?? 0)
      voice[made] = sum
      this.part += step
      this.whole += Math.floor(this.part / parts)
      this.part %= parts
    }
    this.whole -= samples.length
    this.past = all.slice(all.length - this.past.length)
    return voice
  }

  private filterAt(part: number): Float32Array {
    const known = this.filters.get(part)
    if (known !== undefined) return known
    const { length, parts, rate } = this
    const middle = (length - 1) / 2
    const cut = (KEPT_HZ + GONE_HZ) / rate
    const filter = Float32Array.from({ length }, (_, k) => {
      const from = k + part / parts - middle
      const edge = Math.max(0, 1 - (from / (middle + 1)) ** 2)
      return sinc(cut * from) * besselI0(KAISER_BETA * Math.sqrt(edge))
    })
    const sum = filter.reduce((total, weight) => total + weight, 0)
    const even = filter.map((weight) => weight / sum)
    this.filters.set(part, even)
    return even
  }
}
