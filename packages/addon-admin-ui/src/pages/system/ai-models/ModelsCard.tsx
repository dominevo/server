/** The one list of models, with the abilities as its filter. */
import {
  Badge,
  Button,
  DataTable,
  DataTableFilterBar,
  EmptyState,
  SECTION_BODY,
  SectionCard,
  Select,
  useIsPhone,
} from '@dominevo/ui-library'
import type { DataColumn } from '@dominevo/ui-library'
import { SearchX } from 'lucide-react'
import { useState } from 'react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { InstanceSwitchCell } from '../../../components/instances/InstanceSwitchCell'
import { abilitiesThat, has, PAGE_ABILITIES, placeOf } from './model-facts'
import type { AiModel, PageAbility } from './model-facts'
import { abilityLabel, Cost, Resting, TAP, Where } from './model-parts'
import type { Translate } from './model-parts'

export interface ModelsCardProps {
  readonly models: readonly AiModel[]
  /** The chat list; `null` = not read, so no place can be told. */
  readonly chat: readonly string[] | null
  readonly ability: PageAbility | null
  readonly onAbility: (ability: PageAbility | null) => void
  readonly onOpen: (model: AiModel) => void
  readonly onAdd: () => void
  readonly onSwitched: () => void
}

function placeText(
  model: AiModel,
  ability: PageAbility,
  chat: readonly string[],
  models: readonly AiModel[],
  t: Translate,
): string {
  const place = placeOf(model, ability, chat, models)
  switch (place.kind) {
    case 'at':
      return t('aiModels.placeAt', 'No. {{n}}', { n: place.position })
    case 'out':
      return t('aiModels.placeOut', 'Not in it')
    case 'off':
      return t('aiModels.off', 'Off')
    case 'untested':
      return t('aiModels.notTested', 'Not tested yet')
    case 'failed':
      return t('aiModels.testFailed', 'Test failed')
  }
}

function matches(model: AiModel, search: string): boolean {
  const wanted = search.trim().toLowerCase()
  return [model.name, model.modelId, model.where].some((text) =>
    text.toLowerCase().includes(wanted),
  )
}

function AbilitiesCell({ model }: { readonly model: AiModel }): ReactElement {
  const { t } = useTranslation()
  const phone = useIsPhone()
  const on = abilitiesThat(model, 'on')
  const waiting = abilitiesThat(model, 'untested').length
  const toTest = t('aiModels.toTest', '{{n}} to test', { n: waiting })
  if (phone) {
    const [first] = on
    const said =
      first !== undefined && on.length === 1
        ? abilityLabel(first, t)
        : on.length === 0
          ? t('aiModels.noFunctions', 'No function on')
          : t('aiModels.functions', '{{n}} functions', { n: on.length })
    return <span>{waiting > 0 ? `${said}, ${toTest}` : said}</span>
  }
  return (
    <span className="flex flex-wrap items-center gap-1">
      {on.map((ability) => (
        <Badge key={ability} size="sm">
          {abilityLabel(ability, t)}
        </Badge>
      ))}
      {waiting > 0 && (
        <Badge size="sm" style="outline" dashed>
          {toTest}
        </Badge>
      )}
      {on.length === 0 && waiting === 0 && (
        <span className="text-foreground-subtle">
          {t('aiModels.noFunctions', 'No function on')}
        </span>
      )}
    </span>
  )
}

export function ModelsCard({
  models,
  chat,
  ability,
  onAbility,
  onOpen,
  onAdd,
  onSwitched,
}: ModelsCardProps): ReactElement {
  const { t } = useTranslation()
  const phone = useIsPhone()
  const [search, setSearch] = useState('')
  const offered = PAGE_ABILITIES.map((value) => ({
    value,
    count: models.filter((model) => has(model, value)).length,
  }))
  const inFilter = ability === null ? models : models.filter((model) => has(model, ability))
  const rows = inFilter.filter((model) => matches(model, search))

  const columns: readonly DataColumn<AiModel>[] = [
    {
      key: 'name',
      header: t('aiModels.colModel', 'Model'),
      mobile: 'primary',
      sortValue: (model) => model.name,
      render: (model) => (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-sm font-medium">{model.name}</span>
          <Cost cost={model.cost} />
          <Resting model={model} short={phone} />
        </span>
      ),
    },
    {
      key: 'where',
      header: t('aiModels.colWhere', 'Where it runs'),
      mobile: 'detail',
      sortValue: (model) => model.where,
      render: (model) => <Where model={model} />,
    },
    {
      key: 'abilities',
      header: t('aiModels.colFunctions', 'Functions'),
      mobile: 'detail',
      nowrap: false,
      notSortableReason: t('aiModels.functionsNotSortable', 'A list of functions has no order'),
      render: (model) => (phone && ability !== null ? null : <AbilitiesCell model={model} />),
    },
    ...(ability !== null && chat !== null
      ? [
          {
            key: 'automatic',
            header: t('aiModels.colAutomatic', 'In Automatic'),
            mobile: 'detail' as const,
            sortValue: (model: AiModel) => {
              const place = placeOf(model, ability, chat, models)
              return place.kind === 'at' ? place.position : models.length + 1
            },
            render: (model: AiModel) => {
              const text = placeText(model, ability, chat, models, t)
              const placed = placeOf(model, ability, chat, models).kind === 'at'
              return (
                <span className={placed ? 'font-medium text-foreground' : 'text-foreground-muted'}>
                  {phone
                    ? t('aiModels.automaticPlace', 'Automatic: {{place}}', { place: text })
                    : text}
                </span>
              )
            },
          },
        ]
      : []),
    {
      key: 'on',
      header: t('aiModels.colActive', 'Active'),
      mobile: 'keep',
      align: 'right',
      sortValue: (model) => (model.enabled ? 1 : 0),
      render: (model) => (
        <span className="flex justify-end">
          <InstanceSwitchCell row={model.row} pinning={0} onChanged={onSwitched} />
        </span>
      ),
    },
  ]

  return (
    <SectionCard headingId="ai-models" title={t('aiModels.models', 'Models')}>
      <div className={`${SECTION_BODY} space-y-3`}>
        <DataTableFilterBar
          state={{ search, facets: ability === null ? [] : [ability] }}
          facets={phone ? [] : offered}
          facetLabel={(value) => {
            const known = PAGE_ABILITIES.find((one) => one === value)
            return known === undefined ? value : abilityLabel(known, t)
          }}
          onSearch={setSearch}
          onClear={() => {
            setSearch('')
            onAbility(null)
          }}
          onToggleFacet={(value) =>
            onAbility(
              value === ability ? null : (PAGE_ABILITIES.find((one) => one === value) ?? null),
            )
          }
          labels={{
            searchPlaceholder: t('aiModels.search', 'Search a model'),
            searchLabel: t('aiModels.searchLabel', 'Search the models'),
            facetsLabel: t('aiModels.colFunction', 'Function'),
            clearLabel: t('aiModels.clearFilter', 'Clear filter'),
          }}
          trailing={
            phone ? (
              // The filter chips are 22 px high: on a phone the filter is a menu.
              <Select
                aria-label={t('aiModels.colFunction', 'Function')}
                className="h-10"
                value={ability ?? ''}
                onChange={(e) =>
                  onAbility(PAGE_ABILITIES.find((one) => one === e.target.value) ?? null)
                }
                options={[
                  { value: '', label: t('aiModels.allFunctions', 'All functions') },
                  ...PAGE_ABILITIES.map((one) => ({ value: one, label: abilityLabel(one, t) })),
                ]}
              />
            ) : undefined
          }
        />
        {inFilter.length > 0 || ability === null ? (
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(model) => model.ref}
            minWidthPx={720}
            onRowClick={onOpen}
            emptyMessage={t('aiModels.noMatch', 'No model matches the search.')}
          />
        ) : (
          <EmptyState
            icon={SearchX}
            title={t('aiModels.noneFor', 'No model for "{{ability}}"', {
              ability: abilityLabel(ability, t),
            })}
            description={t(
              'aiModels.noneForHint',
              'Until there is one, this function does not show in the app.',
            )}
            action={
              <Button size="sm" variant="outline" className={TAP} onClick={onAdd}>
                {t('aiModels.add', 'Add model')}
              </Button>
            }
          />
        )}
      </div>
    </SectionCard>
  )
}
