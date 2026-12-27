/** The two kinds of rule Media offers, "Ready to watch" for me and for everyone, and their form. */
import type { ConfigField, ConfigOption, Locale, RuleKind } from '@dominevo/types'
import { MEDIA_FEATURE } from './people.js'
import { type ReadyConfig, ReadyConfigSchema, TARGETS_MAX, TITLES_MAX } from './record-kinds.js'
import { notifyCountText, notifyText } from './texts.js'

export const PERSONAL_KIND_ID = 'ready'
export const HOUSE_KIND_ID = 'ready-everyone'

function readyKind(locale: Locale, titles: readonly ConfigOption[], personal: boolean): RuleKind {
  const text = (key: string): string => notifyText(locale, `form.${key}`)
  const whichTitles: readonly ConfigField[] = [
    {
      type: 'select',
      key: 'scope',
      label: text('scope'),
      options: [
        { value: 'all', label: text('scopeAll') },
        { value: 'chosen', label: text('scopeChosen') },
      ],
      required: true,
    },
    {
      type: 'multiselect',
      key: 'titles',
      label: text('titles'),
      description: text('titlesHelp'),
      options: titles,
      maxItems: TITLES_MAX,
      showWhen: { field: 'scope', equals: 'chosen' },
    },
    ...(personal
      ? [
          {
            type: 'multiselect' as const,
            key: 'exceptTitles',
            label: text('except'),
            description: text('exceptHelp'),
            options: titles,
            maxItems: TITLES_MAX,
          },
        ]
      : []),
  ]
  const { exceptTitles, ...shared } = ReadyConfigSchema.parse({})
  return {
    kindId: personal ? PERSONAL_KIND_ID : HOUSE_KIND_ID,
    label: notifyText(locale, personal ? 'kind.label' : 'kind.labelEveryone'),
    description: notifyText(locale, personal ? 'kind.description' : 'kind.descriptionEveryone'),
    ...(personal ? { help: notifyText(locale, 'kind.help') } : {}),
    icon: 'film',
    level: personal ? 'personal' : 'admin',
    cardinality: personal ? 'one-per-person' : 'many',
    feature: MEDIA_FEATURE,
    canCreate: !personal,
    canTest: false,
    targetFields: ['targetIds'],
    defaults: personal ? { ...shared, exceptTitles } : shared,
    form: {
      sections: [
        { id: 'titles', title: text('titlesSection'), fields: [...whichTitles] },
        {
          id: 'recipients',
          title: text('recipientsSection'),
          fields: [
            {
              type: 'notification-target-multiselect',
              key: 'targetIds',
              label: text('recipients'),
              description: text('recipientsHelp'),
              maxItems: TARGETS_MAX,
            },
          ],
        },
      ],
    },
  }
}

export interface KindTitles {
  readonly personal: readonly ConfigOption[]
  readonly house: readonly ConfigOption[]
}

export function readyKinds(locale: Locale, titles: KindTitles): RuleKind[] {
  return [readyKind(locale, titles.personal, true), readyKind(locale, titles.house, false)]
}

export function readySummary(locale: Locale, config: ReadyConfig): string {
  return config.scope === 'all'
    ? notifyText(locale, 'summary.all')
    : notifyCountText(locale, 'summary.chosen', config.titles.length)
}
