/**
 * A disk that refuses a write in the middle of a download. The destination is a FIFO, so the write
 * stream is a real one: it breaks (EPIPE) when its reader leaves and stands still when nobody reads.
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { downloadFile } from '../model-downloader.js'

const CHUNK = new Uint8Array(64 * 1024)
const URL_OF_FILE = 'http://files.example.com/model.bin'

let dir: string
let dest: string
let reader: ChildProcess | null

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'download-write-'))
  dest = path.join(dir, 'model.bin')
  reader = null
})
afterEach(() => {
  reader?.kill('SIGKILL')
  fs.rmSync(dir, { recursive: true, force: true })
})

/** A body of `chunks` pieces (`null` = it never ends), and how many were taken from it. */
function servedBody(chunks: number | null, size = CHUNK.length * (chunks ?? 0)) {
  const seen = { pulled: 0, cancelled: false }
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (chunks !== null && seen.pulled >= chunks) {
          controller.close()
          return
        }
        seen.pulled += 1
        controller.enqueue(CHUNK)
      },
      cancel() {
        seen.cancelled = true
      },
    },
    { highWaterMark: 0 },
  )
  const headers = size > 0 ? { 'content-length': String(size) } : undefined
  const fetchImpl: typeof fetch = async () => new Response(body, { headers })
  return { seen, fetchImpl }
}

/** `command` is one process that reads the FIFO: `exec`, so ending it ends the reader. */
function fifoAtPartial(command: string): void {
  const fifo = `${dest}.downloading`
  execFileSync('mkfifo', [fifo])
  reader = spawn('sh', ['-c', command, 'sh', fifo], { stdio: 'ignore' })
}

describe.skipIf(process.platform === 'win32')('a write that fails', () => {
  it('rejects the download once, stops the transfer and leaves no partial file', async () => {
    fifoAtPartial('exec head -c 100000 "$1" > /dev/null')
    const { seen, fetchImpl } = servedBody(null)
    await expect(downloadFile(URL_OF_FILE, dest, { fetchImpl })).rejects.toMatchObject({
      code: 'EPIPE',
    })
    expect(seen.cancelled).toBe(true)
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('a file that cannot be opened rejects too, even while the server is silent', async () => {
    fs.mkdirSync(`${dest}.downloading`)
    const silent = new ReadableStream<Uint8Array>({ pull: () => new Promise(() => undefined) })
    const fetchImpl: typeof fetch = async () => new Response(silent)
    await expect(downloadFile(URL_OF_FILE, dest, { fetchImpl })).rejects.toMatchObject({
      code: 'EISDIR',
    })
  })

  it('takes no more from the network than the disk takes', async () => {
    fifoAtPartial('exec sleep 30 < "$1"')
    const { seen, fetchImpl } = servedBody(400)
    const download = downloadFile(URL_OF_FILE, dest, { fetchImpl })
    download.catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(seen.pulled).toBeGreaterThan(0)
    expect(seen.pulled).toBeLessThan(40)
    reader?.kill('SIGKILL')
    await expect(download).rejects.toMatchObject({ code: 'EPIPE' })
  })
})

describe('beforeWrite', () => {
  it('is asked with the announced size before the first byte, then before each piece', async () => {
    const { fetchImpl } = servedBody(3)
    const asked: (readonly [number, number | null])[] = []
    await downloadFile(URL_OF_FILE, dest, {
      fetchImpl,
      beforeWrite: (written, total) => {
        asked.push([written, total])
      },
    })
    const total = CHUNK.length * 3
    expect(asked[0]).toEqual([0, total])
    expect(asked.at(-1)).toEqual([CHUNK.length * 2, total])
    expect(fs.statSync(dest).size).toBe(total)
  })

  it('a refusal before the first byte writes nothing; an unannounced size is null', async () => {
    const { seen, fetchImpl } = servedBody(3, 0)
    const refused = downloadFile(URL_OF_FILE, dest, {
      fetchImpl,
      beforeWrite: async (_written, total) => {
        throw new Error(`no room for ${String(total)}`)
      },
    })
    await expect(refused).rejects.toThrow('no room for null')
    expect(seen).toEqual({ pulled: 0, cancelled: true })
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('a refusal on the way ends the download and removes what was written', async () => {
    const { fetchImpl } = servedBody(null)
    const refused = downloadFile(URL_OF_FILE, dest, {
      fetchImpl,
      beforeWrite: (written) => {
        if (written >= CHUNK.length * 2) throw new Error('disk full')
      },
    })
    await expect(refused).rejects.toThrow('disk full')
    expect(fs.readdirSync(dir)).toEqual([])
  })
})
