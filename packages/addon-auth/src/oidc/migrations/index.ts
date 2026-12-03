import type { AddonMigration } from '@dominevo/types'
import {
  OIDC_SECRETS_OWNER,
  REHOME_GROUP_SECRETS_ID,
  type RehomeSecretPorts,
  rehomeGroupSecrets,
} from './rehome-group-secrets.js'

/** `hub/2026-12-03-records-group-owner-rehome`, named here because an addon never imports the hub. */
const HUB_REHOME_ID = 'hub/2026-12-03-records-group-owner-rehome'

export { REHOME_GROUP_SECRETS_ID } from './rehome-group-secrets.js'
export type { RehomeSecretPorts } from './rehome-group-secrets.js'

/**
 * The `auth-oidc` catalogue (D987). It runs after the hub migration
 * `hub/2026-12-03-records-group-owner-rehome`, which moves the rows into this addon's kind: the hub
 * catalogue is applied when `sqlite-settings` opens its file, before any addon can boot, so an
 * addon never sees a state in which the hub step is still pending.
 */
export const ADDON_MIGRATIONS: readonly AddonMigration<RehomeSecretPorts>[] = [
  {
    meta: {
      id: REHOME_GROUP_SECRETS_ID,
      owner: OIDC_SECRETS_OWNER,
      level: 'addon-state',
      seq: 1,
      // The hub step moves the rows into this addon's kind; before it lands the kind is empty and
      // this step would read nothing and record itself applied.
      dependsOn: [HUB_REHOME_ID],
      store: 'settings',
      scope: 'cluster',
      // A provider whose secret did not move keeps its old marker and the sign-in button stays
      // off; the step names it, and the operator can re-enter the secret. It must not stop the
      // hub's sign-in methods from loading.
      onFailure: 'tolerate',
      bodyKind: 'procedure',
      description:
        'Re-file the client secret of every OIDC provider row saved under the runner group owner under this addon',
      fixtureMark: 'a provider row with no secret (a public client), which the move must not touch',
    },
    procedure: rehomeGroupSecrets,
  },
]
