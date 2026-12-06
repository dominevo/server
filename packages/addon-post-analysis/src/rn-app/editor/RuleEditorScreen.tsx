/**
 * RuleEditorScreen — the rule editor, as a small stack inside one pushed screen.
 *
 * The viewer's editor is a route per page: a kind picker, a summary that lists the kind's sections, and one
 * page per section. A plugin has no routes, so the same three pages are local state here: `kind-picker`
 * (a new rule only), `home` (the summary) and a section. The draft lives in `useRuleDraft` and a section
 * edits it only through `patch`, so a page change never loses an edit. Nothing is written until Save; Discard
 * (or a confirmed back) drops the draft. The Save / Discard bar is pinned under every page.
 *
 * A READ-ONLY rule (an admin rule for a non-admin, or a `mixed` rule) opens on the summary with no
 * sections and no Save.
 */
import React, { useMemo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useConfirm, useKitTheme } from '@dominevo/viewer-kit'
import type { NcRuleEditorSectionKey, NcRuleKind } from '@dominevo/types'
import { PushedFrame } from '../PushedFrame.js'
import { ActionButton } from '../NcUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from '../nc-tokens.js'
import { useNcT } from '../use-nc-t.js'
import { ChevronRight } from '../ui/glyphs.js'
import { isDraftDirty } from '../form/rule-draft.js'
import { droppedRuleConditions, dropReasonKey, ruleFormProblems } from '../form/rule-editor.js'
import { editorSectionsFor } from '../form/rule-editor-sections.js'
import { kindBlurbKey } from '../form/rule-editor-sections.js'
import { creatableKinds, kindLabelKey } from '../form/rule-kind-nav.js'
import {
  sectionSummary,
  summaryClassLabels,
  type SummaryContext,
} from '../form/rule-summary-lines.js'
import { targetSaveContext } from '../form/target-ownership.js'
import { NEW_RULE_ID } from '../form/rule-draft-source.js'
import { EditorNotice } from './EditorNotice.js'
import { RuleErrorBanner, SaveBlockedNotice } from './RuleFormFields.js'
import { RuleDevicesList } from './RuleDevicesList.js'
import { useRuleDraft } from './use-rule-draft.js'
import { useNcConditionCatalog, useNcConditionTaxonomy, useNcTargets } from './editor-data.js'
import type { RuleSectionProps } from './sections/section-props.js'
import { AdvancedSection } from './sections/AdvancedSection.js'
import { ConditionsSection } from './sections/ConditionsSection.js'
import { DevicesSection } from './sections/DevicesSection.js'
import { NotificationSection } from './sections/NotificationSection.js'
import { RuleSection } from './sections/RuleSection.js'

export interface RuleEditorScreenProps {
  /** A stored rule's id, or `new`. */
  readonly ruleId: string
  readonly onClose: () => void
  /** The rule (and its AI section) landed: the caller reloads its list. */
  readonly onSaved: () => void
}

type Page = 'home' | NcRuleEditorSectionKey

const SECTION_COMPONENTS: Readonly<
  Partial<Record<NcRuleEditorSectionKey, React.ComponentType<RuleSectionProps>>>
> = {
  rule: RuleSection,
  devices: DevicesSection,
  conditions: ConditionsSection,
  notification: NotificationSection,
  advanced: AdvancedSection,
}

/** Sections that render the condition catalog wait for it. */
const NEEDS_CATALOG: ReadonlySet<NcRuleEditorSectionKey> = new Set(['devices', 'conditions'])

export function RuleEditorScreen({
  ruleId,
  onClose,
  onSaved,
}: RuleEditorScreenProps): React.JSX.Element {
  const t = useNcT()
  const [pickedKind, setPickedKind] = useState<NcRuleKind | undefined>(undefined)
  const needsKind = ruleId === NEW_RULE_ID && pickedKind === undefined

  if (needsKind) {
    return (
      <PushedFrame
        title={t('v2.nc.rules.kindPicker.title')}
        testID="nc-rule-kind-picker"
        onClose={onClose}
      >
        <KindPicker onPick={setPickedKind} />
      </PushedFrame>
    )
  }
  return <EditorPages ruleId={ruleId} kind={pickedKind} onClose={onClose} onSaved={onSaved} t={t} />
}

function KindPicker({
  onPick,
}: {
  readonly onPick: (kind: NcRuleKind) => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  // A non-admin's list: the three system-event families and `mixed` are never offered (`creatableKinds`).
  const kinds = creatableKinds(false)
  return (
    <View style={{ gap: SPACING.xl }}>
      <Text style={{ color: colors.foregroundSubtle, fontSize: TYPOGRAPHY.size.md }}>
        {t('v2.nc.rules.kindPicker.subtitle')}
      </Text>
      <View
        style={{
          borderRadius: RADIUS.lg,
          borderWidth: 1,
          borderColor: colors.border,
          overflow: 'hidden',
        }}
      >
        {kinds.map((kind, index) => {
          const blurb = t(kindBlurbKey(kind), { defaultValue: '' })
          return (
            <Pressable
              key={kind}
              accessibilityRole="button"
              onPress={() => onPick(kind)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: SPACING.md,
                padding: SPACING.lg,
                borderTopWidth: index === 0 ? 0 : 1,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flex: 1, gap: SPACING.xs }}>
                <Text
                  style={{
                    color: colors.foreground,
                    fontSize: TYPOGRAPHY.size.lg,
                    fontWeight: '600',
                  }}
                >
                  {t(kindLabelKey(kind))}
                </Text>
                {blurb.length > 0 ? (
                  <Text style={{ color: colors.foregroundSubtle, fontSize: TYPOGRAPHY.size.sm }}>
                    {blurb}
                  </Text>
                ) : null}
              </View>
              <ChevronRight size={18} color={colors.foregroundSubtle} />
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}

interface EditorPagesProps {
  readonly ruleId: string
  readonly kind: NcRuleKind | undefined
  readonly onClose: () => void
  readonly onSaved: () => void
  readonly t: ReturnType<typeof useNcT>
}

function EditorPages({
  ruleId,
  kind: kindParam,
  onClose,
  onSaved,
  t,
}: EditorPagesProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const confirm = useConfirm()
  const targetsQuery = useNcTargets()
  const catalogQuery = useNcConditionCatalog()
  const taxonomyQuery = useNcConditionTaxonomy()
  const editor = useRuleDraft({ id: ruleId, kind: kindParam })
  const [page, setPage] = useState<Page>('home')
  const { draft, kind, rule } = editor
  const dirty = draft !== undefined && isDraftDirty(draft)

  const summaryContext = useMemo<SummaryContext>(
    () => ({
      targetNames: new Map((targetsQuery.data ?? []).map((tgt) => [tgt.id, tgt.name])),
      cooldownSec: rule?.throttle.cooldownSec,
      classLabels: summaryClassLabels(taxonomyQuery.data),
      deviceNoun: kind === 'sensor' ? 'sensors' : 'cameras',
    }),
    [targetsQuery.data, rule, taxonomyQuery.data, kind],
  )

  const leave = async (): Promise<void> => {
    if (dirty) {
      const ok = await confirm({
        title: t('v2.nc.rules.editor.unsaved.title'),
        message: t('v2.nc.rules.editor.unsaved.body'),
        confirmLabel: t('v2.nc.rules.editor.unsaved.discard'),
        cancelLabel: t('v2.nc.rules.editor.unsaved.keep'),
        destructive: true,
      })
      if (!ok) return
    }
    editor.discard()
    onClose()
  }
  const back = (): void => {
    if (page !== 'home') setPage('home')
    else void leave()
  }
  const save = (): void => {
    editor.save().then(
      () => onSaved(),
      () => {
        // refused: the error or the missing-field list is on screen, and the draft is intact
      },
    )
  }

  const title = rule !== null ? rule.name : t('v2.nc.rules.kindPicker.title')

  if (editor.status !== 'ready' || draft === undefined || kind === undefined) {
    const message =
      editor.status === 'missing'
        ? t('v2.nc.rules.editor.missing')
        : editor.status === 'failed'
          ? t('v2.nc.rules.editor.loadError')
          : undefined
    return (
      <PushedFrame title={title} testID="nc-rule-editor" onClose={onClose}>
        <EditorNotice {...(message === undefined ? {} : { message })} />
      </PushedFrame>
    )
  }

  const verdictAdmin = false
  const sections = editorSectionsFor(kind, verdictAdmin)
  const form = draft.form
  const readOnly = editor.readOnly
  const saveDisabled = editor.saving || editor.saveBlock !== undefined || !dirty

  const footer = readOnly ? undefined : (
    <View style={{ gap: SPACING.md }}>
      <SaveBlockedNotice reason={editor.saveBlock} />
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: SPACING.md }}>
        <ActionButton
          label={t('app.discard')}
          disabled={!dirty || editor.saving}
          onPress={() => void leave()}
        />
        <ActionButton
          label={rule === null ? t('v2.nc.rules.editor.create') : t('v2.nc.rules.editor.save')}
          tone="primary"
          disabled={saveDisabled}
          onPress={save}
        />
      </View>
    </View>
  )

  const current = page === 'home' ? undefined : sections.find((s) => s.key === page)
  const Body = current === undefined ? undefined : SECTION_COMPONENTS[current.key]
  const heading =
    current !== undefined ? t(current.titleKey) : form.name.trim().length > 0 ? form.name : title

  let content: React.JSX.Element
  if (page !== 'home' && (current === undefined || Body === undefined)) {
    content = <EditorNotice message={t('v2.nc.rules.editor.unknownSection')} />
  } else if (
    page !== 'home' &&
    Body !== undefined &&
    NEEDS_CATALOG.has(page) &&
    catalogQuery.isLoading
  ) {
    content = <EditorNotice />
  } else if (page !== 'home' && Body !== undefined) {
    content = (
      <Body
        draft={draft}
        patch={editor.patch}
        kind={kind}
        catalog={catalogQuery.data ?? []}
        rule={rule}
        ai={editor.ai}
        overrides={editor.overrides}
        setOverrides={editor.setOverrides}
      />
    )
  } else {
    const targetContext = targetSaveContext(
      'not-admin',
      targetsQuery.data?.map((tgt) => tgt.id),
      rule?.targets ?? [],
    )
    const problems = draft.saveAttempted
      ? ruleFormProblems(form, { isAdmin: false, targets: targetContext })
      : []
    const dropped = droppedRuleConditions(form)
    content = (
      <View style={{ gap: SPACING.xl }}>
        <View
          style={{
            alignSelf: 'flex-start',
            borderRadius: RADIUS.xl,
            borderWidth: 1,
            borderColor: colors.border,
            paddingHorizontal: SPACING.lg,
            paddingVertical: SPACING.xs,
          }}
        >
          <Text
            style={{
              color: colors.foregroundSubtle,
              fontSize: TYPOGRAPHY.size.sm,
              fontWeight: '600',
            }}
          >
            {t(kindLabelKey(kind))}
          </Text>
        </View>
        {readOnly ? (
          <Text style={{ color: colors.foregroundSubtle, fontSize: TYPOGRAPHY.size.md }}>
            {t('v2.nc.rules.editor.readOnly')}
          </Text>
        ) : null}
        {editor.error !== null ? <RuleErrorBanner message={editor.error} /> : null}
        {problems.length > 0 ? (
          <RuleErrorBanner
            message={[
              t('v2.nc.rules.editor.problem.title'),
              ...problems.map((problem) => `• ${t(`v2.nc.rules.editor.problem.${problem}`)}`),
            ].join('\n')}
          />
        ) : null}
        {/* Said BEFORE the save: each entry is a condition the engine fails CLOSED on this rule's subject. */}
        {dropped.length > 0 ? (
          <View
            style={{
              backgroundColor: colors.warningFill,
              borderColor: colors.warning,
              borderWidth: 1,
              borderRadius: RADIUS.md,
              padding: SPACING.lg,
              gap: SPACING.sm,
            }}
          >
            <Text
              style={{ color: colors.warning, fontSize: TYPOGRAPHY.size.md, fontWeight: '600' }}
            >
              {t('v2.nc.rules.editor.dropTitle')}
            </Text>
            <Text style={{ color: colors.foregroundSubtle, fontSize: TYPOGRAPHY.size.sm }}>
              {t('v2.nc.rules.editor.dropHint')}
            </Text>
            {dropped.map((entry) => (
              <View key={entry.conditionId} style={{ gap: SPACING.xs }}>
                <Text
                  style={{
                    color: colors.foreground,
                    fontSize: TYPOGRAPHY.size.sm,
                    fontWeight: '500',
                  }}
                >
                  {t(`v2.nc.rules.editor.condition.${entry.conditionId}`, {
                    defaultValue: entry.conditionId,
                  })}
                </Text>
                <Text style={{ color: colors.foregroundSubtle, fontSize: TYPOGRAPHY.size.sm }}>
                  {t(dropReasonKey(kind, entry.conditionId), { defaultValue: entry.reason })}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
        <View
          style={{
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: colors.border,
            overflow: 'hidden',
          }}
        >
          {sections.map((section, index) => {
            const line = sectionSummary(section.key, form, summaryContext)
            return (
              <React.Fragment key={section.key}>
                <Pressable
                  accessibilityRole="button"
                  disabled={readOnly}
                  onPress={() => setPage(section.key)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: SPACING.md,
                    padding: SPACING.lg,
                    borderTopWidth: index === 0 ? 0 : 1,
                    borderTopColor: colors.border,
                  }}
                >
                  <View style={{ flex: 1, gap: SPACING.xs }}>
                    <Text
                      style={{
                        color: colors.foreground,
                        fontSize: TYPOGRAPHY.size.lg,
                        fontWeight: '600',
                      }}
                    >
                      {t(section.titleKey)}
                    </Text>
                    <Text
                      style={{ color: colors.foregroundSubtle, fontSize: TYPOGRAPHY.size.sm }}
                      numberOfLines={2}
                    >
                      {t(line.key, line.params)}
                    </Text>
                  </View>
                  {readOnly ? null : <ChevronRight size={18} color={colors.foregroundSubtle} />}
                </Pressable>
                {section.key === 'devices' ? (
                  <RuleDevicesList scope={form.deviceScope} divided />
                ) : null}
              </React.Fragment>
            )
          })}
        </View>
      </View>
    )
  }

  return (
    <PushedFrame
      title={heading}
      testID="nc-rule-editor"
      onClose={() => void leave()}
      onBack={page === 'home' ? undefined : back}
      {...(footer === undefined || (readOnly && page !== 'home') ? {} : { footer })}
    >
      {content}
    </PushedFrame>
  )
}
