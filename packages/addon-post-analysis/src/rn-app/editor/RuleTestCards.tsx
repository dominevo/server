/**
 * RuleTestCards — the two admin tests of a rule, at the foot of the Conditions tab.
 *
 *  - DRY RUN evaluates the CURRENT draft (through the very conversion a save sends) against the last hour
 *    of persisted records, and sends nothing. A result describes the form it ran on: an edit clears it.
 *    Never drawn for a system rule — there are no detection records behind "a node went offline".
 *  - TEST NOW fires the SAVED rule for real, to every target it addresses, marked [TEST] — so it asks first.
 *    The hub plans the event from the stored conditions, so an unsaved rule has nothing to test.
 *
 * Both are admin-only on the hub; they are drawn only on a CONFIRMED admin verdict.
 */
import { useConfirm, useKitLanguage, useKitTheme } from '@dominevo/viewer-kit'
import { useMemo } from 'react'
import { Text, View } from 'react-native'
import { RADIUS, SPACING } from '../nc-tokens.js'
import { ActionButton } from '../NcUi.js'
import { useNcT } from '../use-nc-t.js'
import { ncErrorText } from '../form/nc-errors.js'
import type { NcConditionDescriptor, NcDryRunRecord, NcViewerRule } from '../form/nc-wire.js'
import { isRuleFormValid, type NcRuleFormState } from '../form/rule-editor.js'
import { ruleDryRunInput } from '../form/rule-draft-source.js'
import {
  dryRunRecordLine,
  dryRunSummaryLine,
  ruleTestNowLines,
  runStillCurrent,
  type RuleTestLine,
} from '../form/rule-test-result.js'
import { targetsReadState } from '../form/save-gate.js'
import { targetSaveContext } from '../form/target-ownership.js'
import { useNcTargets } from './editor-data.js'
import { RuleErrorBanner } from './RuleFormFields.js'
import { useDryRunRule, useTestRuleNow } from './rule-test-api.js'

/** How many evaluated records are drawn. */
const DRY_RUN_ROWS_MAX = 50

interface TestCardProps {
  readonly title: string
  readonly hint: string
  readonly buttonLabel: string
  readonly disabled: boolean
  readonly onPress: () => void
  readonly children?: React.ReactNode
}

/** The frame both tests sit in: a title, a hint, one button, and whatever the test answered. */
function TestCard({ title, hint, buttonLabel, disabled, onPress, children }: TestCardProps) {
  const { colors } = useKitTheme()
  return (
    <View
      style={{
        borderRadius: RADIUS.lg,
        borderWidth: 1,
        borderColor: colors.border,
        paddingHorizontal: SPACING.lg,
        paddingVertical: SPACING.md,
        gap: SPACING.sm,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACING.md }}>
        <Text style={{ flex: 1, color: colors.foreground, fontSize: 15, fontWeight: '600' }}>
          {title}
        </Text>
        <ActionButton label={buttonLabel} disabled={disabled} onPress={onPress} />
      </View>
      <Text style={{ color: colors.foregroundSubtle, fontSize: 12, lineHeight: 17 }}>{hint}</Text>
      {children}
    </View>
  )
}

function TestLines({ lines }: { readonly lines: readonly RuleTestLine[] }) {
  const t = useNcT()
  const { colors } = useKitTheme()
  return (
    <View style={{ gap: SPACING.xs }}>
      {lines.map((line, index) => (
        <Text
          key={`${line.key}:${String(index)}`}
          style={{
            color: index === 0 ? colors.foreground : colors.foregroundSubtle,
            fontSize: index === 0 ? 13 : 12,
            lineHeight: index === 0 ? 18 : 16,
          }}
        >
          {t(line.key, line.params)}
        </Text>
      ))}
    </View>
  )
}

function DryRunRow({ record }: { readonly record: NcDryRunRecord }) {
  const t = useNcT()
  const { colors } = useKitTheme()
  const { resolved } = useKitLanguage()
  const line = dryRunRecordLine(record)
  const subject = record.label ?? record.className ?? record.recordKind
  return (
    <View style={{ gap: SPACING.xs }}>
      <Text
        style={{
          color: record.wouldFire ? colors.success : colors.foreground,
          fontSize: 12,
          fontWeight: '600',
        }}
      >
        {t(line.key, line.params)}
      </Text>
      <Text style={{ color: colors.foregroundSubtle, fontSize: 11 }}>
        {`${new Date(record.timestamp).toLocaleString(resolved)} · #${String(record.deviceId)} · ${subject}`}
      </Text>
    </View>
  )
}

export interface RuleDryRunCardProps {
  readonly form: NcRuleFormState
  readonly rule: NcViewerRule | null
  readonly catalog: readonly NcConditionDescriptor[]
}

export function RuleDryRunCard({ form, rule, catalog }: RuleDryRunCardProps) {
  const t = useNcT()
  const { colors } = useKitTheme()
  const targetsQuery = useNcTargets()
  const dryRun = useDryRunRule<NcRuleFormState>()
  const ownTargetIds = useMemo(
    () => (targetsQuery.data ?? []).map((tgt) => tgt.id),
    [targetsQuery.data],
  )
  const valid = isRuleFormValid(form, {
    isAdmin: true,
    targets: targetSaveContext(
      'admin',
      targetsQuery.data?.map((tgt) => tgt.id),
      rule?.targets ?? [],
    ),
  })
  // The targets list decides which ids travel; running before it answered would test a rule with no targets.
  const targetsState = targetsReadState(targetsQuery)
  const results = runStillCurrent(dryRun.run, form)

  const run = (): void => {
    void dryRun.start({
      form,
      rule: ruleDryRunInput(form, rule, { ownTargetIds, catalog, isAdmin: true }),
    })
  }
  const summary = results !== undefined ? dryRunSummaryLine(results, form.delivery) : undefined

  return (
    <TestCard
      title={t('v2.nc.rules.test.title')}
      hint={valid ? t('v2.nc.rules.test.dryRun.hint') : t('v2.nc.rules.test.dryRun.incomplete')}
      buttonLabel={t('v2.nc.rules.test.dryRun.button')}
      disabled={!valid || targetsState !== 'answered' || dryRun.pending}
      onPress={run}
    >
      {targetsState === 'failed' ? (
        <RuleErrorBanner message={t('v2.nc.rules.test.dryRun.targetsFailed')} />
      ) : null}
      {dryRun.error !== null ? (
        <RuleErrorBanner
          message={t('v2.nc.rules.test.unavailable', {
            message: ncErrorText(dryRun.error, t) ?? '',
          })}
        />
      ) : null}
      {results !== undefined && summary !== undefined ? (
        <View style={{ gap: SPACING.sm }}>
          <Text style={{ color: colors.foreground, fontSize: 13, lineHeight: 18 }}>
            {t(summary.key, summary.params)}
          </Text>
          {form.delivery === 'device-event'
            ? null
            : results
                .slice(0, DRY_RUN_ROWS_MAX)
                .map((record) => <DryRunRow key={record.recordId} record={record} />)}
          {form.delivery !== 'device-event' && results.length > DRY_RUN_ROWS_MAX ? (
            <Text style={{ color: colors.foregroundSubtle, fontSize: 12 }}>
              {t('v2.nc.rules.test.dryRun.more', {
                shown: DRY_RUN_ROWS_MAX,
                total: results.length,
              })}
            </Text>
          ) : null}
        </View>
      ) : null}
    </TestCard>
  )
}

export function RuleTestNowCard({ rule }: { readonly rule: NcViewerRule }) {
  const t = useNcT()
  const confirm = useConfirm()
  const testRule = useTestRuleNow()

  const run = async (): Promise<void> => {
    const ok = await confirm({
      title: t('v2.nc.rules.test.now.confirmTitle'),
      message: t('v2.nc.rules.test.now.confirmBody', { name: rule.name }),
      confirmLabel: t('v2.nc.rules.test.now.confirm'),
    })
    if (!ok) return
    await testRule.start(rule.id)
  }
  const answered = runStillCurrent(testRule.run, rule.id)

  return (
    <TestCard
      title={t('v2.nc.rules.test.now.title')}
      hint={t('v2.nc.rules.test.now.hint')}
      buttonLabel={t('v2.nc.rules.test.now.button')}
      disabled={testRule.pending}
      onPress={() => void run()}
    >
      {testRule.error !== null ? (
        <RuleErrorBanner
          message={t('v2.nc.rules.test.unavailable', {
            message: ncErrorText(testRule.error, t) ?? '',
          })}
        />
      ) : null}
      {answered !== undefined ? <TestLines lines={ruleTestNowLines(answered)} /> : null}
    </TestCard>
  )
}
