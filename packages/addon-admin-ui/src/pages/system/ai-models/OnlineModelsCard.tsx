/** What only concerns models online: the daily limit, and whether what is in the home may go there. */
import type { AiAssistPolicyView, AiModelRef } from '@dominevo/types'
import { Input, SECTION_BODY, SectionCard, Switch } from '@dominevo/ui-library'
import type { ReactElement, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AiModel, HomeAbility } from './model-facts'
import { HOME_ABILITIES } from './model-facts'
import { dailyUnitsOf } from './policy-write'
import type { PolicyPatch } from './policy-write'

/** The edits held until Save, kept over whatever the policy reads meanwhile. */
export interface OnlineDraft {
  /** The limit as typed; `null` = switched off. Absent = not touched. */
  readonly limit?: string | null
  readonly home: Readonly<Record<AiModelRef, boolean>>
}

export const NO_ONLINE_DRAFT: OnlineDraft = { home: {} }
const FIRST_LIMIT = '50000'

const mayReadHome = (model: AiModel): boolean =>
  model.features?.includes('home-questions') ?? false

function limitChanged(draft: OnlineDraft, view: AiAssistPolicyView): boolean {
  if (draft.limit === undefined) return false
  const stored = view.policy.dailyTokensPerPerson
  if (draft.limit === null) return stored !== null
  const typed = dailyUnitsOf(draft.limit)
  // A number the hub would not take is an edit still, not "no limit".
  return typed === null || typed !== stored
}

function homeChanges(draft: OnlineDraft, models: readonly AiModel[]): readonly AiModel[] {
  return models.filter(({ ref }) => ref in draft.home).filter(
    (model) => draft.home[model.ref] !== mayReadHome(model),
  )
}

export function onlineEdits(
  draft: OnlineDraft,
  view: AiAssistPolicyView,
  models: readonly AiModel[],
): number {
  return (limitChanged(draft, view) ? 1 : 0) + homeChanges(draft, models).length
}

/** A limit is typed that the hub would not take. */
export function limitIsWrong(draft: OnlineDraft): boolean {
  return typeof draft.limit === 'string' && dailyUnitsOf(draft.limit) === null
}

/** Off takes back the changes too: a model that may not read the home proposes none. */
export function onlinePatch(
  draft: OnlineDraft,
  view: AiAssistPolicyView,
  models: readonly AiModel[],
): PolicyPatch {
  const home = Object.fromEntries(
    homeChanges(draft, models).map((model): [AiModelRef, readonly HomeAbility[]] => [
      model.ref,
      draft.home[model.ref] === true
        ? HOME_ABILITIES.filter((word) => word === 'home-questions' || model.features?.includes(word))
        : [],
    ]),
  )
  return {
    ...(limitChanged(draft, view)
      ? {
          dailyTokensPerPerson:
            typeof draft.limit === 'string' ? dailyUnitsOf(draft.limit) : null,
        }
      : {}),
    home,
  }
}

interface LineProps {
  readonly title: string
  readonly text: string
  readonly children: ReactNode
}

function Line({ title, text, children }: LineProps): ReactElement {
  return (
    <label className="flex min-h-11 items-center justify-between gap-3">
      <span className="min-w-0 text-sm">
        {title}
        <span className="block text-xs text-foreground-muted">{text}</span>
      </span>
      <span className="flex shrink-0 items-center gap-3">{children}</span>
    </label>
  )
}

export interface OnlineModelsCardProps {
  readonly view: AiAssistPolicyView
  readonly models: readonly AiModel[]
  readonly draft: OnlineDraft
  readonly onDraft: (draft: OnlineDraft) => void
}

export function OnlineModelsCard({
  view,
  models,
  draft,
  onDraft,
}: OnlineModelsCardProps): ReactElement {
  const { t } = useTranslation()
  const stored = view.policy.dailyTokensPerPerson
  const limit = draft.limit === undefined ? (stored === null ? null : String(stored)) : draft.limit
  const limitTitle = t('aiModels.dailyLimit', 'Daily limit per person')

  return (
    <SectionCard headingId="ai-online" title={t('aiModels.onlineModels', 'Online models')}>
      <div className={`${SECTION_BODY} space-y-3`}>
        <Line
          title={limitTitle}
          text={
            limit === null
              ? t('aiModels.noLimit', 'No limit')
              : t('aiModels.limitRestarts', 'Starts again at midnight UTC')
          }
        >
          {limit !== null && (
            <Input
              aria-label={t('aiModels.unitsPerDay', 'Units per day')}
              inputMode="numeric"
              value={limit}
              onChange={(e) => onDraft({ ...draft, limit: e.target.value })}
              className="w-32 max-sm:h-10"
              rightSlot={
                <span className="text-xs text-foreground-muted">
                  {t('aiModels.units', 'units')}
                </span>
              }
            />
          )}
          <Switch
            aria-label={limitTitle}
            checked={limit !== null}
            onCheckedChange={(on) =>
              onDraft({ ...draft, limit: on ? String(stored ?? FIRST_LIMIT) : null })
            }
          />
        </Line>
        {models
          .filter((model) => model.online === true)
          .map((model) => {
            const allowed = draft.home[model.ref] ?? mayReadHome(model)
            const title = t('aiModels.homeDataTo', 'Home data to {{name}}', { name: model.name })
            return (
              <Line
                key={model.ref}
                title={title}
                text={
                  model.enabled
                    ? t('aiModels.homeDataGoes', 'Goes online through {{where}}, with each person’s yes', {
                        where: model.where,
                      })
                    : t('aiModels.homeDataFirst', 'Switch the model on first')
                }
              >
                <Switch
                  aria-label={title}
                  checked={allowed}
                  // Taking it back is always possible.
                  disabled={!model.enabled && !allowed}
                  onCheckedChange={(on) =>
                    onDraft({ ...draft, home: { ...draft.home, [model.ref]: on } })
                  }
                />
              </Line>
            )
          })}
      </div>
    </SectionCard>
  )
}
