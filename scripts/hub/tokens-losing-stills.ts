/**
 * Which tokens lose their stills when the snapshot media plane takes the live-view check
 * (planning#1282 P3d, operator decision D3: list them BEFORE the gate ships).
 *
 * The media plane used to ask only for the `snapshot` addon grant. It now asks the WebRTC
 * live-view question too, per request (`deviceGate: 'live-media'`), so a token that holds the
 * snapshot reach and NOT the live-view reach stops getting pictures. This lists those tokens.
 *
 * READ-ONLY. It reads the JSON a signed-in admin already has (`auth.listTokens`) from a file or
 * stdin; it calls nothing and writes nothing. Nobody runs it on the operator's behalf:
 *
 *   node scripts/hub/hub.mjs GET auth.listTokens > tokens.json     # by the operator
 *   npx tsx scripts/hub/tokens-losing-stills.ts tokens.json
 *
 * What counts as reach (a conservative reading; the operator reviews the list):
 *   - snapshot: a `capability` / `addon` grant targeting `snapshot` (any access), or `'*'`;
 *   - live view: a `capability` grant targeting `webrtc-session`, or `'*'`, or the
 *     `device-extension` scope of a phone's push credential (its live-view reach is its owner's,
 *     read at authorize time, so it never shows in the stored scopes).
 * A `'*'` token holds both, so it is never listed. A revoked or expired token is listed with its
 * state so the operator can ignore it, not hidden.
 */
import * as fs from 'node:fs'

export interface ListedToken {
  readonly id: string
  readonly subjectId: string
  readonly label: string
  readonly scopes: readonly unknown[]
  readonly expiresAt: number | null
  readonly revokedAt: number | null
  readonly lastUsedAt: number | null
}

export interface LosingStills {
  readonly id: string
  readonly subjectId: string
  readonly label: string
  readonly state: 'live' | 'revoked' | 'expired'
  readonly lastUsedAt: number | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function holds(scopes: readonly unknown[], types: readonly string[], target: string): boolean {
  return scopes.some((scope) => {
    if (scope === '*') return true
    if (!isRecord(scope)) return false
    return (
      typeof scope['type'] === 'string' &&
      types.includes(scope['type']) &&
      scope['target'] === target
    )
  })
}

export function holdsSnapshotReach(scopes: readonly unknown[]): boolean {
  return holds(scopes, ['capability', 'addon'], 'snapshot')
}

export function holdsLiveViewReach(scopes: readonly unknown[]): boolean {
  return (
    holds(scopes, ['capability'], 'webrtc-session') ||
    scopes.some((scope) => isRecord(scope) && scope['type'] === 'device-extension')
  )
}

export function tokensLosingStills(
  tokens: readonly ListedToken[],
  now: number,
): readonly LosingStills[] {
  return tokens
    .filter((t) => holdsSnapshotReach(t.scopes) && !holdsLiveViewReach(t.scopes))
    .map((t) => ({
      id: t.id,
      subjectId: t.subjectId,
      label: t.label,
      state:
        t.revokedAt !== null
          ? 'revoked'
          : t.expiresAt !== null && t.expiresAt <= now
            ? 'expired'
            : 'live',
      lastUsedAt: t.lastUsedAt,
    }))
}

function parseTokens(raw: string): readonly ListedToken[] {
  const parsed: unknown = JSON.parse(raw)
  const rows = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed['result'])
      ? parsed['result']
      : []
  const out: ListedToken[] = []
  for (const row of rows) {
    if (!isRecord(row) || typeof row['id'] !== 'string' || !Array.isArray(row['scopes'])) continue
    out.push({
      id: row['id'],
      subjectId: typeof row['subjectId'] === 'string' ? row['subjectId'] : '',
      label: typeof row['label'] === 'string' ? row['label'] : '',
      scopes: row['scopes'],
      expiresAt: typeof row['expiresAt'] === 'number' ? row['expiresAt'] : null,
      revokedAt: typeof row['revokedAt'] === 'number' ? row['revokedAt'] : null,
      lastUsedAt: typeof row['lastUsedAt'] === 'number' ? row['lastUsedAt'] : null,
    })
  }
  return out
}

if (process.argv[1]?.endsWith('tokens-losing-stills.ts') === true) {
  const file = process.argv[2]
  const raw = fs.readFileSync(file === undefined ? 0 : file, 'utf8')
  const rows = tokensLosingStills(parseTokens(raw), Date.now())
  for (const row of rows) {
    process.stdout.write(
      `${row.state}\t${row.id}\t${row.subjectId}\t${row.label}\t${String(row.lastUsedAt ?? 'never')}\n`,
    )
  }
  process.stdout.write(`${String(rows.length)} token(s) hold snapshot but not webrtc-session\n`)
}
