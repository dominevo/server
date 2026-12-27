/**
 * Whether the owner of a rule may still use Media, asked at the moment something is sent: a rule
 * outlives an account that was disabled or lost the app, and must then send nothing. Which TITLES a
 * person may see is not judged here: the send door asks for that, by the subject of the raise.
 */
import {
  appRootId,
  type FeatureCatalog,
  grantItemsOf,
  resolveEffectiveFeatures,
  type RoleOverrides,
  type UserScope,
} from '@dominevo/types'

/** The feature every Media method is behind. */
export const MEDIA_FEATURE = 'media.library'

/** `unknown`: it could not be read. Never "no": what waits for it stays owed. */
export type MediaAccess = 'allowed' | 'disabled' | 'not-allowed' | 'gone' | 'unknown'

export interface MediaPerson {
  readonly id: string
  readonly isAdmin: boolean
  readonly access: MediaAccess
}

/** An administrator NOW, whose account is on. */
export function isAdministrator(person: MediaPerson | undefined): boolean {
  return person?.isAdmin === true && person.access === 'allowed'
}

export interface MediaAccount {
  readonly id: string
  readonly isAdmin: boolean
  readonly disabled: boolean
  readonly scopes: readonly UserScope[]
}

export interface PeopleReads {
  readonly accounts: () => Promise<readonly MediaAccount[]>
  readonly features: () => Promise<{
    readonly catalog: FeatureCatalog
    readonly roleOverrides: RoleOverrides
  }>
}

/** Everybody and their access NOW. A list of people that cannot be read throws. */
export async function readMediaPeople(
  reads: PeopleReads,
  onUnread: (error: unknown) => void,
): Promise<readonly MediaPerson[]> {
  const accounts = await reads.accounts()
  let features: Awaited<ReturnType<PeopleReads['features']>> | null = null
  try {
    const read = await reads.features()
    const entry = read.catalog.find((candidate) => candidate.id === MEDIA_FEATURE)
    if (
      entry?.kind !== 'feature' ||
      !read.catalog.some((candidate) => candidate.id === appRootId(entry.app))
    ) {
      throw new Error(`the feature catalog does not have ${MEDIA_FEATURE}`)
    }
    features = read
  } catch (error: unknown) {
    onUnread(error)
  }
  const known = features
  return accounts.map(({ id, isAdmin, disabled, scopes }): MediaPerson => {
    if (disabled) return { id, isAdmin, access: 'disabled' }
    if (isAdmin) return { id, isAdmin, access: 'allowed' }
    if (known === null) return { id, isAdmin, access: 'unknown' }
    const items = grantItemsOf(scopes)
    const holds =
      items !== null &&
      resolveEffectiveFeatures({ ...known, access: { kind: 'grants', items: [...items] } }).has(
        MEDIA_FEATURE,
      )
    return { id, isAdmin, access: holds ? 'allowed' : 'not-allowed' }
  })
}
