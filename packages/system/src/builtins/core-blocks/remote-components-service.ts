/**
 * The `remote-layout-components` provider of core-blocks (D973): the built-in
 * palette of the remote template editor. The definitions are data in
 * `@dominevo/types` (the presets compose from the same entries); this is only
 * the door the cap opens on them.
 */
import {
  type IRemoteLayoutComponentsProvider,
  localizedBuiltinRemoteComponents,
  type RemoteLayoutComponent,
} from '@dominevo/types'
import { frameworkCatalogLookup } from '@dominevo/types/node'

export class RemoteComponentsService implements IRemoteLayoutComponentsProvider {
  async listComponents(): Promise<RemoteLayoutComponent[]> {
    // Served over the wire in both languages, so each is read from its own catalog.
    return localizedBuiltinRemoteComponents({
      en: frameworkCatalogLookup('en'),
      it: frameworkCatalogLookup('it'),
    })
  }
}
