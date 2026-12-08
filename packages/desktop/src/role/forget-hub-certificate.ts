/**
 * "Forget this hub's certificate" — the only way to leave a certificate-mismatch
 * refusal. Drops the pin held for the hub's HOSTNAME and nothing else: it trusts
 * nothing, so the next `prepareHub` meets the hub as on first contact and goes
 * through the shell's own trust dialog (its accept button), which is the only
 * thing that writes a pin. Pure: the pin store is a port.
 */
import { VIEWER_IPC, type DesktopForgetCertificateResult } from '@dominevo/viewer-bridge'
import { hostnameOf } from './trusted-hosts'

export interface ForgetCertificateDeps {
  readonly pinFor: (hostname: string) => string | null
  readonly unpinHost: (hostname: string) => void
  readonly log: (line: string) => void
}

/** `origin` must be exactly a URL origin (`https://host[:port]`), nothing riding on it. */
export function forgetHubCertificate(
  origin: unknown,
  deps: ForgetCertificateDeps,
): DesktopForgetCertificateResult {
  if (typeof origin !== 'string') return { status: 'failed', reason: 'not an origin' }
  let parsed: URL
  try {
    parsed = new URL(origin)
  } catch {
    return { status: 'failed', reason: 'not an origin' }
  }
  const isWeb = parsed.protocol === 'https:' || parsed.protocol === 'http:'
  const hostname = hostnameOf(origin)
  if (!isWeb || hostname === null || parsed.origin !== origin) {
    return { status: 'failed', reason: 'not an origin' }
  }
  if (deps.pinFor(hostname) === null) {
    deps.log(`[viewer] forget certificate ${origin}: no pin held for ${hostname}`)
    return { status: 'not-pinned' }
  }
  deps.unpinHost(hostname)
  deps.log(`[viewer] operator forgot the certificate pin for ${origin} (host ${hostname})`)
  return { status: 'forgotten' }
}

export interface ForgetCertificateIpcDeps<E> extends ForgetCertificateDeps {
  readonly ipc: {
    handle(channel: string, listener: (event: E, origin: unknown) => unknown): void
  }
  readonly trusted: (event: E) => boolean
}

/** Only a page of the bundle may ask; anyone else is refused before the pin store is read. */
export function registerForgetCertificateIpc<E>(deps: ForgetCertificateIpcDeps<E>): void {
  deps.ipc.handle(
    VIEWER_IPC.forgetHubCertificate,
    (event, origin): DesktopForgetCertificateResult =>
      deps.trusted(event)
        ? forgetHubCertificate(origin, deps)
        : { status: 'failed', reason: 'refused' },
  )
}
