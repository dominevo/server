/**
 * Creating a model by hand: the record first, then what the administrator said of it. The record
 * stands even when a later step fails, so the answer says what is missing instead of failing whole.
 */
import type { AiModelRef } from '@dominevo/types'
import { abilitiesOf, abilityIsOn, modelRefOf } from '@dominevo/types'
import { useSystem } from '@dominevo/ui-library'
import { useCallback } from 'react'
import { AI_ADDON_ID } from '../ai-page.helpers'
import { afterCreate } from './add-model'
import type { Choices } from './add-model'
import type { AiPolicy } from './use-ai-policy'

const PROFILE_KIND = 'llm-profile'

export interface NewModel {
  readonly name: string
  readonly values: Readonly<Record<string, unknown>>
  readonly choices: Choices
}

export type CreateOutcome =
  | {
      readonly status: 'created'
      readonly ref: AiModelRef
      readonly complete: boolean
      /** Home was asked for and not given: the hub says that the model is online. */
      readonly homeWaits: boolean
    }
  | { readonly status: 'failed'; readonly message: string }

export function useCreateModel(policy: AiPolicy): (model: NewModel) => Promise<CreateOutcome> {
  const system = useSystem()
  const { save, verdictOf } = policy
  return useCallback(
    async ({ name, values, choices }: NewModel): Promise<CreateOutcome> => {
      const { integrationInstances, llm } = system.trpcClient
      const addonId = AI_ADDON_ID
      let id: string
      try {
        const created = await integrationInstances.createInstance.mutate({
          addonId,
          name,
          kind: PROFILE_KIND,
          values: { ...values },
        })
        id = created.id
      } catch (err) {
        return { status: 'failed', message: err instanceof Error ? err.message : String(err) }
      }
      const ref = modelRefOf(addonId, id)
      const partly = { status: 'created', ref, complete: false, homeWaits: false } as const
      try {
        const record = await integrationInstances.getInstance.query({ addonId, id })
        const abilities = abilitiesOf(record?.formValues.abilities)
        const rest = afterCreate(choices, {
          chat: abilityIsOn(abilities, 'chat'),
          pictures: abilityIsOn(abilities, 'pictures'),
        })
        for (const { ability, on } of rest.declare) {
          const answer = await llm.declareAbility.mutate({ addonId, profileId: id, ability, on })
          if (answer.status === 'refused') return partly
        }
        if (rest.home.length === 0) return { ...partly, complete: true }
        // Only the hub can tell where this one model runs, and only now that it exists.
        const reach = (await verdictOf(ref))?.reach
        if (reach === 'hub-cloud') return { ...partly, complete: true, homeWaits: true }
        if (reach !== 'hub-local') return partly
        const saved = await save({ home: { [ref]: rest.home } })
        return { ...partly, complete: saved.status === 'saved' }
      } catch {
        return partly
      }
    },
    [save, system, verdictOf],
  )
}
