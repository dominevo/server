/**
 * The look section of a notifier group's editor (planning#1259 S2.4): the group has an app member
 * (`hasAppMember`, derived on read), a colour, a glyph and an image on the artifact store, and the
 * look catalogue answers `notificationGroups.presets`. Open the editor with
 * `--route "/notifications?tab=targets" --step 'click:td >> text=Everyone'`
 * (`--fixtures notification-groups-look`). The image bodies are served by the harness.
 */
import base from './notification-groups'
import { defineFixtures } from './_define'

const ORIGINAL = 'art_AAAAAAAAAAAAAAAAAAAAAA'
const SQUARE = 'art_BBBBBBBBBBBBBBBBBBBBBB'

type Instance = { readonly id: string; readonly formValues: Readonly<Record<string, unknown>> }
type ListHandler = (input: { addonId: string; id: string | null }) => readonly Instance[]

const listBase = base.handlers['integrationInstances.listInstances'] as ListHandler

export default defineFixtures({
  area: 'notification-groups-look',
  description: 'The group editor with the look section shown: colour, glyph, image and presets',
  handlers: {
    ...base.handlers,
    'integrationInstances.listInstances': (i: { addonId: string; id: string | null }) =>
      listBase(i).map((instance) =>
        instance.id === 'group-everyone'
          ? {
              ...instance,
              formValues: {
                ...instance.formValues,
                hasAppMember: true,
                glyph: 'bell',
                color: '#17A2B8',
                image: {
                  artifactId: SQUARE,
                  original: { artifactId: ORIGINAL, crop: { x: 0.2, y: 0, size: 0.8 } },
                },
              },
            }
          : instance,
      ),
    'notificationGroups.presets': {
      presets: [
        { id: 'dominevo', name: 'Dominevo', glyph: 'bell', color: '#17A2B8', family: 'dominevo' },
        {
          id: 'service-a',
          name: 'Service A',
          glyph: 'gear',
          color: '#E57000',
          family: 'service',
          imageUrl: 'https://example.com/logo-a.png',
        },
        { id: 'service-b', name: 'Service B', color: '#6F42C1', family: 'service' },
      ],
    },
    'mut:notificationGroups.importImageUrl': { ok: false, reason: 'url-unreachable' },
  },
})
