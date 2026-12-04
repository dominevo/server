/**
 * ccu-api — the app's one way to the CCU: the addon's custom actions through the kit's cap client,
 * the same `callCcuAction` (answers parsed by the addon's own schemas) the admin page uses, and every
 * CCU write behind the operator's confirmation.
 */
import { useCallback, useMemo } from 'react'
import { useCapClient, useConfirm, useNotice } from '@dominevo/viewer-kit'
import type { z } from 'zod'
import { callCcuAction, type CcuTrpc } from '../ui/ccu-client.js'
import { errorText } from './ccu-model.js'
import { useCcuT } from './use-ccu-t.js'

/** The page's structural client (`addons.custom.mutate`) over the kit's cap client. */
export function useCcuTrpc(): CcuTrpc {
  const client = useCapClient()
  return useMemo(
    () => ({
      addons: {
        custom: {
          mutate: (input: { addonId: string; action: string; input?: unknown }) =>
            client.mutate('addons', 'custom', {
              addonId: input.addonId,
              action: input.action,
              input: input.input ?? {},
            }),
        },
      },
    }),
    [client],
  )
}

export interface CcuWriteRequest<S extends z.ZodType> {
  readonly action: string
  /** The action input WITHOUT the confirmation flag; the hook adds it after the operator agreed. */
  readonly input: Readonly<Record<string, unknown>>
  readonly schema: S
  readonly title: string
  readonly message: string
  readonly confirmLabel: string
  readonly destructive?: boolean
}

/**
 * Every CCU write goes through here: the operator confirms first, only then the action runs with
 * `confirmed: true`, and a failure is shown, not swallowed. Resolves with the answer, or `null`
 * when declined or failed.
 */
export function useCcuWrite(trpc: CcuTrpc) {
  const confirm = useConfirm()
  const notice = useNotice()
  const t = useCcuT()
  return useCallback(
    async <S extends z.ZodType>(request: CcuWriteRequest<S>): Promise<z.infer<S> | null> => {
      const agreed = await confirm({
        title: request.title,
        message: request.message,
        confirmLabel: request.confirmLabel,
        destructive: request.destructive ?? false,
      })
      if (!agreed) return null
      try {
        return await callCcuAction(
          trpc,
          request.action,
          { ...request.input, confirmed: true },
          request.schema,
        )
      } catch (err) {
        notice({ title: t('write.failedTitle'), message: errorText(err) })
        return null
      }
    },
    [trpc, confirm, notice, t],
  )
}
