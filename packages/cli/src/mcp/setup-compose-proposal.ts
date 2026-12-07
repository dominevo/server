/**
 * A compose change PROPOSED as a diff the person applies. Nothing here writes a
 * file: the assistant cannot edit the host's compose file, it hands the diff.
 * Line-based on purpose, like `setup-compose.ts`: it follows the file's own
 * lines and never rewrites a block it cannot read; what it will not edit
 * safely it names in `edits`.
 */

export interface ComposeWants {
  /** `network_mode: host`: the hub sees the host's interfaces, not a bridge address. */
  readonly hostNetwork: boolean
  /** `/dev/dri` passed into the container (an Intel / AMD iGPU render node). */
  readonly renderNode: boolean
  /** `json-file` with rotation: no `driver: none`, no unbounded log file. */
  readonly logRotation?: boolean
}

export interface ComposeProposal {
  readonly changed: boolean
  /** The lines to add, in order, when no compose file was given. */
  readonly snippet: readonly string[]
  /** Unified-style diff against the given file; null when none was given. */
  readonly diff: string | null
  /** Lines the person still removes or checks by hand. */
  readonly edits: readonly string[]
}

const SERVICE_INDENT = '    '
const ITEM_INDENT = '      '
const DRI_ITEM = `${ITEM_INDENT}- /dev/dri:/dev/dri`
const HOST_LINE = `${SERVICE_INDENT}network_mode: host`
const CONTEXT_LINES = 2
const LOGGING_BLOCK: readonly string[] = [
  `${SERVICE_INDENT}logging:`,
  `${ITEM_INDENT}driver: json-file`,
  `${ITEM_INDENT}options:`,
  `${ITEM_INDENT}  max-size: "10m"`,
  `${ITEM_INDENT}  max-file: "3"`,
]

const BRIDGE_ONLY_FIELDS: ReadonlyArray<{ readonly pattern: RegExp; readonly say: string }> = [
  {
    pattern: /^\s{4}networks:/,
    say: 'remove the service `networks:` entry (and any `ipv4_address` under it): a service on the host network cannot join a compose network',
  },
  {
    pattern: /^\s{4}ports:/,
    say: 'remove `ports:`: with network_mode host the hub binds the host ports itself',
  },
  {
    pattern: /^\s{4}sysctls:/,
    say: 'remove `sysctls:` that set net.* values: they are refused on the host network',
  },
  {
    pattern: /NET_RAW/,
    say: 'remove the `cap_drop: NET_RAW` line: LAN discovery needs raw sockets',
  },
]

function isLive(line: string): boolean {
  return !line.trimStart().startsWith('#')
}

function insertAfterAnchor(lines: string[], insert: readonly string[]): void {
  const anchor = lines.findIndex((l) => /^\s{4}(container_name|network_mode):/.test(l) && isLive(l))
  const image = lines.findIndex((l) => /^\s{4}image:/.test(l) && isLive(l))
  const at = anchor >= 0 ? anchor : image
  lines.splice(at >= 0 ? at + 1 : lines.length, 0, ...insert)
}

function applyHostNetwork(lines: string[]): void {
  const at = lines.findIndex((l) => /^\s{4}network_mode:/.test(l) && isLive(l))
  if (at >= 0) {
    if (!/^\s{4}network_mode:\s*['"]?host['"]?\s*$/.test(lines[at] ?? '')) lines[at] = HOST_LINE
    return
  }
  insertAfterAnchor(lines, [HOST_LINE])
}

function applyRenderNode(lines: string[]): void {
  if (lines.some((l) => isLive(l) && l.includes('/dev/dri'))) return
  const devices = lines.findIndex((l) => /^\s{4}devices:\s*$/.test(l) && isLive(l))
  if (devices >= 0) {
    lines.splice(devices + 1, 0, DRI_ITEM)
    return
  }
  insertAfterAnchor(lines, [`${SERVICE_INDENT}devices:`, DRI_ITEM])
}

function applyLogRotation(lines: string[], edits: string[]): void {
  const at = lines.findIndex((l) => /^\s{4}logging:/.test(l) && isLive(l))
  if (at < 0) {
    insertAfterAnchor(lines, LOGGING_BLOCK)
    return
  }
  for (let i = at + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (line.trim() !== '' && !line.startsWith(`${ITEM_INDENT}`)) break
    if (/^\s{6}driver:\s*['"]?none['"]?\s*$/.test(line)) {
      lines[i] = `${ITEM_INDENT}driver: json-file`
      edits.push(
        'logging driver was none: it is now json-file; add `options: max-size "10m", max-file "3"` under it so the log file stays bounded',
      )
      return
    }
  }
}

/** Longest-common-subsequence line diff, unified-style hunks with a little context. */
export function lineDiff(before: readonly string[], after: readonly string[]): string | null {
  const n = before.length
  const m = after.length
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      const row = lcs[i]
      const below = lcs[i + 1]
      if (row === undefined || below === undefined) continue
      row[j] =
        before[i] === after[j] ? (below[j + 1] ?? 0) + 1 : Math.max(below[j] ?? 0, row[j + 1] ?? 0)
    }
  }
  const ops: { readonly tag: ' ' | '-' | '+'; readonly line: string }[] = []
  let i = 0
  let j = 0
  while (i < n || j < m) {
    if (i < n && j < m && before[i] === after[j]) {
      ops.push({ tag: ' ', line: before[i] ?? '' })
      i += 1
      j += 1
    } else if (j < m && (i === n || (lcs[i]?.[j + 1] ?? 0) >= (lcs[i + 1]?.[j] ?? 0))) {
      ops.push({ tag: '+', line: after[j] ?? '' })
      j += 1
    } else {
      ops.push({ tag: '-', line: before[i] ?? '' })
      i += 1
    }
  }
  const keep = new Set<number>()
  ops.forEach((op, k) => {
    if (op.tag === ' ') return
    for (
      let c = Math.max(0, k - CONTEXT_LINES);
      c <= Math.min(ops.length - 1, k + CONTEXT_LINES);
      c += 1
    ) {
      keep.add(c)
    }
  })
  if (keep.size === 0) return null
  const out: string[] = []
  let previous = -2
  ops.forEach((op, k) => {
    if (!keep.has(k)) return
    if (k !== previous + 1) out.push('@@')
    out.push(`${op.tag}${op.line}`)
    previous = k
  })
  return out.join('\n')
}

/**
 * What to change in a compose file so the hub sees the host's network and the
 * GPU render node. `source` is the person's compose file; without it the answer
 * is the snippet to add.
 */
export function proposeComposeChanges(
  source: string | undefined,
  wants: ComposeWants,
): ComposeProposal {
  const edits: string[] = []
  if (wants.hostNetwork) {
    edits.push(
      'on a Linux host only: network_mode host does not work on Docker Desktop (macOS, Windows); there, keep the bridge and publish the hub ports, then add the host address as a custom address on the Network page',
    )
  }
  if (wants.renderNode) {
    edits.push(
      'check `ls -l /dev/dri` on the host lists renderD128; the image entrypoint grants the container access to the node',
    )
  }
  if (source === undefined) {
    return {
      changed: wants.hostNetwork || wants.renderNode || wants.logRotation === true,
      snippet: [
        ...(wants.hostNetwork ? [HOST_LINE] : []),
        ...(wants.renderNode ? [`${SERVICE_INDENT}devices:`, DRI_ITEM] : []),
        ...(wants.logRotation === true ? LOGGING_BLOCK : []),
      ],
      diff: null,
      edits,
    }
  }
  const before = source.split('\n')
  const lines = [...before]
  if (wants.hostNetwork) {
    applyHostNetwork(lines)
    for (const field of BRIDGE_ONLY_FIELDS) {
      if (before.some((l) => isLive(l) && field.pattern.test(l))) edits.push(field.say)
    }
  }
  if (wants.renderNode) applyRenderNode(lines)
  if (wants.logRotation === true) applyLogRotation(lines, edits)
  const diff = lineDiff(before, lines)
  return { changed: diff !== null, snippet: [], diff, edits }
}
