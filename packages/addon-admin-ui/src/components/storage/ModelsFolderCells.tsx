/**
 * What a row of the AI models folder shows (one per node, D1322) in place of the state of an
 * ordinary location: whether new models still arrive, the folder, and the disk with its limit. The
 * system keeps these rows, so there is nothing here to switch, drain or delete.
 */
import { MODELS_LOCATION_TYPE, type StorageLocation } from '@dominevo/types'
import { Badge, useNodesDirectory } from '@dominevo/ui-library'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { formatBytes } from '../../lib/format-size'
import { LocationCapacityBar } from './LocationCapacityBar'
import {
  type ModelsFolderFacts,
  type ModelsFolderState,
  modelsFolderFacts,
} from './models-location'
import { LOCATION_FACTS_POLL_MS, useStorageLocationFacts } from './use-storage-location-facts'

interface ModelsFolder {
  readonly location: StorageLocation
  readonly facts: ModelsFolderFacts
}

/** The folder behind a row; `null` while the locations have not answered. */
function useModelsFolder(id: string): ModelsFolder | null {
  const { locations } = useStorageLocationFacts()
  const directory = useNodesDirectory(undefined, { refetchInterval: LOCATION_FACTS_POLL_MS }).data
  const location = locations.find((l) => l.id === id && l.type === MODELS_LOCATION_TYPE)
  return location === undefined ? null : { location, facts: modelsFolderFacts(location, directory) }
}

const STATE_VARIANT: Readonly<Record<ModelsFolderState, 'success' | 'warning' | 'default'>> = {
  ready: 'success',
  short: 'warning',
  unknown: 'default',
  offline: 'default',
  removed: 'default',
}

export function ModelsFolderStatus({ id }: { readonly id: string }): ReactElement | null {
  const { t } = useTranslation()
  const folder = useModelsFolder(id)
  if (folder === null) return null
  const label: Readonly<Record<ModelsFolderState, string>> = {
    ready: t('system.storage.models.ready', 'Ready'),
    short: t('system.storage.models.short', 'Low space'),
    unknown: t('system.storage.models.unknown', 'No data'),
    offline: t('system.storage.models.offline', 'Node offline'),
    removed: t('system.storage.models.removed', 'Node removed'),
  }
  const { state } = folder.facts
  return <Badge variant={STATE_VARIANT[state]}>{label[state]}</Badge>
}

/** Below the limit: what stops, and what to do about it. */
function ShortNote({ facts }: { readonly facts: ModelsFolderFacts }): ReactElement | null {
  const { t } = useTranslation()
  const { state, freeBytes, limitBytes } = facts
  if (state !== 'short' || freeBytes === null || limitBytes === null) return null
  return (
    <p className="max-w-md text-caption text-warning">
      {t(
        'system.storage.models.shortNote',
        'New models are not downloaded: {{free}} free, {{limit}} to keep free. Free some space or lower this limit.',
        { free: formatBytes(freeBytes), limit: formatBytes(limitBytes) },
      )}
    </p>
  )
}

/** The figures as words, each one only when it is known; an unread disk is said, never a zero.
 * Below the limit the note already says how much is free and how much to keep. */
function useFigures(facts: ModelsFolderFacts): readonly string[] {
  const { t } = useTranslation()
  const { heldBytes, freeBytes, limitBytes, state } = facts
  const held =
    heldBytes === null
      ? null
      : t('system.storage.models.held', 'Models {{size}}', { size: formatBytes(heldBytes) })
  if (state === 'short') return held === null ? [] : [held]
  return [
    held,
    freeBytes === null
      ? t('storage.locationCapacityBar.capacityUnknown', 'Capacity unknown')
      : t('system.storage.models.free', '{{size}} free', { size: formatBytes(freeBytes) }),
    limitBytes === null
      ? null
      : t('system.storage.models.limit', 'Keep free {{limit}}', {
          limit: formatBytes(limitBytes),
        }),
  ].filter((part) => part !== null)
}

/** The disk, what the models hold on it and the limit. Without a disk there is no bar to draw. */
export function ModelsFolderCapacity({ id }: { readonly id: string }): ReactElement | null {
  const folder = useModelsFolder(id)
  return folder === null ? null : <FolderCapacity folder={folder} />
}

function FolderCapacity({ folder }: { readonly folder: ModelsFolder }): ReactElement {
  const { location, facts } = folder
  const figures = useFigures(facts)
  return (
    <div className="min-w-0 space-y-1 whitespace-normal sm:min-w-48">
      {facts.freeBytes === null ? (
        <p className="text-caption text-foreground-subtle">{figures.join(' · ')}</p>
      ) : (
        <LocationCapacityBar location={location} ownedBytes={facts.heldBytes} />
      )}
      <ShortNote facts={facts} />
    </div>
  )
}

/** A phone hides the capacity column: the same figures in one line. */
function PhoneFigures({ folder }: { readonly folder: ModelsFolder }): ReactElement {
  const figures = useFigures(folder.facts)
  return (
    <div className="font-normal sm:hidden">
      <p className="text-caption text-foreground-subtle">{figures.join(' · ')}</p>
      <ShortNote facts={folder.facts} />
    </div>
  )
}

/** The node and its folder. A name the system gave already says the node. */
export function ModelsFolderPath({ id }: { readonly id: string }): ReactElement | null {
  const folder = useModelsFolder(id)
  if (folder === null) return null
  const { location, facts } = folder
  const parts = [location.namedBySystem === true ? null : facts.nodeName, facts.path]
  return (
    <span className="break-words text-caption font-normal text-foreground-subtle">
      {parts.filter((part) => part !== null).join(' · ')}
    </span>
  )
}

/** Under the row's name: the folder and, on a phone, the figures its hidden column would show. */
export function ModelsFolderDetail({ id }: { readonly id: string }): ReactElement | null {
  const folder = useModelsFolder(id)
  if (folder === null) return null
  return (
    <>
      <ModelsFolderPath id={id} />
      <PhoneFigures folder={folder} />
    </>
  )
}
