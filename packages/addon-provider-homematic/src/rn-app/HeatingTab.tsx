/**
 * HeatingTab — the CCU's thermostats and heating groups. A group can be created, have its name and
 * members changed, or be deleted; every write asks first. A CCU that cannot list groups says why.
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { SelectRow } from '@dominevo/viewer-kit'
import {
  HEATING_GROUP_TYPES,
  HeatingGroupSchema,
  HeatingOverviewSchema,
  OkResultSchema,
  type HeatingOverview,
  type HeatingGroup,
} from '../ccu/ccu-schemas.js'
import { candidateRefusal, candidatesForEditor, refusalText } from '../ccu/heating-refusal.js'
import type { CcuTrpc } from '../ui/ccu-client.js'
import { useCcuData } from '../ui/use-ccu-data.js'
import { useCcuWrite } from './ccu-api.js'
import { toggleIn } from './ccu-model.js'
import {
  ActionButton,
  Block,
  BlockSkeleton,
  CardRow,
  Muted,
  Pill,
  Primary,
  ReadWarning,
} from './CcuUi.js'
import { CheckList, TextField } from './FormUi.js'
import { SheetFrame } from './SheetFrame.js'
import { SPACING } from './ccu-tokens.js'
import { useCcuT } from './use-ccu-t.js'

type GroupType = (typeof HEATING_GROUP_TYPES)[number]

interface GroupDraft {
  readonly name: string
  readonly type: GroupType
  readonly members: readonly string[]
}

function temperature(value: number | null): string {
  return value === null ? '—' : `${value} °C`
}

function GroupSheet({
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

export function HeatingTab({
  trpc,
  integrationId,
}: {
  readonly trpc: CcuTrpc
  readonly integrationId: string
}): React.JSX.Element {
  const t = useCcuT()
  const input = useMemo(() => ({ integrationId }), [integrationId])
  const overview = useCcuData(trpc, 'listHeatingGroups', input, HeatingOverviewSchema)
  const write = useCcuWrite(trpc)
  const [form, setForm] = useState<{ readonly group: HeatingGroup | null } | null>(null)

  const save = async (group: HeatingGroup | null, draft: GroupDraft): Promise<void> => {
    const done =
      group === null
        ? await write({
            action: 'createHeatingGroup',
            input: { integrationId, name: draft.name, type: draft.type, members: draft.members },
            schema: HeatingGroupSchema,
            title: t('heating.createTitle'),
            message: t('heating.createMessage', {
              name: draft.name.trim(),
              count: draft.members.length,
            }),
            confirmLabel: t('heating.createConfirm'),
          })
        : await write({
            action: 'updateHeatingGroup',
            input: { integrationId, id: group.id, name: draft.name, members: draft.members },
            schema: HeatingGroupSchema,
            title: t('heating.updateTitle'),
            message: t('heating.updateMessage', { name: group.name, count: draft.members.length }),
            confirmLabel: t('heating.updateConfirm'),
          })
    if (done !== null) {
      setForm(null)
      overview.reload()
    }
  }

  const remove = async (group: HeatingGroup): Promise<void> => {
    const done = await write({
      action: 'deleteHeatingGroup',
      input: { integrationId, id: group.id },
      schema: OkResultSchema,
      title: t('heating.deleteTitle'),
      message: t('heating.deleteMessage', { name: group.name }),
      confirmLabel: t('heating.deleteConfirm'),
      destructive: true,
    })
    if (done !== null) overview.reload()
  }

  if (overview.error !== null) {
    return (
      <ReadWarning
        title={t('heating.loadFailed')}
        message={overview.error}
        onRetry={overview.reload}
      />
    )
  }
  const data = overview.data
  if (data === undefined) return <BlockSkeleton />
  return (
    <View style={styles.stack}>
      <Block
        title={t('heating.groupsTitle')}
        action={
          data.groupsError === null ? (
            <ActionButton
              label={t('heating.newGroup')}
              icon="plus"
              onPress={() => setForm({ group: null })}
            />
          ) : undefined
        }
      >
        {data.groupsError !== null ? (
          <CardRow first>
            <ReadWarning title={t('heating.groupsUnavailable')} message={data.groupsError} />
          </CardRow>
        ) : data.groups.length === 0 ? (
          <CardRow first>
            <Muted text={t('heating.noGroups')} />
          </CardRow>
        ) : (
          data.groups.map((group, index) => (
            <CardRow key={group.id} first={index === 0}>
              <Primary text={group.name} />
              <Muted text={group.typeLabel ?? group.type} />
              <Muted text={group.members.map((m) => m.deviceName ?? m.address).join(', ')} />
              <View style={styles.row}>
                <ActionButton
                  label={t('heating.edit')}
                  tone="neutral"
                  onPress={() => setForm({ group })}
                />
                <ActionButton
                  label={t('heating.delete')}
                  tone="danger"
                  onPress={() => void remove(group)}
                />
              </View>
            </CardRow>
          ))
        )}
      </Block>
      <Block title={t('heating.thermostatsTitle')}>
        {data.thermostats.length === 0 ? (
          <CardRow first>
            <Muted text={t('heating.noThermostats')} />
          </CardRow>
        ) : (
          data.thermostats.map((thermostat, index) => (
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
      {form === null ? null : (
        <GroupSheet
          group={form.group}
          overview={data}
          onClose={() => setForm(null)}
          onSave={(draft) => save(form.group, draft)}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING['2xl'] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
})
