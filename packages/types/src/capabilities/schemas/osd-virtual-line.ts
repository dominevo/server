/**
 * One rendered virtual line of a camera, as a viewer draws it. Apart from the capability that
 * renders it, so that the live protocol carries this very shape and no copy of it (planning#1769).
 */
import { z } from 'zod'

/**
 * Where a virtual layer sits on the live picture: the viewer's nine anchors,
 * by the same names as its `OverlayAnchor`.
 */
export const OsdVirtualAnchorEnum = z.enum([
  'top-left',
  'top-center',
  'top-right',
  'middle-left',
  'middle-center',
  'middle-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
])
export type OsdVirtualAnchor = z.infer<typeof OsdVirtualAnchorEnum>

/** One rendered virtual line, as a viewer draws it. */
export const OsdVirtualLineSchema = z.object({
  id: z.string().min(1).max(64),
  text: z.string(),
  position: OsdVirtualAnchorEnum,
})

export type OsdVirtualLine = z.infer<typeof OsdVirtualLineSchema>
