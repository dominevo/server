export function renderTemplate(source: string, vars: Readonly<Record<string, string>>): string {
  return source.replace(/<%= (\w+) %>/g, (_match, key: string) => {
    const value = vars[key]
    if (value === undefined) {
      throw new Error(`Template variable missing: ${key}`)
    }
    return value
  })
}

/** One line, with nothing that closes a block comment: safe in prose, comments and Markdown. */
export function plainText(value: string): string {
  return value.replace(/\s+/g, ' ').trim().replaceAll('*/', '* /')
}

/** The inside of a JSON string literal (no surrounding quotes). */
export function jsonText(value: string): string {
  return JSON.stringify(plainText(value)).slice(1, -1)
}

/** The inside of a single-quoted TypeScript string literal (no surrounding quotes). */
export function tsText(value: string): string {
  return plainText(value).replaceAll('\\', '\\\\').replaceAll("'", "\\'").replaceAll('${', '\\${')
}

/** Text for an HTML element body. */
export function htmlText(value: string): string {
  return plainText(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}
