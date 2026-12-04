/**
 * RuleEditor — a personal detection rule: name, on/off, which cameras and classes, which of the person's
 * own notifiers. A local draft, one Save, Discard restores the saved rule: nothing is written while
 * typing or tapping a chip. The server stamps the owner and refuses a rule nobody receives.
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet, Text, TextInput, View } from 'react-native'
import { ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
import {
  buildCreateInput,
  buildUpdateInput,
  cameraOptions,
  classOptions,
  draftBlock,
  draftFromRule,
  EMPTY_DRAFT,
  isDraftDirty,
  NcConditionCatalogAnswerSchema,
  NcRuleAnswerSchema,
  toggled,
  type NcCamera,
  type NcTargetInstance,
  type NcViewerRule,
  type RuleDraft,
} from './nc-model.js'
import { useNcAction, useNcSend } from './nc-api.js'
import { ActionButton, Block, CardRow, Chip, Muted } from './NcUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { RuleExtrasSections } from './RuleExtrasSections.js'
import { SheetFrame } from './SheetFrame.js'
import { useNcT } from './use-nc-t.js'

const NO_INPUT = {}

export function RuleEditor({
  rule,
  cameras,
  notifiers,
  onClose,
  onSaved,
}: {
  /** `null` = a new rule. */
  readonly rule: NcViewerRule | null
  readonly cameras: readonly NcCamera[]
  readonly notifiers: readonly NcTargetInstance[]
  readonly onClose: () => void
  readonly onSaved: () => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const send = useNcSend()
  const catalog = useNcAction('nc.getConditionCatalog', NO_INPUT, NcConditionCatalogAnswerSchema)
  const ownIds = useMemo(() => notifiers.map((n) => n.id), [notifiers])
  const saved = useMemo(
    () => (rule === null ? EMPTY_DRAFT : draftFromRule(rule, ownIds)),
    [rule, ownIds],
  )
  const [draft, setDraft] = useState<RuleDraft>(saved)
  const [busy, setBusy] = useState(false)
  const dirty = isDraftDirty(draft, saved)
  const keepsForeign = rule !== null && rule.targets.some((x) => !ownIds.includes(x.targetId))
  const block = draftBlock(draft, keepsForeign)
  const cameraChoices = cameraOptions(cameras)
  const classChoices = classOptions(catalog.data?.taxonomy)

  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      const answer =
        rule === null
          ? await send('nc.createRule', buildCreateInput(draft), NcRuleAnswerSchema)
          : await send('nc.updateRule', buildUpdateInput(rule, draft, ownIds), NcRuleAnswerSchema)
      if (answer !== null) onSaved()
    } finally {
      setBusy(false)
    }
  }

  return (
    <SheetFrame
      title={rule === null ? t('app.rules.newTitle') : t('app.rules.editTitle')}
      testID="nc-rule-editor"
      onClose={onClose}
    >
      <Block title={t('app.rules.name')}>
        <CardRow first>
          <TextInput
            style={[
              styles.input,
              {
                color: colors.foreground,
                backgroundColor: colors.background,
                borderColor: colors.border,
              },
            ]}
            value={draft.name}
            onChangeText={(name) => setDraft({ ...draft, name })}
            accessibilityLabel={t('app.rules.name')}
            placeholder={t('app.rules.namePlaceholder')}
            placeholderTextColor={colors.foregroundSubtle}
            autoCorrect={false}
          />
        </CardRow>
      </Block>

      <ToggleRow
        label={t('app.rules.enabled')}
        value={draft.enabled}
        onValueChange={(enabled) => setDraft({ ...draft, enabled })}
        last
      />

      <Block title={t('app.rules.cameras')}>
        <CardRow first>
          <View style={styles.chips}>
            <Chip
              label={t('app.rules.allCameras')}
              selected={draft.devices.length === 0}
              onPress={() => setDraft({ ...draft, devices: [] })}
            />
            {cameraChoices.map((c) => (
              <Chip
                key={c.value}
                label={c.label}
                selected={draft.devices.includes(c.value)}
                onPress={() => setDraft({ ...draft, devices: toggled(draft.devices, c.value) })}
              />
            ))}
          </View>
        </CardRow>
      </Block>

      {classChoices.length > 0 ? (
        <Block title={t('app.rules.classes')}>
          <CardRow first>
            <View style={styles.chips}>
              <Chip
                label={t('app.rules.allClasses')}
                selected={draft.classes.length === 0}
                onPress={() => setDraft({ ...draft, classes: [] })}
              />
              {classChoices.map((c) => (
                <Chip
                  key={c.value}
                  label={c.label}
                  selected={draft.classes.includes(c.value)}
                  onPress={() => setDraft({ ...draft, classes: toggled(draft.classes, c.value) })}
                />
              ))}
            </View>
          </CardRow>
        </Block>
      ) : null}

      <Block title={t('app.rules.deliverTo')}>
        {notifiers.length === 0 ? (
          <CardRow first>
            <Muted text={t('app.rules.noNotifiers')} />
          </CardRow>
        ) : (
          notifiers.map((n, index) => (
            <CardRow
              key={n.id}
              first={index === 0}
              onPress={() => setDraft({ ...draft, targetIds: toggled(draft.targetIds, n.id) })}
            >
              <Text style={[styles.rowText, { color: colors.foreground }]}>{n.name}</Text>
              <Chip
                label={draft.targetIds.includes(n.id) ? t('app.on') : t('app.off')}
                selected={draft.targetIds.includes(n.id)}
                onPress={() => setDraft({ ...draft, targetIds: toggled(draft.targetIds, n.id) })}
              />
            </CardRow>
          ))
        )}
      </Block>

      <RuleExtrasSections
        extras={draft.extras}
        onChange={(extras) => setDraft({ ...draft, extras })}
      />

      {block === null ? null : <Muted text={t(`app.rules.block.${block}`)} />}

      <View style={styles.actions}>
        <ActionButton
          label={t('app.discard')}
          disabled={!dirty || busy}
          onPress={() => setDraft(saved)}
        />
        <ActionButton
          label={t('app.save')}
          tone="primary"
          disabled={!dirty || block !== null || busy}
          onPress={() => {
            void save()
          }}
        />
      </View>
    </SheetFrame>
  )
}

const styles = StyleSheet.create({
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    fontSize: TYPOGRAPHY.size.lg,
  },
  chips: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  rowText: { flex: 1, fontSize: TYPOGRAPHY.size.md },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: SPACING.md },
})
