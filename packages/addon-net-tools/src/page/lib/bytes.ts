import { hubPath } from '@dominevo/ui-library'

/**
 * The browser byte path (D1155): files never travel through a cap method. A
 * download is `GET /addon/net-tools/download/<hostId>/<shareId>?path=`, an
 * upload the matching `PUT` under `/upload/`. Both are bearer-authenticated,
 * so a plain link cannot carry them.
 */
const ADMIN_TOKEN_STORAGE_KEY = 'dominevo_admin_token'

export interface ShareFileAddress {
  readonly hostId: string
  readonly shareId: string
  /** Share-relative path of the file. */
  readonly path: string
}

/** A refusal the data plane named in its JSON body, or the bare HTTP status. */
export class NetBytesError extends Error {
  constructor(
    readonly reason: string,
    readonly status: number,
  ) {
    super(reason)
    this.name = 'NetBytesError'
  }
}

function planeUrl(plane: 'download' | 'upload', address: ShareFileAddress): string {
  const base = hubPath(
    `/addon/net-tools/${plane}/${encodeURIComponent(address.hostId)}/${encodeURIComponent(address.shareId)}`,
  )
  return `${base}?path=${encodeURIComponent(address.path)}`
}

function authHeaders(): Record<string, string> {
  let token: string | null = null
  try {
    token = localStorage.getItem(ADMIN_TOKEN_STORAGE_KEY)
  } catch {
    token = null
  }
  return token === null ? {} : { Authorization: `Bearer ${token}` }
}

async function refusalOf(response: Response): Promise<NetBytesError> {
  const text = await response.text().catch(() => '')
  let reason = `http-${String(response.status)}`
  try {
    const body: unknown = JSON.parse(text)
    if (typeof body === 'object' && body !== null && 'reason' in body) {
      const named = body.reason
      if (typeof named === 'string' && named.length > 0) reason = named
    }
  } catch {
    // Not JSON: the status is the reason.
  }
  return new NetBytesError(reason, response.status)
}

/** Fetches the file and hands it to the browser as a save. */
export async function downloadShareFile(address: ShareFileAddress, name: string): Promise<void> {
  const response = await fetch(planeUrl('download', address), { headers: authHeaders() })
  if (!response.ok) throw await refusalOf(response)
  const objectUrl = URL.createObjectURL(await response.blob())
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000)
}

/** Writes `file` at `address.path`. The host never overwrites: an existing name is refused `exists`. */
export async function uploadShareFile(address: ShareFileAddress, file: File): Promise<void> {
  const response = await fetch(planeUrl('upload', address), {
    method: 'PUT',
    headers: { ...authHeaders(), 'Content-Type': 'application/octet-stream' },
    body: file,
  })
  if (!response.ok) throw await refusalOf(response)
}
