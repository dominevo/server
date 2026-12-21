/**
 * May THIS node touch the `artifacts` location's directory?
 *
 * Notification media lives in the hub artifact store now (planning#1404); this decision is what
 * is left of the old per-camera shelf, and it guards the one-shot cleanup that deletes it. The
 * `artifacts` location is configured once, cluster-wide, and it names the node whose disk it is
 * (on this hub `artifacts:default` is `/media-fast/artifacts` on `hub`). A path of the same name
 * on another machine is not the same directory: removing or creating it there is the mistake D296
 * refuses for remote providers.
 *
 * `ctx.kernel.localNodeId` is `"hub/pipeline-analytics"` (node AND runner) while a location's
 * `nodeId` is the bare `"hub"`; the comparison normalises the first (`split('/')[0]`).
 *
 * A location with no `nodeId` is unclassified, not somebody else's, and a node that cannot name
 * itself refuses nothing: a refusal drawn from a read that was never made is how a doorbell rang
 * 0/3 (D49).
 */

/** The `artifacts` location id, as the recorder declares it. */
const ARTIFACT_LOCATION_ID = 'artifacts'

/** What this decision needs from a `storage.listLocations` row. */
export interface ArtifactLocationRow {
  readonly id: string
  /** The node whose disk this is. Absent on an unclassified row. */
  readonly nodeId?: string | undefined
}

/**
 * A sentence explaining why this node must not keep the shelf, or `null` when
 * it may. The sentence is the log line: an operator reading it should learn
 * WHICH node owns the shelf without opening the storage page.
 */
export function artifactShelfRefusal(
  locations: readonly ArtifactLocationRow[],
  localNodeId: string | null,
): string | null {
  if (localNodeId === null || localNodeId.length === 0) return null
  // `<node>/<runner>` → `<node>`. See the header.
  const here = localNodeId.includes('/') ? (localNodeId.split('/')[0] ?? '') : localNodeId
  if (here.length === 0) return null
  for (const location of locations) {
    if (!location.id.startsWith(ARTIFACT_LOCATION_ID)) continue
    const owner = location.nodeId
    if (owner === undefined || owner.length === 0 || owner === here) continue
    return (
      `the artefact shelf lives on node "${owner}" (location "${location.id}"), not on ` +
      `"${here}" — the path it resolves to is that node's disk, and creating it here ` +
      `would make a directory of the same name that nothing reads. Artefacts are produced, ` +
      `stored and served by "${owner}".`
    )
  }
  return null
}

/**
 * The storage class the artifact shelf lives in: `artifacts`, SHARED with
 * the recorder's export MP4s (operator 2026-09-04: one generic class, not
 * one per producer). SINGLETON by declaration (`cardinality: 'single'` in
 * the manifest, declared identically by BOTH consuming addons — the registry
 * throws at kernel boot on a cardinality conflict): creating a location refuses
 * a second location of this type and the admin UI offers no "Add" — so there
 * is exactly one root, and the "which location do I write to" question does
 * not exist for this class. If that one location cannot be resolved, the
 * plane REFUSES to serve (bytes-only notifications, loud error) — it never
 * falls back to the addon data dir.
 */
export const ARTIFACTS_MEDIA_LOCATION = 'artifacts'
