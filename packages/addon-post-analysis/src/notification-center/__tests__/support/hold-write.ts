import type { NcOutbox } from '../../outbox.js'

/**
 * Hold one store write of the outbox until the returned function is called: before it reaches
 * the store, or (`after`) once it is stored but before the outbox hears of it.
 */
export function holdWrite(
  outbox: NcOutbox,
  when: (written: string) => boolean,
  after: boolean,
): () => void {
  const rows: unknown = Reflect.get(outbox, 'rows')
  if (typeof rows !== 'object' || rows === null) throw new Error('the outbox has no row store')
  const put: unknown = Reflect.get(rows, 'put')
  if (typeof put !== 'function') throw new Error('the row store has no put')
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  Reflect.set(rows, 'put', async (written: unknown): Promise<unknown> => {
    if (!when(JSON.stringify(written))) return Reflect.apply(put, rows, [written])
    if (!after) await gate
    const out: unknown = await Reflect.apply(put, rows, [written])
    if (after) await gate
    return out
  })
  return () => release()
}
