/**
 * System -> Addon settings (planning#897): the settings index the page's addon list is built from.
 * Addons with cluster settings, one of them also drawn by a feature page (History). The forms
 * themselves come from `addon-settings-placement`.
 *
 * List this area FIRST: `--fixtures addon-settings-page,addon-settings-placement,pipeline-cluster`.
 */
import { defineFixtures } from './_define'

const model = (sectionId: string, title: string, fieldKey: string, label: string) => ({
  addonId: 'model-studio',
  cap: 'custom-model-registry',
  scope: 'cluster',
  sectionId,
  section: { title },
  fieldKey,
  label,
})

export default defineFixtures({
  area: 'addon-settings-page',
  description: 'Settings index behind the Addon settings page list',
  handlers: {
    'addonSettings.listSettingsIndex': {
      errors: [],
      entries: [
        model('frigate-plus', 'Model catalog', 'plusCatalogPlusApiKey', 'Catalog API key'),
        {
          addonId: 'osd-manager',
          cap: 'osd-manager',
          scope: 'cluster',
          sectionId: 'osd-manager',
          section: { title: 'OSD Manager' },
          fieldKey: 'tickSeconds',
          label: 'Tick',
        },
        {
          addonId: 'pipeline-analytics',
          cap: 'pipeline-analytics',
          scope: 'cluster',
          sectionId: 'prune-windows',
          section: { title: 'Prune windows' },
          fieldKey: 'eventPruneDays',
          label: 'Event prune (days)',
        },
        {
          addonId: 'pipeline-analytics',
          cap: 'face-gallery',
          scope: 'cluster',
          sectionId: 'face-recognition',
          section: { title: 'Face recognition' },
          fieldKey: 'similarityThreshold',
          label: 'Similarity threshold',
        },
        {
          // A feature page (History) also draws this one; the page lists the addon all the same.
          addonId: 'device-history',
          cap: 'device-history',
          scope: 'cluster',
          sectionId: 'retention',
          section: { title: 'Retention' },
          fieldKey: 'rawDays',
          label: 'Raw points (days)',
        },
        {
          addonId: 'recorder',
          cap: 'recording',
          scope: 'node',
          sectionId: 'retention',
          section: { title: 'Retention' },
          fieldKey: 'keepDays',
          label: 'Keep recordings',
        },
      ],
    },
  },
})
