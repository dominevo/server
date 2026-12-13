/**
 * integrations-api — the Integrations section's hub reads and writes, each a method that already exists
 * and that the web Admin calls the same way. The list is `integrations.list`; one instance is asked of
 * its PROVIDER (`integrationInstances.*`, reached with the pinned `addonId`), which only answers while
 * the addon runs, so those reads are not sent to a provider that is down.
 */
import { useCapMutation, type KitMutationResult } from '@dominevo/viewer-kit'
import { useAdminRead, type AdminRead } from '../shared/admin-read.js'
import { parseInstanceForm, type InstanceForm } from './instance-form-model.js'
import {
  parseDescription,
  parseDevices,
  parseInstance,
  parseIntegrations,
  parseProviderTypes,
  type DeviceRow,
  type InstanceDescription,
  type InstanceRecord,
  type IntegrationRow,
  type ProviderMode,
  type ProviderType,
} from './integrations-schemas.js'

const LIST_REFRESH_MS = 30_000
const DEVICES_REFRESH_MS = 30_000
const DEVICES_DEADLINE_MS = 30_000
const TYPES_STALE_MS = 60_000
/** The whole fleet in its small shape: the entry the device counts and the device lists share. */
const SLIM_FLEET = { projection: 'slim' }

export interface IntegrationsData {
  readonly integrations: AdminRead<readonly IntegrationRow[]>
  readonly types: AdminRead<readonly ProviderType[]>
  readonly devices: AdminRead<readonly DeviceRow[]>
  readonly reloadAll: () => void
}

export function useIntegrationsData(): IntegrationsData {
  const integrations = useAdminRead('integrations', 'list', undefined, parseIntegrations, {
    refetchIntervalMs: LIST_REFRESH_MS,
  })
  const types = useAdminRead('integrations', 'getAvailableTypes', undefined, parseProviderTypes, {
    staleTimeMs: TYPES_STALE_MS,
  })
  const devices = useAdminRead('deviceManager', 'listAll', SLIM_FLEET, parseDevices, {
    refetchIntervalMs: DEVICES_REFRESH_MS,
    deadlineMs: DEVICES_DEADLINE_MS,
  })
  const reloadAll = (): void => {
    integrations.reload()
    types.reload()
    devices.reload()
  }
  return { integrations, types, devices, reloadAll }
}

/** The provider's record of one instance: its status and its stored form values. */
export function useInstance(
  addonId: string,
  id: string,
  enabled: boolean,
): AdminRead<InstanceRecord> {
  return useAdminRead('integrationInstances', 'getInstance', { addonId, id }, parseInstance, {
    enabled,
  })
}

/** What the provider's instances are: its kinds, and whether a test really asks the remote. */
export function useDescription(addonId: string, enabled: boolean): AdminRead<InstanceDescription> {
  return useAdminRead('integrationInstances', 'describe', { addonId }, parseDescription, {
    enabled,
    staleTimeMs: TYPES_STALE_MS,
  })
}

export interface FormTarget {
  readonly addonId: string
  /** `null` is the create form. */
  readonly id: string | null
  /** The create form of a provider may differ per wizard mode. */
  readonly mode?: ProviderMode
}

/** The form of one instance, or the create form of a provider. */
export function useInstanceForm(target: FormTarget, enabled: boolean): AdminRead<InstanceForm> {
  return useAdminRead('integrationInstances', 'instanceFormSchema', target, parseInstanceForm, {
    enabled,
  })
}

export interface RestartAddonInput {
  readonly addonId: string
}
/** Restart the provider addon: every instance it serves reconnects. One-shot. */
export function useRestartAddon(): KitMutationResult<unknown, RestartAddonInput> {
  return useCapMutation<RestartAddonInput, unknown>('addons', 'restartAddon')
}

export interface TestInstanceInput {
  readonly addonId: string
  readonly id: string
  readonly values: Readonly<Record<string, unknown>>
}
/** Ask the remote with the stored settings. One-shot, changes nothing. */
export function useTestInstance(): KitMutationResult<unknown, TestInstanceInput> {
  return useCapMutation<TestInstanceInput, unknown>('integrationInstances', 'testInstance')
}

export interface UpdateInstanceInput {
  readonly addonId: string
  readonly id: string
  readonly name?: string
  readonly values: Readonly<Record<string, unknown>>
}
export function useUpdateInstance(): KitMutationResult<unknown, UpdateInstanceInput> {
  return useCapMutation<UpdateInstanceInput, unknown>('integrationInstances', 'updateInstance')
}

export interface CreateInstanceInput {
  readonly addonId: string
  readonly name: string
  readonly kind?: string
  readonly values: Readonly<Record<string, unknown>>
}
/** The one create door: the hub tests the values, mints the id and writes the integration. */
export function useCreateInstance(): KitMutationResult<unknown, CreateInstanceInput> {
  return useCapMutation<CreateInstanceInput, unknown>('integrationInstances', 'createInstance')
}
