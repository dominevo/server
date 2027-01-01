/**
 * The text an app build is signed over (planning#909). Whoever signs a build and whoever verifies one
 * call this function, and both run `app-build-signing-vectors.json`: a signature holds only while the
 * two agree on every byte. Pure and without imports, so that a phone, a browser and Node run the same code.
 */

/** The first line: what is signed, and the version of this format. */
export const APP_BUILD_SIGNING_HEADER = 'dominevo-app-build/2'

/** What a signature speaks for. The track is not in it: a promotion moves the same bytes. */
export interface AppBuildSigningInput {
  /**
   * The npm name of the package that carries the build. Without it a build signed for one package
   * could be shown under another.
   */
  readonly packageName: string
  /** The id the addon's manifest declares, as the hub stamps it on the app (`core-apps`); not the package name. */
  readonly addonId: string
  readonly appId: string
  readonly version: string
  readonly hostApi: number
  /** sha256 of the native bundle, 64 lowercase hex digits; `null` or absent when nobody could say it. */
  readonly nativeSha256?: string | null | undefined
  /** The same of the web bundle. */
  readonly webSha256?: string | null | undefined
}

export type AppBuildSigningDigest = 'nativeSha256' | 'webSha256'

export type AppBuildSigningRefusal =
  /** The values come from JSON that nobody has to have checked. */
  | 'not-a-string'
  | 'empty'
  /** A control character or a line break: it could pass for a line of its own. */
  | 'control-character'
  /** Half a surrogate pair. It has no UTF-8 form, so different texts would become the same bytes. */
  | 'malformed-unicode'
  | 'not-a-positive-integer'
  | 'not-a-sha256'

/**
 * `unknown`: a digest is missing, which says nothing against the build; ask again later.
 * `refused`: no signature can speak for these values. It wins over a missing digest.
 */
export type AppBuildSigningText =
  | { readonly status: 'ok'; readonly text: string }
  | { readonly status: 'unknown'; readonly missing: readonly AppBuildSigningDigest[] }
  | {
      readonly status: 'refused'
      readonly field: keyof AppBuildSigningInput
      readonly reason: AppBuildSigningRefusal
    }

const SHA256_HEX = /^[0-9a-f]{64}$/

/** C0, DEL and C1, plus the two line breaks Unicode keeps outside them. */
const isControl = (code: number): boolean =>
  code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029

/** Iterating a string joins every whole pair, so a surrogate still seen alone has no other half. */
const isLoneSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdfff

/** What stops a value from being one line of a signed text, or `null`. */
export function signedLineProblem(value: unknown): AppBuildSigningRefusal | null {
  if (typeof value !== 'string') return 'not-a-string'
  if (value === '') return 'empty'
  const codes = Array.from(value, (character) => character.codePointAt(0) ?? 0)
  if (codes.some(isControl)) return 'control-character'
  return codes.some(isLoneSurrogate) ? 'malformed-unicode' : null
}

const isMissing = (digest: unknown): digest is null | undefined =>
  digest === null || digest === undefined

/** `test` would turn a number or a list into text, so only a string is looked at. */
function digestProblem(value: unknown): AppBuildSigningRefusal | null {
  if (isMissing(value)) return null
  if (typeof value !== 'string') return 'not-a-string'
  return SHA256_HEX.test(value) ? null : 'not-a-sha256'
}

/** Eight lines joined with `\n`, none after the last; what is signed is their UTF-8 bytes. Never throws. */
export function appBuildSigningText(input: AppBuildSigningInput): AppBuildSigningText {
  const { packageName, addonId, appId, version, hostApi, nativeSha256, webSha256 } = input
  const problems: Readonly<Record<keyof AppBuildSigningInput, AppBuildSigningRefusal | null>> = {
    packageName: signedLineProblem(packageName),
    addonId: signedLineProblem(addonId),
    appId: signedLineProblem(appId),
    version: signedLineProblem(version),
    hostApi: Number.isSafeInteger(hostApi) && hostApi >= 1 ? null : 'not-a-positive-integer',
    nativeSha256: digestProblem(nativeSha256),
    webSha256: digestProblem(webSha256),
  }
  const fields = [
    'packageName',
    'addonId',
    'appId',
    'version',
    'hostApi',
    'nativeSha256',
    'webSha256',
  ] as const
  for (const field of fields) {
    const reason = problems[field]
    if (reason !== null) return { status: 'refused', field, reason }
  }
  if (isMissing(nativeSha256) || isMissing(webSha256)) {
    const digests = ['nativeSha256', 'webSha256'] as const
    return { status: 'unknown', missing: digests.filter((digest) => isMissing(input[digest])) }
  }
  const lines = [
    APP_BUILD_SIGNING_HEADER,
    packageName,
    addonId,
    appId,
    version,
    String(hostApi),
    nativeSha256,
    webSha256,
  ]
  return { status: 'ok', text: lines.join('\n') }
}
