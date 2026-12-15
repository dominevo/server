/**
 * The ffmpeg budget of the JPEG live plane. One place, so the two numbers are
 * read and changed together. A child decodes a camera stream, so the cap is on
 * PROCESSES, not on pollers: any number of pollers share one child.
 */

/** Distinct (slot, width, fps) children one camera may have running at once. */
export const JPEG_LIVE_MAX_CHILDREN_PER_DEVICE = 2

/** JPEG children running on this node, across every camera. */
export const JPEG_LIVE_MAX_CHILDREN_PER_NODE = 12
