/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return -- Electron types not resolved by eslint */
/**
 * The bundled viewer's window: the shell serves the viewer web export from the
 * privileged scheme `dominevo-viewer://app` and the page talks to the hub
 * itself — there is no hub URL to load and no per-hub partition.
 *
 * The shell owns four things the page cannot be trusted with:
 *  - the scheme handler (`viewer-protocol.ts` decides what a path may read),
 *  - certificate trust on the ONE `persist:viewer` session (a pin per HOSTNAME,
 *    written only from the shell's own dialog),
 *  - the bridge's IPC handlers, answered only to a page of the bundle,
 *  - the sign-in window (`auth-session-window.ts`),
 *  - where the window may go (`viewer-navigation.ts`): the bundle, and a web link
 *    to the system browser,
 *  - a hub file the page asks to save: fetched by the shell with the page's
 *    `Authorization` header and saved through the system save dialog
 *    (`hub-file-download.ts`); a download the page starts itself only gets a
 *    plain proposed name (`hub-download.ts`),
 *  - the keys the page keeps from the menu while it says so (`key-hold.ts`).
 *
 * Electron-bound glue; every decision it makes lives in a pure, specced module.
 */
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import {
  VIEWER_IPC,
  type DesktopBrowseHubsResult,
  type DesktopHubFileResult,
  type DesktopInstallUpdateResult,
  type DesktopUpdateStatus,
} from '@dominevo/viewer-bridge'
import type { IpcMainEvent, IpcMainInvokeEvent, Session } from 'electron'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeImage,
  net,
  protocol,
  session,
  shell,
} from 'electron'
import { AppViewManager } from './app-view'
import { closeViewsWhenViewerResets, createElectronAppViewHost } from './app-view-electron'
import { cancelAuthSession, openAuthSessionWindow } from './auth-session-window'
import { CertRejectionMemory, installCertificateTrust } from './cert-trust'
import { httpStatus } from './http-probe'
import { SessionDownloads } from './hub-download'
import {
  ActiveHubFileDownloads,
  downloadHubFile,
  HUB_FILE_IDLE_TIMEOUT_MS,
  hubFileFetchInit,
  writeDownload,
} from './hub-file-download'
import { KeyHold, wireKeyHold, type KeyHoldDeclare } from './key-hold'
import { prepareHub, type TrustPrompt } from './hub-prepare'
import {
  isViewerPageUrl,
  resolveViewerAsset,
  type ViewerAssetFs,
  VIEWER_ENTRY_URL,
  VIEWER_SCHEME,
} from './viewer-protocol'
import { renderCertTrustPage } from './viewer-connection'
import { registerForgetCertificateIpc } from './forget-hub-certificate'
import { wireViewerNavigation } from './viewer-navigation'
import { registerViewerPageIpc } from './viewer-page-ipc'
import { registerViewerUpdateIpc } from './viewer-update-ipc'
import type { ViewerOta } from './viewer-ota'

export const VIEWER_PARTITION = 'persist:viewer'

/** Before `app` is ready: the scheme must be privileged for fetch, storage and history. */
export function registerViewerScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: VIEWER_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        allowServiceWorkers: true,
        corsEnabled: true,
        stream: true,
      },
    },
  ])
}

export interface ViewerAppDeps {
  /** Decides which bundle is served: the OTA copy, else the packed `viewer-web/`. */
  readonly ota: ViewerOta
  /** A hub was made reachable by the page (`prepareHub` said ready): time to look for a newer bundle. */
  readonly onHubReady: (origin: string) => void
  readonly preloadPath: string
  readonly iconPath: string
  readonly shellVersion: string
  readonly updateStatus: () => DesktopUpdateStatus
  readonly installUpdate: () => DesktopInstallUpdateResult
  readonly pinFor: (hostname: string) => string | null
  readonly pinHost: (hostname: string, fingerprint: string) => void
  readonly unpinHost: (hostname: string) => void
  /** Hub addresses carried over from the old viewer, kept until acknowledged. */
  readonly migratedHubUrls: () => readonly string[]
  /** The picker holds the migrated addresses; forget them. */
  readonly clearMigratedHubUrls: () => void
  readonly browseHubs: () => Promise<DesktopBrowseHubsResult>
  readonly bounds: () => { width: number; height: number; x?: number; y?: number }
  readonly onBoundsChanged: (bounds: {
    width: number
    height: number
    x?: number
    y?: number
  }) => void
  readonly onSession: (ses: Session) => void
  readonly isQuitting: () => boolean
  readonly hasTray: () => boolean
  readonly log: (message: string) => void
}

const diskFs: ViewerAssetFs = {
  stat: (absolutePath) => {
    try {
      const info = statSync(absolutePath)
      if (info.isFile()) return 'file'
      return info.isDirectory() ? 'directory' : 'missing'
    } catch {
      return 'missing'
    }
  },
  realpath: (absolutePath) => {
    try {
      return realpathSync(absolutePath)
    } catch {
      return null
    }
  },
}

function dateText(epochSeconds: number): string {
  return new Date(epochSeconds * 1000).toISOString()
}

export class ViewerAppWindow {
  private win: BrowserWindow | null = null
  private readonly rejections = new CertRejectionMemory()
  private started = false
  private readonly preparedOrigins = new Set<string>()
  private readonly appViews = new AppViewManager(
    createElectronAppViewHost({
      window: () => this.win,
      pinFor: (hostname) => this.deps.pinFor(hostname),
      downloadsDir: () => app.getPath('downloads'),
      log: (message) => this.deps.log(message),
    }),
  )
  /**
   * A download the bundle's page starts itself (a blob it built, an anchor with
   * `download`): the save dialog gets a plain name, the log gets the outcome. The
   * shell starts none here, so there is no page answer to recognise.
   */
  private readonly downloads = new SessionDownloads({
    downloadsDir: () => app.getPath('downloads'),
    onNotAFile: () => undefined,
    log: (message) => this.deps.log(message),
  })
  /** Hub files being fetched for the page; stopped when the window closes or the app quits. */
  private readonly hubFiles = new ActiveHubFileDownloads()
  private readonly keyHold = new KeyHold(process.platform)
  private declareHeldKeys: KeyHoldDeclare | null = null

  constructor(private readonly deps: ViewerAppDeps) {}

  /** Wire the session, the scheme and the bridge once; idempotent. */
  start(): Session {
    const ses = session.fromPartition(VIEWER_PARTITION)
    if (this.started) return ses
    this.started = true
    installCertificateTrust(ses, {
      pinnedFingerprint: (hostname) => this.deps.pinFor(hostname),
      onDecision: (decision, hostname, result) =>
        this.deps.log(`[viewer] certificate ${hostname}: ${decision.reason} (${result})`),
      onRejected: (rejection) => this.rejections.record(rejection),
    })
    ses.protocol.handle(VIEWER_SCHEME, (request) => this.serve(request.url, request.destination))
    this.downloads.attach(ses)
    // A quit does not wait for a download: it is stopped, and its partial file
    // normally removed (a very fast exit can leave it, like a crash).
    app.on('before-quit', () => this.stopHubFiles('quit'))
    this.deps.onSession(ses)
    this.registerIpc(ses)
    return ses
  }

  /** Tell the page the updater moved (bridge API 3). Nothing to tell when the window is closed. */
  pushUpdateStatus(status: DesktopUpdateStatus): void {
    if (this.win === null || this.win.isDestroyed()) return
    this.win.webContents.send(VIEWER_IPC.updateStatusChanged, status)
  }

  /** Load the entry again, e.g. after a bundle was rolled back. */
  reload(): void {
    if (this.win === null || this.win.isDestroyed()) return
    this.win.loadURL(VIEWER_ENTRY_URL).catch((err: unknown) => {
      this.deps.log(`[viewer] reload failed: ${err instanceof Error ? err.message : String(err)}`)
    })
  }

  show(): void {
    this.start()
    if (this.win !== null && !this.win.isDestroyed()) {
      if (this.win.isMinimized()) this.win.restore()
      this.win.show()
      this.win.focus()
      return
    }
    this.win = this.createWindow()
  }

  private serve(url: string, destination: string): Promise<Response> | Response {
    this.deps.ota.onRequest(url, destination)
    const resolved = resolveViewerAsset(this.deps.ota.activeRoot(), url, diskFs)
    if (resolved.kind === 'refused') {
      this.deps.log(`[viewer] scheme refused a request: ${resolved.reason}`)
      return new Response('refused', { status: 403 })
    }
    if (resolved.kind === 'not-found') return new Response('not found', { status: 404 })
    return net.fetch(pathToFileURL(resolved.path).toString(), {
      bypassCustomProtocolHandlers: true,
    })
  }

  private createWindow(): BrowserWindow {
    const bounds = this.deps.bounds()
    const win = new BrowserWindow({
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      title: 'Dominevo',
      backgroundColor: '#0c0a09',
      icon: nativeImage.createFromPath(this.deps.iconPath),
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        partition: VIEWER_PARTITION,
        preload: this.deps.preloadPath,
      },
    })
    wireViewerNavigation(win.webContents, {
      openExternal: (url) => void shell.openExternal(url),
      log: this.deps.log,
    })
    this.declareHeldKeys = wireKeyHold(win.webContents, win, this.keyHold, this.deps.log)
    const saveBounds = (): void => {
      if (!win.isMaximized() && !win.isMinimized()) this.deps.onBoundsChanged(win.getBounds())
    }
    win.on('resize', saveBounds)
    win.on('move', saveBounds)
    win.on('close', (event) => {
      if (this.deps.isQuitting() || !this.deps.hasTray()) return
      event.preventDefault()
      win.hide()
    })
    // The ready signal of a freshly applied bundle: the document and its scripts
    // loaded (there is no bridge call that only a started app makes).
    win.webContents.on('did-finish-load', () => {
      if (isViewerPageUrl(win.webContents.getURL())) this.deps.ota.reportReady()
    })
    win.webContents.on('did-fail-load', (_event, errorCode, description, _url, isMainFrame) => {
      // -3 is a navigation superseded by another one, not a failure.
      if (isMainFrame && errorCode !== -3)
        this.deps.ota.reportFailed(`did-fail-load ${description}`)
    })
    win.webContents.on('render-process-gone', (_event, details) => {
      this.deps.ota.reportFailed(`render-process-gone ${details.reason}`)
    })
    closeViewsWhenViewerResets(win.webContents, () => this.appViews.closeAll())
    win.on('closed', () => {
      this.stopHubFiles('window closed')
      this.appViews.closeAll()
      this.keyHold.end()
      this.declareHeldKeys = null
      this.win = null
    })
    win.loadURL(VIEWER_ENTRY_URL).catch((err: unknown) => {
      this.deps.log(
        `[viewer] bundle failed to load: ${err instanceof Error ? err.message : String(err)}`,
      )
    })
    this.deps.log('[viewer] bundled viewer window opened')
    return win
  }

  /** Only a page of the bundle gets an answer; anything else is refused by name. */
  private trusted(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
    const url = event.senderFrame?.url ?? ''
    if (isViewerPageUrl(url)) return true
    this.deps.log('[viewer] bridge call from a page outside the bundle refused')
    return false
  }

  private registerIpc(ses: Session): void {
    ipcMain.on(VIEWER_IPC.shellVersion, (event) => {
      event.returnValue = this.trusted(event) ? this.deps.shellVersion : ''
    })
    registerViewerUpdateIpc({
      ipc: ipcMain,
      trusted: (event) => this.trusted(event),
      appVersion: () => this.deps.shellVersion,
      updateStatus: this.deps.updateStatus,
      installUpdate: this.deps.installUpdate,
      log: this.deps.log,
    })
    ipcMain.handle(VIEWER_IPC.browseHubs, async (event): Promise<DesktopBrowseHubsResult> => {
      if (!this.trusted(event)) return { status: 'error', message: 'refused' }
      return this.deps.browseHubs()
    })
    ipcMain.handle(VIEWER_IPC.migratedHubUrls, (event): readonly string[] =>
      this.trusted(event) ? this.deps.migratedHubUrls() : [],
    )
    ipcMain.handle(VIEWER_IPC.ackMigratedHubUrls, (event): void => {
      if (this.trusted(event)) this.deps.clearMigratedHubUrls()
    })
    registerForgetCertificateIpc({
      ipc: ipcMain,
      trusted: (event) => this.trusted(event),
      pinFor: this.deps.pinFor,
      unpinHost: this.deps.unpinHost,
      log: this.deps.log,
    })
    ipcMain.handle(VIEWER_IPC.prepareHub, async (event, url: unknown) => {
      if (!this.trusted(event) || typeof url !== 'string') return { status: 'invalid' as const }
      const result = await prepareHub(url, {
        probe: (target) => httpStatus(target, VIEWER_PARTITION),
        rejections: this.rejections,
        pinFor: this.deps.pinFor,
        pinHost: this.deps.pinHost,
        confirmTrust: (prompt) => this.confirmTrust(prompt),
        dropConnections: async () => {
          await ses.closeAllConnections()
          await ses.clearHostResolverCache()
        },
        log: this.deps.log,
      })
      if (result.status === 'ready') {
        this.preparedOrigins.add(result.origin)
        this.appViews.markPrepared(result.origin)
        this.deps.onHubReady(result.origin)
      }
      return result
    })
    ipcMain.handle(VIEWER_IPC.openAppView, (event, request: unknown) => {
      if (!this.trusted(event))
        return { status: 'refused' as const, reason: 'invalid-request' as const }
      return this.appViews.open(request)
    })
    ipcMain.handle(VIEWER_IPC.setAppViewBounds, (event, viewId: unknown, bounds: unknown) =>
      this.trusted(event) ? this.appViews.setBounds(viewId, bounds) : 'invalid-request',
    )
    ipcMain.handle(VIEWER_IPC.closeAppView, (event, viewId: unknown): void => {
      if (this.trusted(event)) this.appViews.close(viewId)
    })
    registerViewerPageIpc<IpcMainInvokeEvent>({
      ipc: ipcMain,
      senderFrame: (event) => event.senderFrame,
      holdKeys: (keys) => this.declareHeldKeys?.(keys) ?? [],
      downloadHubFile: (request) => this.downloadHubFile(ses, request),
      log: this.deps.log,
    })
    ipcMain.handle(VIEWER_IPC.cancelAuthSession, (event): void => {
      if (this.trusted(event)) cancelAuthSession()
    })
    ipcMain.handle(VIEWER_IPC.openAuthSession, async (event, startUrl: unknown) => {
      if (!this.trusted(event) || typeof startUrl !== 'string') {
        return { status: 'failed' as const, reason: 'refused' }
      }
      // A sign-in opens only on a hub the shell made reachable (prepareHub said
      // ready for this exact origin) — which also means http is allowed only for a
      // hub whose http origin was itself prepared.
      let startOrigin: string
      try {
        startOrigin = new URL(startUrl).origin
      } catch {
        return { status: 'failed' as const, reason: 'not a URL' }
      }
      if (!this.preparedOrigins.has(startOrigin)) {
        this.deps.log(`[viewer] auth session refused: ${startOrigin} was not prepared`)
        return { status: 'failed' as const, reason: 'the hub was not prepared' }
      }
      return openAuthSessionWindow(startUrl, {
        partition: VIEWER_PARTITION,
        parent: this.win,
        log: this.deps.log,
      })
    })
  }

  /**
   * The Electron half of `hub-file-download.ts`: the fetch runs on the viewer
   * session (its certificate pins apply) and follows no redirect, so the page's
   * header goes to the address it named and nowhere else; the save dialog is a
   * sheet of this window.
   */
  private stopHubFiles(why: string): void {
    const stopped = this.hubFiles.stopAll()
    if (stopped > 0) this.deps.log(`[viewer] ${stopped} hub file download(s) stopped (${why})`)
  }

  private async downloadHubFile(ses: Session, request: unknown): Promise<DesktopHubFileResult> {
    const download = this.hubFiles.begin()
    try {
      return await this.runHubFileDownload(ses, request, download.signal)
    } finally {
      this.hubFiles.end(download)
    }
  }

  private runHubFileDownload(
    ses: Session,
    request: unknown,
    stop: AbortSignal,
  ): Promise<DesktopHubFileResult> {
    return downloadHubFile(request, {
      isPreparedOrigin: (origin) => this.preparedOrigins.has(origin),
      hasWindow: () => this.win !== null && !this.win.isDestroyed(),
      signal: stop,
      fetch: async (url, headers, signal) => {
        const response = await ses.fetch(url, hubFileFetchInit(headers, signal))
        return {
          status: response.status,
          contentDisposition: response.headers.get('content-disposition'),
          body: response.body,
          redirected: response.redirected,
          // Not every fetch reports where its answer came from.
          url: response.url === '' ? null : response.url,
        }
      },
      chooseSavePath: async (defaultPath) => {
        const owner = this.win
        if (owner === null || owner.isDestroyed()) return null
        const answer = await dialog.showSaveDialog(owner, { defaultPath })
        return answer.canceled || answer.filePath === '' ? null : answer.filePath
      },
      save: (path, body, signal) =>
        writeDownload(path, body, { signal, idleTimeoutMs: HUB_FILE_IDLE_TIMEOUT_MS }),
      downloadsDir: () => app.getPath('downloads'),
      log: this.deps.log,
    })
  }

  /**
   * The shell's own trust dialog: the existing trust page in a modal. Only the
   * page's accept button (`dominevo-trust:accept`) resolves true, and only when
   * no pin was held — a mismatch page carries no accept control at all.
   */
  private confirmTrust(prompt: TrustPrompt): Promise<boolean> {
    return new Promise((resolve) => {
      const dlg = new BrowserWindow({
        width: 640,
        height: 620,
        modal: this.win !== null,
        ...(this.win === null ? {} : { parent: this.win }),
        title: 'Dominevo — certificate',
        backgroundColor: '#0c0a09',
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
      })
      dlg.setMenuBarVisibility(false)
      let answered = false
      const answer = (value: boolean): void => {
        if (answered) return
        answered = true
        resolve(value)
        if (!dlg.isDestroyed()) dlg.close()
      }
      dlg.webContents.on('will-navigate', (event, url) => {
        event.preventDefault()
        if (url === 'dominevo-trust:accept' && !prompt.hadPin) answer(true)
      })
      dlg.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      dlg.on('closed', () => answer(false))
      const html = renderCertTrustPage({
        hubUrl: prompt.origin,
        hostname: prompt.rejection.hostname,
        hadPin: prompt.hadPin,
        presentedIssuerFingerprint: prompt.rejection.issuerFingerprint,
        leafSubjectName: prompt.rejection.leafSubjectName,
        leafIssuerName: prompt.rejection.leafIssuerName,
        validFrom: dateText(prompt.rejection.validStart),
        validTo: dateText(prompt.rejection.validExpiry),
        verificationResult: prompt.rejection.verificationResult,
      })
      dlg
        .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
        .catch((err: unknown) => {
          this.deps.log(
            `[viewer] trust dialog failed to load: ${err instanceof Error ? err.message : String(err)}`,
          )
          answer(false)
        })
    })
  }
}

/** Reads a JSON file, or null — used by the shell to find the bundled manifest version. */
export function readBundleVersion(bundleRoot: string): string | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(`${bundleRoot}/viewer-manifest.json`, 'utf8'))
    if (typeof parsed === 'object' && parsed !== null && 'version' in parsed) {
      const { version } = parsed
      return typeof version === 'string' ? version : null
    }
    return null
  } catch {
    return null
  }
}
