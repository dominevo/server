/** Runs `work` after every earlier work of the same key has finished, whatever its outcome. */
export type GroupQueue = <T>(key: string, work: () => Promise<T>) => Promise<T>

/**
 * One queue per key. The addon makes ONE, keyed by group id, for everything that writes a group's
 * record: the instances door (a change, a hand-over, a delete), the picture and the device hook. A
 * write that starts from what it read cannot then lose, or undo, the write that crossed it.
 *
 * Work that waits for another work of its own key never ends: a queued write must not call back
 * into something that queues the same group.
 */
export function createGroupQueue(): GroupQueue {
  const tails = new Map<string, Promise<unknown>>()
  return (key, work) => {
    const run = (tails.get(key) ?? Promise.resolve()).then(work, work)
    const tail = run.catch(() => undefined)
    tails.set(key, tail)
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key)
    })
    return run
  }
}
