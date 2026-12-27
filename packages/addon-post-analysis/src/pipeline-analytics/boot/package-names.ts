/**
 * The short name of every installed package, for the messages that list updates. The hub knows its
 * own; a package only an agent has is named by that agent (planning#1678).
 */
import type { NcNamesAnswer } from '../../notification-center/node-names.js'

/** A package as its node reports it. */
export interface NamedPackage {
  readonly packageName?: string | undefined
  readonly packageDisplayName?: string | undefined
}

export interface PackageNameNode {
  readonly id: string
  readonly isHub: boolean
  readonly isOnline: boolean
}

export interface PackageNameReads {
  readonly hubPackages: () => Promise<readonly NamedPackage[]>
  readonly nodes: () => Promise<readonly PackageNameNode[]>
  readonly nodeAddons: (nodeId: string) => Promise<readonly NamedPackage[]>
}

/** Never a complete answer: an agent that is away does not take its names with it (D49). */
export async function readPackageNames(reads: PackageNameReads): Promise<NcNamesAnswer> {
  const [own, agents] = await Promise.all([reads.hubPackages(), agentPackages(reads)])
  // The hub last: its name for a package it has is the current one.
  return { names: new Map([...agents, ...own].flatMap(nameOf)), complete: false }
}

/** A node that does not answer adds no name; the names already known are kept by the caller. */
async function agentPackages(reads: PackageNameReads): Promise<readonly NamedPackage[]> {
  const nodes = await reads.nodes().catch((): readonly PackageNameNode[] => [])
  const answers = await Promise.allSettled(
    nodes.filter((node) => !node.isHub && node.isOnline).map(({ id }) => reads.nodeAddons(id)),
  )
  return answers.flatMap((answer) => (answer.status === 'fulfilled' ? answer.value : []))
}

function nameOf(row: NamedPackage): readonly (readonly [string, string])[] {
  return row.packageName && row.packageDisplayName
    ? [[row.packageName, row.packageDisplayName]]
    : []
}
