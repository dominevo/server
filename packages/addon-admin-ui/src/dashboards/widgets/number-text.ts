/** A number a widget worked out, in the person's own way of writing it. */

/** Without a number of decimals asked for: fewer as the number grows. */
function usualDecimals(value: number): number {
  const size = Math.abs(value)
  if (size >= 100) return 0
  return size >= 10 ? 1 : 2
}

/** `decimals` null = as many as the number needs. */
export function numberText(value: number, decimals: number | null, language: string): string {
  const digits =
    decimals === null
      ? { maximumFractionDigits: usualDecimals(value) }
      : { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
  const text = value.toLocaleString(language, digits)
  // A small number below zero is not "minus nothing".
  return /[1-9]/.test(text) ? text : text.replace(/^[-−]/, '')
}
