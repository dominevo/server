/**
 * RuleConditionsSection — the conditions beyond cameras and classes: zones, people, plates, the classes to
 * leave out and the quality bars. Every list is "only these" and "except these" over the same chips; an item
 * is on one side or the other. Zones are those of the chosen cameras, people those of the face gallery.
 * A draft edit only; the model is `nc-rule-conditions`.
 */
import React from 'react'
import { StyleSheet, TextInput, View } from 'react-native'
import { SelectRow, ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
import { useNcIdentities, useNcZones } from './nc-api.js'
import {
  DWELL_CHOICES,
  PLATE_DISTANCES,
  QUALITY_CHOICES,
  toggleScoped,
  type ConditionsAxis,
  type ConditionsDraft,
  type ConditionsSide,
  type NcChoice,
} from './nc-rule-conditions.js'
import { Block, CardRow, Chip, Muted } from './NcUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const ANY = 0

function ChoiceRows({
  title,
  choices,
  axis,
  draft,
  onChange,
  includeOffered,
}: {
  readonly title: string
  readonly choices: readonly NcChoice[]
  readonly axis: ConditionsAxis
  readonly draft: ConditionsDraft
  readonly onChange: (next: ConditionsDraft) => void
  readonly includeOffered: boolean
}): React.JSX.Element | null {
  const t = useNcT()
  if (choices.length === 0) return null
  const lists = {
    zones: [draft.zones, draft.zonesExclude],
    identities: [draft.identities, draft.identitiesExclude],
    classes: [[], draft.classesExclude],
  } as const
  const [included, excluded] = lists[axis]
  const row = (side: ConditionsSide, held: readonly string[], first: boolean) => (
    <CardRow first={first}>
      <View style={styles.chips}>
        {choices.map((c) => (
          <Chip
            key={`${side}:${c.id}`}
            label={c.name}
            selected={held.includes(c.id)}
            onPress={() => onChange(toggleScoped(draft, axis, side, c.id))}
          />
        ))}
      </View>
    </CardRow>
  )
  return (
    <Block title={title}>
      {includeOffered ? (
        <>
          <CardRow first>
            <Muted text={t('app.rules.cond.only')} />
          </CardRow>
          {row('include', included, false)}
        </>
      ) : null}
      <CardRow first={!includeOffered}>
        <Muted text={t('app.rules.cond.except')} />
      </CardRow>
      {row('exclude', excluded, false)}
    </Block>
  )
}

function barOptions(
  t: ReturnType<typeof useNcT>,
  held: number | undefined,
): readonly { readonly value: number; readonly label: string }[] {
  const values =
    held !== undefined && !QUALITY_CHOICES.includes(held)
      ? [...QUALITY_CHOICES, held]
      : QUALITY_CHOICES
  return [
    { value: ANY, label: t('app.rules.cond.any') },
    ...[...values]
      .sort((a, b) => a - b)
      .map((v) => ({ value: v, label: `${Math.round(v * 100)}%` })),
  ]
}

export function RuleConditionsSection({
  draft,
  devices,
  classes,
  onChange,
}: {
  readonly draft: ConditionsDraft
  /** The chosen cameras: the zones offered are theirs. */
  readonly devices: readonly number[]
  readonly classes: readonly NcChoice[]
  readonly onChange: (next: ConditionsDraft) => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const zones = useNcZones(devices)
  const people = useNcIdentities()
  const dwells =
    draft.minDwellSeconds !== undefined && !DWELL_CHOICES.includes(draft.minDwellSeconds)
      ? [...DWELL_CHOICES, draft.minDwellSeconds].sort((a, b) => a - b)
      : DWELL_CHOICES
  return (
    <>
      {devices.length === 0 ? (
        <Block title={t('app.rules.cond.zones')}>
          <CardRow first>
            <Muted text={t('app.rules.cond.zonesNeedCamera')} />
          </CardRow>
        </Block>
      ) : (
        <ChoiceRows
          title={t('app.rules.cond.zones')}
          choices={zones.data ?? []}
          axis="zones"
          draft={draft}
          onChange={onChange}
          includeOffered
        />
      )}
      <ChoiceRows
        title={t('app.rules.cond.people')}
        choices={people.data ?? []}
        axis="identities"
        draft={draft}
        onChange={onChange}
        includeOffered
      />
      <ChoiceRows
        title={t('app.rules.cond.classesExcept')}
        choices={classes}
        axis="classes"
        draft={draft}
        onChange={onChange}
        includeOffered={false}
      />

      <Block title={t('app.rules.cond.plates')}>
        <ToggleRow
          label={t('app.rules.cond.platesOn')}
          value={draft.platesOn}
          onValueChange={(platesOn) => onChange({ ...draft, platesOn })}
          last
        />
        {draft.platesOn ? (
          <>
            <CardRow>
              <TextInput
                style={[
                  styles.input,
                  {
                    color: colors.foreground,
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                  },
                ]}
                value={draft.plateValues}
                onChangeText={(plateValues) => onChange({ ...draft, plateValues })}
                accessibilityLabel={t('app.rules.cond.plateValues')}
                placeholder={t('app.rules.cond.plateValues')}
                placeholderTextColor={colors.foregroundSubtle}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </CardRow>
            <CardRow>
              <Muted text={t('app.rules.cond.platesHint')} />
            </CardRow>
            <SelectRow<number>
              label={t('app.rules.cond.plateDistance')}
              value={draft.plateDistance}
              onChange={(plateDistance) => onChange({ ...draft, plateDistance })}
              options={PLATE_DISTANCES.map((d) => ({ value: d, label: String(d) }))}
              last
            />
          </>
        ) : null}
      </Block>

      <Block title={t('app.rules.cond.quality')}>
        <SelectRow<number>
          label={t('app.rules.cond.minConfidence')}
          value={draft.minConfidence ?? ANY}
          onChange={(v) => onChange({ ...draft, minConfidence: v === ANY ? undefined : v })}
          options={barOptions(t, draft.minConfidence)}
          last
        />
        <SelectRow<number>
          label={t('app.rules.cond.minImportance')}
          value={draft.minImportance ?? ANY}
          onChange={(v) => onChange({ ...draft, minImportance: v === ANY ? undefined : v })}
          options={barOptions(t, draft.minImportance)}
          last
        />
        <SelectRow<number>
          label={t('app.rules.cond.minDwell')}
          value={draft.minDwellSeconds ?? ANY}
          onChange={(v) => onChange({ ...draft, minDwellSeconds: v === ANY ? undefined : v })}
          options={[
            { value: ANY, label: t('app.rules.cond.any') },
            ...dwells.map((s) => ({
              value: s,
              label: t('app.rules.cond.seconds', { seconds: s }),
            })),
          ]}
          last
        />
      </Block>
    </>
  )
}

const styles = StyleSheet.create({
  chips: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    fontSize: TYPOGRAPHY.size.lg,
  },
})
