import { describe, expect, it, vi } from 'vitest'
import {
  downloadOrigin,
  HubDownloads,
  judgeDownload,
  sanitizeDownloadName,
  type DownloadItemLike,
  type DownloadScope,
  type DownloadState,
} from '../role/hub-download'

const HUB = 'https://hub.example:4443'
const PAGE = 'dominevo-viewer://app'
const scope: DownloadScope = {
  ownsUrl: (origin) => origin === HUB,
  ownsBlob: (origin) => origin === PAGE,
}

describe('downloadOrigin', () => {
  it('reads the origin of a web URL and of the page a blob was made on', () => {
    expect(downloadOrigin(`${HUB}/api/export/e1?token=abc`)).toEqual({ kind: 'url', origin: HUB })
    expect(downloadOrigin(`blob:${PAGE}/6f1c`)).toEqual({ kind: 'blob', origin: PAGE })
    expect(downloadOrigin(`blob:${HUB}/6f1c`)).toEqual({ kind: 'blob', origin: HUB })
  })

  it('has no origin for anything that is neither', () => {
    for (const url of ['file:///etc/passwd', 'data:text/plain,hi', 'javascript:alert(1)', 'nope'])
      expect(downloadOrigin(url)).toBeNull()
  })
})

describe('sanitizeDownloadName', () => {
  it('keeps an ordinary name', () => {
    expect(sanitizeDownloadName('export-e1.mp4')).toBe('export-e1.mp4')
  })

  it('never keeps a directory, in either separator', () => {
    expect(sanitizeDownloadName('../../.ssh/authorized_keys')).toBe('authorized_keys')
    expect(sanitizeDownloadName('C:\\Users\\x\\Startup\\run.bat')).toBe('run.bat')
    expect(sanitizeDownloadName('/etc/cron.d/job')).toBe('job')
  })

  it('drops leading dots, control and reserved characters, and direction overrides', () => {
    expect(sanitizeDownloadName('.bashrc')).toBe('bashrc')
    expect(sanitizeDownloadName('a\u0000b\nc<>:"|?*.txt')).toBe('abc.txt')
    expect(sanitizeDownloadName('report\u202Egpj.exe')).toBe('reportgpj.exe')
    expect(sanitizeDownloadName('name. . ')).toBe('name')
  })

  it('renames a device name and falls back when nothing is left', () => {
    expect(sanitizeDownloadName('CON.txt')).toBe('_CON.txt')
    expect(sanitizeDownloadName('nul')).toBe('_nul')
    expect(sanitizeDownloadName('...')).toBe('download')
    expect(sanitizeDownloadName('')).toBe('download')
  })

  it('bounds the length and keeps the extension', () => {
    const name = sanitizeDownloadName(`${'x'.repeat(400)}.mp4`)
    expect(name.length).toBeLessThanOrEqual(120)
    expect(name.endsWith('.mp4')).toBe(true)
  })
})

const facts = (over: Partial<Parameters<typeof judgeDownload>[0]> = {}) => ({
  urlChain: [`${HUB}/api/export/e1`],
  mimeType: 'video/mp4',
  contentDisposition: '',
  suggestedName: 'export-e1.mp4',
  ...over,
})

describe('judgeDownload', () => {
  it('saves a file of the hub under a sanitised name', () => {
    expect(judgeDownload(facts({ suggestedName: '../x/clip.mp4' }), scope, false)).toEqual({
      action: 'save',
      fileName: 'clip.mp4',
    })
  })

  it('saves a blob the page itself made', () => {
    expect(judgeDownload(facts({ urlChain: [`blob:${PAGE}/1`] }), scope, false).action).toBe('save')
  })

  it('refuses another origin, a blob of another origin and a non-web URL', () => {
    expect(judgeDownload(facts({ urlChain: ['https://other.example/f'] }), scope, false)).toEqual({
      action: 'refuse',
      reason: 'outside-hub-origin',
    })
    expect(judgeDownload(facts({ urlChain: [`blob:${HUB}/1`] }), scope, false)).toEqual({
      action: 'refuse',
      reason: 'outside-hub-origin',
    })
    expect(judgeDownload(facts({ urlChain: ['data:text/plain,hi'] }), scope, false)).toEqual({
      action: 'refuse',
      reason: 'not-a-web-url',
    })
    expect(judgeDownload(facts({ urlChain: [] }), scope, false).action).toBe('refuse')
  })

  it('refuses a download that any redirect hop took off the hub', () => {
    const urlChain = [`${HUB}/a`, 'https://other.example/b', `${HUB}/c`]
    expect(judgeDownload(facts({ urlChain }), scope, false)).toEqual({
      action: 'refuse',
      reason: 'redirected-outside-hub-origin',
    })
  })

  it('says a window the shell turned into a download is a page, not a file', () => {
    const page = facts({ mimeType: 'text/html' })
    expect(judgeDownload(page, scope, true)).toEqual({ action: 'not-a-file' })
    // The hub said "attachment": a file, whatever its type.
    expect(
      judgeDownload({ ...page, contentDisposition: 'attachment; filename="r.html"' }, scope, true)
        .action,
    ).toBe('save')
    // The page asked for a download itself (anchor with `download`): its choice.
    expect(judgeDownload(page, scope, false).action).toBe('save')
  })
})

class FakeItem implements DownloadItemLike {
  dialog: { defaultPath: string } | null = null
  savePath: string | null = null
  private done: ((event: unknown, state: DownloadState) => void) | null = null
  constructor(
    private readonly chain: string[],
    private readonly mime = 'video/mp4',
    private readonly disposition = '',
    private readonly name = 'export-e1.mp4',
  ) {}
  getURLChain = (): string[] => this.chain
  getMimeType = (): string => this.mime
  getContentDisposition = (): string => this.disposition
  getFilename = (): string => this.name
  setSaveDialogOptions(options: { defaultPath: string }): void {
    this.dialog = options
  }
  once(_event: 'done', listener: (event: unknown, state: DownloadState) => void): void {
    this.done = listener
  }
  finish(state: DownloadState): void {
    this.done?.({}, state)
  }
}

function setup() {
  const log = vi.fn()
  const onNotAFile = vi.fn()
  const downloads = new HubDownloads({
    scope,
    downloadsDir: () => '/home/op/Downloads',
    onNotAFile,
    log,
  })
  let handler: ((event: { preventDefault(): void }, item: DownloadItemLike) => void) | null = null
  downloads.attach({
    on: (_event, listener) => {
      handler = listener
    },
  })
  const fire = (item: FakeItem): { prevented: boolean } => {
    const result = { prevented: false }
    handler?.({ preventDefault: () => (result.prevented = true) }, item)
    return result
  }
  const logged = (): string => log.mock.calls.map((c) => String(c[0])).join('\n')
  return { downloads, fire, log, logged, onNotAFile }
}

const SECRET_URL = `${HUB}/api/export/e1?token=s3cr3t`

describe('HubDownloads', () => {
  it('takes a window.open of the hub as a download started by the window itself', () => {
    const { downloads } = setup()
    const start = vi.fn()
    expect(downloads.request(SECRET_URL, start)).toBe(true)
    expect(start).toHaveBeenCalledWith(SECRET_URL)
  })

  it('leaves a link to another site alone', () => {
    const { downloads } = setup()
    const start = vi.fn()
    expect(downloads.request('https://other.example/page', start)).toBe(false)
    expect(downloads.request('javascript:alert(1)', start)).toBe(false)
    expect(start).not.toHaveBeenCalled()
  })

  it('saves its own address, opens another site in the system browser, drops the rest', () => {
    const { downloads } = setup()
    const start = vi.fn()
    const openExternal = vi.fn()
    downloads.saveOrOpen(SECRET_URL, start, openExternal)
    expect(start).toHaveBeenCalledWith(SECRET_URL)
    expect(openExternal).not.toHaveBeenCalled()
    downloads.saveOrOpen('https://other.example/page', start, openExternal)
    expect(openExternal).toHaveBeenCalledWith('https://other.example/page')
    downloads.saveOrOpen('file:///etc/passwd', start, openExternal)
    downloads.saveOrOpen('javascript:alert(1)', start, openExternal)
    expect(start).toHaveBeenCalledTimes(1)
    expect(openExternal).toHaveBeenCalledTimes(1)
  })

  it('offers the save dialog in the downloads folder and never picks the path itself', () => {
    const { fire } = setup()
    const item = new FakeItem([SECRET_URL], 'video/mp4', '', '../../evil/clip.mp4')
    expect(fire(item).prevented).toBe(false)
    expect(item.dialog).toEqual({ defaultPath: '/home/op/Downloads/clip.mp4' })
    // No save path is ever set: the system dialog asks, and asks before replacing a file.
    expect(item.savePath).toBeNull()
    expect('setSavePath' in item).toBe(false)
  })

  it('cancels a download from another origin and says so without the address', () => {
    const { fire, logged } = setup()
    const item = new FakeItem(['https://other.example/f?token=s3cr3t'])
    expect(fire(item).prevented).toBe(true)
    expect(item.dialog).toBeNull()
    expect(logged()).toContain('download refused (outside-hub-origin)')
    expect(logged()).not.toMatch(/other\.example|s3cr3t|token/)
  })

  it('hands a page it was asked to download back, once, and saves nothing', () => {
    const { downloads, fire, onNotAFile } = setup()
    downloads.request(`${HUB}/admin`, vi.fn())
    expect(fire(new FakeItem([`${HUB}/admin`], 'text/html')).prevented).toBe(true)
    expect(onNotAFile).toHaveBeenCalledWith(`${HUB}/admin`)
    // The same address reached by the page's own `download` anchor is a file again.
    const again = new FakeItem([`${HUB}/admin`], 'text/html')
    expect(fire(again).prevented).toBe(false)
    expect(onNotAFile).toHaveBeenCalledTimes(1)
  })

  it('logs how a download ended, never with the address, its query or the file name', () => {
    const { downloads, fire, logged } = setup()
    downloads.request(SECRET_URL, vi.fn())
    for (const state of ['completed', 'cancelled', 'interrupted'] as const) {
      const item = new FakeItem([SECRET_URL])
      fire(item)
      item.finish(state)
    }
    expect(logged()).toContain('download saved')
    expect(logged()).toContain('download cancelled')
    expect(logged()).toContain('download failed')
    expect(logged()).not.toMatch(/hub\.example|s3cr3t|token|export-e1/)
  })
})
