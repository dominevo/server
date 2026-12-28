/**
 * AI -> Defaults: WHICH model answers when a feature of the hub names none. The models are the
 * `llm` instances of the one instance model (`useInstancesOfCap`). The picks are a draft: the page
 * that shows the card owns the Save / Discard bar.
 */
import type { LlmDefaultProblem, LlmDefaultSelector } from '@dominevo/types'
import {
  ErrorBox,
  Label,
  SECTION_BODY,
  SectionCard,
  Select,
  Skeleton,
  useInstancesOfCap,
  useSystem,
} from '@dominevo/ui-library'
import type { LinkableInstance } from '@dominevo/ui-library'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import {
  defaultsReadOf,
  problemLine,
  problemOfPick,
  problemOfStored,
  selectorKeyOf,
  useAiDefaults,
} from './ai-default-problem'
import type { AiDefaultsRead } from './ai-default-problem'
import { DEFAULT_PURPOSES, profileModel, profileSupportsVision } from './ai-page.helpers'

export interface DefaultsDraft {
  readonly read: AiDefaultsRead['state']
  readonly profiles: readonly LinkableInstance[]
  /** The two purposes, and a default kept for one feature when the hub has one. */
  readonly rows: readonly LlmDefaultSelector[]
  /** The pick on screen: a profile id, '' for None. */
  readonly currentFor: (selector: LlmDefaultSelector) => string
  readonly problemFor: (selector: LlmDefaultSelector) => LlmDefaultProblem | null
  readonly pick: (selector: LlmDefaultSelector, profileId: string) => void
  readonly refetch: () => void
  readonly pendingCount: number
  readonly saving: boolean
  /** Answers why a pick was not saved, or `null`. A refused save keeps the picks. */
  readonly save: () => Promise<string | null>
  readonly discard: () => void
}

/**
 * What the hub's verdict on a default depends on, so a changed profile asks for it again.
 * `null` = the profiles were not read; no profile at all is a fact like any other.
 */
function profileFactsKey(profiles: readonly LinkableInstance[] | undefined): string | null {
  if (profiles === undefined) return null
  return profiles
    .map((p) =>
      [p.id, p.enabled, p.formValues.providerId, profileModel(p), profileSupportsVision(p)].join(),
    )
    .join('|')
}

/**
 * WHICH profile answers when a caller names none.
 *
 * The two purposes are always here; a default kept for ONE feature is here when the hub has one,
 * because otherwise nothing could show that it is broken or replace it.
 *
 * A default that names a profile nobody can use answers nobody, so the reason and what stops
 * working are said HERE, where the choice is made (planning#1565).
 */
export function useDefaultsDraft(): DefaultsDraft {
  const system = useSystem()
  const profilesRead = useInstancesOfCap({ functionCap: 'llm' }).data
  const profiles = profilesRead ?? []
  const defaultsQuery = useAiDefaults()
  const read = defaultsReadOf(defaultsQuery)
  const { refetch } = defaultsQuery
  const setDefault = useMutation({
    mutationFn: (input: { selector: LlmDefaultSelector; profileId: string | null }) =>
      system.trpcClient.llm.setDefault.mutate(input),
  })
  // The picks are held until Save (planning#675): selector key -> profile id, '' for None.
  const [draft, setDraft] = useState<Readonly<Record<string, string>>>({})

  const facts = profileFactsKey(profilesRead)
  const judgedOn = useRef<string | null>(null)
  useEffect(() => {
    if (facts === null) return
    if (judgedOn.current !== null && judgedOn.current !== facts) void refetch()
    judgedOn.current = facts
  }, [facts, refetch])

  const stored = read.state === 'answered' ? read.defaults : []
  const rows: readonly LlmDefaultSelector[] = [
    ...DEFAULT_PURPOSES.map(({ purpose }) => ({ purpose })),
    ...stored.flatMap((d) => ('consumer' in d.selector ? [d.selector] : [])),
  ]
  const storedOf = (selector: LlmDefaultSelector) =>
    stored.find((d) => selectorKeyOf(d.selector) === selectorKeyOf(selector))
  const servedFor = (selector: LlmDefaultSelector): string => storedOf(selector)?.profileId ?? ''
  const currentFor = (selector: LlmDefaultSelector): string =>
    draft[selectorKeyOf(selector)] ?? servedFor(selector)
  const problemFor = (selector: LlmDefaultSelector) => {
    const current = currentFor(selector)
    if (current === '') return null
    // What is stored is the hub's to judge; only a pick that is not saved yet is judged here.
    const kept = storedOf(selector)
    if (kept !== undefined && current === kept.profileId) return problemOfStored(kept, profilesRead)
    // Profiles not read yet are not missing profiles (D315).
    return profilesRead === undefined
      ? null
      : problemOfPick(
          profiles.find((p) => p.id === current),
          selector,
        )
  }
  // Against an unread default nothing is known to be changed.
  const changed =
    read.state === 'answered'
      ? rows.filter((selector) => currentFor(selector) !== servedFor(selector))
      : []
  const save = async (): Promise<string | null> => {
    if (changed.length === 0) return null
    try {
      await Promise.all(
        changed.map((selector) =>
          setDefault.mutateAsync({
            selector,
            // An empty option value is the DOM's only "nothing"; the cap spells it `null`, and ''
            // would be stored as a profile id that resolves to no profile forever.
            profileId: currentFor(selector) === '' ? null : currentFor(selector),
          }),
        ),
      )
      await refetch()
      setDraft({})
      return null
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  }

  return {
    read: read.state,
    profiles,
    rows,
    currentFor,
    problemFor,
    pick: (selector, profileId) =>
      setDraft((prev) => ({ ...prev, [selectorKeyOf(selector)]: profileId })),
    refetch: () => void refetch(),
    pendingCount: changed.length,
    saving: setDefault.isPending,
    save,
    discard: () => {
      setDraft({})
      setDefault.reset()
    },
  }
}

export interface AiDefaultsCardProps {
  readonly defaults: DefaultsDraft
}

export function AiDefaultsCard({ defaults }: AiDefaultsCardProps): ReactElement {
  const { t } = useTranslation()
  const { read, profiles, rows, currentFor, problemFor, pick, refetch } = defaults

  const labelFor = (selector: LlmDefaultSelector): string => {
    if ('consumer' in selector) {
      return t('ai.defaultConsumer', 'Default for {{consumer}}', { consumer: selector.consumer })
    }
    return selector.purpose === 'vision'
      ? t('ai.defaultVision', 'Default model for photos')
      : t('ai.defaultText', 'Default model for text')
  }

  return (
    <SectionCard headingId="ai-profiles-defaults" title={t('ai.defaultsTitle', 'Defaults')}>
      <div className={`${SECTION_BODY} grid gap-4 sm:grid-cols-2`}>
        <p className="text-xs text-foreground-muted sm:col-span-2">
          {t(
            'ai.defaultsHint',
            'For the features of the hub itself, such as summaries: they do not use Automatic.',
          )}
        </p>
        {read === 'failed' && (
          <ErrorBox
            className="sm:col-span-2"
            message={t(
              'ai.defaultsReadFailed',
              'Could not read the defaults, so they cannot be changed here.',
            )}
            onRetry={refetch}
          />
        )}
        {read === 'pending' &&
          rows.map((selector) => (
            <div key={selectorKeyOf(selector)}>
              <Label className="mb-1 block">{labelFor(selector)}</Label>
              <Skeleton className="h-9 w-full" data-testid="llm-default-pending" />
            </div>
          ))}
        {read === 'answered' &&
          rows.map((selector) => {
            const key = selectorKeyOf(selector)
            const id = 'consumer' in selector ? key : selector.purpose
            const visionOnly = 'purpose' in selector && selector.purpose === 'vision'
            const eligible = visionOnly ? profiles.filter(profileSupportsVision) : profiles
            const current = currentFor(selector)
            const chosen = profiles.find((p) => p.id === current)
            const problem = problemFor(selector)
            return (
              <div key={key}>
                <Label className="mb-1 block" htmlFor={`llm-default-${id}`}>
                  {labelFor(selector)}
                </Label>
                <Select
                  id={`llm-default-${id}`}
                  aria-label={labelFor(selector)}
                  value={current}
                  onChange={(e) => pick(selector, e.target.value)}
                  options={[
                    { value: '', label: t('ai.none', 'None') },
                    // The stored id ALWAYS has an option, even when the profile
                    // list has not arrived or no longer contains it. Without one
                    // a `<select>` silently falls back to "None" and the next
                    // keystroke writes that fallback back — the picker would
                    // erase the very default it was opened to show.
                    ...(current !== '' && !eligible.some((p) => p.id === current)
                      ? [{ value: current, label: chosen?.name ?? current }]
                      : []),
                    ...eligible.map((p) => ({
                      value: p.id,
                      label: profileModel(p) === '' ? p.name : `${p.name} · ${profileModel(p)}`,
                    })),
                  ]}
                />
                {problem !== null && (
                  <p className="mt-1 text-xs text-danger" data-testid={`llm-default-problem-${id}`}>
                    {problemLine(problem, selector, t)}
                  </p>
                )}
              </div>
            )
          })}
      </div>
    </SectionCard>
  )
}
