/** The pictures of the expanded notification. */
import { limit, type NativeSpec } from './native-specs.js'

const notification = (
  widget: string,
  group: string,
  picture: string,
  over: Partial<NativeSpec> = {},
): NativeSpec => ({ system: 'notification', widget, group, picture, ...over })

const alarm = (
  group: string,
  states: Readonly<Record<string, string>>,
  use?: 'limit',
): NativeSpec =>
  notification('Alarm', group, '{state}-{look}', {
    holes: { state: states },
    ...(use !== undefined && { use }),
  })

export const NOTIFICATION_SPECS: readonly NativeSpec[] = [
  alarm('State of the alarm', {
    '7a-disarmed': 'Off',
    '7b-arming': 'About to turn on',
    '7c-armed-home': 'On, at home',
    '3-armed': 'On, away',
    '7d-pending': 'Waiting for the code',
    '7e-triggered': 'Triggered, with the modes',
    '4-triggered': 'Triggered',
    '2-arm-refused': 'Refused: something is open',
    '7f-refused': 'Refused, with the other modes',
    '1-disarmed': 'Off, three modes',
    '1f-one-mode': 'Off, one mode',
  }),
  alarm('After a press', {
    '1b-sending': 'Mode on its way',
    '1c-sent': 'Mode sent',
    '7i-mode-sent': 'Mode sent while triggered',
    '4b-disarm-sent': 'Turned off',
    '4c-exclude-sent': 'Device left out',
  }),
  alarm(
    'A press that failed',
    {
      '1d-unanswered': 'Mode: no answer',
      '1e-refused': 'Mode: refused',
      '1g-not-sent': 'Mode: not sent',
      '7g-already-in-mode': 'Mode: already in it',
      '7h-no-longer-disarmed': 'Mode: no longer off',
      '7m-outside-schedule': 'Mode: outside its hours',
      '4d-disarm-expired': 'Turn off: too late',
      '4g-disarm-failed': 'Turn off: failed',
      '4h-disarm-unanswered': 'Turn off: no answer',
      '4i-disarm-used': 'Turn off: already pressed',
      '4j-back-in-the-menu': 'Turn off: the iPhone was locked',
    },
    'limit',
  ),
  alarm(
    'Long names, large text, small iPhone',
    {
      '4e-long-name': 'A long name',
      '4f-no-device-name': 'No name of the device',
      '5-small-iphone': 'Triggered, small iPhone',
      '5b-small-iphone-modes': 'Modes, small iPhone',
      '6-accessibility2-modes': 'Modes, large text',
      '6b-accessibility2-triggered': 'Triggered, large text',
      '6c-accessibility2-unanswered': 'No answer, large text',
      '6d-accessibility2-disarm-unanswered': 'Turn off without an answer, large text, small iPhone',
      '7j-large-text': 'Triggered with the modes, large text',
      '7k-large-text-small-iphone': 'Modes, large text, small iPhone',
      '7l-german': 'A language the app does not have',
    },
    'limit',
  ),
  notification('Calendar', 'Events', 'calendar-{event}-{look}', {
    holes: {
      event: {
        timed: 'An event with a time',
        'all-day': 'An event of a whole day',
        digest: 'The events of the day',
        'timed-rtl': limit('An event with a time, right to left'),
        'digest-rtl': limit('The events of the day, right to left'),
      },
    },
  }),
  notification('Calendar', 'Large text', 'calendar-{event}-{look}-large', {
    use: 'limit',
    looks: { dark: 'dark' },
    holes: {
      event: {
        timed: 'An event with a time',
        'all-day': 'An event of a whole day',
        digest: 'The events of the day',
      },
    },
  }),
  notification('Calendar', 'Six events', 'six-{text}-{look}', {
    looks: { dark: 'dark' },
    holes: {
      text: {
        default: 'Usual text',
        accessibility3: limit('Large text'),
        accessibility5: limit('Largest text'),
      },
    },
  }),
  notification('List with pages', 'Pages', '{list}-page{page}-{look}', {
    holes: {
      list: {
        'paged-two-lists': 'Two lists',
        both: 'List and figures',
        'paged-vectors': 'List of rows',
        uncounted: 'List without a count',
      },
      page: { '1': 'first page', '2': 'second page', '3': 'third page' },
    },
  }),
  notification('List with pages', 'Large text', '{list}-large-{look}', {
    use: 'limit',
    holes: {
      list: {
        'paged-two-lists': 'Two lists',
        both: 'List and figures',
        'paged-vectors': 'List of rows',
        uncounted: 'List without a count',
      },
    },
  }),
  notification('List with pages', 'Right to left', '{list}-rtl-{look}', {
    use: 'limit',
    looks: { dark: 'dark' },
    holes: {
      list: {
        'paged-two-lists': 'Two lists',
        both: 'List and figures',
        'paged-vectors': 'List of rows',
        uncounted: 'List without a count',
      },
    },
  }),
  notification('Question', 'An answer to choose', '{language}-{state}-{look}', {
    holes: {
      state: {
        question: 'Asked',
        right: 'Right answer',
        wrong: 'Wrong answer',
        'preposition-reveal': 'Second question, answer shown',
        end: 'Finished',
      },
      language: { en: '', it: limit('in Italian') },
    },
  }),
  notification('Question', 'Large text', 'it-right-dark-accessibility2', {
    use: 'limit',
    name: 'Right answer, in Italian',
  }),
]
