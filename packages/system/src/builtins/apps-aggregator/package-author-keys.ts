/**
 * What all the builds of one package say about its author's key, judged together (planning#909,
 * D1343): which key the builds make the accepted one, and which single key waits. Pure. The order
 * is fixed (stable builds first, then addon, app and version), so the answer is the same for the
 * same builds whatever order they were listed in.
 */
import {
  type AppAuthorKeyDecision,
  type AppAuthorKeyQuestion,
  type AppInfo,
  type AppKeyHandoverBreak,
  type AppKnownKey,
} from '@dominevo/types'

export type BuildQuestion = Omit<AppAuthorKeyQuestion, 'known' | 'verifier'>

export interface PackageBuild {
  readonly channel: 'stable' | 'beta'
  readonly addonId: string
  readonly question: BuildQuestion
}

export type AuthorKeyWaitReason =
  | AppKeyHandoverBreak
  /** A handover leads to the key, and a listed build is still signed with the accepted one. */
  | 'accepted-key-still-in-use'

export type RememberDecision = Extract<AppAuthorKeyDecision, { kind: 'remember' }>

export interface PackageKeyVerdict {
  /** The key that becomes the accepted one. */
  readonly remember?: RememberDecision
  /** The one key that waits for an administrator. */
  readonly waiting?: { readonly key: AppKnownKey; readonly reason: AuthorKeyWaitReason }
}

export type DecideBuild = (
  question: BuildQuestion,
  known: AppKnownKey | null,
) => AppAuthorKeyDecision

/** Every build an app's entry names, as a question about its author's key. */
function buildsOf(info: AppInfo, packageName: string): readonly PackageBuild[] {
  const { entry } = info.app
  if (entry === undefined || entry === null || entry.kind !== 'rn-plugin') return []
  const builds = [
    { channel: 'stable' as const, build: 'native' in entry ? entry : undefined },
    { channel: 'beta' as const, build: entry.beta },
  ]
  return builds.flatMap(({ channel, build }) => {
    if (build === undefined) return []
    const question: BuildQuestion = {
      build: {
        packageName,
        addonId: info.addonId,
        appId: info.app.id,
        version: build.version,
        hostApi: build.hostApi,
        nativeSha256: info.assets?.[build.native]?.sha256,
        webSha256: info.assets?.[build.web]?.sha256,
      },
      signature: build.signature,
      publicKey: build.publicKey,
      handovers: build.handovers,
    }
    return [{ channel, addonId: info.addonId, question }]
  })
}

const orderOf = ({ channel, question }: PackageBuild): string =>
  [
    channel === 'stable' ? '0' : '1',
    question.build.addonId,
    question.build.appId,
    question.build.version,
  ].join('\0')

const byFixedOrder = (a: PackageBuild, b: PackageBuild): number => {
  const [first, second] = [orderOf(a), orderOf(b)]
  if (first === second) return 0
  return first < second ? -1 : 1
}

/** The builds of each package, in the fixed order. A malformed entry costs only itself. */
export function buildsByPackage(
  apps: readonly AppInfo[],
  onMalformed: (info: AppInfo, reason: string) => void,
): ReadonlyMap<string, readonly PackageBuild[]> {
  const found = apps.flatMap((info) => {
    const { packageName } = info
    if (packageName === undefined) return []
    try {
      return buildsOf(info, packageName).map((build) => ({ packageName, build }))
    } catch (error) {
      // Nothing upstream checks a declaration.
      onMalformed(info, error instanceof Error ? error.message : String(error))
      return []
    }
  })
  const names = new Set(found.map(({ packageName }) => packageName))
  return new Map(
    [...names].map((name) => [
      name,
      found
        .filter(({ packageName }) => packageName === name)
        .map(({ build }) => build)
        .sort(byFixedOrder),
    ]),
  )
}

/**
 * A handover moves the accepted key only when the builds have left it: a beta carries one past no
 * other build signed with that key, a stable build past no other stable build. The claim of the
 * signature counts, so a build that cannot be verified yet holds the key too.
 */
function held(carrier: PackageBuild, builds: readonly PackageBuild[], accepted: string): boolean {
  return builds.some(
    (other) =>
      other !== carrier &&
      other.question.signature?.keyId === accepted &&
      (carrier.channel === 'beta' || other.channel === 'stable'),
  )
}

/** The first build, in order, that makes a key the accepted one. */
function rememberedBy(
  builds: readonly PackageBuild[],
  known: AppKnownKey | null,
  decide: DecideBuild,
): RememberDecision | undefined {
  for (const build of builds) {
    const decision = decide(build.question, known)
    if (decision.kind !== 'remember') continue
    if (known === null || !held(build, builds, known.fingerprint)) return decision
  }
  return undefined
}

export function judgePackage(
  builds: readonly PackageBuild[],
  known: AppKnownKey | null,
  decide: DecideBuild,
): PackageKeyVerdict {
  const remember = rememberedBy(builds, known, decide)
  const accepted = remember?.key ?? known
  if (accepted === null) return {}
  const changed = remember === undefined ? {} : { remember }
  for (const { question } of builds) {
    const decision = decide(question, accepted)
    if (decision.kind === 'pending') {
      return { ...changed, waiting: { key: decision.key, reason: decision.reason } }
    }
    if (decision.kind === 'remember') {
      return { ...changed, waiting: { key: decision.key, reason: 'accepted-key-still-in-use' } }
    }
  }
  return changed
}
