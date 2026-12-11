/**
 * net-transfer — the browser byte path of Net tools (D1156). Files never travel through a cap method: a
 * download is `GET /addon/net-tools/download/<hostId>/<shareId>?path=`, an upload the matching `PUT` under
 * `/upload/`. Both need a browser (an anchor, a file input); the viewer's native plugin host has neither,
 * so the screens offer the controls only when `Platform.OS === 'web'`.
 */
export interface ShareFileAddress {
  readonly hostId: string
  readonly shareId: string
  /** Share-relative path of the file. */
  readonly path: string
}

export type TransferPlane = 'download' | 'upload'

/** The plane's path on the hub (before `useHubUrl` makes it absolute). */
export function planePath(plane: TransferPlane, address: ShareFileAddress): string {
  const base = `/addon/net-tools/${plane}/${encodeURIComponent(address.hostId)}/${encodeURIComponent(address.shareId)}`
  return `${base}?path=${encodeURIComponent(address.path)}`
}

/** A refusal the plane named in its JSON body, or the bare HTTP status. */
export class NetBytesError extends Error {
  constructor(
    readonly reason: string,
    readonly status: number,
  ) {
    super(reason)
    this.name = 'NetBytesError'
  }
}

/** The reason in a refusal body (`{ reason }`), else `http-<status>`. */
export function reasonOfBody(status: number, text: string): string {
  try {
    const body: unknown = JSON.parse(text)
    if (typeof body === 'object' && body !== null && 'reason' in body) {
      const named = body.reason
      if (typeof named === 'string' && named.length > 0) return named
    }
  } catch {
    // Not JSON: the status is the reason.
  }
  return `http-${String(status)}`
}

async function refusalOf(response: Response): Promise<NetBytesError> {
  const text = await response.text().catch(() => '')
  return new NetBytesError(reasonOfBody(response.status, text), response.status)
}

export interface TransferDeps {
  readonly hubUrl: (path: string) => string
  readonly headers: (url: string) => Record<string, string> | undefined
}

/**
 * Asks the plane whether the file would download (a request whose refusal the app can read), then lets the
 * BROWSER fetch it: the bytes stream to disk and never sit in this app's memory.
 */
export async function downloadShareFile(
  deps: TransferDeps,
  address: ShareFileAddress,
  name: string,
): Promise<void> {
  const url = deps.hubUrl(planePath('download', address))
  const check = await fetch(`${url}&check=1`, { headers: deps.headers(url) ?? {} })
  if (!check.ok) throw await refusalOf(check)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.rel = 'noopener'
  anchor.click()
}

/** Writes `file` at `address.path`. The host never overwrites: an existing name is refused `exists`. */
export async function uploadShareFile(
  deps: TransferDeps,
  address: ShareFileAddress,
  file: File,
): Promise<void> {
  const url = deps.hubUrl(planePath('upload', address))
  const response = await fetch(url, {
    method: 'PUT',
    headers: { ...deps.headers(url), 'Content-Type': 'application/octet-stream' },
    body: file,
  })
  if (!response.ok) throw await refusalOf(response)
}

/** Opens the browser's file picker; resolves with the chosen file, or `null` when the person cancelled. */
export function pickFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null))
    input.addEventListener('cancel', () => resolve(null))
    input.click()
  })
}
