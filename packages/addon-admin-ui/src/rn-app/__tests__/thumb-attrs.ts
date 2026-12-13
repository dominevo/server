/**
 * What a fake kit row keeps of its `thumbnail`, as attributes a spec can read: the image address, the
 * `Authorization` header it would be asked with, and the glyph drawn when there is no image.
 */
type ThumbAttrs = Readonly<Record<'data-logo' | 'data-auth' | 'data-glyph', string | undefined>>

const NONE: ThumbAttrs = { 'data-logo': undefined, 'data-auth': undefined, 'data-glyph': undefined }

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export function thumbAttrs(thumbnail: unknown): ThumbAttrs {
  if (typeof thumbnail !== 'object' || thumbnail === null) return NONE
  const headers =
    'headers' in thumbnail && typeof thumbnail.headers === 'object' && thumbnail.headers !== null
      ? thumbnail.headers
      : null
  return {
    'data-logo': 'uri' in thumbnail ? text(thumbnail.uri) : undefined,
    'data-auth':
      headers !== null && 'Authorization' in headers ? text(headers.Authorization) : undefined,
    'data-glyph': 'glyph' in thumbnail ? text(thumbnail.glyph) : undefined,
  }
}

/** The opening tag of the fake kit row that holds `title`: the last row opened before it. */
export function rowTag(html: string, title: string): string {
  const at = html.indexOf(title)
  if (at < 0) throw new Error(`no row holds "${title}"`)
  const start = html.lastIndexOf('data-kit="DataListRow"', at)
  if (start < 0) throw new Error(`"${title}" is not inside a row`)
  const open = html.lastIndexOf('<', start)
  return html.slice(open, html.indexOf('>', start) + 1)
}
