/**
 * use-nc-places — the page a person has open in this app (the rule in the editor, the Settings page), which the
 * viewer brings back when the app is opened again (`useKitPlace`, host API 35, planning#1685). A viewer without it
 * keeps the page for this run only. It lives at the app's root: a link then moves it also when its tab is not mounted.
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as kit from '@dominevo/viewer-kit'
import type { KitPlace } from '@dominevo/viewer-kit'
import { NEW_RULE_ID } from './form/rule-draft-source.js'
import {
  isEmptyLaunch,
  launchForSettingsPage,
  NO_LAUNCH,
  ruleFamilyOf,
  settingsPageOf,
  type NcLaunch,
} from './nc-launch.js'
import { supportsPlace } from './nc-kit-gate.js'
import type { NcSettingsPageId } from './nc-model.js'
import type { EditingRule } from './rule-editor-session.js'

function useOwnPlace(): KitPlace {
  const [value, set] = useState<unknown>(null)
  return useMemo(() => ({ ready: true, value, set }), [value])
}

/** Fixed for the life of the bundle, so the hook order is stable. */
const usePlace: (name: string) => KitPlace =
  supportsPlace(kit) && kit.useKitPlace !== undefined ? kit.useKitPlace : useOwnPlace

/** The rule a remembered value names; `null` for a shape this version does not know. */
export function parseRulePlace(value: unknown): EditingRule | null {
  if (typeof value !== 'object' || value === null) return null
  if (!('family' in value) || !('ruleId' in value)) return null
  const family = ruleFamilyOf(value.family)
  const { ruleId } = value
  if (family === null || typeof ruleId !== 'string') return null
  return ruleId === '' || ruleId === NEW_RULE_ID ? null : { family, ruleId }
}

export interface NcRulePlace {
  readonly rule: EditingRule | null
  /** `null`: back on the list. */
  readonly open: (rule: EditingRule | null) => void
}

export interface NcPagePlace {
  readonly page: NcSettingsPageId | null
  /** `null`: the first page. */
  readonly open: (page: NcSettingsPageId | null) => void
}

export interface NcPlaces {
  /** `false` while the remembered pages are not read yet. */
  readonly ready: boolean
  /** The link or in-app jump the person followed last; a plain reopening does not end it. */
  readonly launch: NcLaunch
  /** The same, only while the app is still on that opening: for what a link opens once. */
  readonly live: NcLaunch
  readonly jump: (page: NcSettingsPageId) => void
  readonly rule: NcRulePlace
  readonly settingsPage: NcPagePlace
}

interface Landing {
  readonly opened: NcLaunch
  readonly at: NcLaunch
}

function useRulePlace(place: KitPlace): NcRulePlace {
  // A rule not saved yet has nothing to come back to: it is held here and never remembered.
  const [unsaved, setUnsaved] = useState<EditingRule | null>(null)
  const { value, set } = place
  const open = useCallback(
    (rule: EditingRule | null): void => {
      const isNew = rule !== null && rule.ruleId === NEW_RULE_ID
      setUnsaved(isNew ? rule : null)
      set(rule === null || isNew ? null : { family: rule.family, ruleId: rule.ruleId })
    },
    [set],
  )
  const stored = useMemo(() => parseRulePlace(value), [value])
  return { rule: unsaved ?? stored, open }
}

export function useNcPlaces(opened: NcLaunch): NcPlaces {
  const rulePlace = usePlace('rule')
  const pagePlace = usePlace('settings-page')
  const rule = useRulePlace(rulePlace)

  const [held, setLanding] = useState<Landing>({ opened, at: opened })
  let landing = held
  if (held.opened !== opened) {
    landing = { opened, at: isEmptyLaunch(opened) ? held.at : opened }
    setLanding(landing)
  }
  const { at } = landing
  const jump = useCallback(
    (page: NcSettingsPageId): void =>
      setLanding((prev) => ({ opened: prev.opened, at: launchForSettingsPage(page) })),
    [],
  )

  const openRule = rule.open
  const setPage = pagePlace.set
  // `set` changes with every link, also one that names nothing: each landing is applied once. Before the paint, so the
  // list is not seen under the page the link names.
  const applied = useRef<NcLaunch | null>(null)
  useLayoutEffect(() => {
    if (applied.current === at || isEmptyLaunch(at)) return
    applied.current = at
    openRule(at.rule)
    setPage(at.settingsPage)
  }, [at, openRule, setPage])

  return {
    ready: rulePlace.ready && pagePlace.ready,
    launch: at,
    live: at === opened ? at : NO_LAUNCH,
    jump,
    rule,
    settingsPage: { page: settingsPageOf(pagePlace.value), open: setPage },
  }
}
