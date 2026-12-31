/**
 * The entries of the two builds that write one file per entry or per module. A plain module, so
 * the spec of the exports map reads them without loading the build.
 */
export const entries: Record<string, string> = {
  index: 'src/index.ts',
  node: 'src/node.ts',
  // Lightweight addon-authoring/runner entry — avoids the full schema barrel
  // (~47MB heap per process). See src/addon.ts.
  addon: 'src/addon.ts',
  // Dependency-free enums (EventCategory, EventSourceType) — a runtime entry
  // small enough for CLIENT bundles (the RN/Expo viewer imports the bus
  // categories from here without dragging the schema barrel into Metro).
  enums: 'src/enums/index.ts',
  // Node palette ids + assignNodeColorId — small entry for store schemas and UI.
  'node-color': 'src/node-color.ts',
  // Table + conversion only (no zod) — the device-template render worker's unit filter.
  'units-lean': 'src/units-lean.ts',
  // Filter/global/variable catalogue — the render worker reads argument caps
  // from here without loading the types barrel (D453).
  'device-template-catalogue': 'src/device-template-catalogue.ts',
  // The capability of the addons that offer notification rules: its schemas stay out of `addon`,
  // which every forked runner loads (D28).
  'notification-source': 'src/notification-source.ts',
  // The live and playback protocol, for the player page: zod and its own code, not the barrel.
  'media-protocol': 'src/media-protocol/index.ts',
  // Test doubles for addon authors (fakeAddonContext) — bundles the tRPC
  // client, so it stays off the root entry.
  testing: 'src/testing.ts',
}

/** `vite.esm.config.ts`: the same, and the client entry, which the flat build of the rest leaves out. */
export const esmEntries: Record<string, string> = { ...entries, client: 'src/client.ts' }
