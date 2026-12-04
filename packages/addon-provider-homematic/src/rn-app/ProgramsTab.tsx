/**
 * ProgramsTab — the CCU's programs: run now, enable / disable, delete (every one confirmed).
 * Editing the key-event program keys is the admin page's form (not in the app yet).
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useKitLanguage } from '@dominevo/viewer-kit'
import { OkResultSchema, type CcuProgram, type CcuProgramsResult } from '../ccu/ccu-schemas.js'
import { relativeRun } from '../ui/relative-run.js'
import { sortPrograms, whenText } from './ccu-model.js'
import { useCcuWrite } from './ccu-api.js'
import { ProgramSheet, type ProgramDraft } from './ProgramSheet.js'
import {
  ActionButton,
  Block,
  BlockSkeleton,
  CardRow,
  Muted,
  Pill,
  Primary,
  ReadWarning,
  SearchField,
} from './CcuUi.js'
import { SPACING } from './ccu-tokens.js'
import type { CcuTrpc } from '../ui/ccu-client.js'
import { useCcuT } from './use-ccu-t.js'

export interface ProgramsTabProps {
  readonly trpc: CcuTrpc
  readonly integrationId: string
  readonly data: CcuProgramsResult | undefined
  readonly error: string | null
  readonly reload: () => void
}

export function ProgramsTab({
  trpc,
  integrationId,
  data,
  error,
  reload,
}: ProgramsTabProps): React.JSX.Element {
  const t = useCcuT()
  const language = useKitLanguage().resolved
  const write = useCcuWrite(trpc)
  const [search, setSearch] = useState('')
  const [form, setForm] = useState<{ readonly program: CcuProgram | null } | null>(null)
  const now = Date.now()
  const rows = useMemo(() => {
    const words = search
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w !== '')
    return sortPrograms(data?.programs ?? []).filter((program) =>
      words.every((word) => program.name.toLowerCase().includes(word)),
    )
  }, [data, search])

  const act = async (
    program: CcuProgram,
    action: 'runCcuProgram' | 'setCcuProgramActive' | 'deleteCcuProgram',
    key: 'run' | 'enable' | 'disable' | 'delete',
    extra: Readonly<Record<string, unknown>>,
  ): Promise<void> => {
    const done = await write({
      action,
      input: { integrationId, programId: program.id, ...extra },
      schema: OkResultSchema,
      title: t(`programs.${key}Title`),
      message: t(`programs.${key}Message`, { name: program.name }),
      confirmLabel: t(`programs.${key}Confirm`),
      destructive: key === 'delete' || key === 'disable',
    })
    if (done !== null) reload()
  }

  const save = async (program: CcuProgram | null, draft: ProgramDraft): Promise<void> => {
    const name =
      program?.name ??
      data?.keys.find((key) => key.deviceAddress === draft.deviceAddress)?.deviceName ??
      draft.deviceAddress
    const done = await write({
      action: 'ensureCcuKeyEventProgram',
      input: { integrationId, ...draft },
      schema: OkResultSchema,
      title: t(program === null ? 'programs.createTitle' : 'programs.updateTitle'),
      message: t(program === null ? 'programs.createMessage' : 'programs.updateMessage', { name }),
      confirmLabel: t(program === null ? 'programs.createConfirm' : 'programs.updateConfirm'),
    })
    if (done !== null) {
      setForm(null)
      reload()
    }
  }

  if (error !== null) {
    return <ReadWarning title={t('programs.loadFailed')} message={error} onRetry={reload} />
  }
  if (data === undefined) return <BlockSkeleton />
  return (
    <View style={styles.stack}>
      <Muted text={t('programs.hint')} />
      <SearchField
        value={search}
        onChangeText={setSearch}
        placeholder={t('programs.searchPlaceholder')}
      />
      <Block
        title={t('programs.title')}
        action={
          data.keys.length === 0 ? undefined : (
            <ActionButton
              label={t('programs.newProgram')}
              icon="plus"
              onPress={() => setForm({ program: null })}
            />
          )
        }
      >
        {rows.length === 0 ? (
          <CardRow first>
            <Muted text={data.programs.length === 0 ? t('programs.none') : t('programs.noMatch')} />
          </CardRow>
        ) : (
          rows.map((program, index) => {
            const last = relativeRun(program.lastRunMs, now, {
              justNow: t('programs.justNow'),
              minutesAgo: (count) => t('programs.minutesAgo', { count }),
              hoursAgo: (count) => t('programs.hoursAgo', { count }),
              daysAgo: (count) => t('programs.daysAgo', { count }),
            })
            return (
              <CardRow key={program.id} first={index === 0}>
                <Primary text={program.name} />
                <View style={styles.pills}>
                  <Pill
                    label={t(program.active ? 'programs.active' : 'programs.inactive')}
                    tone={program.active ? 'success' : 'neutral'}
                  />
                  <Pill
                    label={t(program.createdByDominevo ? 'programs.dominevo' : 'programs.other')}
                    tone="info"
                  />
                </View>
                {last === null ? null : (
                  <Muted
                    text={`${t('programs.colLastRun')}: ${last}${
                      program.lastRunMs === null
                        ? ''
                        : ` · ${whenText(program.lastRunMs, language)}`
                    }`}
                  />
                )}
                <View style={styles.pills}>
                  <ActionButton
                    label={t('programs.run')}
                    onPress={() => void act(program, 'runCcuProgram', 'run', {})}
                  />
                  <ActionButton
                    label={t(program.active ? 'programs.disable' : 'programs.enable')}
                    tone="neutral"
                    onPress={() =>
                      void act(
                        program,
                        'setCcuProgramActive',
                        program.active ? 'disable' : 'enable',
                        {
                          active: !program.active,
                        },
                      )
                    }
                  />
                  {program.createdByDominevo ? (
                    <ActionButton
                      label={t('programs.edit')}
                      tone="neutral"
                      onPress={() => setForm({ program })}
                    />
                  ) : null}
                  {program.internal ? null : (
                    <ActionButton
                      label={t('programs.delete')}
                      tone="danger"
                      onPress={() => void act(program, 'deleteCcuProgram', 'delete', {})}
                    />
                  )}
                </View>
              </CardRow>
            )
          })
        )}
      </Block>
      {form === null ? null : (
        <ProgramSheet
          program={form.program}
          keys={data.keys}
          onClose={() => setForm(null)}
          onSave={(draft) => save(form.program, draft)}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING['2xl'] },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
})
