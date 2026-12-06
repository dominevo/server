/**
 * ccu-api — the app's one way to the CCU: the addon's custom actions through the kit's cap client,
 * the same `callCcuAction` (answers parsed by the addon's own schemas) the admin page uses, and every
 * CCU write behind the operator's confirmation.
 */
import { useCallback, useMemo } from 'react'
import { useCapClient, useConfirm, useNotice } from '@dominevo/viewer-kit'
import { z } from 'zod'
import { callCcuAction, type CcuTrpc } from '../ui/ccu-client.js'
import {
  type CcuWriteRequest,
  type CcuWriteSequence,
  runConfirmedSequence,
  runConfirmedWrite,
} from './ccu-write.js'
import { failureText } from '../ccu/heating-refusal.js'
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

/**
 * Every CCU write goes through here (`runConfirmedWrite`): the operator confirms first, only then the
 * action runs with `confirmed: true`, and a failure is shown, not swallowed.
 */
export function useCcuWrite(trpc: CcuTrpc) {
  const confirm = useConfirm()
  const notice = useNotice()
  const t = useCcuT()
  return useCallback(
    <S extends z.ZodType>(request: CcuWriteRequest<S>): Promise<z.infer<S> | null> =>
      runConfirmedWrite(
        {
          confirm,
          call: (action, input) => callCcuAction(trpc, action, input, z.unknown()),
          onFailure: (message) =>
            notice({ title: t('write.failedTitle'), message: failureText(message, t) }),
        },
        request,
      ),
    [trpc, confirm, notice, t],
  )
}

/** Like {@link useCcuWrite}, for several writes behind one confirmation; resolves with how many were done. */
export function useCcuWriteSequence(trpc: CcuTrpc) {
  const confirm = useConfirm()
  const notice = useNotice()
  const t = useCcuT()
  return useCallback(
    (request: CcuWriteSequence): Promise<number> =>
      runConfirmedSequence(
        {
          confirm,
          call: (action, input) => callCcuAction(trpc, action, input, z.unknown()),
          onFailure: (message) =>
            notice({ title: t('write.failedTitle'), message: failureText(message, t) }),
        },
        request,
      ),
    [trpc, confirm, notice, t],
  )
}
