#!/usr/bin/env tsx
/**
 * Device-gate guard: what ordinary people can reach and what belongs to a camera asks for the
 * access to that camera (D1274).
 *
 * ## What this enforces
 *
 * 1. Every plane served to people (`access: 'viewer'`, or `'authenticated'` with a `feature`)
 *    declares `deviceGate`, or is named in {@link REVIEWED} with the reason its answers do not
 *    depend on a device.
 * 2. The recorded-media planes keep the gate of the API method that serves the same media
 *    ({@link RECORDED}).
 * 3. Every API method whose rows belong to cameras states how their access is applied
 *    (`scripts/lib/camera-row-methods.ts`).
 * 4. The hub serves the planes through `createDataPlaneServer`, which hands the judge of an
 *    answer-judged gate to the proxy.
 * 5. A socket that serves many cameras keeps every link of its own judgement
 *    (`scripts/lib/many-camera-planes.ts`).
 * 6. The proof of the hub (D1313) is signed only after the caller was counted and judged
 *    (`scripts/lib/hub-proof-chain.ts`).
 * 7. What this guard cannot read is a failure: a level or options that are not written where it can
 *    find them, a `serve` taken off its object. So is a listed entry that matches nothing.
 *
 * Usage: npx tsx scripts/check-viewer-planes-device-gated.ts
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { judgeMethods, methodsOfTree } from './lib/camera-row-methods.js'
import { HUB_PROOF_CHAIN } from './lib/hub-proof-chain.js'
import { manyCameraWiring } from './lib/many-camera-planes.js'

const ROOT = resolve(import.meta.dirname ?? __dirname, '..')

/** `<file under packages/>#<prefix as written>` -> why no device gate is needed. */
export const REVIEWED: Readonly<Record<string, string>> = {
  'addon-ai/src/assist/chat-plane.ts#CHAT_PREFIX':
    'a person’s own chat, admitted by a feature; its tools go through the API as that person',
  'addon-media-library/src/media-library.addon.ts#FILE_PLANE_PREFIX':
    'library files, no device; the handler applies the person’s library rule',
  'addon-media-library/src/media-library.addon.ts#SUBTITLE_PLANE_PREFIX':
    'library subtitles, no device; the handler applies the person’s library rule',
  'addon-media-library/src/media-library.addon.ts#TRICKPLAY_PLANE_PREFIX':
    'library preview strips, no device; the handler applies the person’s library rule',
  'addon-media-library/src/media-library.addon.ts#IMG_PLANE_PREFIX':
    'library artwork, no device; the handler applies the person’s library rule',
  'addon-net-tools/src/hub/files-data-plane.ts#DOWNLOAD_PREFIX':
    'files of a host the person holds a feature for, no device',
  'addon-net-tools/src/hub/files-data-plane.ts#UPLOAD_PREFIX':
    'files of a host the person holds a feature for, no device',
  'addon-net-tools/src/hub/files-data-plane.ts#EDIT_PREFIX':
    'files of a host the person holds a feature for, no device',
  'addon-net-tools/src/hub/terminal.ts#TERMINAL_PREFIX':
    'a shell the person holds a feature for, no device',
  'addon-pipeline/src/stream-broker/addon.ts#clientlog':
    'write only: a client sends its own log lines and reads nothing',
  'addon-pipeline/src/stream-broker/media-socket/serve-media-socket.ts#MEDIA_SOCKET_ROUTE.prefix':
    'many cameras on one socket: the hub stamps what the person may watch, and each open is judged by it',
  'addon-post-analysis/src/pipeline-analytics/index.ts#live':
    'one delivered notification: the delivery decides whose it is',
  'addon-post-analysis/src/pipeline-analytics/index.ts#controls':
    'one delivered notification: the delivery decides whose it is',
  'addon-post-analysis/src/pipeline-analytics/index.ts#action':
    'one delivered notification: the delivery decides whose it is',
  'addon-post-analysis/src/pipeline-analytics/index.ts#review':
    'one delivered notification, and the handler reads the camera access fresh',
  'addon-post-analysis/src/pipeline-analytics/index.ts#content':
    'one delivered notification: the delivery decides whose it is',
  'addon-provider-homematic/src/ccu/ccu-images.ts#CCU_IMAGE_PREFIX':
    'product pictures by model, the same for every device of a type',
  'addon-provider-zigbee-z2m/src/z2m-images.ts#Z2M_IMAGE_PREFIX':
    'product pictures by model, the same for every device of a type',
  'system/src/builtins/artifacts/artifacts.addon.ts#ARTIFACT_PLANE_PREFIX':
    'the stored row carries its own read policy, applied by the handler to the caller',
  'system/src/builtins/map-provider/map-provider.addon.ts#tiles': 'map tiles, no device',
  'system/src/builtins/map-provider/map-provider.addon.ts#static':
    'a picture drawn for one short-lived ticket',
  'system/src/builtins/personal-devices/call/call-live-wiring.ts#CALL_LIVE_PREFIX':
    'one doorbell call: the handler serves only the phone that call rang',
  'system/src/builtins/personal-devices/personal-devices.addon.ts#PUSH_DELIVERY_PREFIX':
    'one push of the caller’s own device: the handler checks the owner',
  'system/src/builtins/personal-devices/personal-devices.addon.ts#WATCH_CREDENTIAL_PREFIX':
    'the caller’s own watch, named by the credential the hub verified',
  'system/src/builtins/personal-devices/personal-devices.addon.ts#WATCH_REPORT_PREFIX':
    'the caller’s own watch, named by the credential the hub verified',
  'system/src/builtins/personal-devices/personal-devices.addon.ts#WALKIE_PLANE_PREFIX':
    'a call session between personal devices, joined with its own session',
}

/** The planes of recorded media, and the gate each must keep. */
export const RECORDED: Readonly<Record<string, string>> = {
  'addon-pipeline/src/recorder/addon/index.ts#PLAYBACK_PREFIX': 'recording',
  'addon-pipeline/src/recorder/addon/index.ts#STILL_PREFIX': 'recording',
  'addon-pipeline/src/recorder/addon/index.ts#EXPORTS_PREFIX': 'recording-export',
  'addon-post-analysis/src/pipeline-analytics/index.ts#event-media': 'event-media',
  'addon-provider-reolink/src/addon.ts#service.thumbPrefix': 'videoclips',
  'addon-provider-reolink/src/addon.ts#service.mediaPrefix': 'videoclips',
  'addon-provider-reolink/src/addon.ts#service.streamPrefix': 'videoclips',
  'addon-provider-hikvision/src/addon.ts#service.mediaPrefix': 'videoclips',
  'addon-provider-hikvision/src/addon.ts#service.streamPrefix': 'videoclips',
  'addon-provider-hikvision/src/addon.ts#service.thumbPrefix': 'videoclips',
  'addon-provider-amcrest/src/addon.ts#service.mediaPrefix': 'videoclips',
  'addon-provider-amcrest/src/addon.ts#service.thumbPrefix': 'videoclips',
  'addon-export-hap/src/hap-export.addon.ts#planes.mediaPrefix': 'videoclips',
  'addon-export-hap/src/hap-export.addon.ts#planes.thumbPrefix': 'videoclips',
}

export interface Plane {
  /** `<file under packages/>#<prefix as written>`. */
  readonly key: string
  readonly line: number
  /** The declared level; `null` when it is not one this guard can read. */
  readonly access: string | null
  readonly feature: boolean
  readonly gate: string | null
}

/** Comment lines blanked, offsets kept. By line: a route pattern such as `'/addon/*'` opens no comment. */
function withoutComments(text: string): string {
  return text.replace(/^[ \t]*(?:\/\/|\/\*|\*).*$/gm, (line) => ' '.repeat(line.length))
}

/** The `{...}` that starts at `open`. */
function objectAt(text: string, open: number): string {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return text.slice(open, i + 1)
  }
  return text.slice(open)
}

/** The value of a property, as written, up to its comma: `'viewer'`, `PREFIX`, `planeAccess('x')`. */
function valueOf(object: string, property: string): string | null {
  const m = new RegExp(`\\b${property}(?::\\s*([^,\\n}]+))?\\s*[,\\n}]`).exec(object)
  return m === null ? null : (m[1] ?? property).trim()
}

const unquoted = (value: string): string | null => /^'([^']*)'$/.exec(value)?.[1] ?? null

const lineAt = (text: string, at: number): number => text.slice(0, at).split('\n').length

/** The one argument of the call that opens at `open`; `null` for a call with none or with several. */
function onlyArgument(text: string, open: number): string | null {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    const c = text[i] ?? ''
    if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) {
      if (--depth > 0) continue
      const argument = text
        .slice(open + 1, i)
        .trim()
        .replace(/,$/, '')
      return argument === '' ? null : argument
    } else if (c === ',' && depth === 1 && !/^\s*\)/.test(text.slice(i + 1))) return null
  }
  return null
}

/** Where the options object behind a name starts in this file: `const options = {`, typed or not. */
function declaredObject(text: string, name: string, before: number): number | null {
  const declared = new RegExp(`\\b(?:const|let)\\s+${name}\\b[^=;]*=\\s*\\{`, 'g')
  const last = [...text.slice(0, before).matchAll(declared)].at(-1)
  return last === undefined ? null : last.index + last[0].length - 1
}

/** What a source file may name instead of writing: levels, option builders, shared options. */
export interface Named {
  readonly table: ReadonlyMap<string, string>
  /** The functions that return options (`serve(chatOptions(...))`), from {@link optionHelpersIn}. */
  readonly helpers: ReadonlySet<string>
  /** The options constants a call spreads (`{ ...SESSION_PLANE, handler }`), from {@link optionConstantsIn}. */
  readonly constants: ReadonlyMap<string, string>
}

/** The planes of one options object. */
function planesOfObject(file: string, text: string, open: number, named: Named): Plane[] {
  const { table } = named
  const own = objectAt(text, open)
  // What the object writes itself comes first: it is the value that counts after a leading spread.
  const spread = [...own.matchAll(/\.\.\.(\w+)\b(?!\()/g)].flatMap(
    (m) => named.constants.get(m[1] ?? '') ?? [],
  )
  const object = [own, ...spread].join('\n')
  const prefix = valueOf(object, 'prefix')
  const level = valueOf(object, 'access')
  const gate = valueOf(object, 'deviceGate')
  const shared = {
    line: lineAt(text, open),
    feature: valueOf(object, 'feature') !== null,
    gate: gate === null ? null : unquoted(gate),
  }
  if (level === 'planeAccess(prefix)') {
    return helperNames(text, open).map((name) => ({
      ...shared,
      key: `${file}#${name}`,
      access: table.get(name) ?? null,
    }))
  }
  const tabled = /^planeAccess\('([^']+)'\)$/.exec(level ?? '')?.[1]
  const access =
    unquoted(level ?? '') ?? (tabled !== undefined ? (table.get(tabled) ?? null) : null)
  return [{ ...shared, key: `${file}#${unquoted(prefix ?? '') ?? prefix ?? UNREADABLE}`, access }]
}

/** Calls of another `serve`, by file and receiver: they take no plane options. */
const OTHER_SERVES: ReadonlySet<string> = new Set([
  // A command line of its own.
  'addon-tailscale/src/ingress/tailscale-ingress.addon.ts#this.cli',
  // Hands the plane itself over; the helper's own `dataPlane.serve({...})` is read.
  'addon-provider-homematic/src/addon.ts#ccuImages',
  'addon-provider-zigbee-z2m/src/provider-zigbee-z2m.addon.ts#z2mImages',
])

/**
 * The planes a source file declares, whatever the receiver of `serve` / `proxy` is called.
 * `table` answers a `planeAccess(<prefix>)` level; a helper that serves several
 * (`planeAccess(prefix)`) is one plane per name its `prefix` parameter accepts. A form that is none
 * of the ones {@link Named} describes comes back with no level, which is a finding.
 */
export function planesIn(
  file: string,
  source: string,
  table: ReadonlyMap<string, string>,
  shared: Omit<Named, 'table'> = {
    helpers: optionHelpersIn(source),
    constants: optionConstantsIn(source),
  },
): Plane[] {
  const named: Named = { table, ...shared }
  const text = withoutComments(source)
  const out: Plane[] = []
  const unreadable = (at: number): void => {
    const line = lineAt(text, at)
    out.push({ key: `${file}#${UNREADABLE}`, line, access: null, feature: false, gate: null })
  }
  for (const m of text.matchAll(/([\w$.?!\])]+?)\??\.(?:serve|proxy)(?:\?\.)?\(/g)) {
    const receiver = m[1] ?? ''
    const open = m.index + m[0].length - 1
    const argument = onlyArgument(text, open)
    // No argument or several: not the options of a plane. `this.serve(x)`: the class's own method.
    if (argument === null || receiver === 'this') continue
    if (OTHER_SERVES.has(`${file}#${receiver}`)) continue
    if (argument.startsWith('{')) {
      out.push(...planesOfObject(file, text, text.indexOf('{', open), named))
      continue
    }
    const called = /^(\w+)\(/.exec(argument)?.[1]
    if (called !== undefined && named.helpers.has(called)) continue
    const declared = /^\w+$/.test(argument) ? declaredObject(text, argument, open) : null
    if (declared === null) unreadable(m.index)
    else out.push(...planesOfObject(file, text, declared, named))
  }
  for (const { open } of returnedOptions(text)) {
    out.push(...planesOfObject(file, text, open, named))
  }
  // `serve` taken off its object: a call by another name could not be followed.
  const taken = [
    /[pP]lane[?!]*\.(?:serve|proxy)\b(?!\s*(?:\?\.)?\()/g,
    /\{[^{}]*\b(?:serve|proxy)\b[^{}]*\}\s*=\s*[^;\n]*[pP]lane\b/g,
    /[pP]lane[?!]*(?:\?\.)?\[/g,
  ]
  for (const m of taken.flatMap((form) => [...text.matchAll(form)])) unreadable(m.index)
  return out
}

const UNREADABLE = '<unreadable>'

/** The plane options a function returns, with the function's name. A plain `return {...}` has no handler. */
function returnedOptions(text: string): { readonly open: number; readonly name: string | null }[] {
  return [...text.matchAll(/\breturn\s*\{/g)].flatMap((m) => {
    const open = m.index + m[0].length - 1
    const object = objectAt(text, open)
    if (valueOf(object, 'prefix') === null || valueOf(object, 'access') === null) return []
    if (!/\bhandler\b|\btarget\b|\bupgrade\b/.test(object)) return []
    const name = [...text.slice(0, open).matchAll(/\bfunction\s+(\w+)/g)].at(-1)?.[1] ?? null
    return [{ open, name }]
  })
}

/** The functions of a file that return plane options. */
export function optionHelpersIn(source: string): ReadonlySet<string> {
  return new Set(returnedOptions(withoutComments(source)).flatMap(({ name }) => name ?? []))
}

/** The planes a helper serves: the names in the type of its `prefix` parameter, just above `at`. */
function helperNames(text: string, at: number): string[] {
  const union = [...text.slice(0, at).matchAll(/\bprefix:\s*((?:\|?\s*'[^']+'\s*)+),/g)].at(-1)?.[1]
  const names = [...(union ?? '').matchAll(/'([^']+)'/g)].flatMap((m) => m[1] ?? [])
  return names.length > 0 ? names : [UNREADABLE]
}

/** The constants of a file that hold plane options, or a part of them that names the level. */
export function optionConstantsIn(source: string): ReadonlyMap<string, string> {
  const text = withoutComments(source)
  return new Map(
    [...text.matchAll(/\bconst\s+([A-Z][A-Z0-9_]*)\b[^=;]*=\s*\{/g)].flatMap((m) => {
      const object = objectAt(text, m.index + m[0].length - 1)
      return valueOf(object, 'access') === null ? [] : [[m[1] ?? '', object] as const]
    }),
  )
}

/** `PIPELINE_ANALYTICS_PLANE_ACCESS`: the levels behind `planeAccess(...)`. */
export function accessTable(source: string): ReadonlyMap<string, string> {
  const text = withoutComments(source)
  const refs = new Map(
    [...text.matchAll(/const (\w+_REF) = '([^']+)'/g)].map((m) => [m[1] ?? '', m[2] ?? '']),
  )
  const body = text.slice(text.indexOf('PIPELINE_ANALYTICS_PLANE_ACCESS = {'))
  const rows = body.slice(0, body.indexOf('} as const'))
  return new Map(
    [...rows.matchAll(/(?:'([^']+)'|\[(\w+)\]|\b(\w+)):\s*'(\w+)'/g)].map((m) => [
      m[1] ?? refs.get(m[2] ?? '') ?? m[3] ?? '',
      m[4] ?? '',
    ]),
  )
}

/** Whether ordinary people get past the tier of this plane. */
const reachesPeople = (p: Plane): boolean =>
  p.access === 'viewer' || (p.access === 'authenticated' && p.feature)

/** The findings over the planes of the tree; empty when all is declared. */
export function judge(
  planes: readonly Plane[],
  reviewed: Readonly<Record<string, string>> = REVIEWED,
  recorded: Readonly<Record<string, string>> = RECORDED,
): string[] {
  const out: string[] = []
  const keys = new Set(planes.map((p) => p.key))
  for (const p of planes) {
    const at = `packages/${p.key.replace('#', `:${String(p.line)} `)}`
    if (p.access === null) {
      out.push(
        `${at}: the options or the access level are not readable here, write them as a literal`,
      )
      continue
    }
    const wanted = recorded[p.key]
    if (wanted !== undefined && p.gate !== wanted) {
      out.push(`${at}: recorded media must declare deviceGate '${wanted}'`)
    } else if (reachesPeople(p) && p.gate === null && reviewed[p.key] === undefined) {
      out.push(`${at}: open to people without a deviceGate, and not on the reviewed list`)
    }
    if (p.gate !== null && reviewed[p.key] !== undefined) {
      out.push(`${at}: gated now, remove it from the reviewed list`)
    }
  }
  for (const key of [...Object.keys(reviewed), ...Object.keys(recorded)]) {
    if (!keys.has(key)) out.push(`${key}: listed in this guard, but no such plane exists`)
  }
  return out
}

/** The hub mounts the one data-plane server, and that hands the answer's judge to the proxy. */
export function hubWiring(mainSource: string, serverSource: string): string[] {
  const main = withoutComments(mainSource)
  const server = withoutComments(serverSource)
  return [
    ...(/= createDataPlaneServer\(/.test(main) && !/\bproxyToUpstream\(/.test(main)
      ? []
      : ['server/backend/src/main.ts: the data planes are not served by createDataPlaneServer']),
    ...(/judgeAnswer = answerGateFor\(/.test(server) && /\{ judgeAnswer \}/.test(server)
      ? []
      : [`${PLANE_SERVER}: the proxy is not given the answer judge`]),
  ]
}

/** The judgement of the sockets that serve many cameras, over the tree or over a changed copy of it. */
export function manyCameraFindings(
  changed: (file: string, source: string) => string = (_file, source) => source,
): string[] {
  return manyCameraWiring((file) =>
    withoutComments(changed(file, readFileSync(join(ROOT, file), 'utf8'))),
  )
}

/** What stands before the signature of a hub proof, over the tree or over a changed copy of it. */
export function hubProofFindings(
  changed: (file: string, source: string) => string = (_file, source) => source,
): string[] {
  return manyCameraWiring(
    (file) => withoutComments(changed(file, readFileSync(join(ROOT, file), 'utf8'))),
    HUB_PROOF_CHAIN,
  )
}

const PLANE_SERVER = 'server/backend/src/api/data-plane/serve-data-plane.ts'

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'dist', '__tests__', 'testing', 'fixtures'].includes(name)) continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.tsx?$/.test(name) && !/\.(spec|test|d)\.tsx?$/.test(name)) out.push(full)
  }
  return out
}

/** Every plane the packages declare. */
export function planesOfTree(root: string = ROOT): Plane[] {
  const packages = join(root, 'packages')
  const table = accessTable(
    readFileSync(
      join(packages, 'addon-post-analysis/src/pipeline-analytics/data-plane-access.ts'),
      'utf8',
    ),
  )
  const sources = readdirSync(packages)
    .filter((n) => n.startsWith('addon-') || n === 'system')
    .flatMap((n) => walk(join(packages, n, 'src')))
    // The facility itself: it forwards the options of whoever calls it.
    .filter((f) => !f.endsWith('addon-data-plane-facility.ts'))
    .map((f) => ({ file: relative(packages, f), source: readFileSync(f, 'utf8') }))
  const helpers = new Set(sources.flatMap(({ source }) => [...optionHelpersIn(source)]))
  // Options shared with a client are written in the types package.
  const contracts = walk(join(packages, 'types/src')).map((f) => readFileSync(f, 'utf8'))
  const constants = new Map(
    [...contracts, ...sources.map(({ source }) => source)].flatMap((source) => [
      ...optionConstantsIn(source),
    ]),
  )
  return sources.flatMap(({ file, source }) =>
    planesIn(file, source, table, { helpers, constants }),
  )
}

if (process.argv[1]?.endsWith('check-viewer-planes-device-gated.ts')) {
  const planes = planesOfTree()
  if (process.argv.includes('--list')) {
    for (const p of planes) console.log(`${p.key}  ${p.access ?? '?'}  ${p.gate ?? '-'}`)
  }
  const methods = methodsOfTree()
  const findings = [
    ...judge(planes),
    ...hubWiring(
      readFileSync(join(ROOT, 'server/backend/src/main.ts'), 'utf8'),
      readFileSync(join(ROOT, PLANE_SERVER), 'utf8'),
    ),
    ...manyCameraFindings(),
    ...hubProofFindings(),
    ...judgeMethods(methods),
  ]
  if (findings.length > 0) {
    console.error('viewer-planes-device-gated: FAILED')
    for (const f of findings) console.error(`  - ${f}`)
    process.exit(1)
  }
  console.log(
    `viewer-planes-device-gated: ${String(planes.length)} planes and ${String(methods.length)} methods OK`,
  )
}
