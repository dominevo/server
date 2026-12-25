/** chat-answerer — who will answer, from what the kit says: drawn before anything is sent. */
import type { AiAvailability, AiReach, AiUnavailableReason } from '@dominevo/viewer-kit'

export type Who = 'device' | 'hub'

export type Answerer =
  /** Nobody has said yet. */
  | { readonly kind: 'checking' }
  /** Can be asked now; an online service still asks for consent at the first message. */
  | { readonly kind: 'ready'; readonly who: Who }
  | { readonly kind: 'preparing'; readonly who: Who }
  | { readonly kind: 'none'; readonly reason: AiUnavailableReason }

export function whoOf(reach: AiReach): Who {
  return reach === 'device' ? 'device' : 'hub'
}

export function answererOf(availability: AiAvailability): Answerer {
  switch (availability.state) {
    case 'available':
    case 'consent-needed':
      return { kind: 'ready', who: whoOf(availability.reach) }
    case 'preparing':
      return { kind: 'preparing', who: whoOf(availability.reach) }
    case 'unavailable':
      return { kind: 'none', reason: availability.reason }
    case 'unknown':
      return { kind: 'checking' }
  }
}
