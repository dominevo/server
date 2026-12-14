/** What the transfer specs share: start a job on a world, wait for it to settle, read it back. */
import type {
  NetTransferItem,
  NetTransferJob,
  NetTransferPolicy,
  NetTransferStartResult,
} from '@dominevo/types'
import { ALICE } from './callers.js'
import type { World } from './transfer-world.js'

export const OWNER = ALICE.userId
export const HOSTS = { 'hub-a': 'hub', 'hub-b': 'hub', 'ag-a': 'agent-1', 'ag-b': 'agent-2' }

export interface Place {
  readonly name: string
  readonly path: string
}

export interface Snapshot {
  readonly job: NetTransferJob
  readonly items: readonly NetTransferItem[]
}

export function begin(
  world: World,
  operation: 'copy' | 'move',
  from: readonly Place[],
  to: Place,
  policy: NetTransferPolicy = 'ask',
  owner: string = OWNER,
): Promise<NetTransferStartResult> {
  return world.fx.engine.start(owner, {
    operation,
    sources: from.map((source) => world.at(source.name, source.path)),
    destination: world.at(to.name, to.path),
    conflictPolicy: policy,
  })
}

export async function startedId(
  world: World,
  operation: 'copy' | 'move',
  from: readonly Place[],
  to: Place,
  policy: NetTransferPolicy = 'ask',
): Promise<string> {
  const started = await begin(world, operation, from, to, policy)
  if (started.kind !== 'started') throw new Error(`not started: ${JSON.stringify(started)}`)
  return started.jobId
}

export async function snapshot(
  world: World,
  jobId: string,
  owner: string = OWNER,
): Promise<Snapshot> {
  const answer = await world.fx.engine.list(owner, { jobId, limit: 200 })
  if (answer.kind !== 'listed') throw new Error(`list refused: ${answer.reason}`)
  const job = answer.jobs.find((candidate) => candidate.jobId === jobId)
  if (job === undefined) throw new Error('job missing')
  return { job, items: answer.items }
}

export async function settled(world: World, jobId: string): Promise<Snapshot> {
  await world.fx.engine.idle()
  return snapshot(world, jobId)
}

export const itemAt = (items: readonly NetTransferItem[], destPath: string): NetTransferItem => {
  const found = items.find((item) => item.destPath === destPath)
  if (found === undefined)
    throw new Error(`no item for ${destPath}: ${items.map((i) => i.destPath)}`)
  return found
}

export const until = async (check: () => boolean, label: string): Promise<void> => {
  for (let spins = 0; !check(); spins += 1) {
    if (spins > 600) throw new Error(`never became true: ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
