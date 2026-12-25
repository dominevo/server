import { posix } from 'node:path'
import type { NetReachSaveResult, NetSaveGuard } from '@dominevo/types'
import { editableTextOf } from '../shared/editable-text.js'
import type { ShareBackend, ShareConnection } from './share-backend.js'

/** Free names tried when another writer keeps taking the one just chosen. */
const COPY_TRIES = 5

/**
 * `app (copy).conf`, `app (copy 2).conf`: the first name `taken` does not hold. Compared without case, because
 * a server that ignores it would refuse the difference.
 */
export function copyNameOf(name: string, taken: Iterable<string>): string {
  const held = new Set([...taken].map((other) => other.toLowerCase()))
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const extension = dot > 0 ? name.slice(dot) : ''
  for (let n = 1; ; n += 1) {
    const candidate = `${stem} (copy${n === 1 ? '' : ` ${n}`})${extension}`
    if (!held.has(candidate.toLowerCase())) return candidate
  }
}

export interface SaveTextInput {
  readonly conn: ShareConnection
  readonly path: string
  readonly content: Buffer
  readonly guard: NetSaveGuard
  readonly onLeftover: (path: string) => void
}

/**
 * Why a content is never written, or `null`. The hub asks first; the node does not rely on it. The size is
 * not asked here: `collectBody` never hands over more than the limit.
 */
export function contentRefusal(
  content: Buffer,
): Extract<NetReachSaveResult, { reason: 'too-large' | 'not-text' }> | null {
  return editableTextOf(content) === null
    ? { kind: 'refused', reason: 'not-text', detail: 'the text is not valid UTF-8' }
    : null
}

async function saveCopy(
  backend: ShareBackend,
  { conn, path, content, onLeftover }: SaveTextInput,
): Promise<NetReachSaveResult> {
  const folder = posix.dirname(path)
  const listed = await backend.list(conn, folder)
  if (listed.kind === 'refused') return listed
  const taken = listed.entries.map((entry) => entry.name)
  let result: NetReachSaveResult = { kind: 'refused', reason: 'exists', detail: 'no free name' }
  for (let n = 0; n < COPY_TRIES; n += 1) {
    const name = copyNameOf(posix.basename(path), taken)
    result = await backend.saveText(conn, posix.join(folder, name), {
      content,
      guard: { mode: 'create', likePath: path },
      onLeftover,
    })
    if (result.kind !== 'refused' || result.reason !== 'exists') return result
    taken.push(name)
  }
  return result
}

/** Saves one text at a time per file, so two saves through this node cannot pass each other's check. */
export function createTextSaver(): (
  backend: ShareBackend,
  input: SaveTextInput,
) => Promise<NetReachSaveResult> {
  const running = new Map<string, Promise<unknown>>()
  const save = (backend: ShareBackend, input: SaveTextInput): Promise<NetReachSaveResult> => {
    const { conn, path, content, guard, onLeftover } = input
    return guard.mode === 'copy'
      ? saveCopy(backend, input)
      : backend.saveText(conn, path, { content, guard, onLeftover })
  }
  return async (backend, input) => {
    const refusal = contentRefusal(input.content)
    if (refusal !== null) return refusal
    const { protocol, target } = input.conn
    const key = JSON.stringify([protocol, target.address, target.port, input.path])
    const before = running.get(key) ?? Promise.resolve()
    const mine = before.then(
      () => save(backend, input),
      () => save(backend, input),
    )
    running.set(key, mine)
    try {
      return await mine
    } finally {
      if (running.get(key) === mine) running.delete(key)
    }
  }
}
