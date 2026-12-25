/**
 * GroupForm — what a new group and a manager's form share (planning#1426, #1259, #1600): the name, the look and which
 * of the person's own devices receive. It draws a draft it is given and writes nothing; the page that holds the draft
 * saves it.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { GroupLookBlock, type GroupLookProps } from './GroupLook.js'
import {
  GROUP_NAME_MAX,
  groupNameProblem,
  type GroupDraft,
  type PersonalDeviceRow,
} from './groups-model.js'
import { FilterChip, TextField } from './kit24.js'
import { Block, CardRow, Muted } from './NcUi.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

export function GroupForm({
  tried,
  devices,
  ...look
}: GroupLookProps & {
  /** The person asked to save: what is wrong with the name is said from then on. */
  readonly tried: boolean
  readonly devices: readonly PersonalDeviceRow[]
}): React.JSX.Element {
  const { draft, onChange } = look
  const t = useNcT()
  const { colors } = useKitTheme()
  const problem = tried ? groupNameProblem(draft.name) : null
  return (
    <View style={styles.root} testID="nc-group-form">
      <View style={styles.name}>
        <Text style={[styles.label, { color: colors.foregroundMuted }]}>
          {t('app.groups.name')}
        </Text>
        <TextField
          label={t('app.groups.name')}
          value={draft.name}
          maxLength={GROUP_NAME_MAX}
          onChangeText={(name) => onChange({ ...draft, name })}
          {...(problem === null
            ? {}
            : { error: t(problem === 'empty' ? 'app.groups.nameEmpty' : 'app.groups.nameLong') })}
          testID="nc-group-name"
        />
      </View>
      <GroupLookBlock {...look} />
      <Block title={t('app.groups.who')}>
        <CardRow first>
          <View style={styles.section}>
            <Muted text={t('app.groups.whoHint')} />
            {devices.length === 0 ? (
              <Muted text={t('app.groups.noDevices')} />
            ) : (
              <Receivers draft={draft} devices={devices} onChange={onChange} />
            )}
          </View>
        </CardRow>
      </Block>
    </View>
  )
}

function Receivers({
  draft,
  devices,
  onChange,
}: {
  readonly draft: GroupDraft
  readonly devices: readonly PersonalDeviceRow[]
  readonly onChange: (next: GroupDraft) => void
}): React.JSX.Element {
  return (
    <View style={styles.chips}>
      {devices.map(({ deviceId, name }) => {
        const on = draft.devices.includes(deviceId)
        return (
          <FilterChip
            key={deviceId}
            label={name}
            active={on}
            onPress={() =>
              onChange({
                ...draft,
                devices: on
                  ? draft.devices.filter((d) => d !== deviceId)
                  : [...draft.devices, deviceId],
              })
            }
          />
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { gap: SPACING['2xl'] },
  name: { gap: SPACING.md },
  label: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  section: { gap: SPACING.lg, flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
})
