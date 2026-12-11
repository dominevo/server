/**
 * AutomationsSection — the CCU's programs and its direct links in ONE table, told apart by a Kind filter.
 * A program carries its enable switch and, behind `⋯`, Run now, Edit (a program Dominevo made) and Delete
 * (unless the CCU keeps it); a link opens its press profile (a key to switch link) and can be deleted.
 * The toolbar's `+` asks what to add. Every write asks first.
 */
import React, { useCallback, useMemo, useState } from 'react'
import { View } from 'react-native'
import {
  DataList,
  DataListRow,
  MenuRow,
  useKitLanguage,
  type DataListMenuItem,
  type DataListRowBadge,
} from '@dominevo/viewer-kit'
import { useDataTable } from '@dominevo/ui-library/headless'
import { CcuLinksResultSchema, type CcuLink, type CcuProgram } from '../ccu/ccu-schemas.js'
import { relativeRun } from '../ui/relative-run.js'
import { useCcuData } from '../ui/use-ccu-data.js'
import { endpointLabel } from '../ui/link-labels.js'
import {
  AUTOMATION_FILTER_KIND,
  AUTOMATION_FILTER_STATE,
  AUTOMATION_STATE_ON,
  automationActions,
  automationName,
  buildAutomationRows,
  buildAutomationTable,
  canCreateProgram,
  type AutomationKind,
  type AutomationRow,
  type AutomationTableLabels,
} from './ccu-automations.js'
import { whenText } from './ccu-model.js'
import { useAutomationActions } from './automation-actions.js'
import { Muted, ReadWarning } from './CcuUi.js'
import { SectionRoot, screenStyles } from './CcuScreens.js'
import type { CcuSession } from './CcuSession.js'
import { withCcuName } from './CcuSession.js'
import { LinkSheet } from './LinkSheet.js'
import { ProgramSheet } from './ProgramSheet.js'
import { SheetFrame } from './SheetFrame.js'
import { useCcuT } from './use-ccu-t.js'

type Form =
  | { readonly kind: 'pick' }
  | { readonly kind: 'program'; readonly program: CcuProgram | null }
  | { readonly kind: 'link'; readonly link: CcuLink | null }

export function AutomationsSection({
  session,
}: {
  readonly session: CcuSession
}): React.JSX.Element {
  const t = useCcuT()
  const language = useKitLanguage().resolved
  const { trpc, integrationId, programs } = session
  const input = useMemo(() => ({ integrationId }), [integrationId])
  const links = useCcuData(trpc, 'listCcuLinks', input, CcuLinksResultSchema)
  const [form, setForm] = useState<Form | null>(null)

  const programData = programs.data
  const linkData = links.data
  const labelOf = useCallback(
    (address: string): string => {
      const all = [...(linkData?.senders ?? []), ...(linkData?.receivers ?? [])]
      const found = all.find((endpoint) => endpoint.address === address)
      return found === undefined ? address : endpointLabel(found)
    },
    [linkData],
  )
  const actions = useAutomationActions(
    trpc,
    integrationId,
    programData?.keys ?? [],
    programs.reload,
    links.reload,
    labelOf,
  )

  const rows = useMemo(
    () => buildAutomationRows(programData?.programs ?? [], linkData?.links ?? []),
    [programData, linkData],
  )
  const reloadPrograms = programs.reload
  const reloadLinks = links.reload
  const reload = useCallback((): void => {
    reloadPrograms()
    reloadLinks()
  }, [reloadPrograms, reloadLinks])

  const loading =
    (programData === undefined && programs.error === null) ||
    (linkData === undefined && links.error === null)
  const error = programs.error ?? links.error
  const canAdd = programData !== undefined && linkData !== undefined

  return (
    <View style={screenStyles.fill}>
      <SectionRoot
        title={t('app.sections.automations')}
        {...(loading
          ? {}
          : {
              subtitle: withCcuName(session, t('app.automations.subtitle', { count: rows.length })),
            })}
        actions={
          canAdd
            ? [
                {
                  id: 'new',
                  icon: 'plus',
                  label: t('app.automations.new'),
                  onPress: () => setForm({ kind: 'pick' }),
                },
              ]
            : []
        }
        reload={reload}
        scroll={false}
      >
        {linkData !== undefined && linkData.failures.length > 0 ? (
          <ReadWarning
            title={t('links.partial', { count: linkData.failures.length })}
            message={linkData.failures
              .map((f) => `${f.deviceName ?? f.address}: ${f.error}`)
              .join('\n')}
          />
        ) : null}
        {links.error !== null && programs.error === null ? (
          <Muted text={t('links.loadFailed')} />
        ) : null}
        <AutomationsTable
          rows={rows}
          state={error !== null && rows.length === 0 ? 'error' : loading ? 'loading' : 'ready'}
          error={error}
          onRetry={reload}
          language={language}
          actions={actions}
          onEditProgram={(program) => setForm({ kind: 'program', program })}
          onEditLink={(link) => setForm({ kind: 'link', link })}
          onCreate={() => setForm({ kind: 'pick' })}
        />
      </SectionRoot>
      {form?.kind === 'pick' ? (
        <SheetFrame
          title={t('app.automations.newTitle')}
          onClose={() => setForm(null)}
          testID="ccu-automation-pick-sheet"
        >
          {canCreateProgram(programData?.keys ?? []) ? (
            <MenuRow
              label={t('programs.newProgram')}
              icon="workflow"
              onPress={() => setForm({ kind: 'program', program: null })}
            />
          ) : null}
          <MenuRow
            label={t('links.newLink')}
            icon="git-branch"
            onPress={() => setForm({ kind: 'link', link: null })}
          />
        </SheetFrame>
      ) : null}
      {form?.kind === 'program' && programData !== undefined ? (
        <ProgramSheet
          program={form.program}
          keys={programData.keys}
          onClose={() => setForm(null)}
          onSave={async (draft) => {
            if (await actions.saveProgram(form.program, draft)) setForm(null)
          }}
        />
      ) : null}
      {form?.kind === 'link' && linkData !== undefined ? (
        <LinkSheet
          link={form.link}
          senders={linkData.senders}
          receivers={linkData.receivers}
          onClose={() => setForm(null)}
          onSave={async (draft) => {
            if (await actions.saveLink(form.link, draft)) setForm(null)
          }}
        />
      ) : null}
    </View>
  )
}

function AutomationsTable({
  rows,
  state,
  error,
  onRetry,
  language,
  actions,
  onEditProgram,
  onEditLink,
  onCreate,
}: {
  readonly rows: readonly AutomationRow[]
  readonly state: 'loading' | 'error' | 'ready'
  readonly error: string | null
  readonly onRetry: () => void
  readonly language: string
  readonly actions: ReturnType<typeof useAutomationActions>
  readonly onEditProgram: (program: CcuProgram) => void
  readonly onEditLink: (link: CcuLink) => void
  readonly onCreate: () => void
}): React.JSX.Element {
  const t = useCcuT()
  const labels = useMemo<AutomationTableLabels>(
    () => {
      const now = Date.now()
      return {
        name: t('app.automations.col.name'),
        kind: t('app.automations.col.kind'),
        state: t('app.automations.col.state'),
        detail: t('app.automations.col.detail'),
        kindName: (kind: AutomationKind) => t(`app.automations.kind.${kind}`),
        detailText: (row) => {
          if (row.kind === 'link') {
            const { profile } = row.link
            if (profile === null) return row.link.name === '' ? null : row.link.name
            return profile.kind === 'custom'
              ? t('links.profileCustom')
              : t('links.profileSwitch', {
                  short: t(`links.action_${profile.short}`),
                  long: t(`links.action_${profile.long}`),
                })
          }
          const last = relativeRun(row.program.lastRunMs, now, {
            justNow: t('programs.justNow'),
            minutesAgo: (count) => t('programs.minutesAgo', { count }),
            hoursAgo: (count) => t('programs.hoursAgo', { count }),
            daysAgo: (count) => t('programs.daysAgo', { count }),
          })
          return last === null
            ? null
            : `${t('programs.colLastRun')}: ${last} · ${whenText(row.program.lastRunMs, language)}`
        },
      }
    },
    // The relative wording is as of the moment the rows changed: a reload rebuilds it.
    [t, language, rows],
  )
  const definition = useMemo(() => buildAutomationTable(labels), [labels])
  const table = useDataTable(definition, rows)
  const sortColumns = useMemo(
    () =>
      definition.columns
        .filter((c) => c.sortable === true)
        .map((c) => ({ id: c.id, label: c.label })),
    [definition],
  )
  const optionLabel = (filterId: string, value: string): string | undefined => {
    if (filterId === AUTOMATION_FILTER_KIND) return t(`app.automations.kind.${value}`)
    if (filterId === AUTOMATION_FILTER_STATE) {
      return t(value === AUTOMATION_STATE_ON ? 'programs.active' : 'programs.inactive')
    }
    return undefined
  }

  const menuOf = (row: AutomationRow): readonly DataListMenuItem[] =>
    automationActions(row).flatMap((id): readonly DataListMenuItem[] => {
      if (row.kind === 'program') {
        const { program } = row
        if (id === 'run') {
          return [
            {
              id,
              label: t('app.automations.menu.run'),
              icon: 'play',
              onPress: () => void actions.runProgram(program),
            },
          ]
        }
        if (id === 'edit') {
          return [
            {
              id,
              label: t('programs.edit'),
              icon: 'pencil',
              onPress: () => onEditProgram(program),
            },
          ]
        }
        if (id === 'delete') {
          return [
            {
              id,
              label: t('programs.delete'),
              icon: 'trash',
              destructive: true,
              onPress: () => void actions.deleteProgram(program),
            },
          ]
        }
        return []
      }
      const { link } = row
      if (id === 'edit') {
        return [
          { id, label: t('links.editProfile'), icon: 'pencil', onPress: () => onEditLink(link) },
        ]
      }
      if (id === 'delete') {
        return [
          {
            id,
            label: t('links.delete'),
            icon: 'trash',
            destructive: true,
            onPress: () => void actions.deleteLink(link),
          },
        ]
      }
      return []
    })

  const badgesOf = (row: AutomationRow): readonly DataListRowBadge[] => [
    {
      label: t(`app.automations.kind.${row.kind}`),
      icon: row.kind === 'program' ? 'workflow' : 'git-branch',
    },
    ...(row.kind === 'program' && row.program.createdByDominevo
      ? [{ label: t('programs.dominevo'), tone: 'info' as const }]
      : []),
  ]

  const openRow = (row: AutomationRow): void => {
    if (!automationActions(row).includes('edit')) return
    if (row.kind === 'program') onEditProgram(row.program)
    else onEditLink(row.link)
  }

  return (
    <DataList
      table={table}
      sortColumns={sortColumns}
      keyExtractor={(row: AutomationRow) => row.key}
      defaultOrder={(row: AutomationRow) => automationName(row)}
      searchPlaceholder={t('app.automations.search')}
      optionLabel={optionLabel}
      emptyText={t('app.automations.noMatch')}
      state={state}
      error={{ message: error ?? '', onRetry }}
      empty={{
        icon: 'workflow',
        title: t('app.automations.none'),
        action: { label: t('app.automations.new'), onPress: onCreate },
      }}
      renderRow={(row: AutomationRow, fold) => (
        <DataListRow
          title={automationName(row)}
          titleLines={2}
          subtitle={fold.detail}
          thumbnail={{ glyph: row.kind === 'program' ? 'workflow' : 'git-branch' }}
          dimmed={row.kind === 'program' && !row.program.active}
          badges={badgesOf(row)}
          menu={menuOf(row)}
          {...(automationActions(row).includes('edit') ? { onPress: () => openRow(row) } : {})}
          {...(row.kind === 'program'
            ? {
                control: {
                  kind: 'switch' as const,
                  value: row.program.active,
                  label: t('app.automations.switch'),
                  // save-discard: a program's enable switch is an instant device control; the write asks first
                  // and the switch follows the CCU's answer, not the tap
                  onChange: (next: boolean) => void actions.setProgramActive(row.program, next),
                },
              }
            : {})}
        />
      )}
    />
  )
}
