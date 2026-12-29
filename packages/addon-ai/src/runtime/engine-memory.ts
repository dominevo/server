/**
 * The memory a running engine would give back. One engine runs on a node at a time and it is stopped
 * before the next one starts, so what it holds is memory the next model can have.
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'

const KIB = 1024
const run = promisify(execFile)

export interface ProcessMemoryDeps {
  readonly platform?: NodeJS.Platform
  readonly readFile?: (file: string) => Promise<string>
  /** Resident memory in KiB, as `ps` prints it. */
  readonly ps?: (pid: number) => Promise<string>
}

const readText = (file: string): Promise<string> => readFile(file, 'utf8')

async function askPs(pid: number): Promise<string> {
  const { stdout } = await run('ps', ['-o', 'rss=', '-p', String(pid)])
  return stdout
}

function kibOf(text: string, pattern: RegExp): number | null {
  const found = pattern.exec(text)?.[1]
  return found === undefined ? null : Number(found) * KIB
}

/** `null` = it could not be read. */
export async function residentBytesOf(
  pid: number,
  deps: ProcessMemoryDeps = {},
): Promise<number | null> {
  try {
    if ((deps.platform ?? process.platform) !== 'linux') {
      return kibOf(await (deps.ps ?? askPs)(pid), /(\d+)/)
    }
    // The weights an engine maps from their file are cache: Linux counts them as available already.
    const status = await (deps.readFile ?? readText)(`/proc/${String(pid)}/status`)
    const anonymous = kibOf(status, /^RssAnon:\s+(\d+) kB$/m)
    const shared = kibOf(status, /^RssShmem:\s+(\d+) kB$/m)
    return anonymous === null || shared === null ? null : anonymous + shared
  } catch {
    // Stopped in the meantime, or a machine without `ps`: the caller says the memory is not known.
    return null
  }
}
