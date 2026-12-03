/** Text helpers shared by the online providers. */

export function text(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

/** The leading four-digit year of a date or range ("2011-04-17", "2011–2019"), or null. */
export function yearOf(value: string | number | null | undefined): number | null {
  const match = /^(\d{4})/.exec(String(value ?? ''))
  return match?.[1] === undefined ? null : Number(match[1])
}

/** HTML to plain text: tags dropped, line breaks kept, the common entities decoded. */
export function stripHtml(html: string | null | undefined): string | null {
  if (html === null || html === undefined) return null
  const out = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&#(\d{1,6});/g, (_whole, dec: string) => {
      const code = Number(dec)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim()
  return out === '' ? null : out
}

/** True when an HTTP failure from the remote fetch ("HTTP 401") carries this status. */
export function isHttp(error: unknown, status: number): boolean {
  return error instanceof Error && new RegExp(`\\bHTTP ${status}\\b`).test(error.message)
}
