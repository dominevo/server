/**
 * use-item-blocks — the admin-only item-block actions (`listItemBlocks`, `listBlockableUsers`,
 * `setItemBlocks`), called through the hub's custom-action dispatcher. Every hook takes `enabled`:
 * a non-admin never asks. Answers are parsed; a malformed answer is an error, never an empty list.
 */
import { useCallback } from 'react'
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useCapClient } from '@dominevo/viewer-kit'
import { z } from 'zod'
import {
  BlockUserListSchema,
  ItemBlockListSchema,
  MEDIA_ADDON_ID,
  type BlockUser,
  type ItemBlock,
} from './media-blocks.js'
import { MEDIA_KEY } from './use-media.js'

const BLOCKS_KEY = [...MEDIA_KEY, 'blocks'] as const
const USERS_KEY = [...MEDIA_KEY, 'blockable-users'] as const
const SetAnswer = z.object({ itemId: z.string(), userIds: z.array(z.string()) })

type Client = ReturnType<typeof useCapClient>

async function run<S extends z.ZodType>(
  client: Client,
  action: string,
  input: Readonly<Record<string, unknown>>,
  schema: S,
): Promise<z.infer<S>> {
  const raw = await client.mutate('addons', 'custom', { addonId: MEDIA_ADDON_ID, action, input })
  return schema.parse(raw)
}

export function useItemBlocks(enabled: boolean): UseQueryResult<readonly ItemBlock[]> {
  const client = useCapClient()
  return useQuery({
    queryKey: BLOCKS_KEY,
    enabled,
    queryFn: async () => run(client, 'listItemBlocks', {}, ItemBlockListSchema),
  })
}

export function useBlockableUsers(enabled: boolean): UseQueryResult<readonly BlockUser[]> {
  const client = useCapClient()
  return useQuery({
    queryKey: USERS_KEY,
    enabled,
    queryFn: async () => run(client, 'listBlockableUsers', {}, BlockUserListSchema),
  })
}

export interface SetItemBlocks {
  readonly set: (itemId: string, userIds: readonly string[]) => Promise<void>
  readonly pending: boolean
}

/** Replaces one item's blocked set (empty unblocks it) and refreshes the lists that show it. */
export function useSetItemBlocks(): SetItemBlocks {
  const client = useCapClient()
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: async (input: { readonly itemId: string; readonly userIds: readonly string[] }) =>
      run(
        client,
        'setItemBlocks',
        { itemId: input.itemId, userIds: [...input.userIds] },
        SetAnswer,
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: BLOCKS_KEY }),
  })
  const set = useCallback(
    async (itemId: string, userIds: readonly string[]) => {
      await mutation.mutateAsync({ itemId, userIds })
    },
    [mutation],
  )
  return { set, pending: mutation.isPending }
}
