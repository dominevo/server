/**
 * `prepareHub`: make a hub reachable from the bundled viewer's session.
 *
 * The viewer asks (`window.dominevoDesktop.prepareHub(url)`); the SHELL decides.
 * One probe of `/health` through the viewer's own session adjudicates the TLS
 * chain with the same policy as before (`cert-trust.ts`: OS chain, else the pin
 * held for the hostname). A refusal raises the shell's trust dialog — the
 * existing trust page, in a shell modal — and only the operator's own click
 * there writes a pin. The page that asked sees `ready`, `declined`,
 * `pin-mismatch` or `unreachable`, never the fingerprint and never a way to answer for the user.
 *
 * A MISMATCH against a pin already held is shown but cannot be accepted
 * (ADR-0402): re-pinning means forgetting the host first.
 *
 * Every collaborator is injected, so the whole decision is unit-tested without
 * Electron.
 */
import type { DesktopPrepareHubResult } from '@dominevo/viewer-bridge'
import type { CertRejectionMemory, CertTrustRejection } from './cert-trust'
import { healthUrlForOrigin, normalizeHubOrigin } from './hub-pin-store'
import type { HttpProbeResult } from './http-probe'
import { hostnameOf } from './trusted-hosts'

/** What the trust dialog is shown for. */
export interface TrustPrompt {
  readonly origin: string
  readonly hadPin: boolean
  readonly rejection: CertTrustRejection
}

export interface PrepareHubDeps {
  /** One GET through the viewer's session. */
  readonly probe: (url: string) => Promise<HttpProbeResult>
  readonly rejections: CertRejectionMemory
  /** The pin held for a hostname, read fresh. */
  readonly pinFor: (hostname: string) => string | null
  readonly pinHost: (hostname: string, fingerprint: string) => void
  /** The shell's modal; resolves true only when the operator pressed accept. */
  readonly confirmTrust: (prompt: TrustPrompt) => Promise<boolean>
  /** Chromium keeps a refused certificate per session: drop it before re-probing. */
  readonly dropConnections: () => Promise<void>
  readonly log: (message: string) => void
}

type ProbeVerdict =
  | { readonly kind: 'ok' }
  | { readonly kind: 'cert-rejected' }
  | { readonly kind: 'unreachable'; readonly detail: string }

async function probeVerdict(
  origin: string,
  hostname: string,
  deps: PrepareHubDeps,
): Promise<ProbeVerdict> {
  // The memory is one slot for the session: a refusal left by ANOTHER host must
  // not be read as this host's. A refusal for this host is kept (Chromium
  // caches it and will not report it again).
  if (deps.rejections.current()?.hostname.toLowerCase() !== hostname) deps.rejections.clear()
  const result = await deps.probe(healthUrlForOrigin(origin))
  if (result.kind === 'status') {
    deps.rejections.clear()
    return { kind: 'ok' }
  }
  return deps.rejections.probeFailure(result.detail, hostname)
}

export async function prepareHub(
  rawUrl: string,
  deps: PrepareHubDeps,
): Promise<DesktopPrepareHubResult> {
  const origin = normalizeHubOrigin(rawUrl)
  if (origin === null) return { status: 'invalid' }
  const hostname = hostnameOf(origin)
  if (hostname === null) return { status: 'invalid' }

  const first = await probeVerdict(origin, hostname, deps)
  if (first.kind === 'ok') return { status: 'ready', origin }
  if (first.kind === 'unreachable') {
    deps.log(`[viewer] prepareHub ${origin}: unreachable (${first.detail})`)
    return { status: 'unreachable', origin, detail: first.detail }
  }

  const rejection = deps.rejections.current()
  if (
    rejection === null ||
    rejection.issuerFingerprint === null ||
    rejection.hostname.toLowerCase() !== hostname
  ) {
    deps.log(`[viewer] prepareHub ${origin}: certificate refused and no issuer to pin`)
    return {
      status: 'unreachable',
      origin,
      detail: 'the hub presented a certificate that cannot be trusted',
    }
  }

  const hadPin = deps.pinFor(hostname) !== null
  const accepted = await deps.confirmTrust({ origin, hadPin, rejection })
  if (hadPin) {
    deps.log(`[viewer] prepareHub ${origin}: trust mismatch shown`)
    return { status: 'pin-mismatch', origin }
  }
  if (!accepted) {
    deps.log(`[viewer] prepareHub ${origin}: trust declined`)
    return { status: 'declined', origin }
  }

  deps.pinHost(hostname, rejection.issuerFingerprint)
  deps.log(`[viewer] operator pinned ${rejection.issuerFingerprint} for host ${hostname}`)
  deps.rejections.clear()
  await deps.dropConnections()
  const second = await probeVerdict(origin, hostname, deps)
  if (second.kind === 'ok') return { status: 'ready', origin }
  const detail =
    second.kind === 'unreachable' ? second.detail : 'the certificate is still refused after pinning'
  return { status: 'unreachable', origin, detail }
}
