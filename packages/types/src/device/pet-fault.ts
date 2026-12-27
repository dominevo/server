/** A vendor's "no fault" sentinel string; null and empty mean the same. */
const NO_ERROR = 'no_error'

/** The fault a pet feeder or a pet fountain reports, or null when it is healthy. */
export function petFaultOf(error: string | null): string | null {
  return error === null || error === '' || error === NO_ERROR ? null : error
}
