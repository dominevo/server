/** What a stream tells of the opening of its view. */
import type { OpeningReport } from './session-types'
import type { ViewStream } from './view-stream'

type Opened = Pick<ViewStream, 'openedAt' | 'firstPictureAt' | 'codec' | 'picture'>
type OfTheStream = Pick<
  OpeningReport,
  'openedMs' | 'firstPictureMs' | 'codec' | 'codecPath' | 'reduced' | 'served'
>

/** @param since from the start of the view to that moment. */
export const openedWith = (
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
