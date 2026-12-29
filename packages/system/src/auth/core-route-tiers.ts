/**
 * The tier of every hand-written core tRPC route that has no capability entry
 * (planning#857). A cap method's tier is its `METHOD_ACCESS_MAP` row; a core
 * route has none, so it is pinned HERE, by path, and a route missing from this
 * table is REFUSED (fail closed) — authentication alone is never a tier.
 *
 *   - `authenticated`: any verified, non-share principal (the caller's own
 *     account surface, event reads the router projects per principal).
 *   - `admin`: the admin scope `'*'` only; a viewer never passes it.
 *
 * `core-route-tiers.spec.ts` builds the real router and fails when a core
 * route is neither here nor public, or when this table names a route that no
 * longer exists.
 */
export type CoreRouteTier = 'authenticated' | 'admin'

const AUTHENTICATED_CORE_ROUTES: readonly string[] = [
  'notifications.getRouting',
  'eventBusProxy.getRecent',
  'systemEvents.getRecent',
  'systemEvents.subscribe',
  'live.recentSystemEvents',
  'live.onEvent',
  'live.onDeviceEvent',
  'mcp.listTools',
  'preferences.get',
  'preferences.put',
  'preferences.delete',
  'preferences.changedSince',
  'auth.createHandoffCode',
  'auth.me',
  'auth.setOwnLanguage',
  'auth.deviceAccess',
  'auth.getHubIdentity',
  'auth.changeOwnPassword',
  'auth.setupOwnTotp',
  'auth.confirmOwnTotp',
  'auth.disableOwnTotp',
  'auth.getOwnTotpStatus',
  'auth.beginOwnPasskeyRegistration',
  'auth.finishOwnPasskeyRegistration',
  'auth.listOwnPasskeys',
  'auth.removeOwnPasskey',
  'auth.getOwnPasskeySecondFactorPreference',
  'auth.setOwnPasskeySecondFactorPreference',
  'auth.logout',
  'auth.listOwnSessions',
  'auth.revokeOwnSession',
  'auth.cliLoginDescribe',
  'auth.cliLoginApprove',
  'auth.cliLoginDeny',
  'auth.cliLoginPending',
  'auth.listOwnDeviceCredentials',
  'auth.revokeOwnDeviceCredential',
  'auth.deviceEnrollProofFromReauth',
  'auth.deviceEnrollProofFromHandoff',
  'auth.enrollSelf',
  'auth.reauthBeginPasskey',
  'auth.reauthenticate',
  'auth.mintToken',
  'auth.mintSocketTicket',
  'auth.openMediaChannel',
  'auth.listTokens',
  'auth.extendToken',
  'auth.revokeToken',
  'auth.listLinkableProviders',
  'auth.beginExternalLink',
  'auth.completeExternalLink',
  'auth.createBrowserHandoff',
  'auth.listOwnExternalIdentities',
  'auth.unlinkOwnExternalIdentity',
]

const ADMIN_CORE_ROUTES: readonly string[] = [
  'notifications.setRouting',
  'addonSettingsRaw.getGlobal',
  'addonSettingsRaw.getDeviceOverrides',
  'eventBusProxy.emit',
  'repl.execute',
  'repl.completions',
  'capabilities.listCapabilities',
  'capabilities.getCapability',
  'capabilities.setActiveSingleton',
  'capabilities.clearSingletonNodeOverride',
  'capabilities.setCollectionEnabledProviders',
  'logs.query',
  'logs.sources',
  'logs.clear',
  'logs.subscribe',
  'streamProbe.probe',
  'streamProbe.probeField',
  'hwaccel.resolve',
  'hwaccel.resolveForNode',
  'hwaccel.resolveAll',
  'clusterNodes.repairNodeAddons',
  'clusterNodes.forgetNode',
  'certificates.listHttpsCertificates',
  'certificates.renewHttpsOnNode',
  'certificates.getMeshCertificates',
  'certificates.renewMeshOnNode',
  'certificates.revokeMeshOnNode',
  'apiCatalog.list',
  'apiCatalog.inputSchema',
  'agentPairing.listDiscoveredAgents',
  'agentPairing.addAgentByAddress',
  'agentPairing.beginPairing',
  'agentPairing.getPairing',
  'agentPairing.listPairings',
  'agentPairing.confirmPairing',
  'agentPairing.rejectPairing',
  'agentPairing.unpairAgent',
  'auth.previewScope',
  'auth.listSessions',
  'auth.revokeSessions',
  'auth.listAuthAudit',
  'auth.revokeCredentials',
  'auth.usersWhoSeeDevice',
  // The hub's own addons only: each answers for the person behind a ticket the hub made.
  'mcp.functionsFor',
  'mcp.callFor',
]

export const CORE_ROUTE_TIERS: ReadonlyMap<string, CoreRouteTier> = new Map<string, CoreRouteTier>([
  ...AUTHENTICATED_CORE_ROUTES.map((path): [string, CoreRouteTier] => [path, 'authenticated']),
  ...ADMIN_CORE_ROUTES.map((path): [string, CoreRouteTier] => [path, 'admin']),
])
