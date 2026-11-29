/**
 * Stage 3: what no tool can do for the operator. Plain text, one item each.
 * The device and mesh items are derived from the code the rename changed.
 */
export interface ChecklistItem {
  readonly area: string
  readonly action: string
}

export const CHECKLIST: readonly ChecklistItem[] = [
  {
    area: 'container image',
    action:
      'Pull ghcr.io/dominevo/dominevo (and the agent image) and recreate every container from it; the old image name is gone and the container user and paths are renamed.',
  },
  {
    area: 'Unraid templates, Proxmox script, Compose',
    action:
      'Switch every CAMSTACK_* variable to DOMINEVO_*, the volume paths to /opt/dominevo-hub and the mounted key to /run/secrets/dominevo-master-key. These live outside the repository and nothing checks them.',
  },
  {
    area: 'master key mount',
    action:
      'The keychain key file is mounted at /run/secrets/camstack-master-key by the old container contract (packages/system/src/builtins/keychain/key-sources.ts): mount it at /run/secrets/dominevo-master-key. The container contract is changed by hand, in the Unraid template, the Proxmox script and the Compose example. The tool never moves the secret; pass the same file as masterKeyFiles when you run apply.',
  },
  {
    area: 'data directory name',
    action:
      'If the data directory itself is named with the old name (for example ./camstack-data or /opt/camstack-hub), apply never renames it because it may be a bind mount. Rename or remount it yourself once the node is stopped and the report is written; the inventory lists it.',
  },
  {
    area: 'Alexa Lambda',
    action:
      'Deploy the Lambda that sends x-dominevo-broker and x-dominevo-ingress (backup the function and keep the rollback first). Hub and Lambda must flip together; the hub no longer accepts the old headers.',
  },
  {
    area: 'Home Assistant component',
    action:
      'Update the HA component to the Dominevo release and restart Home Assistant; it talks to the hub with the renamed headers and URL prefixes.',
  },
  {
    area: 'sign-in',
    action:
      'Cookies, storage keys and the camstack:// scheme are renamed: every browser and every app signs in once more. Open apps keep working only after the update that registers dominevo://.',
  },
  {
    area: 'HomeKit',
    action:
      'Accessory identities are derived from renamed seeds: remove and re-pair the bridge/accessories in the Home app.',
  },
  {
    area: 'mDNS',
    action:
      'Discovery moved from _camstack._tcp (and _camstack-agent._tcp) to the _dominevo names. Migrate the hub and every agent in the same window, or they cannot see each other.',
  },
  {
    area: 'client devices (phones, viewers)',
    action:
      'Device client certificates carry camstack:credential:/camstack:user: SANs the new build does not recognise. Every enrolled phone and viewer listed by the inventory (notices.mustReenroll) must enrol again; there is no way to re-issue them from the hub.',
  },
  {
    area: 'mesh certificates',
    action:
      'Nothing to re-issue: trust is by the CA key and the issuer name is read from the existing CA certificate, so the new CA subject constants only apply to a CA created later. Restart each agent after the hub; the membership and pairing token types changed on the wire, not in storage.',
  },
  {
    area: 'viewer web app',
    action:
      'localStorage keys are renamed: clear site data once per browser. Redeploy the hosted PWA so it ships the renamed keys and the dominevo:// links.',
  },
  {
    area: 'leftover directories',
    action:
      'Delete /tmp/camstack-cache and any ./camstack-data once the node runs on the new paths (apply never deletes). Storage locations whose configured path still names them are listed under placesNamedInTheDatabase in the report: change those paths in the admin UI.',
  },
  {
    area: 'storage markers on other mounts',
    action:
      'apply copies .camstack-location to .dominevo-location on every storage root named by a storage location and reachable from the host (the old marker stays; delete it later). Roots listed under notices.storageRoots.unreachable in the report were not mounted or not writable: mount them, copy the marker by hand, or the recorder does not recognise the volume.',
  },
  {
    area: 'process classification',
    action:
      'Anything outside the repo that classifies processes by the install path /opt/camstack-hub (monitoring, Unraid user scripts) must use /opt/dominevo-hub.',
  },
  {
    area: 'addons installed on the node',
    action:
      'apply renames addons/@camstack to addons/@dominevo and rewrites package.json, but the compiled dist/ of those copies still imports @camstack/*. EVERY addon must be redeployed after apply (dominevo deploy <addon> for each, or let the node reinstall them from the registry) before the node is considered migrated.',
  },
  {
    area: 'old backups',
    action:
      'A backup directory gets its manifest renamed; an archive (.tgz, .tar) does not. Restoring an archive written before the migration needs its .camstack-backup-manifest.json entry renamed to .dominevo-backup-manifest.json first.',
  },
  {
    area: 'events.db and history.db',
    action:
      'Not rewritten: they hold telemetry that names addons by their old ids. New rows use the new ids; old history keeps the old ones.',
  },
  {
    area: 'verify',
    action:
      'Start the node, then check the boot log reads N/N runners running, the keychain reports unlocked, and a second run of this tool answers nothing-to-do.',
  },
]
