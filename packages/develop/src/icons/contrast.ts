/** WCAG 2 contrast between two hex colours. */

export type Rgb = readonly [number, number, number]

export function hexToRgb(hex: string): Rgb {
  const digits = hex.slice(1)
  const full = digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits
  const channel = (index: number): number => Number.parseInt(full.slice(index, index + 2), 16)
  return [channel(0), channel(2), channel(4)]
}

function luminance(colour: Rgb): number {
  const [r, g, b] = colour.map((value) => {
    const unit = value / 255
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const [low = 0, high = 0] = [luminance(a), luminance(b)].toSorted((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}
