/**
 * calendar-gate — what the app shows for the session's `calendars.view` state. Until the hub says who this session is,
 * nothing is claimed (a blank page, never a refusal); a read that failed is an error, never a refusal; only `denied`
 * says the app is not for this account.
 */
export type CalendarGateView = 'content' | 'blank' | 'denied' | 'error'

export function gateView(state: 'pending' | 'granted' | 'denied' | 'unavailable'): CalendarGateView {
  switch (state) {
    case 'granted':
      return 'content'
    case 'denied':
      return 'denied'
    case 'unavailable':
      return 'error'
    case 'pending':
      return 'blank'
  }
}
