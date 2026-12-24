import { describe, expect, it, vi } from 'vitest'
import {
  isPageAnswer,
  isSameOriginDownload,
  sanitizeDownloadName,
  SessionDownloads,
  type DownloadItemLike,
  type DownloadState,
} from '../role/hub-download'

const HUB = 'https://hub.example:4443'

describe('isSameOriginDownload', () => {
  it('takes a web address and a blob of the origin, and nothing else', () => {
    expect(isSameOriginDownload(`${HUB}/api/export/e1?token=abc`, HUB)).toBe(true)
    expect(isSameOriginDownload(`blob:${HUB}/6f1c`, HUB)).toBe(true)
    expect(isSameOriginDownload('https://other.example/f', HUB)).toBe(false)
    expect(isSameOriginDownload('blob:https://other.example/1', HUB)).toBe(false)
    expect(isSameOriginDownload(`${HUB}.evil.example/f`, HUB)).toBe(false)
    for (const url of ['file:///etc/passwd', 'data:text/plain,hi', 'javascript:alert(1)', 'nope'])
      expect(isSameOriginDownload(url, HUB)).toBe(false)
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
    expect(sanitizeDownloadName('a\u2066b\u2069.txt')).toBe('ab.txt')
    expect(sanitizeDownloadName('name. . ')).toBe('name')
    // Zero-width characters hide an extension or make two names look the same.
    expect(sanitizeDownloadName('in\u200Bvoice\u200D.pdf\uFEFF')).toBe('invoice.pdf')
    expect(sanitizeDownloadName('a\u200Eb\u200Fc\u200C.txt')).toBe('abc.txt')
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

describe('isPageAnswer', () => {
  it('is a page only when it is HTML the hub did not mark as an attachment', () => {
    expect(isPageAnswer('text/html; charset=utf-8', '')).toBe(true)
    expect(isPageAnswer('application/xhtml+xml', '')).toBe(true)
    expect(isPageAnswer('text/html', 'attachment; filename="r.html"')).toBe(false)
    expect(isPageAnswer('video/mp4', '')).toBe(false)
  })
})

class FakeItem implements DownloadItemLike {
  dialog: { defaultPath: string } | null = null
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
  const downloads = new SessionDownloads({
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

describe('SessionDownloads', () => {
  it('offers the save dialog in the downloads folder and never picks the path itself', () => {
    const { fire } = setup()
    const item = new FakeItem([SECRET_URL], 'video/mp4', '', '../../evil/clip.mp4')
    expect(fire(item).prevented).toBe(false)
    expect(item.dialog).toEqual({ defaultPath: '/home/op/Downloads/clip.mp4' })
    // The item has no way to set a save path: the system dialog asks, and asks before replacing a file.
    expect('setSavePath' in item).toBe(false)
  })

  it.each([
    ['a file of another site', 'https://other.example/f.zip'],
    ['a data: address', 'data:text/csv;base64,YQ=='],
    ['a blob the page built', `blob:${HUB}/6f1c`],
  ])('saves %s through the same dialog, as before', (_name, url) => {
    const { fire } = setup()
    const item = new FakeItem([url], 'application/octet-stream', '', 'f.zip')
    expect(fire(item).prevented).toBe(false)
    expect(item.dialog).toEqual({ defaultPath: '/home/op/Downloads/f.zip' })
  })

  it('hands back a page it was asked to download, once, and saves nothing', () => {
    const { downloads, fire, onNotAFile } = setup()
    const start = vi.fn()
    downloads.start(`${HUB}/admin`, start)
    expect(start).toHaveBeenCalledWith(`${HUB}/admin`)
    expect(fire(new FakeItem([`${HUB}/admin`], 'text/html')).prevented).toBe(true)
    expect(onNotAFile).toHaveBeenCalledTimes(1)
    // The same address reached by the page's own `download` anchor is a file again.
    const again = new FakeItem([`${HUB}/admin`], 'text/html')
    expect(fire(again).prevented).toBe(false)
    expect(again.dialog).not.toBeNull()
    expect(onNotAFile).toHaveBeenCalledTimes(1)
  })

  it('saves a file it was asked to download', () => {
    const { downloads, fire, onNotAFile } = setup()
    downloads.start(SECRET_URL, vi.fn())
    expect(fire(new FakeItem([SECRET_URL])).prevented).toBe(false)
    expect(onNotAFile).not.toHaveBeenCalled()
  })

  it('logs how a download ended, never with the address, its query or the file name', () => {
    const { downloads, fire, logged } = setup()
    downloads.start(SECRET_URL, vi.fn())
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
