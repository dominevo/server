/**
 * use-item-blocks — the admin-only item-block actions (`listItemBlocks`, `listBlockableUsers`,
 * `setItemBlocks`), called through the hub's custom-action dispatcher. Every hook takes `enabled`:
 * a non-admin never asks. Answers are parsed; a malformed answer is an error, never an empty list.
 */
import { useCallback } from 'react'
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useCapClient } from '@dominevo/viewer-kit'
import {
  MEDIA_ADDON_ID,
  parseBlockUsers,
  parseItemBlocks,
  parseSetAnswer,
  type BlockUser,
  type ItemBlock,
} from './media-blocks.js'
import { MEDIA_KEY } from './use-media.js'

const BLOCKS_KEY = [...MEDIA_KEY, 'blocks'] as const
const USERS_KEY = [...MEDIA_KEY, 'blockable-users'] as const

type Client = ReturnType<typeof useCapClient>

async function run<T>(
  client: Client,
  action: string,
  input: Readonly<Record<string, unknown>>,
  parse: (raw: unknown) => T | null,
): Promise<T> {
  const raw = await client.mutate('addons', 'custom', { addonId: MEDIA_ADDON_ID, action, input })
  const parsed = parse(raw)
  if (parsed === null) throw new Error(`malformed answer to ${action}`)
  return parsed
}

export function useItemBlocks(enabled: boolean): UseQueryResult<readonly ItemBlock[]> {
  const client = useCapClient()
  return useQuery({
    queryKey: BLOCKS_KEY,
    enabled,
    queryFn: async () => run(client, 'listItemBlocks', {}, parseItemBlocks),
  })
}

export function useBlockableUsers(enabled: boolean): UseQueryResult<readonly BlockUser[]> {
  const client = useCapClient()
  return useQuery({
    queryKey: USERS_KEY,
    enabled,
    queryFn: async () => run(client, 'listBlockableUsers', {}, parseBlockUsers),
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
        parseSetAnswer,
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
