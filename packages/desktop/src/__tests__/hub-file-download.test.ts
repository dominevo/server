import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  downloadHubFile,
  fileNameFromDisposition,
  judgeHubFileRequest,
  writeDownload,
  type HubFileBody,
  type HubFileDownloadDeps,
  type HubFileResponse,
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
  readonly fetch: ReturnType<typeof vi.fn<HubFileDownloadDeps['fetch']>>
  readonly chooseSavePath: ReturnType<typeof vi.fn<HubFileDownloadDeps['chooseSavePath']>>
  readonly save: ReturnType<typeof vi.fn<HubFileDownloadDeps['save']>>
  readonly logged: () => string
}

function setup(response: HubFileResponse | Error, chosen: string | null = '/home/op/x.mp4'): Setup {
  const log = vi.fn()
  const fetch = vi.fn<HubFileDownloadDeps['fetch']>(async () => {
    if (response instanceof Error) throw response
    return response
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
    log,
  }
  return {
    deps,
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
    expect(s.fetch).toHaveBeenCalledWith(URL_WITH_QUERY, { Authorization: TOKEN })
    // The name comes from the address when nobody suggested one; the query never does.
    expect(s.chooseSavePath).toHaveBeenCalledWith('/home/op/Downloads/file.mp4')
    expect(s.save).toHaveBeenCalledWith('/home/op/x.mp4', body)
    expect(s.logged()).toContain('hub file saved')
    expect(s.logged()).not.toMatch(SECRETS)
  })

  it('sends no header at all when the page gave none', async () => {
    const s = setup({ status: 200, contentDisposition: null, body: bodyOf('abc') })
    await downloadHubFile({ url: URL_WITH_QUERY }, s.deps)
    expect(s.fetch).toHaveBeenCalledWith(URL_WITH_QUERY, {})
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

describe('writeDownload', () => {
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
    await writeDownload(target, bodyOf('abc', 'def'))
    expect(readFileSync(target, 'utf8')).toBe('abcdef')
    expect(readdirSync(folder)).toEqual(['clip.mp4'])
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
    await expect(writeDownload(target, broken)).rejects.toThrow('connection lost')
    expect(readFileSync(target, 'utf8')).toBe('old')
    expect(readdirSync(folder)).toEqual(['clip.mp4'])
  })
})
