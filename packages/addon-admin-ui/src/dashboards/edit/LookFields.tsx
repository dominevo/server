/** How a widget looks and what pressing it opens: the same choices for every widget that can take them. */
import type { IconKey } from '@dominevo/types'
import { DASHBOARD_BOUNDS, type DashboardPage } from '@dominevo/types/client'
import {
  FormField,
  IconPicker,
  Input,
  Select,
  Switch,
  ViewSwitch,
  type ViewSwitchOption,
} from '@dominevo/ui-library'
import { Ban, Image } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AccentChoice, LookDraft, TapChoice } from './widget-options'

/** What one widget can take. */
export interface LookAbilities {
  /** Its name can be taken off the drawing. */
  readonly hideTitle: boolean
  /** Its addon has no name of its own to ask for. */
  readonly title: boolean
  /** The icon drawn without a choice: of its device, its own, or none. `null` where none can be chosen. */
  readonly icon: 'device' | 'widget' | 'none' | null
  readonly accent: boolean
  /** It has a device, and the person may open its card. */
  readonly device: boolean
}

const CLEARED_ICON: Readonly<Record<NonNullable<LookAbilities['icon']>, string>> = {
  device: 'dashboards.edit.icon.ofDevice',
  widget: 'dashboards.edit.icon.ofWidget',
  none: 'dashboards.edit.icon.none',
}

const ACCENTS: Readonly<Record<AccentChoice, string>> = {
  auto: 'bg-surface-hover',
  primary: 'bg-primary-fill',
  info: 'bg-info-fill',
  success: 'bg-success-fill',
  heat: 'bg-heat-fill',
}
const ACCENT_ORDER: readonly AccentChoice[] = ['auto', 'primary', 'info', 'success', 'heat']
const TAP_ORDER: readonly TapChoice[] = ['usual', 'device', 'page', 'none']

export interface LookFieldsProps {
  readonly draft: LookDraft
  readonly onChange: (draft: LookDraft) => void
  /** What it is called without a name of its own. */
  readonly name: string
  readonly can: LookAbilities
  /** The pages it can open: not the one it is on. */
  readonly pages: readonly DashboardPage[]
}

type PartProps = Pick<LookFieldsProps, 'draft' | 'onChange' | 'can'>

function AccentField({ draft, onChange, can }: PartProps): ReactNode {
  const { t } = useTranslation()
  const label = t('dashboards.edit.settings.accent.label')
  const options = ACCENT_ORDER.map(
    (id): ViewSwitchOption<AccentChoice> => ({
      id,
      label: t(`dashboards.edit.settings.accent.${id}`),
      swatchClassName: ACCENTS[id],
    }),
  )
  return (
    <FormField
      label={label}
      // Only a device has states with a colour of their own.
      {...(can.icon === 'device' && { description: t('dashboards.edit.settings.accent.help') })}
    >
      <ViewSwitch
        appearance="swatches"
        ariaLabel={label}
        options={options}
        value={draft.accent}
        onChange={(accent) => onChange({ ...draft, accent })}
      />
    </FormField>
  )
}

function TapFields({ draft, onChange, can, pages }: LookFieldsProps): ReactNode {
  const { t } = useTranslation()
  const offered = TAP_ORDER.filter(
    (id) =>
      id === draft.tap || ((id !== 'page' || pages.length > 0) && (id !== 'device' || can.device)),
  )
  const pick = (value: string): void => {
    const tap = offered.find((id) => id === value) ?? 'usual'
    onChange({ ...draft, tap, pageId: draft.pageId ?? pages[0]?.id ?? null })
  }
  const label = t('dashboards.edit.settings.tap.label')
  const page = t('dashboards.edit.settings.tap.whichPage')
  return (
    <>
      <FormField label={label}>
        <Select
          aria-label={label}
          value={draft.tap}
          onChange={(event) => pick(event.target.value)}
          options={offered.map((id) => ({
            value: id,
            label: t(`dashboards.edit.settings.tap.${id}`),
          }))}
        />
      </FormField>
      {draft.tap === 'page' && (
        <FormField label={page}>
          <Select
            aria-label={page}
            value={draft.pageId ?? ''}
            onChange={(event) => onChange({ ...draft, pageId: event.target.value })}
            options={pages.map(({ id, title }) => ({ value: id, label: title }))}
          />
        </FormField>
      )}
    </>
  )
}

export function LookFields(props: LookFieldsProps): ReactNode {
  const { draft, onChange, name, can } = props
  const { t } = useTranslation()
  const nameLabel = t('dashboards.edit.settings.name')
  const showName = t('dashboards.edit.settings.showName')
  return (
    <>
      {can.hideTitle && (
        <Switch
          checked={!draft.titleHidden}
          onCheckedChange={(shown) => onChange({ ...draft, titleHidden: !shown })}
          label={showName}
          aria-label={showName}
        />
      )}
      {(can.title || can.icon !== null) && (
        <div className="flex items-end gap-3">
          {can.icon !== null && (
            <IconPicker
              value={draft.icon}
              onPick={(icon: IconKey | null) => onChange({ ...draft, icon })}
              fallbackGlyph={Image}
              clearGlyph={Ban}
              labels={{
                trigger: t('dashboards.edit.icon.change'),
                panel: t('dashboards.edit.icon.title'),
                searchPlaceholder: t('dashboards.edit.icon.search'),
                clear: t(CLEARED_ICON[can.icon]),
                noMatches: t('dashboards.edit.icon.noMatches'),
              }}
            />
          )}
          {can.title && (
            <div className="min-w-0 flex-1">
              <FormField label={nameLabel}>
                <Input
                  aria-label={nameLabel}
                  placeholder={name}
                  value={draft.title}
                  maxLength={DASHBOARD_BOUNDS.titleLength}
                  onChange={(event) => onChange({ ...draft, title: event.target.value })}
                />
              </FormField>
            </div>
          )}
        </div>
      )}
      {can.accent && <AccentField draft={draft} onChange={onChange} can={can} />}
      <TapFields {...props} />
    </>
  )
}
