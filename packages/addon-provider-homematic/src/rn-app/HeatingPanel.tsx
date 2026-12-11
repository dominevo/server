/**
 * HeatingPanel — the heating a screen shows: the heating groups (edit, delete) and the thermostats, in the
 * same blocks wherever it is drawn (inside a room, or for the heating no room holds). The group form is a
 * sheet; its write asks first (`useHeatingActions`).
 */
import React, { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { SelectRow } from '@dominevo/viewer-kit'
import {
  HEATING_GROUP_TYPES,
  type HeatingGroup,
  type HeatingOverview,
  type Thermostat,
} from '../ccu/ccu-schemas.js'
import { candidateRefusal, candidatesForEditor, refusalText } from '../ccu/heating-refusal.js'
import { toggleIn } from './ccu-model.js'
import { ActionButton, Block, CardRow, Muted, Pill, Primary, ReadWarning } from './CcuUi.js'
import { CheckList, TextField } from './FormUi.js'
import type { GroupDraft, GroupType } from './heating-actions.js'
import { SheetFrame } from './SheetFrame.js'
import { SPACING } from './ccu-tokens.js'
import { useCcuT } from './use-ccu-t.js'

function temperature(value: number | null): string {
  return value === null ? '—' : `${value} °C`
}

export function GroupSheet({
  group,
  overview,
  onClose,
  onSave,
}: {
  readonly group: HeatingGroup | null
  readonly overview: HeatingOverview
  readonly onClose: () => void
  readonly onSave: (draft: GroupDraft) => Promise<void>
}): React.JSX.Element {
  const t = useCcuT()
  const [name, setName] = useState(group?.name ?? '')
  const [type, setType] = useState<GroupType>(HEATING_GROUP_TYPES[0])
  const [members, setMembers] = useState<readonly string[]>(
    () => group?.members.map((member) => member.address) ?? [],
  )
  const [saving, setSaving] = useState(false)
  const candidates = candidatesForEditor(overview, group, type)
  const canSave = name.trim() !== '' && members.length > 0 && !saving
  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await onSave({ name, type, members })
    } finally {
      setSaving(false)
    }
  }
  return (
    <SheetFrame
      title={group === null ? t('heating.newGroup') : t('heating.editGroup', { name: group.name })}
      onClose={onClose}
      testID="ccu-group-sheet"
    >
      <Block title={t('heating.fieldName')}>
        <CardRow first>
          <TextField value={name} onChangeText={setName} label={t('heating.fieldName')} />
          {group === null ? (
            <SelectRow
              label={t('heating.fieldType')}
              value={type}
              onChange={(value) => {
                setType(value)
                setMembers([])
              }}
              options={HEATING_GROUP_TYPES.map((value) => ({
                value,
                label: t(
                  value === 'hmip.heating.group' ? 'heating.typeHmip' : 'heating.typeHomematic',
                ),
              }))}
              last
            />
          ) : null}
        </CardRow>
      </Block>
      <Block title={t('heating.fieldMembers')}>
        <CardRow first>
          <Muted text={t('heating.fieldMembersHint')} />
        </CardRow>
        {candidates.length === 0 ? (
          <CardRow>
            <Muted text={t('heating.noCandidates')} />
          </CardRow>
        ) : (
          <CheckList
            items={candidates.map((c) => {
              const refusal = candidateRefusal(candidates, members, c)
              const text = refusal === null ? null : refusalText(refusal)
              return {
                id: c.address,
                label: c.deviceName ?? c.address,
                detail: text === null ? c.address : `${c.address} · ${t(text.key, text.params)}`,
                disabled: refusal !== null,
              }
            })}
            selected={members}
            onToggle={(id) => setMembers((prev) => toggleIn(prev, id))}
          />
        )}
      </Block>
      <ActionButton label={t('heating.save')} disabled={!canSave} onPress={() => void save()} />
    </SheetFrame>
  )
}

export function HeatingPanel({
  groups,
  groupsError,
  thermostats,
  onEdit,
  onDelete,
}: {
  /** Why the CCU could not list its groups; `null` when it could. */
  readonly groupsError: string | null
  readonly groups: readonly HeatingGroup[]
  readonly thermostats: readonly Thermostat[]
  readonly onEdit: (group: HeatingGroup) => void
  readonly onDelete: (group: HeatingGroup) => void
}): React.JSX.Element {
  const t = useCcuT()
  return (
    <View style={styles.stack}>
      <Block title={t('heating.groupsTitle')}>
        {groupsError !== null ? (
          <CardRow first>
            <ReadWarning title={t('heating.groupsUnavailable')} message={groupsError} />
          </CardRow>
        ) : groups.length === 0 ? (
          <CardRow first>
            <Muted text={t('heating.noGroups')} />
          </CardRow>
        ) : (
          groups.map((group, index) => (
            <CardRow key={group.id} first={index === 0}>
              <Primary text={group.name} />
              <Muted text={group.typeLabel ?? group.type} />
              <Muted text={group.members.map((m) => m.deviceName ?? m.address).join(', ')} />
              <View style={styles.row}>
                <ActionButton
                  label={t('heating.edit')}
                  tone="neutral"
                  onPress={() => onEdit(group)}
                />
                <ActionButton
                  label={t('heating.delete')}
                  tone="danger"
                  onPress={() => onDelete(group)}
                />
              </View>
            </CardRow>
          ))
        )}
      </Block>
      <Block title={t('heating.thermostatsTitle')}>
        {thermostats.length === 0 ? (
          <CardRow first>
            <Muted text={t('heating.noThermostats')} />
          </CardRow>
        ) : (
          thermostats.map((thermostat, index) => (
            <CardRow key={thermostat.channel} first={index === 0}>
              <Primary text={thermostat.name ?? thermostat.device} />
              <Muted
                text={`${t('heating.colCurrent')} ${temperature(thermostat.currentTemperature)} · ${t('heating.colTarget')} ${temperature(thermostat.targetTemperature)}`}
              />
              <View style={styles.row}>
                <Pill label={t(`heating.mode_${thermostat.mode}`)} tone="neutral" />
                <Pill
                  label={t(`heating.activity_${thermostat.activity}`)}
                  tone={thermostat.activity === 'heating' ? 'warning' : 'neutral'}
                />
              </View>
            </CardRow>
          ))
        )}
      </Block>
    </View>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING['2xl'] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
})
