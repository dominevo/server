/**
 * The settings an addon's own app draws (D1350): `addonSettings.getAppSettings` and
 * `addonSettings.updatePersonSettings`.
 *
 * A section names an app in `app`; only the addon that DECLARES the app is asked, so a section
 * naming another addon's app is never served. A person part is the caller's own values over the
 * schema defaults; a home part is the cluster form and is built for an administrator only.
 *
 * The person is `caller.userId`, stated by the hub from the session. Nothing here takes a user id
 * from its input, and a credential that is not a person who signed in has no part of its own.
 * A person's values are never logged: a refusal names keys only.
 */
import {
  addonPreferencesNamespace,
  appSectionsOf,
  ConfigSectionWithValuesSchema,
  ConfigTabDeclarationSchema,
  personFieldsOf,
  personPatchFindings,
  sectionsWithPersonValues,
  servedFormOf,
  standingPersonValues,
  type AppSettings,
  type AppSettingsPart,
  type AppSettingsUnavailableReason,
  type CapCaller,
  type IScopedLogger,
  type PersonSettingsWrite,
  type PersonValueFinding,
  type ScopedSettingsScope,
  type ServedForm,
  type ServedSection,
} from '@dominevo/types'
import { notAPerson, preferencesLimitReasonOf } from '@dominevo/server/system'
import type { UserPreferencesInternal } from '@dominevo/server/system'
import { z } from 'zod'

/** One scoped schema an addon serves, as its listing names it. */
export interface AppSettingsDeclaration {
  readonly cap: string
  readonly scope: ScopedSettingsScope
}

/** The addons that declare an app, and the app sources that could not say. */
export interface AppOwners {
  readonly owners: readonly string[]
  readonly failed: readonly string[]
}

/** What the door reads from; the hub wires the real ones, a spec the real store and fake addons. */
export interface AppSettingsDeps {
  readonly appOwners: (appId: string) => Promise<AppOwners>
  /** `null`: the addon did not say what it serves. */
  readonly listScoped: (addonId: string) => Promise<readonly AppSettingsDeclaration[] | null>
  /** The form as the addon serves it; `null` when the capability declares nothing for the scope. */
  readonly getScoped: (addonId: string, cap: string, scope: ScopedSettingsScope) => Promise<unknown>
  /** The store of the people's own values, or `null` while it is not registered. */
  readonly preferences: () => UserPreferencesInternal | null
  readonly logger: IScopedLogger
}

export interface GetAppSettingsInput {
  readonly appId: string
  readonly caller: CapCaller
}

export interface UpdatePersonSettingsInput {
  readonly addonId: string
  readonly cap: string
  readonly patch: Readonly<Record<string, unknown>>
  readonly reset?: 'all' | readonly string[]
  readonly baseRevision?: number
  readonly onlyUnset?: boolean
  readonly deviceId?: string
  readonly caller: CapCaller
}

export interface AppSettingsDoor {
  getAppSettings(input: GetAppSettingsInput): Promise<AppSettings>
  updatePersonSettings(input: UpdatePersonSettingsInput): Promise<PersonSettingsWrite>
}

/** One app source of the hub's registry: the addon it belongs to and its apps. */
export interface AppOwnerSource {
  readonly id: string
  readonly listApps: () => Promise<ReadonlyArray<{ readonly id: string }>>
}

/** The addons among `sources` that declare `appId`, in registry order, each once. */
export async function appOwnersAmong(
  sources: readonly AppOwnerSource[],
  appId: string,
): Promise<AppOwners> {
  const owners: string[] = []
  const failed: string[] = []
  for (const source of sources) {
    if (owners.includes(source.id)) continue
    try {
      const apps = await source.listApps()
      if (apps.some((app) => app.id === appId)) owners.push(source.id)
    } catch {
      if (!failed.includes(source.id)) failed.push(source.id)
    }
  }
  return { owners, failed: failed.filter((id) => !owners.includes(id)) }
}

type WireForm = Extract<AppSettingsPart, { state: 'ready' }>['form']

const TabsSchema = z.array(ConfigTabDeclarationSchema)

/** `sections` as the wire carries them; a section that is not one is left out. */
function wireFormOf(form: ServedForm, sections: readonly ServedSection[]): WireForm {
  const tabs = TabsSchema.safeParse(form['tabs'])
  const parsed = sections.flatMap((section) => {
    const result = ConfigSectionWithValuesSchema.safeParse(section)
    return result.success ? [result.data] : []
  })
  return { ...(tabs.success ? { tabs: tabs.data } : {}), sections: parsed }
}

/** An administrator acting as themselves or through a token of theirs; never a link or a device credential. */
function mayReadHome(caller: CapCaller): boolean {
  return caller.isAdmin && caller.shareView !== true && caller.deviceBinding === undefined
}

function unavailable(
  addonId: string,
  cap: string,
  scope: 'person' | 'cluster',
  reason: AppSettingsUnavailableReason,
): AppSettingsPart {
  return { addonId, cap, scope, state: 'unavailable', reason }
}

/** The keys of `values` that `sections` hold a field for, in the order of the fields. */
function chosenIn(
  sections: readonly ServedSection[],
  values: Readonly<Record<string, unknown>>,
): string[] {
  return [...personFieldsOf(sections).keys()].filter((key) => key in values)
}

interface PersonSchemas {
  /** The form of the capability asked for. */
  readonly form: ServedForm
  /** The fields of every person schema of the addon, by key: what its one row may hold. */
  readonly allFields: ReturnType<typeof personFieldsOf>
}

/** Why the person schema of a capability cannot be used for a write. */
type NoPersonSchema = 'addon-not-answering' | 'not-declared'

export function createAppSettingsDoor(deps: AppSettingsDeps): AppSettingsDoor {
  const { logger } = deps

  async function readForm(
    addonId: string,
    cap: string,
    scope: 'person' | 'cluster',
  ): Promise<ServedForm | null | 'failed'> {
    try {
      return servedFormOf(await deps.getScoped(addonId, cap, scope))
    } catch (error: unknown) {
      logger.warn('app settings: an addon did not answer for its schema', {
        meta: { addonId, cap, scope, error: String(error) },
      })
      return 'failed'
    }
  }

  async function personPart(
    addonId: string,
    cap: string,
    appId: string,
    caller: CapCaller,
  ): Promise<AppSettingsPart | null> {
    const form = await readForm(addonId, cap, 'person')
    if (form === 'failed') return unavailable(addonId, cap, 'person', 'addon-not-answering')
    if (form === null) return null
    const sections = appSectionsOf(form, appId)
    if (sections.length === 0) return null
    if (notAPerson(caller) !== null) return unavailable(addonId, cap, 'person', 'not-a-person')
    const store = deps.preferences()
    if (store === null || addonPreferencesNamespace(addonId) === null) {
      return unavailable(addonId, cap, 'person', 'preferences-unavailable')
    }
    const held = await store.readAddonValues(caller.userId, addonId)
    const standing = standingPersonValues(personFieldsOf(form.sections), held.values)
    return {
      addonId,
      cap,
      scope: 'person',
      state: 'ready',
      revision: held.revision,
      chosen: chosenIn(sections, standing),
      form: wireFormOf(form, sectionsWithPersonValues(sections, standing)),
    }
  }

  async function homePart(
    addonId: string,
    cap: string,
    appId: string,
  ): Promise<AppSettingsPart | null> {
    const form = await readForm(addonId, cap, 'cluster')
    if (form === 'failed') return unavailable(addonId, cap, 'cluster', 'addon-not-answering')
    if (form === null) return null
    const sections = appSectionsOf(form, appId)
    if (sections.length === 0) return null
    return { addonId, cap, scope: 'cluster', state: 'ready', form: wireFormOf(form, sections) }
  }

  async function listOf(addonId: string): Promise<readonly AppSettingsDeclaration[] | null> {
    try {
      return await deps.listScoped(addonId)
    } catch (error: unknown) {
      logger.warn('app settings: an addon did not say what it serves', {
        meta: { addonId, error: String(error) },
      })
      return null
    }
  }

  async function personSchemasOf(
    addonId: string,
    cap: string,
  ): Promise<PersonSchemas | NoPersonSchema> {
    const declared = await listOf(addonId)
    if (declared === null) return 'addon-not-answering'
    const personCaps = declared.filter((d) => d.scope === 'person').map((d) => d.cap)
    if (!personCaps.includes(cap)) return 'not-declared'
    const allFields = new Map<string, Readonly<Record<string, unknown>>>()
    let asked: ServedForm | null = null
    for (const personCap of personCaps) {
      const form = await readForm(addonId, personCap, 'person')
      if (form === 'failed') return 'addon-not-answering'
      if (form === null) continue
      for (const [key, field] of personFieldsOf(form.sections)) allFields.set(key, field)
      if (personCap === cap) asked = form
    }
    return asked === null ? 'not-declared' : { form: asked, allFields }
  }

  function refused(
    input: UpdatePersonSettingsInput,
    reason: Extract<PersonSettingsWrite, { status: 'refused' }>['reason'],
    findings: readonly PersonValueFinding[] = [],
  ): PersonSettingsWrite {
    logger.info('person settings: a write was refused, nothing stored', {
      meta: {
        addonId: input.addonId,
        cap: input.cap,
        reason,
        keys: findings.map((finding) => `${finding.key}: ${finding.reason}`),
      },
    })
    return { status: 'refused', reason, findings: [...findings] }
  }

  return {
    async getAppSettings(input) {
      const { appId, caller } = input
      const { owners, failed } = await deps.appOwners(appId)
      const person: AppSettingsPart[] = []
      const home: AppSettingsPart[] = []
      const unanswered: AppSettings['unanswered'] = failed.map((addonId) => ({
        addonId,
        reason: 'addon-not-answering' as const,
      }))
      const admin = mayReadHome(caller)
      for (const addonId of owners) {
        const declared = await listOf(addonId)
        if (declared === null) {
          unanswered.push({ addonId, reason: 'addon-not-answering' })
          continue
        }
        for (const { cap, scope } of declared) {
          if (scope === 'person') {
            const part = await personPart(addonId, cap, appId, caller)
            if (part !== null) person.push(part)
          } else if (scope === 'cluster' && admin) {
            const part = await homePart(addonId, cap, appId)
            if (part !== null) home.push(part)
          }
        }
      }
      return { parts: [...person, ...home], unanswered }
    },

    async updatePersonSettings(input) {
      const { addonId, cap, caller } = input
      if (notAPerson(caller) !== null) return refused(input, 'not-a-person')
      const store = deps.preferences()
      if (store === null) return refused(input, 'preferences-unavailable')
      if (addonPreferencesNamespace(addonId) === null) return refused(input, 'not-declared')
      const schemas = await personSchemasOf(addonId, cap)
      if (schemas === 'addon-not-answering' || schemas === 'not-declared') {
        return refused(input, schemas)
      }
      const fields = personFieldsOf(schemas.form.sections)
      const resetKeys = input.reset === undefined || input.reset === 'all' ? [] : input.reset
      const findings: PersonValueFinding[] = [
        ...personPatchFindings(fields, input.patch),
        ...resetKeys
          .filter((key) => !fields.has(key))
          .map((key) => ({ key, reason: 'unknown-key' as const })),
      ]
      if (findings.length > 0) return refused(input, 'invalid', findings)
      const dropped = new Set(input.reset === 'all' ? fields.keys() : resetKeys)
      try {
        const written = await store.writeAddonValues(caller.userId, addonId, {
          ...(input.baseRevision !== undefined ? { baseRevision: input.baseRevision } : {}),
          ...(input.deviceId !== undefined ? { deviceId: input.deviceId } : {}),
          apply: (current) => {
            // What no schema of the addon declares any more, or no longer accepts, goes with this save.
            const standing = standingPersonValues(schemas.allFields, current)
            const kept = Object.fromEntries(
              Object.entries(standing).filter(([key]) => !dropped.has(key)),
            )
            const added = Object.entries(input.patch).filter(
              ([key]) => input.onlyUnset !== true || !(key in kept),
            )
            return { ...kept, ...Object.fromEntries(added) }
          },
        })
        const standing = standingPersonValues(fields, written.values)
        return {
          status: written.status,
          revision: written.revision,
          chosen: chosenIn(schemas.form.sections, standing),
          form: wireFormOf(schemas.form, sectionsWithPersonValues(schemas.form.sections, standing)),
        }
      } catch (error: unknown) {
        if (preferencesLimitReasonOf(error) === null) throw error
        return refused(input, 'invalid')
      }
    },
  }
}
