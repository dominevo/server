/** How the opening of a view went, until its first picture is on the screen. */
import type { MediaConnection } from '../connection'
import type { MediaSourceChoice } from '../sink'
import { NOTHING_YET, type OpeningReport } from './session-types'
import type { AttachCost, ViewStream, WaitingFor } from './view-stream'

type Opened = Pick<ViewStream, 'openedAt' | 'firstPictureAt' | 'codec' | 'picture'>
type OfTheStream = Pick<
  OpeningReport,
  'openedMs' | 'firstPictureMs' | 'codec' | 'codecPath' | 'reduced' | 'served'
>

/** @param since from the start of the view to that moment. */
const openedWith = (
  { openedAt, firstPictureAt, codec, picture }: Opened,
  since: (at: number) => number,
): OfTheStream => ({
  openedMs: openedAt === null ? null : since(openedAt),
  firstPictureMs: firstPictureAt === null ? null : since(firstPictureAt),
  codec,
  codecPath: picture?.codecPath ?? null,
  reduced: picture?.reduced ?? null,
  served: picture?.served ?? null,
})

export class OpeningLog {
  report: OpeningReport = NOTHING_YET
  wasDrawn = false

  /** @param since from the start of the view to that moment, or to now. */
  constructor(private readonly since: (at?: number) => number) {}

  begins(mediaSource: MediaSourceChoice['api']): void {
    this.report = { ...this.report, mediaSource }
  }

  connected({ carrierKind }: MediaConnection, warmConnection: boolean): void {
    if (this.report.connectedMs !== null) return
    const connectedMs = this.since()
    this.report = { ...this.report, connectedMs, warmConnection, carrier: carrierKind }
  }

  attached(attach: AttachCost['source']): void {
    this.report = { ...this.report, attach: this.report.attach ?? attach }
  }

  waited(waitedFor: WaitingFor): void {
    if (this.wasDrawn) return
    this.report = { ...this.report, waitedFor: this.report.waitedFor ?? waitedFor }
  }

  /** What is known so far. */
  with(stream: ViewStream | null): OpeningReport {
    if (this.wasDrawn || stream === null) return this.report
    return { ...this.report, ...openedWith(stream, this.since) }
  }

  /** @returns the whole of it, at the first picture only. */
  drawn(stream: ViewStream): OpeningReport | null {
    if (this.wasDrawn) return null
    this.report = { ...this.with(stream), drawnMs: this.since() }
    this.wasDrawn = true
    return this.report
  }
}
