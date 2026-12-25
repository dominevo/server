/**
 * net-transfer — the browser byte path of Net tools (D1156). Files never travel through a cap method: a
 * download is `GET /addon/net-tools/download/<hostId>/<shareId>?path=`, an upload the matching `PUT` under
 * `/upload/`. A download is delivered by the browser on the web and by the viewer's downloader on a phone;
 * an upload goes through the kit's file upload on every platform (`net-uploads`).
 */
export interface ShareFileAddress {
  readonly hostId: string
  readonly shareId: string
  /** Share-relative path of the file. */
  readonly path: string
}

export type TransferPlane = 'download' | 'upload' | 'edit'

/** The plane's path on the hub (before `useHubUrl` makes it absolute). */
export function planePath(plane: TransferPlane, address: ShareFileAddress): string {
  const base = `/addon/net-tools/${plane}/${encodeURIComponent(address.hostId)}/${encodeURIComponent(address.shareId)}`
  return `${base}?path=${encodeURIComponent(address.path)}`
}

/** The same bytes with the file's real media type, for a player or a picture. */
export function viewPath(address: ShareFileAddress): string {
  return `${planePath('download', address)}&view=1`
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

/** One file the plane agreed to send: where it is, what to call it, and the credential the request needs. */
export interface DeliveredFile {
  readonly url: string
  readonly name: string
  readonly headers: Record<string, string> | undefined
}

/** Hands the file to the person; `false` means they got nothing. */
export type DeliverFile = (file: DeliveredFile) => Promise<boolean>

export interface DownloadDeps extends TransferDeps {
  readonly deliver: DeliverFile
}

/** Asks the plane whether it would send the file: a request whose refusal the app can read. Rejects with it. */
export async function checkShareFile(
  deps: TransferDeps,
  address: ShareFileAddress,
): Promise<Omit<DeliveredFile, 'name'>> {
  const url = deps.hubUrl(planePath('download', address))
  const headers = deps.headers(url)
  const check = await fetch(`${url}&check=1`, { headers: headers ?? {} })
  if (!check.ok) throw await refusalOf(check)
  return { url, headers }
}

/**
 * Asks the plane whether the file would download, then hands
 * the address to `deliver`: the browser's own download on the web, the viewer's downloader on a phone.
 * The bytes never sit in this app's memory.
 */
export async function downloadShareFile(
  deps: DownloadDeps,
  address: ShareFileAddress,
  name: string,
): Promise<void> {
  const { url, headers } = await checkShareFile(deps, address)
  const delivered = await deps.deliver({ url, name, headers })
  if (!delivered) throw new NetBytesError('not-delivered', 0)
}

/** The web's delivery: the BROWSER fetches the file and streams it to disk. */
export const browserDeliver: DeliverFile = (file) => {
  const anchor = document.createElement('a')
  anchor.href = file.url
  anchor.download = file.name
  anchor.rel = 'noopener'
  anchor.click()
  return Promise.resolve(true)
}
