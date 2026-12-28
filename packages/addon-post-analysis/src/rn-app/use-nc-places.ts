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
import { changeTab, type TabGuard, type TabGuardRef } from './nc-tab-guard.js'
import { ruleKey } from './rule-place.js'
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
  /** Where the open editor says whether it may be left. */
  readonly guard: TabGuardRef
  /** Counts what the person was sent to: a link, or a jump inside the app. */
  readonly landing: number
}

export interface NcPagePlace {
  readonly page: NcSettingsPageId | null
  /** `null`: the first page. */
  readonly open: (page: NcSettingsPageId | null) => void
  readonly guard: TabGuardRef
}

export interface NcPlaces {
  /** `false` while the app cannot be drawn yet: the person or the remembered pages are not known. */
  readonly ready: boolean
  /** The link or in-app jump the person followed last; a plain reopening does not end it. */
  readonly launch: NcLaunch
  /** The same, only while the app is still on that opening: for what a link opens once. */
  readonly live: NcLaunch
  readonly jump: (page: NcSettingsPageId) => void
  readonly rule: NcRulePlace
  readonly settingsPage: NcPagePlace
}

/** Where the app is. Its own state, so that a link, which empties the viewer's places, cannot take a draft away. */
interface Standing {
  readonly launch: NcLaunch
  readonly landing: number
  readonly rule: EditingRule | null
  readonly page: NcSettingsPageId | null
}

function landedOn(launch: NcLaunch, landing: number): Standing {
  return { launch, landing, rule: launch.rule, page: launch.settingsPage }
}

function sameRule(a: EditingRule | null, b: EditingRule | null): boolean {
  return a !== null && b !== null && ruleKey(a) === ruleKey(b)
}

/** `known`: who is signed in has been answered, so `opened` is what this person may see. */
export function useNcPlaces(opened: NcLaunch, known: boolean): NcPlaces {
  const { ready: ruleReady, value: ruleValue, set: setRule } = usePlace('rule')
  const { ready: pageReady, value: pageValue, set: setPage } = usePlace('settings-page')
  const ruleGuard = useRef<TabGuard | null>(null)
  const pageGuard = useRef<TabGuard | null>(null)

  const [held, setStanding] = useState<Standing | null>(null)
  let standing = held
  if (standing === null && known && ruleReady && pageReady) {
    standing = isEmptyLaunch(opened)
      ? {
          launch: opened,
          landing: 0,
          rule: parseRulePlace(ruleValue),
          page: settingsPageOf(pageValue),
        }
      : landedOn(opened, 0)
    setStanding(standing)
  }
  const ready = standing !== null
  const { launch, landing, rule, page } = standing ?? landedOn(NO_LAUNCH, 0)

  // `set` changes with every link: the page still on screen is then written again.
  useLayoutEffect(() => {
    if (!ready) return
    // A rule not saved yet has nothing to come back to.
    const kept = rule === null || rule.ruleId === NEW_RULE_ID ? null : rule
    setRule(kept === null ? null : { family: kept.family, ruleId: kept.ruleId })
  }, [ready, rule, setRule])
  useLayoutEffect(() => {
    if (ready) setPage(page)
  }, [ready, page, setPage])

  /** The last opening looked at, and the link that waits for the person's answer. */
  const seen = useRef<NcLaunch | null>(null)
  const next = useRef<NcLaunch | null>(null)
  useLayoutEffect(() => {
    if (!ready || seen.current === opened) return
    const first = seen.current === null
    seen.current = opened
    if (first || isEmptyLaunch(opened)) return
    const onRule = ruleGuard.current !== null
    if (onRule && sameRule(opened.rule, rule)) return
    if (pageGuard.current !== null && page !== null && opened.settingsPage === page) return
    const asking = next.current !== null
    next.current = opened
    if (asking) return
    void changeTab(onRule ? ruleGuard : pageGuard, () => {
      const target = next.current ?? opened
      setStanding((prev) => landedOn(target, (prev?.landing ?? 0) + 1))
    }).finally(() => {
      next.current = null
    })
  }, [ready, opened, rule, page])

  const jump = useCallback(
    (to: NcSettingsPageId): void =>
      setStanding((prev) => landedOn(launchForSettingsPage(to), (prev?.landing ?? 0) + 1)),
    [],
  )
  const openRule = useCallback(
    (to: EditingRule | null): void => setStanding((prev) => prev && { ...prev, rule: to }),
    [],
  )
  const openPage = useCallback(
    (to: NcSettingsPageId | null): void => setStanding((prev) => prev && { ...prev, page: to }),
    [],
  )

  return {
    ready,
    launch,
    live: launch === opened ? launch : NO_LAUNCH,
    jump,
    rule: { rule, open: openRule, guard: ruleGuard, landing },
    settingsPage: { page, open: openPage, guard: pageGuard },
  }
}
