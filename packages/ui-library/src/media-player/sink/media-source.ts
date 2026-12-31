/** The media source of this browser, and what its decoder says of a codec. */
import { STEADY_MS } from '../connection/retry-pace'
import { videoMimeOf } from '../fmp4'
import { ACCEPT_MAX, CLIP_CODECS } from './clip-codecs'

export interface MediaSourceClass {
  new (): MediaSource
  isTypeSupported(type: string): boolean
}

export interface MediaSourceChoice {
  readonly api: 'managed' | 'plain'
  readonly create: () => MediaSource
  readonly canPlay: (mime: string) => boolean
}

function isMediaSourceClass(value: unknown): value is MediaSourceClass {
  return typeof value === 'function' && 'isTypeSupported' in value
}

/**
 * The managed one first: iPhone has no other, and where both exist it spares the battery. `null`:
 * this browser cannot play what a page hands it.
 */
export function findMediaSource(scope: object = globalThis): MediaSourceChoice | null {
  for (const [api, name] of [
    ['managed', 'ManagedMediaSource'],
    ['plain', 'MediaSource'],
  ] as const) {
    const found: unknown = Reflect.get(scope, name)
    if (!isMediaSourceClass(found)) continue
    return { api, create: () => new found(), canPlay: (mime) => found.isTypeSupported(mime) }
  }
  return null
}

const REMEMBERED = 32

/**
 * What the device answered for exact codec strings. The hub is told only what was asked, and a
 * decoder that said yes and then failed counts as a no.
 */
export class DecoderAnswers {
  private readonly answers = new Map<string, boolean>()
  private readonly broken = new Set<string>()
  /** Gave a picture, and has not broken since. */
  private readonly proven = new Set<string>()
  /** Broke once and was forgiven: since when it gives pictures again, `null` before the first. */
  private readonly onProbation = new Map<string, number | null>()

  constructor(
    private readonly canPlay: (mime: string) => boolean,
    private readonly now: () => number = () => performance.now(),
  ) {}

  ask(codecString: string): boolean {
    const known = this.answers.get(codecString)
    if (known !== undefined) return known
    const answer = this.canPlay(videoMimeOf(codecString))
    this.remember(codecString, answer)
    return answer
  }

  played(codecString: string): void {
    this.proven.add(codecString)
    const since = this.onProbation.get(codecString)
    if (since === undefined) return
    if (since === null) this.onProbation.set(codecString, this.now())
    else if (this.now() - since >= STEADY_MS) this.onProbation.delete(codecString)
  }

  /**
   * A codec that gave a picture is not at fault the first time: something else broke its decoder.
   * It is again only after it played for a steady stretch: one that draws a picture each time and
   * then breaks is at fault.
   */
  failed(codecString: string): void {
    const hasPlayed = this.proven.delete(codecString)
    if (hasPlayed && !this.onProbation.has(codecString)) {
      this.onProbation.set(codecString, null)
      return
    }
    if (this.onProbation.has(codecString)) this.onProbation.set(codecString, null)
    this.broken.add(codecString)
    this.remember(codecString, false)
  }

  /**
   * The hub has nothing else for this codec: what broke once is tried again. Without a codec: all
   * that did. @returns whether there was any; otherwise the "no" is the word of the device.
   */
  forgive(codecString: string | undefined): boolean {
    const forgiven = codecString === undefined ? [...this.broken] : [codecString]
    return (
      forgiven.filter((codec) => {
        if (!this.broken.delete(codec)) return false
        this.answers.delete(codec)
        return true
      }).length > 0
    )
  }

  get accept(): { yes: string[]; no: string[] } {
    const of = (wanted: boolean): string[] =>
      [...this.answers].filter(([, answer]) => answer === wanted).map(([codec]) => codec)
    return { yes: of(true), no: of(false) }
  }

  /** The same, and every usual codec that the device can play: a clip is to be asked for once. */
  get acceptOfClip(): { yes: string[]; no: string[] } {
    const { yes, no } = this.accept
    const more = CLIP_CODECS.filter((codec) => {
      const isKnown = this.answers.has(codec) || this.broken.has(codec)
      return !isKnown && this.canPlay(videoMimeOf(codec))
    })
    return { yes: [...yes, ...more].slice(0, ACCEPT_MAX), no }
  }

  private remember(codecString: string, answer: boolean): void {
    this.answers.delete(codecString)
    this.answers.set(codecString, answer)
    // The oldest is asked again when a camera needs it.
    const [oldest] = this.answers.keys()
    if (this.answers.size > REMEMBERED && oldest !== undefined) this.answers.delete(oldest)
  }
}
