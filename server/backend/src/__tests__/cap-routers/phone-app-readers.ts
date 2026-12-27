/**
 * What the viewer shell reads of an `rn-plugin` entry, copied from `src/apps/app-catalog.ts` of the
 * viewer repository (`parseBuildFiles`, `parseEntry`, `parseAppInfos`): the list is untyped input
 * there. `check-viewer-kit-parity` compares the field names with the viewer's own source.
 */
export interface PhoneBuild {
  readonly native: string
  readonly web: string
  readonly hostApi: number
  readonly version: string
  readonly nativeModules?: readonly string[]
}

export interface PhoneApp {
  readonly id: string
  readonly stable: PhoneBuild | null
  readonly beta: PhoneBuild | null
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

function readBuild(raw: unknown): PhoneBuild | null {
  if (!isRecord(raw)) return null
  const [native, web, version] = [text(raw.native), text(raw.web), text(raw.version)]
  const hostApi =
    typeof raw.hostApi === 'number' && Number.isInteger(raw.hostApi) ? raw.hostApi : null
  if (native === null || web === null || version === null || hostApi === null) return null
  const nativeModules = Array.isArray(raw.nativeModules)
    ? raw.nativeModules.filter((name): name is string => typeof name === 'string' && name !== '')
    : []
  return { native, web, hostApi, version, ...(nativeModules.length > 0 ? { nativeModules } : {}) }
}

function readList(
  raw: unknown,
  readEntry: (entry: Record<string, unknown>) => Omit<PhoneApp, 'id'> | null,
): readonly PhoneApp[] | null {
  if (!Array.isArray(raw)) return null
  return raw.flatMap((info: unknown): readonly PhoneApp[] => {
    if (!isRecord(info) || !isRecord(info.app) || !isRecord(info.app.entry)) return []
    const id = text(info.app.id)
    const builds = info.app.entry.kind === 'rn-plugin' ? readEntry(info.app.entry) : null
    return id === null || builds === null ? [] : [{ id, ...builds }]
  })
}

/** The shell from app 0.1.240: both builds, one of the two is enough. */
export function readWithTracks(raw: unknown): readonly PhoneApp[] | null {
  return readList(raw, (entry) => {
    const [stable, beta] = [readBuild(entry), readBuild(entry.beta)]
    return stable === null && beta === null ? null : { stable, beta }
  })
}

/** Every shell before it: the fields of the entry itself, and an app without them is left out. */
export function readBeforeTracks(raw: unknown): readonly PhoneApp[] | null {
  return readList(raw, (entry) => {
    const stable = readBuild(entry)
    return stable === null ? null : { stable, beta: null }
  })
}
