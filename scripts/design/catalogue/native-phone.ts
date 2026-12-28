/** The pictures of the iPhone: Home Screen, Lock Screen, Live Activities. */
import { limit, type NativeSpec } from './native-specs.js'

const SMALL_PHONE = { '': '', '-375': limit('on a small iPhone') }
const TITLE = { '': 'no title', '-title': 'with a title' }
const LANGUAGE = { en: '', it: limit('in Italian') }
const SIZE = { medium: 'Medium', large: 'Large' }
const FORMAT = { squares: 'icons', narrow: 'two columns', wide: 'one column' }

const iphone = (
  widget: string,
  group: string,
  picture: string,
  over: Partial<NativeSpec> = {},
): NativeSpec => ({ system: 'iphone', widget, group, picture, ...over })

export const PHONE_SPECS: readonly NativeSpec[] = [
  iphone('Value and gauge', 'Gauge, small', 'gauge-{style}-small-{look}', {
    holes: {
      style: {
        ring: 'Arc',
        'ring-marker': 'Arc with a marker',
        'ring-gradient': 'Arc with a gradient',
        full: 'Full ring',
        'full-value': 'Full ring in the colour of the value',
        bar: 'Bar',
        'bar-gradient': 'Bar with a gradient',
        zones: 'Bar with zones',
      },
    },
  }),
  iphone('Value and gauge', 'Trend, medium', 'spark-{style}-medium-{look}', {
    holes: {
      style: {
        line: 'Line',
        area: 'Filled line',
        extremes: 'Line with its lowest and highest',
        bars: 'Bars',
      },
    },
  }),
  iphone('Value and gauge', 'Every design', 'home-{look}', {
    name: 'Small and medium, in full colour',
    sheet: true,
  }),
  iphone('Value and gauge', 'Every design', 'home-tinted', {
    name: 'Small and medium, on a tinted Home Screen',
    sheet: true,
  }),
  iphone('Devices', 'Chosen by the app', 'levels/devices-{size}-{format}-{fill}-{look}', {
    holes: {
      size: SIZE,
      format: FORMAT,
      fill: { full: '', more: limit('more devices than fit') },
    },
  }),
  iphone('Devices', 'Climate devices', 'levels/thermostats-{format}-{language}-large-{look}', {
    name: 'Large',
    holes: { format: { grid: 'two columns', list: 'one column' }, language: LANGUAGE },
  }),
  iphone('Devices', 'Long names', 'levels/names-{icons}-{size}-{format}-{look}', {
    use: 'limit',
    holes: {
      icons: { hub: 'Colours of the hub', drawn: 'Colours of the drawings' },
      size: { medium: 'medium', large: 'large' },
      format: FORMAT,
    },
  }),
  iphone('Devices', 'Long names', 'levels/names-hub-controls-{language}-large-narrow-{look}', {
    use: 'limit',
    name: 'With all its controls, large, two columns',
    holes: { language: { en: 'in English', it: 'in Italian' } },
  }),
  iphone('Devices', 'Grid put together by hand', 'gridlayouts/{grid}{title}{phone}-{look}', {
    holes: {
      grid: {
        'medium-compact': 'Medium, compact',
        'medium-extended': 'Medium, extended',
        'medium-extended-wide': 'Medium, extended, one wide device',
        'large-compact': 'Large, compact',
        'large-extended': 'Large, extended',
      },
      title: TITLE,
      phone: SMALL_PHONE,
    },
  }),
  iphone(
    'Devices',
    'Grid put together by hand',
    'gridlayouts/large-extended-strips{title}-375-{look}',
    {
      use: 'limit',
      name: 'Large, extended, wide rows on a small iPhone',
      holes: { title: TITLE },
    },
  ),
  iphone('One device', 'Sizes', 'levels/device-{size}{content}-{look}', {
    holes: {
      size: SIZE,
      content: {
        '': 'one control',
        '-two-steppers': 'two controls',
        '-values': 'one control and its values',
      },
    },
  }),
  iphone('System', 'Home Screen', 'system/{view}', {
    sheet: true,
    holes: {
      view: {
        summary: 'Summary, every size',
        cluster: 'Cluster, every size',
        'recordings-10': 'Recordings, every size',
        'devices-small': 'Batteries, consumables and offline devices, small',
        'devices-medium': 'Batteries, consumables and offline devices, medium',
        'devices-large': 'Batteries, consumables and offline devices, large',
        'recordings-24': limit('Recordings of many cameras, and of cameras that wait'),
        states: limit('Old answers, nothing to say and no permission'),
        'smallest-phone': limit('On the smallest iPhone'),
        'truth-storage': limit('Storage that could not be read'),
        'truth-recordings': limit('Recordings that could not all be read'),
      },
    },
  }),
  iphone('System', 'Lock Screen', 'system/{view}', {
    sheet: true,
    holes: {
      view: {
        accessories: 'Line, circles and rectangles',
        'truth-accessories': limit('Something could not be read'),
      },
    },
  }),
  iphone('Calendar', 'Lock Screen, rectangular', 'lockcal-{state}', {
    holes: {
      state: {
        full: 'Next events of today',
        tomorrow: 'Nothing more today',
        it: limit('In Italian'),
      },
    },
  }),
  iphone('Live Activity', 'Lock Screen', 'live-lock-{look}', { name: 'Every state', sheet: true }),
  iphone('Live Activity', 'Dynamic Island', 'live-island', { name: 'Every state', sheet: true }),
]
