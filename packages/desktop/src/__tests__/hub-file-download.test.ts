import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ActiveHubFileDownloads,
  HubFileStalledError,
  downloadHubFile,
  fileNameFromDisposition,
  hubFileFetchInit,
  judgeHubFileRequest,
  writeDownload,
  type HubFileBody,
  type HubFileDownloadDeps,
  type HubFileResponse,
  type WriteDownloadOptions,
} from '../role/hub-file-download'

const HUB = 'https://hub.example:4443'
const URL_WITH_QUERY = `${HUB}/api/export/e1/file.mp4?sig=s3cr3t`
const TOKEN = 'Bearer t0ken-value'
const prepared = (origin: string): boolean => origin === HUB

describe('judgeHubFileRequest', () => {
  it('accepts a hub address with an Authorization header and a name', () => {
    expect(
      judgeHubFileRequest(
        { url: URL_WITH_QUERY, headers: { Authorization: TOKEN }, suggestedName: 'clip.mp4' },
        prepared,
      ),
    ).toEqual({
      ok: true,
      request: { url: URL_WITH_QUERY, authorization: TOKEN, suggestedName: 'clip.mp4' },
    })
    expect(judgeHubFileRequest({ url: URL_WITH_QUERY }, prepared)).toEqual({
      ok: true,
      request: { url: URL_WITH_QUERY, authorization: null, suggestedName: null },
    })
    // Header names are case-insensitive.
    expect(
      judgeHubFileRequest({ url: URL_WITH_QUERY, headers: { authorization: TOKEN } }, prepared),
    ).toMatchObject({ ok: true, request: { authorization: TOKEN } })
  })

  it.each([
    ['not an object', 'https://hub.example:4443/f', 'invalid-request'],
    ['no url', { headers: {} }, 'invalid-request'],
    ['a name that is not text', { url: URL_WITH_QUERY, suggestedName: 7 }, 'invalid-request'],
    ['headers that are not an object', { url: URL_WITH_QUERY, headers: 'x' }, 'invalid-request'],
    ['a file address', { url: 'file:///etc/passwd' }, 'not-a-web-url'],
    ['a blob', { url: `blob:${HUB}/1` }, 'not-a-web-url'],
    ['another origin', { url: 'https://other.example/f' }, 'origin-not-prepared'],
    ['the hub on another port', { url: 'https://hub.example/f' }, 'origin-not-prepared'],
    ['a cookie header', { url: URL_WITH_QUERY, headers: { Cookie: 'a=b' } }, 'header-not-allowed'],
    [
      'any header beside Authorization',
      { url: URL_WITH_QUERY, headers: { Authorization: TOKEN, Host: 'other.example' } },
      'header-not-allowed',
    ],
    [
      'a header value with a line break',
      { url: URL_WITH_QUERY, headers: { Authorization: 'Bearer a\r\nHost: other.example' } },
      'header-not-allowed',
    ],
    [
      'a header value that is not text',
      { url: URL_WITH_QUERY, headers: { Authorization: 7 } },
      'header-not-allowed',
    ],
  ])('refuses %s', (_name, raw, reason) => {
    expect(judgeHubFileRequest(raw, prepared)).toEqual({ ok: false, reason })
  })
})

describe('fileNameFromDisposition', () => {
  it('reads the plain and the encoded form', () => {
    expect(fileNameFromDisposition('attachment; filename="clip 1.mp4"')).toBe('clip 1.mp4')
    expect(fileNameFromDisposition('attachment; filename=clip.mp4')).toBe('clip.mp4')
    expect(fileNameFromDisposition("attachment; filename*=UTF-8''caf%C3%A9.mp4")).toBe('café.mp4')
    expect(fileNameFromDisposition('attachment')).toBeNull()
    expect(fileNameFromDisposition(null)).toBeNull()
    expect(fileNameFromDisposition("attachment; filename*=UTF-8''%E0%A4%A")).toBeNull()
  })
})

function bodyOf(...chunks: string[]): HubFileBody & { cancelled: number } {
  const queue = chunks.map((chunk) => new TextEncoder().encode(chunk))
  const body = {
    cancelled: 0,
    getReader: () => ({
      read: async () => {
        const value = queue.shift()
        return value === undefined ? { done: true } : { done: false, value }
      },
      cancel: async () => {
        body.cancelled += 1
      },
    }),
  }
  return body
}

interface Setup {
  readonly deps: HubFileDownloadDeps
  readonly stop: AbortController
  readonly fetch: ReturnType<typeof vi.fn<HubFileDownloadDeps['fetch']>>
  readonly chooseSavePath: ReturnType<typeof vi.fn<HubFileDownloadDeps['chooseSavePath']>>
  readonly save: ReturnType<typeof vi.fn<HubFileDownloadDeps['save']>>
  readonly logged: () => string
}

type Answer = Pick<HubFileResponse, 'status' | 'contentDisposition' | 'body'> &
  Partial<Pick<HubFileResponse, 'redirected' | 'url'>>

function setup(response: Answer | Error, chosen: string | null = '/home/op/x.mp4'): Setup {
  const log = vi.fn()
  const stop = new AbortController()
  const fetch = vi.fn<HubFileDownloadDeps['fetch']>(async () => {
    if (response instanceof Error) throw response
    return { redirected: false, url: null, ...response }
  })
  const chooseSavePath = vi.fn<HubFileDownloadDeps['chooseSavePath']>(async () => chosen)
  const save = vi.fn<HubFileDownloadDeps['save']>(async () => undefined)
  const deps: HubFileDownloadDeps = {
    isPreparedOrigin: prepared,
    hasWindow: () => true,
    fetch,
    chooseSavePath,
    save,
    downloadsDir: () => '/home/op/Downloads',
    signal: stop.signal,
    log,
  }
  return {
    deps,
    stop,
    fetch,
    chooseSavePath,
    save,
    logged: () => log.mock.calls.map((c) => String(c[0])).join('\n'),
  }
}

const REQUEST = { url: URL_WITH_QUERY, headers: { Authorization: TOKEN } }
const SECRETS = /hub\.example|s3cr3t|t0ken|Bearer|file\.mp4|clip|x\.mp4/

describe('downloadHubFile', () => {
  it('asks the hub with the Authorization header and saves what it answers', async () => {
    const body = bodyOf('abc')
    const s = setup({ status: 200, contentDisposition: null, body })
    await expect(downloadHubFile(REQUEST, s.deps)).resolves.toEqual({ status: 'saved' })
    expect(s.fetch).toHaveBeenCalledWith(URL_WITH_QUERY, { Authorization: TOKEN }, s.stop.signal)
    // The name comes from the address when nobody suggested one; the query never does.
    expect(s.chooseSavePath).toHaveBeenCalledWith('/home/op/Downloads/file.mp4')
    expect(s.save).toHaveBeenCalledWith('/home/op/x.mp4', body, s.stop.signal)
    expect(s.logged()).toContain('hub file saved')
    expect(s.logged()).not.toMatch(SECRETS)
  })

  it('sends no header at all when the page gave none', async () => {
    const s = setup({ status: 200, contentDisposition: null, body: bodyOf('abc') })
    await downloadHubFile({ url: URL_WITH_QUERY }, s.deps)
    expect(s.fetch).toHaveBeenCalledWith(URL_WITH_QUERY, {}, s.stop.signal)
  })

  it('proposes the page name first, then the hub name, each reduced to a file name', async () => {
    const answer = { status: 200, contentDisposition: 'attachment; filename="../hub.mp4"' }
    const named = setup({ ...answer, body: bodyOf('a') })
    await downloadHubFile({ ...REQUEST, suggestedName: '../../clip.mp4' }, named.deps)
    expect(named.chooseSavePath).toHaveBeenCalledWith('/home/op/Downloads/clip.mp4')
    const unnamed = setup({ ...answer, body: bodyOf('a') })
    await downloadHubFile(REQUEST, unnamed.deps)
    expect(unnamed.chooseSavePath).toHaveBeenCalledWith('/home/op/Downloads/hub.mp4')
  })

  it.each([
    401, 403, 404, 500,
  ])('reports HTTP %i to the caller and saves nothing, not even the error body', async (status) => {
    const body = bodyOf('{"error":"Unauthorized"}')
    const s = setup({ status, contentDisposition: null, body })
    await expect(downloadHubFile(REQUEST, s.deps)).resolves.toEqual({
      status: 'failed',
      httpStatus: status,
    })
    expect(s.chooseSavePath).not.toHaveBeenCalled()
    expect(s.save).not.toHaveBeenCalled()
    expect(body.cancelled).toBe(1)
    expect(s.logged()).toContain(`hub file failed (HTTP ${status})`)
    expect(s.logged()).not.toMatch(SECRETS)
  })

  it('reports a redirect answer as a failure: it is never followed', async () => {
    const s = setup({ status: 302, contentDisposition: null, body: null })
    await expect(downloadHubFile(REQUEST, s.deps)).resolves.toEqual({
      status: 'failed',
      httpStatus: 302,
    })
    expect(s.fetch).toHaveBeenCalledTimes(1)
    expect(s.save).not.toHaveBeenCalled()
  })

  it.each([
    ['says it was redirected', { redirected: true, url: `${HUB}/elsewhere` }],
    ['ended on another origin', { redirected: false, url: 'https://other.example/f.mp4' }],
    ['ended on another port of the hub', { redirected: false, url: 'https://hub.example/f.mp4' }],
    ['ended on no address at all', { redirected: false, url: 'not a url' }],
  ])('refuses a 200 answer that %s, and saves nothing', async (_name, where) => {
    const body = bodyOf('abc')
    const s = setup({ status: 200, contentDisposition: null, body, ...where })
    await expect(downloadHubFile(REQUEST, s.deps)).resolves.toEqual({
      status: 'failed',
      httpStatus: null,
    })
    expect(s.chooseSavePath).not.toHaveBeenCalled()
    expect(s.save).not.toHaveBeenCalled()
    expect(body.cancelled).toBe(1)
    expect(s.logged()).toContain('hub file failed (redirected)')
    expect(s.logged()).not.toMatch(/other\.example|elsewhere/)
  })

  it('accepts an answer whose final address is the hub, or is not reported', async () => {
    const same = setup({
      status: 200,
      contentDisposition: null,
      body: bodyOf('a'),
      url: `${HUB}/x`,
    })
    await expect(downloadHubFile(REQUEST, same.deps)).resolves.toEqual({ status: 'saved' })
    const unknown = setup({ status: 200, contentDisposition: null, body: bodyOf('a'), url: null })
    await expect(downloadHubFile(REQUEST, unknown.deps)).resolves.toEqual({ status: 'saved' })
  })

  it('writes nothing when the download was stopped while the dialog was open', async () => {
    const body = bodyOf('abc')
    const s = setup({ status: 200, contentDisposition: null, body })
    s.chooseSavePath.mockImplementationOnce(async () => {
      s.stop.abort()
      return '/home/op/x.mp4'
    })
    await expect(downloadHubFile(REQUEST, s.deps)).resolves.toEqual({
      status: 'failed',
      httpStatus: null,
    })
    expect(s.save).not.toHaveBeenCalled()
    expect(body.cancelled).toBe(1)
    expect(s.logged()).toContain('hub file failed (stopped)')
  })

  it('names a stopped and a stalled write apart from one that could not be written', async () => {
    const stopped = setup({ status: 200, contentDisposition: null, body: bodyOf('abc') })
    stopped.save.mockImplementationOnce(async () => {
      stopped.stop.abort()
      throw new Error('aborted')
    })
    await expect(downloadHubFile(REQUEST, stopped.deps)).resolves.toEqual({
      status: 'failed',
      httpStatus: null,
    })
    expect(stopped.logged()).toContain('hub file failed (stopped)')
    const stalled = setup({ status: 200, contentDisposition: null, body: bodyOf('abc') })
    stalled.save.mockRejectedValueOnce(new HubFileStalledError())
    await downloadHubFile(REQUEST, stalled.deps)
    expect(stalled.logged()).toContain('hub file failed (stalled)')
  })

  it('reports no answer as a failure with no status, and keeps the error text out of the log', async () => {
    const s = setup(new Error(`net::ERR_FAILED ${URL_WITH_QUERY}`))
    await expect(downloadHubFile(REQUEST, s.deps)).resolves.toEqual({
      status: 'failed',
      httpStatus: null,
    })
    expect(s.logged()).toContain('hub file failed (no answer)')
    expect(s.logged()).not.toMatch(SECRETS)
  })

  it('reports an empty answer as a failure', async () => {
    const s = setup({ status: 200, contentDisposition: null, body: null })
    await expect(downloadHubFile(REQUEST, s.deps)).resolves.toEqual({
      status: 'failed',
      httpStatus: 200,
    })
    expect(s.chooseSavePath).not.toHaveBeenCalled()
  })

  it('writes nothing when the operator closes the dialog, and lets the answer go', async () => {
    const body = bodyOf('abc')
    const s = setup({ status: 200, contentDisposition: null, body }, null)
    await expect(downloadHubFile(REQUEST, s.deps)).resolves.toEqual({ status: 'cancelled' })
    expect(s.save).not.toHaveBeenCalled()
    expect(body.cancelled).toBe(1)
  })

  it('reports a file that could not be written', async () => {
    const s = setup({ status: 200, contentDisposition: null, body: bodyOf('abc') })
    s.save.mockRejectedValueOnce(new Error('EACCES: /home/op/x.mp4'))
    await expect(downloadHubFile(REQUEST, s.deps)).resolves.toEqual({
      status: 'failed',
      httpStatus: null,
    })
    expect(s.logged()).toContain('hub file failed (not written)')
    expect(s.logged()).not.toMatch(SECRETS)
  })

  it('never asks the hub for a request it refuses, and says why', async () => {
    const s = setup({ status: 200, contentDisposition: null, body: bodyOf('abc') })
    await expect(
      downloadHubFile({ url: 'https://other.example/f', headers: REQUEST.headers }, s.deps),
    ).resolves.toEqual({ status: 'refused', reason: 'origin-not-prepared' })
    await expect(
      downloadHubFile({ url: URL_WITH_QUERY, headers: { Cookie: 'a=b' } }, s.deps),
    ).resolves.toEqual({ status: 'refused', reason: 'header-not-allowed' })
    expect(s.fetch).not.toHaveBeenCalled()
    expect(s.logged()).toContain('hub file refused (origin-not-prepared)')
    expect(s.logged()).not.toMatch(/other\.example|a=b/)
  })

  it('refuses while there is no window to show the save dialog on', async () => {
    const s = setup({ status: 200, contentDisposition: null, body: bodyOf('abc') })
    await expect(downloadHubFile(REQUEST, { ...s.deps, hasWindow: () => false })).resolves.toEqual({
      status: 'refused',
      reason: 'no-window',
    })
    expect(s.fetch).not.toHaveBeenCalled()
  })
})

describe('hubFileFetchInit', () => {
  it('never follows a redirect, and carries the header and the stop signal', () => {
    const stop = new AbortController()
    expect(hubFileFetchInit({ Authorization: TOKEN }, stop.signal)).toEqual({
      headers: { Authorization: TOKEN },
      redirect: 'error',
      signal: stop.signal,
    })
  })
})

describe('ActiveHubFileDownloads', () => {
  it('stops every download still running, and none that ended', () => {
    const active = new ActiveHubFileDownloads()
    const first = active.begin()
    const second = active.begin()
    active.end(first)
    expect(active.stopAll()).toBe(1)
    expect(first.signal.aborted).toBe(false)
    expect(second.signal.aborted).toBe(true)
    expect(active.stopAll()).toBe(0)
  })
})

describe('writeDownload', () => {
  const options = (over: Partial<WriteDownloadOptions> = {}): WriteDownloadOptions => ({
    signal: new AbortController().signal,
    idleTimeoutMs: 5000,
    ...over,
  })
  const dirs: string[] = []
  const dir = (): string => {
    const made = mkdtempSync(join(tmpdir(), 'hub-file-'))
    dirs.push(made)
    return made
  }
  afterEach(() => {
    for (const made of dirs.splice(0)) rmSync(made, { recursive: true, force: true })
  })

  it('writes every chunk to the chosen path and leaves nothing else behind', async () => {
    const folder = dir()
    const target = join(folder, 'clip.mp4')
    await writeDownload(target, bodyOf('abc', 'def'), options())
    expect(readFileSync(target, 'utf8')).toBe('abcdef')
    expect(readdirSync(folder)).toEqual(['clip.mp4'])
  })

  /** A body whose first chunk arrives and whose second never does. */
  function hanging(seen: { partial: string[]; cancelled: number }, folder: string): HubFileBody {
    let reads = 0
    return {
      getReader: () => ({
        read: () => {
          reads += 1
          if (reads === 1) {
            return Promise.resolve({ done: false, value: new TextEncoder().encode('new') })
          }
          seen.partial = readdirSync(folder).filter((name) => name !== 'clip.mp4')
          return new Promise(() => undefined)
        },
        cancel: async () => {
          seen.cancelled += 1
        },
      }),
    }
  }

  it('gives up on an answer that stops arriving: reader cancelled, partial removed, old file kept', async () => {
    const folder = dir()
    const target = join(folder, 'clip.mp4')
    writeFileSync(target, 'old')
    const seen = { partial: [''], cancelled: 0 }
    await expect(
      writeDownload(target, hanging(seen, folder), options({ idleTimeoutMs: 20 })),
    ).rejects.toBeInstanceOf(HubFileStalledError)
    // While it was being written the partial had a visible name beside the target.
    expect(seen.partial).toHaveLength(1)
    expect(seen.partial[0]).toMatch(/^clip\.mp4\.[0-9a-f]+\.part$/)
    expect(seen.cancelled).toBe(1)
    expect(readFileSync(target, 'utf8')).toBe('old')
    expect(readdirSync(folder)).toEqual(['clip.mp4'])
  })

  it('does not count the whole download against the idle time, only each wait', async () => {
    const folder = dir()
    const target = join(folder, 'clip.mp4')
    const chunks = ['a', 'b', 'c', 'd']
    const slow: HubFileBody = {
      getReader: () => ({
        read: async () => {
          await new Promise((resolve) => setTimeout(resolve, 15))
          const next = chunks.shift()
          return next === undefined
            ? { done: true }
            : { done: false, value: new TextEncoder().encode(next) }
        },
        cancel: async () => undefined,
      }),
    }
    // Four waits of 15 ms are longer than the 40 ms idle time; none of them is.
    await writeDownload(target, slow, options({ idleTimeoutMs: 40 }))
    expect(readFileSync(target, 'utf8')).toBe('abcd')
  })

  it('stops when told to: reader cancelled, partial removed', async () => {
    const folder = dir()
    const target = join(folder, 'clip.mp4')
    const seen = { partial: [''], cancelled: 0 }
    const stop = new AbortController()
    const writing = writeDownload(target, hanging(seen, folder), options({ signal: stop.signal }))
    setTimeout(() => stop.abort(), 20)
    await expect(writing).rejects.toThrow('stopped')
    expect(seen.cancelled).toBe(1)
    expect(readdirSync(folder)).toEqual([])
  })

  it('writes nothing for a download already stopped', async () => {
    const folder = dir()
    const stop = new AbortController()
    stop.abort()
    const body = bodyOf('abc')
    await expect(
      writeDownload(join(folder, 'clip.mp4'), body, options({ signal: stop.signal })),
    ).rejects.toThrow('stopped')
    expect(body.cancelled).toBe(1)
    expect(readdirSync(folder)).toEqual([])
  })

  it('lets the answer go when the partial file cannot be created', async () => {
    const body = bodyOf('abc')
    await expect(
      writeDownload(join(dir(), 'no-such-folder', 'clip.mp4'), body, options()),
    ).rejects.toThrow('ENOENT')
    expect(body.cancelled).toBe(1)
  })

  it('keeps the file that was there when the answer breaks half way', async () => {
    const folder = dir()
    const target = join(folder, 'clip.mp4')
    writeFileSync(target, 'old')
    let reads = 0
    const broken: HubFileBody = {
      getReader: () => ({
        read: async () => {
          reads += 1
          if (reads > 1) throw new Error('connection lost')
          return { done: false, value: new TextEncoder().encode('new') }
        },
        cancel: async () => undefined,
      }),
    }
    await expect(writeDownload(target, broken, options())).rejects.toThrow('connection lost')
    expect(readFileSync(target, 'utf8')).toBe('old')
    expect(readdirSync(folder)).toEqual(['clip.mp4'])
  })
})
