/**
 * A number of a tile in the person's own way of writing it, with one decimal at most. The library's
 * `formatNumeric` always writes a point, and the state texts beside these numbers do not.
 */
export const tenths = (value: number, language: string): string =>
  (Math.round(value * 10) / 10).toLocaleString(language)

const UNIT_WITHOUT_SPACE = /^[%°]/

/** "21°", "60%", "3 bar"; a dash for what nobody reported. */
export function withUnit(value: number | null, unit: string | null, language: string): string {
  if (value === null) return '—'
  const number = tenths(value, language)
  if (unit === null || unit === '') return number
  // A setpoint reads "21°", as on every small surface; the scale is the one of the home.
  if (unit.startsWith('°')) return `${number}°`
  return UNIT_WITHOUT_SPACE.test(unit) ? `${number}${unit}` : `${number} ${unit}`
}

const NUMBER_THEN_UNIT = /^(-?\d+(?:[.,]\d+)?)\s*(\D*)$/

/** A text of the hub that is a number with its unit, written as `withUnit` writes it; any other as it is. */
export function rewritten(text: string, language: string): string {
  const [, number, unit] = NUMBER_THEN_UNIT.exec(text) ?? []
  if (number === undefined || unit === undefined) return text
  return withUnit(Number(number.replace(',', '.')), unit, language)
}

/** A decimal number with a unit after it: "20.5 °C" inside a sentence. A version has none. */
const DECIMAL_WITH_UNIT =
  /(?<![\d.,])-?\d+\.\d+(?=\s?(?:°|%|(?:[kKM]?Wh?|V|A|hPa|mbar|bar|lx|ppm|dB|L|m³|km\/h|m\/s|mm|K)(?!\p{L})))/gu

/** A sentence of the hub with its measures written as `tenths` writes them. */
export const localNumbers = (text: string, language: string): string =>
  text.replace(DECIMAL_WITH_UNIT, (number) => tenths(Number(number), language))
