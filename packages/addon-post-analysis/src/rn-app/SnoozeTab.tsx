/**
 * SnoozeTab — the windows that silence notifications as ONE table: the kit's `DataList` over a headless
 * definition (`snooze-table.ts`) with search, Scope and State filters and header sort. The live windows come
 * first, then the five most recent closed ones. A live row's `⋯` menu ends the window early (one tap, no
 * confirmation: it only lifts a silence). A new window is opened from the toolbar's `+`: a sheet with the
 * composer — everything, one rule or one camera, an audience and a class narrowing chosen first, then one
 * explicit tap on a duration (10 / 30 / 60 minutes).
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { DataList, DataListRow, SelectRow, type KitColumn } from '@dominevo/viewer-kit'
import { useDataTable } from '@dominevo/ui-library/headless'
import { definitionText } from './wide-text.js'
import {
  canOfferGlobal,
  cameraOptions,
  classOptions,
  isSnoozeComplete,
  NcConditionCatalogAnswerSchema,
  NcRulesAnswerSchema,
  NcSnoozeAnswerSchema,
  NcSnoozesAnswerSchema,
  NcSuccessSchema,
  remainingLabel,
  SNOOZE_DURATIONS,
  toggleClass,
  type NcCamera,
  type NcMe,
  type NcRulesAnswer,
  type NcSnooze,
  type NcSnoozeScope,
  type NcTaxonomy,
} from './nc-model.js'
import { useNcAction, useNcSend, type NcData } from './nc-api.js'
import { ActionButton, Block, Chip, Muted, SectionRoot } from './NcUi.js'
import { endSnooze, openSnooze } from './snooze-actions.js'
import { RowMenuButton, RowMenuSheet, type RowMenuItem } from './RowMenu.js'
import { SheetFrame } from './SheetFrame.js'
import {
  buildSnoozeRows,
  buildSnoozeTable,
  SNOOZE_FILTER_SCOPE,
  SNOOZE_FILTER_STATE,
  type SnoozeRow,
  type SnoozeTableLabels,
} from './snooze-table.js'
import { SPACING } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'
import { useNow } from './use-now.js'

const NO_INPUT = {}
const TICK_MS = 30_000

export function SnoozeTab({
  cameras,
  me,
}: {
  readonly cameras: NcData<readonly NcCamera[]>
  readonly me: NcMe
}): React.JSX.Element {
  const t = useNcT()
  const snoozes = useNcAction('nc.listSnoozes', NO_INPUT, NcSnoozesAnswerSchema)
  const rules = useNcAction('nc.listRules', NO_INPUT, NcRulesAnswerSchema)
  const catalog = useNcAction('nc.getConditionCatalog', NO_INPUT, NcConditionCatalogAnswerSchema)
  const send = useNcSend()
  const now = useNow(TICK_MS)
  const [composing, setComposing] = useState(false)
  const [menuFor, setMenuFor] = useState<SnoozeRow | null>(null)

  const ruleList = rules.data?.rules
  const cameraList = cameras.data
  const rows = useMemo((): readonly SnoozeRow[] => {
    const choices = cameraOptions(cameraList ?? [])
    const nameOf = (s: NcSnooze): string =>
      ruleList?.find((r) => r.id === s.ruleId)?.name ??
      choices.find((c) => c.value === s.deviceId)?.label ??
      t(`app.snooze.scope.${s.scope}`)
    return buildSnoozeRows(snoozes.data?.snoozes ?? [], now, nameOf)
  }, [snoozes.data, now, ruleList, cameraList, t])

  const labels = useMemo(
    (): SnoozeTableLabels => ({
      name: t('app.snooze.col.name'),
      scope: t('app.snooze.col.scope'),
      until: t('app.snooze.col.until'),
      state: t('app.snooze.col.state'),
      filterScope: t('app.snooze.filterBy.scope'),
      filterState: t('app.rules.filterBy.state'),
      scopeName: (scope) => t(`app.snooze.scope.${scope}`),
      untilText: (row) => {
        if (!row.active) return t('app.snooze.ended')
        const left = remainingLabel(row, now)
        return t('app.snooze.endsIn', { label: t(left.key, left.vars) })
      },
    }),
    [t, now],
  )
  const definition = useMemo(() => buildSnoozeTable(labels), [labels])
  const table = useDataTable(definition, rows)
  const sortColumns = useMemo(
    () =>
      definition.columns
        .filter((c) => c.sortable === true)
        .map((c) => ({ id: c.id, label: c.label })),
    [definition],
  )

  const optionLabel = (filterId: string, value: string): string | undefined => {
    if (filterId === SNOOZE_FILTER_SCOPE) return t(`app.snooze.scope.${value}`)
    if (filterId === SNOOZE_FILTER_STATE) {
      return t(value === 'true' ? 'app.snooze.stateActive' : 'app.snooze.stateEnded')
    }
    return undefined
  }

  // One explicit tap ends a window: a one-shot action, not a settings edit.
  const end = (row: SnoozeRow): Promise<void> =>
    endSnooze(row.id, {
      send: (action, input) => send(action, input, NcSuccessSchema),
      reload: snoozes.reload,
    })
  const menuOf = (row: SnoozeRow): readonly RowMenuItem[] =>
    row.active
      ? [
          {
            id: 'end',
            label: t('app.snooze.endNow'),
            icon: 'close',
            destructive: false,
            onPress: () => void end(row),
          },
        ]
      : []

  const loading = snoozes.data === undefined && snoozes.error === null
  const live = rows.filter((r) => r.active).length
  const compose = (): void => setComposing(true)

  const columns: readonly KitColumn<SnoozeRow>[] = [
    {
      id: 'name',
      label: labels.name,
      mobile: 'primary',
      width: 'flex',
      text: definitionText(definition, 'name'),
    },
    {
      id: 'scope',
      label: labels.scope,
      mobile: 'detail',
      width: 120,
      text: definitionText(definition, 'scope'),
    },
    {
      id: 'until',
      label: labels.until,
      mobile: 'detail',
      width: 160,
      text: definitionText(definition, 'until'),
    },
    {
      id: 'menu',
      label: t('app.rules.col.actions'),
      mobile: 'keep',
      width: 48,
      align: 'end',
      headerIcon: 'more',
      cell: (row) =>
        row.active ? (
          <RowMenuButton label={t('app.snooze.menu')} onPress={() => setMenuFor(row)} />
        ) : (
          <View />
        ),
    },
  ]

  return (
    <SectionRoot
      title={t('app.sections.snooze')}
      subtitle={loading ? undefined : t('app.snooze.subtitle', { count: live })}
      actions={
        loading
          ? []
          : [
              {
                id: 'new',
                icon: 'plus',
                label: t('app.snooze.openTitle'),
                onPress: compose,
              },
            ]
      }
      scroll={false}
    >
      <View style={styles.fill}>
        <DataList
          table={table}
          sortColumns={sortColumns}
          columns={columns}
          keyExtractor={(row: SnoozeRow) => row.key}
          defaultOrder={(row: SnoozeRow) => row.name}
          searchPlaceholder={t('app.snooze.search')}
          optionLabel={optionLabel}
          emptyText={t('app.snooze.noMatch')}
          state={loading ? 'loading' : snoozes.error !== null ? 'error' : 'ready'}
          error={{
            message: `${t('app.snooze.loadFailed')}\n${snoozes.error ?? ''}`,
            onRetry: snoozes.reload,
          }}
          empty={{
            icon: 'bell',
            title: t('app.snooze.activeNone'),
            action: { label: t('app.snooze.openTitle'), onPress: compose },
          }}
          renderRow={(row: SnoozeRow, fold) => {
            const items = menuOf(row)
            return (
              <DataListRow
                title={row.name}
                subtitle={fold.detail}
                thumbnail={{ glyph: 'bell' }}
                dimmed={!row.active}
                badges={[
                  ...(row.global ? [{ label: t('app.snooze.global'), icon: 'globe' }] : []),
                  ...row.classes.map((c) => ({ label: c })),
                ]}
                {...(items.length === 0 ? {} : { menu: items })}
              />
            )
          }}
        />
      </View>
      {menuFor === null ? null : (
        <RowMenuSheet
          title={menuFor.name}
          items={menuOf(menuFor)}
          onClose={() => setMenuFor(null)}
        />
      )}
      {composing ? (
        <SnoozeComposer
          cameras={cameras}
          me={me}
          rules={ruleList ?? []}
          taxonomy={catalog.data?.taxonomy}
          onClose={() => setComposing(false)}
          onOpened={() => {
            setComposing(false)
            snoozes.reload()
          }}
        />
      ) : null}
    </SectionRoot>
  )
}

/** The sheet that opens a window: what to silence, for whom, which classes, then one tap on a duration. */
function SnoozeComposer({
  cameras,
  me,
  rules,
  taxonomy,
  onClose,
  onOpened,
}: {
  readonly cameras: NcData<readonly NcCamera[]>
  readonly me: NcMe
  readonly rules: NcRulesAnswer['rules']
  readonly taxonomy: NcTaxonomy | undefined
  readonly onClose: () => void
  readonly onOpened: () => void
}): React.JSX.Element {
  const t = useNcT()
  const send = useNcSend()
  const [global, setGlobal] = useState(false)
  const [classes, setClasses] = useState<readonly string[]>([])
  const [scope, setScope] = useState<NcSnoozeScope>('all')
  const [ruleId, setRuleId] = useState<string | null>(null)
  const [deviceId, setDeviceId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  const ruleChoices = rules.map((r) => ({ value: r.id, label: r.name }))
  const cameraChoices = cameraOptions(cameras.data ?? [])
  const draftRuleId = ruleId ?? ruleChoices[0]?.value ?? null
  const draftDeviceId = deviceId ?? cameraChoices[0]?.value ?? null
  const chosenRule = rules.find((r) => r.id === draftRuleId)
  const offerGlobal = canOfferGlobal({
    scope,
    ruleAllowsGlobal: chosenRule?.snoozeAllowGlobal === true,
    isAdmin: me.isAdmin === true,
  })
  const classChoices = classOptions(taxonomy)

  // One explicit tap opens a window: a one-shot action, not a settings edit.
  const open = async (durationMinutes: number): Promise<void> => {
    await openSnooze(
      {
        scope,
        ruleId: draftRuleId,
        deviceId: draftDeviceId,
        global: offerGlobal && global,
        classes,
      },
      durationMinutes,
      {
        send: (action, input) => send(action, input, NcSnoozeAnswerSchema),
        setBusy,
        onOpened,
      },
    )
  }
  const canOpen =
    !busy &&
    isSnoozeComplete({
      scope,
      ruleId: draftRuleId,
      deviceId: draftDeviceId,
      durationMinutes: 10,
    })

  return (
    <SheetFrame title={t('app.snooze.openTitle')} testID="nc-snooze-composer" onClose={onClose}>
      <Block title={t('app.snooze.scopeLabel')}>
        <SelectRow<NcSnoozeScope>
          label={t('app.snooze.scopeLabel')}
          value={scope}
          onChange={setScope}
          options={[
            { value: 'all', label: t('app.snooze.scope.all') },
            { value: 'rule', label: t('app.snooze.scope.rule') },
            { value: 'device', label: t('app.snooze.scope.device') },
          ]}
          last={scope === 'all'}
        />
        {scope === 'rule' && ruleChoices.length > 0 ? (
          <SelectRow<string>
            label={t('app.snooze.chooseRule')}
            value={draftRuleId ?? ''}
            onChange={setRuleId}
            options={ruleChoices}
            last
          />
        ) : null}
        {scope === 'device' && cameraChoices.length > 0 ? (
          <SelectRow<number>
            label={t('app.snooze.chooseCamera')}
            value={draftDeviceId ?? 0}
            onChange={setDeviceId}
            options={cameraChoices}
            last
          />
        ) : null}
      </Block>
      {offerGlobal ? (
        <Block title={t('app.snooze.globalTitle')}>
          <View style={styles.durations}>
            <Chip
              label={t('app.snooze.global')}
              selected={global}
              // save-discard: a composer choice for one explicit snooze tap, not a stored setting (planning#675)
              onPress={() => setGlobal(!global)}
            />
          </View>
        </Block>
      ) : null}
      {classChoices.length > 0 ? (
        <Block title={t('app.snooze.classesTitle')}>
          <View style={styles.durations}>
            {classChoices.map((c) => (
              <Chip
                key={c.value}
                label={c.label}
                selected={classes.includes(c.value)}
                // save-discard: a composer choice for one explicit snooze tap, not a stored setting (planning#675)
                onPress={() => setClasses(toggleClass(classes, c.value))}
              />
            ))}
          </View>
          <Muted text={t('app.snooze.classesHint')} />
        </Block>
      ) : null}
      <View style={styles.durations}>
        {SNOOZE_DURATIONS.map((d) => (
          <ActionButton
            key={d.minutes}
            label={t(d.labelKey)}
            tone="primary"
            disabled={!canOpen}
            onPress={() => void open(d.minutes)}
          />
        ))}
      </View>
    </SheetFrame>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  durations: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
})
