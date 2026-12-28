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
  | { readonly status: 'created'; readonly ref: AiModelRef; readonly complete: boolean }
  | { readonly status: 'failed'; readonly message: string }

export function useCreateModel(policy: AiPolicy): (model: NewModel) => Promise<CreateOutcome> {
  const system = useSystem()
  const { save } = policy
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
      try {
        const record = await integrationInstances.getInstance.query({ addonId, id })
        const known = abilityIsOn(abilitiesOf(record?.formValues.abilities), 'pictures')
        const rest = afterCreate(choices, known)
        for (const { ability, on } of rest.declare) {
          const answer = await llm.declareAbility.mutate({ addonId, profileId: id, ability, on })
          if (answer.status === 'refused') return { status: 'created', ref, complete: false }
        }
        const home =
          rest.home.length === 0 || (await save({ home: { [ref]: rest.home } })).status === 'saved'
        return { status: 'created', ref, complete: home }
      } catch {
        return { status: 'created', ref, complete: false }
      }
    },
    [save, system],
  )
}
