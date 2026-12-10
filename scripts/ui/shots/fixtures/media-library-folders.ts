/**
 * System -> Addons -> Settings -> Media library, the Folders and library-source fields
 * (`/system/addons?tab=settings&addon=media-library`). The form is the addon's REAL cluster schema,
 * hydrated with invented values, so a change to a field's type shows up here. Folder listings are
 * invented. List this area FIRST: `--fixtures media-library-folders,addon-settings-page,addon-settings-placement`.
 */
import { hydrateSchema } from '@dominevo/types'
import { MEDIA_LIBRARY_CLUSTER_SCHEMA } from '../../../../packages/addon-media-library/src/settings'
import { defineFixtures } from './_define'
import settingsPage from './addon-settings-page'
import placement from './addon-settings-placement'

const GB = 1000 ** 3

const VALUES: Readonly<Record<string, unknown>> = {
  folderRoots: '/media/tv\n/media/My Shows\n',
  videoRoots: '/media/home videos',
  seriesPathTo: '/media/tv',
  moviesPathTo: '/media/movies',
  plexPathTo: '/media/movies',
}

const TREE: Readonly<Record<string, readonly string[]>> = {
  '/': ['media', 'mnt', 'recordings'],
  '/media': ['My Shows', 'home videos', 'movies', 'tv'],
}

const listing = (path: string) => ({
  path,
  entries: (TREE[path] ?? []).map((name) => ({
    name,
    path: `${path === '/' ? '' : path}/${name}`,
  })),
  freeBytes: 2480 * GB,
  totalBytes: 3720 * GB,
})

const hydrated = hydrateSchema(MEDIA_LIBRARY_CLUSTER_SCHEMA, { ...VALUES })
const sectionIds = hydrated.sections.map((section) => section.id)

interface ScopedInput {
  readonly addonId?: string
  readonly cap?: string
  readonly scope?: string
}

function delegate(key: string, input: ScopedInput): unknown {
  const handler = placement.handlers[key]
  return typeof handler === 'function' ? handler(input) : handler
}

export default defineFixtures({
  area: 'media-library-folders',
  description:
    'The media library cluster settings, hydrated from the addon schema, with a browsable disk',
  handlers: {
    'nodes.topology': placement.handlers['nodes.topology'],
    'addonSettings.listSettingsIndex': (): unknown => {
      const base = settingsPage.handlers['addonSettings.listSettingsIndex']
      const answer: unknown = typeof base === 'function' ? base() : base
      const entries =
        typeof answer === 'object' &&
        answer !== null &&
        'entries' in answer &&
        Array.isArray(answer.entries)
          ? answer.entries
          : []
      return {
        errors: [],
        entries: [
          ...entries,
          {
            addonId: 'media-library',
            cap: 'media-library',
            scope: 'cluster',
            sectionId: 'folders',
            section: { title: 'Folders' },
            fieldKey: 'folderRoots',
            label: 'Folders to walk',
          },
        ],
      }
    },
    'addonSettings.listScopedSettings': (input: ScopedInput): unknown =>
      input.addonId === 'media-library'
        ? [{ cap: 'media-library', scope: 'cluster', sectionIds }]
        : delegate('addonSettings.listScopedSettings', input),
    'addonSettings.getScopedSettings': (input: ScopedInput): unknown =>
      input.addonId === 'media-library'
        ? { tabs: null, sections: hydrated.sections }
        : delegate('addonSettings.getScopedSettings', input),
    'filesystemBrowse.listAllowedRoots': ['/media', '/mnt'],
    'filesystemBrowse.browse': (input: { path: string }) => listing(input.path),
    'mut:filesystemBrowse.createDir': { ok: true },
  },
})
