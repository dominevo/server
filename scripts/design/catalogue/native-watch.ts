/** The pictures of the Watch: complications, Live Activity, notification. */
import { limit, type NativeSpec } from './native-specs.js'

const MODE = { colour: '', hue: 'in the colour of the face' }
const FACE = {
  colour: 'In full colour',
  night: 'On a night face',
  dimmed: 'With the wrist down',
}
/** Points across; the two in the middle are the usual Watch, the last one a Lock Screen. */
const ROUND = {
  '47': '47 pt',
  '42': limit('42 pt, the smallest Watch'),
  '50': '50 pt',
  '76': '76 pt, the iPhone Lock Screen',
}
const WIDTH = { '197': '', '168': limit('on the narrowest Watch') }
const LANGUAGE = { en: '', it: limit('in Italian') }

const watch = (
  widget: string,
  group: string,
  picture: string,
  over: Partial<NativeSpec> = {},
): NativeSpec => ({ system: 'watch', widget, group, picture, ...over })

export const WATCH_SPECS: readonly NativeSpec[] = [
  watch('Complications', 'Places on a face', 'watch-design-{place}', {
    holes: {
      place: {
        accessoryCircular: 'Round',
        accessoryRectangular: 'Rectangular',
        accessoryCorner: 'Corner',
        accessoryInline: 'One line',
      },
    },
  }),
  watch('Complications', 'Gauges', 'watch-{style}', {
    holes: {
      style: { ring: 'Arc', full: 'Full ring with an icon', rectangular: 'Bar with zones' },
    },
  }),
  watch('Complications', 'Round arc', 'arc-{style}-{size}-{mode}', {
    holes: {
      style: {
        whole: 'Arc',
        coloured: 'Coloured arc',
        scale: 'Arc with a coloured scale',
        zones: 'Arc with zones',
        full: 'Full ring',
      },
      size: ROUND,
      mode: MODE,
    },
  }),
  watch('Complications', 'Round arc, values at the edge', 'arc-{value}-{size}-{mode}', {
    use: 'limit',
    holes: {
      value: {
        'no-value': 'No value',
        'no-minimum': 'No minimum',
        'at-minimum': 'At its minimum',
        'at-maximum': 'At its maximum',
        negative: 'Below zero',
        decimals: 'Ends with decimals',
        narrow: 'Ends close to each other',
        'same-whole': 'Ends that round to the same number',
        'two-figures': 'Two figures and a decimal',
        percent: 'Per cent',
        pressure: 'Four figures',
      },
      size: { '47': '47 pt', '42': '42 pt', '50': '50 pt', '76': '76 pt' },
      mode: MODE,
    },
  }),
  watch('Complications', 'Rectangular arc', 'wide-{value}-{width}-{mode}', {
    holes: {
      value: { decimals: 'Ends with decimals', pressure: 'Four figures' },
      width: { '178': '', '150': limit('on the smallest Watch') },
      mode: MODE,
    },
  }),
  watch('Complications', 'Every style', 'styles-{style}-{face}', {
    sheet: true,
    holes: {
      style: {
        value: 'Value',
        gauge: 'Gauge',
        coloured: 'Coloured arc',
        zones: 'Zones',
        line: 'Trend',
        list: 'List',
      },
      face: {
        colour: 'in full colour',
        night: 'on a night face',
        dimmed: 'with the wrist down',
      },
    },
  }),
  watch('Complications', 'Every design', 'watch-{place}-{face}', {
    sheet: true,
    holes: { face: FACE, place: { round: 'round', wide: 'rectangular' } },
  }),
  watch('Live Activity', 'Smart Stack', 'live-watch', { name: 'Every state', sheet: true }),
  watch('Notification', 'Alarm', 'watch-alarm-{state}-{language}-{width}', {
    sheet: true,
    holes: {
      state: {
        '1-ask': 'Before a press',
        '2-after': 'After a press',
        '3-failed': limit('A press that failed'),
        '4-other': limit('Many modes, long names and refusals'),
        '5-missed': limit('Opened later'),
      },
      language: LANGUAGE,
      width: WIDTH,
    },
  }),
  watch('Notification', 'Buttons', 'watch-actions-{state}-{width}', {
    sheet: true,
    holes: {
      state: {
        '1-count': 'From four buttons to none',
        '2-names': 'Long names, and more than fit',
        '4-after': 'After a press',
        '3-large-rtl': limit('Large text, and right to left'),
      },
      width: {
        '197': '',
        '168': limit('on a narrow Watch'),
        '130': limit('on the narrowest Watch'),
      },
    },
  }),
  watch('Notification', 'Review of a picture', 'watch-{what}-{width}', {
    sheet: true,
    holes: {
      what: { review: 'What was seen', count: 'How many were counted' },
      width: WIDTH,
    },
  }),
  watch('Notification', 'Rows', 'watch-rows', {
    use: 'limit',
    name: 'Long texts',
    sheet: true,
  }),
]
