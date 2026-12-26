/**
 * Which full picture a buffered face is shown on, and the face's box on it (planning#1631).
 *
 * A row names two frames. `sourceFrameMediaId` is the frame the face was detected on, with
 * `sourceFrameBbox` measured on it (D644). `keyFrameMediaId` is the TRACK's key frame, chosen for
 * the whole subject at another instant: `faceBbox` belongs to the frame of the best face, so over
 * the key frame it marks a place the face had left or not reached.
 *
 * So the source frame goes out with its box, and otherwise the key frame alone. Every reader of a
 * face (lists, detail, identity samples) answers through here.
 */
import type { Face, FaceFrameBox } from './store/face-store.js'

export type FacePictureSource = Pick<
  Face,
  'sourceFrameMediaId' | 'sourceFrameBbox' | 'keyFrameMediaId'
>

/** The two fields of the `face-gallery` cap; `faceBbox` is always measured on `keyFrameMediaId`. */
export interface FacePicture {
  readonly keyFrameMediaId?: number
  readonly faceBbox?: FaceFrameBox
}

export function facePictureOf(face: FacePictureSource): FacePicture {
  if (face.sourceFrameMediaId !== undefined && face.sourceFrameBbox !== undefined) {
    return { keyFrameMediaId: face.sourceFrameMediaId, faceBbox: face.sourceFrameBbox }
  }
  return face.keyFrameMediaId !== undefined ? { keyFrameMediaId: face.keyFrameMediaId } : {}
}
