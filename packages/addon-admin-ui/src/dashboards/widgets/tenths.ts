/**
 * A number of a tile in the person's own way of writing it, with one decimal at most. The library's
 * `formatNumeric` always writes a point, and the state texts beside these numbers do not.
 */
export const tenths = (value: number, language: string): string =>
  (Math.round(value * 10) / 10).toLocaleString(language)
