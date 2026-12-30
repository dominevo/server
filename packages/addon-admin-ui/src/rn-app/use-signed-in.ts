/**
 * Who is signed in, as the hub says it: rules about people are read against it. The viewer remounts
 * the app with a new query client for another person, so the answer is never somebody else's.
 */
import { useCapClient } from '@dominevo/viewer-kit'
import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { useHostSeen, useHubConnected } from '../dashboards/data/host'
import { PERSON } from './native-host'

const MeSchema = z.object({ id: z.string() })

/** `undefined` while the hub has not said, or cannot. */
export function useSignedInId(): string | undefined {
  const client = useCapClient()
  const seen = useHostSeen()
  const connected = useHubConnected()
  const me = useQuery({
    queryKey: ['dashboards', PERSON, 'me'],
    enabled: seen && connected,
    queryFn: async (): Promise<string | null> => {
      const parsed = MeSchema.safeParse(await client.query('auth', 'me', {}))
      return parsed.success ? parsed.data.id : null
    },
  })
  return me.data ?? undefined
}
