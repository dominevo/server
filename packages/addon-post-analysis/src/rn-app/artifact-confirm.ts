/**
 * artifact-confirm — the bound on the per-id reads that confirm a recorded file outside the loaded windows
 * (planning#1289). Only the ids of the OPEN entry are asked, and never more than `CONFIRM_CONCURRENCY` at a
 * time, so opening an entry costs a handful of reads, not one per file of every loaded day. Pure.
 */
import type { ArtifactAnswer } from './artifact-files.js'

/** The most per-id reads in flight at once. */
export const CONFIRM_CONCURRENCY = 4

/** Asks each id through `ask`, at most `limit` at a time, and reports every answer as it lands. */
export async function confirmBounded(
  ids: readonly string[],
  ask: (id: string) => Promise<ArtifactAnswer>,
  onAnswer: (id: string, answer: ArtifactAnswer) => void,
  limit: number = CONFIRM_CONCURRENCY,
): Promise<void> {
  const queue = [...ids]
  const worker = async (): Promise<void> => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      onAnswer(id, await ask(id))
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, worker))
}
