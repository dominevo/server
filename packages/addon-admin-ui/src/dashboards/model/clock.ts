/** How a clock writes a moment. Pure: the web widget and the phone's say the same. */

export type FormatOf = (options: Intl.DateTimeFormatOptions) => Intl.DateTimeFormat

/** A zone this screen does not know reads as the screen's own. */
export function formatsIn(language: string, timeZone: string | undefined): FormatOf {
  return (options) => {
    try {
      return new Intl.DateTimeFormat(language, { ...options, timeZone })
    } catch {
      return new Intl.DateTimeFormat(language, options)
    }
  }
}
