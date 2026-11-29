import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HubEntry } from '../role/hub-pin-store'
import { TRUST_ACCEPT_URL } from '../role/viewer-connection'

type VerifyRequest = {
  hostname: string
  verificationResult: string
  certificate: {
    issuerCert: { fingerprint: string }
    subjectName: string
    issuerName: string
    validStart: number
    validExpiry: number
  }
}
type VerifyProc = (request: VerifyRequest, callback: (code: number) => void) => void
type NavigateHandler = (event: { preventDefault: () => void }, url: string) => void

/** What one scripted request does: optionally run the verify proc, then error out or answer. */
interface Script {
  readonly verify?: boolean
  readonly error?: string
  readonly status?: number
}

const h = vi.hoisted(() => ({
  scripts: [] as Script[],
  verifyProc: null as VerifyProc | null,
  navigate: null as NavigateHandler | null,
  loaded: [] as string[],
  closeAllConnections: vi.fn(() => Promise.resolve()),
}))

const ISSUER_FP = 'sha256/ISSUERISSUERISSUERISSUERISSUERISSUERISSUER='

vi.mock('electron', () => {
  class FakeRequest {
    private readonly handlers = new Map<string, (arg: unknown) => void>()
    on(event: string, fn: (arg: unknown) => void): this {
      this.handlers.set(event, fn)
      return this
    }
    abort(): void {}
    end(): void {
      const script = h.scripts.shift() ?? { error: 'net::ERR_FAILED' }
      queueMicrotask(() => {
        if (script.verify === true) {
          h.verifyProc?.(
            {
              hostname: '192.168.1.9',
              verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
              certificate: {
                issuerCert: { fingerprint: ISSUER_FP },
                subjectName: 'hub',
                issuerName: 'hub root',
                validStart: 1,
                validExpiry: 2,
              },
            },
            () => {},
          )
        }
        if (script.error !== undefined) {
          this.handlers.get('error')?.(new Error(script.error))
          return
        }
        const response = {
          statusCode: script.status ?? 200,
          on: () => response,
        }
        this.handlers.get('response')?.(response)
      })
    }
  }
  class FakeWindow {
    readonly webContents = {
      on: (event: string, fn: NavigateHandler): void => {
        if (event === 'will-navigate') h.navigate = fn
      },
      setWindowOpenHandler: (): void => {},
    }
    on(): void {}
    show(): void {}
    focus(): void {}
    destroy(): void {}
    getBounds(): { width: number; height: number; x: number; y: number } {
      return { width: 1, height: 1, x: 0, y: 0 }
    }
    loadURL(url: string): Promise<void> {
      h.loaded.push(url)
      return Promise.resolve()
    }
  }
  const partitionSession = {
    setCertificateVerifyProc: (proc: VerifyProc): void => {
      h.verifyProc = proc
    },
    closeAllConnections: h.closeAllConnections,
  }
  return {
    BrowserWindow: FakeWindow,
    nativeImage: { createFromPath: () => ({}) },
    net: { request: () => new FakeRequest() },
    session: { fromPartition: () => partitionSession },
    shell: { openExternal: vi.fn() },
  }
})

import { ViewerWindowController } from '../role/viewer-window'

const HUB: HubEntry = {
  id: 'hub-192-168-1-9-4443',
  origin: 'https://192.168.1.9:4443',
  label: 'hub',
  pinnedIssuerFingerprint: null,
}

function build(): { controller: ViewerWindowController; pin: ReturnType<typeof vi.fn> } {
  const pin = vi.fn(() => true)
  const controller = new ViewerWindowController({
    onSession: vi.fn(),
    hub: () => HUB,
    bounds: () => ({ width: 1, height: 1 }),
    onBoundsChanged: vi.fn(),
    onStateChanged: vi.fn(),
    log: vi.fn(),
    preloadPath: '',
    iconPath: '',
    isQuitting: () => false,
    hasTray: () => false,
    pinActiveHub: pin,
  })
  return { controller, pin }
}

describe('viewer window: a refused certificate', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    h.scripts = []
    h.verifyProc = null
    h.navigate = null
    h.loaded = []
    h.closeAllConnections.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('stays cert-not-trusted when the next probe is answered from the cached refusal, and accepting pins the issuer', async () => {
    h.scripts.push(
      { verify: true, error: 'net::ERR_CERT_AUTHORITY_INVALID' }, // probe 1: verify proc refuses
      { error: 'net::ERR_FAILED' }, // probe 2: Chromium never calls the verify proc again
    )
    const { controller, pin } = build()
    controller.show()
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.connectionState).toBe('cert-not-trusted')

    await vi.advanceTimersByTimeAsync(5_000)
    expect(controller.connectionState).toBe('cert-not-trusted')

    h.navigate?.({ preventDefault: () => {} }, TRUST_ACCEPT_URL)
    expect(pin).toHaveBeenCalledWith(ISSUER_FP)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.closeAllConnections).toHaveBeenCalled()
  })

  it('reports unreachable on a network error and keeps the refusal for the hub coming back', async () => {
    h.scripts.push(
      { verify: true, error: 'net::ERR_CERT_AUTHORITY_INVALID' },
      { error: 'net::ERR_CONNECTION_REFUSED' },
      { error: 'net::ERR_FAILED' },
    )
    const { controller, pin } = build()
    controller.show()
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.connectionState).toBe('cert-not-trusted')

    await vi.advanceTimersByTimeAsync(5_000)
    expect(controller.connectionState).toBe('unreachable')

    await vi.advanceTimersByTimeAsync(30_000)
    expect(controller.connectionState).toBe('cert-not-trusted')

    h.navigate?.({ preventDefault: () => {} }, TRUST_ACCEPT_URL)
    expect(pin).toHaveBeenCalledWith(ISSUER_FP)
  })
})
