/**
 * An app's icon as the picture a phone draws (planning#1607). The phone fetches a PNG, a JPEG or a
 * WebP and never an SVG, and shows it cut to a circle: the icon is drawn on a light plate, inside
 * that circle, so one made with transparency reads on a dark screen too.
 */
import { ARTIFACT_DERIVE_SIZE } from '@dominevo/types'
import sharp from 'sharp'

/** The side of the icon on its plate: its corners stay inside the circle. */
const ICON_SHARE = 0.72
const PLATE = '#FFFFFF'
const MAX_INPUT_PIXELS = 25_000_000

export async function renderAppFaceImage(icon: Buffer): Promise<Buffer> {
  const side = Math.round(ARTIFACT_DERIVE_SIZE * ICON_SHARE)
  const drawn = await sharp(icon, { limitInputPixels: MAX_INPUT_PIXELS })
    .resize(side, side, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer()
  return sharp({
    create: {
      width: ARTIFACT_DERIVE_SIZE,
      height: ARTIFACT_DERIVE_SIZE,
      channels: 3,
      background: PLATE,
    },
  })
    .composite([{ input: drawn }])
    .png({ compressionLevel: 9 })
    .toBuffer()
}
