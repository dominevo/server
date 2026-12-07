/**
 * The name of an action target, through the shared device resolvers: the
 * devices by their compact label, a domain as "all <type> in <area path>".
 * A legacy `roomId` target (it selects nothing, planning#961) keeps naming its
 * room label until the migration rewrites it.
 */
import { type ActionTarget, type Area, areaPath, DeviceType } from '@dominevo/types'
import { useUiText } from '../../contexts/ui-text'
import { useDeviceManagerListAreas } from '../../generated/system-hooks'
import { activeShortNoun, nounSpecFor } from '../device-name/device-name-nouns'
import { useDeviceNameIndex } from '../device-name/device-fleet'
import { useDeviceLabelsByIds } from '../device-name/use-device-label'

const NO_IDS: readonly number[] = []
const AREA_PATH_SEPARATOR = ' › '

/** The type's plural-neutral short noun in the active locale ("Light"). */
export function useDeviceTypeNoun(): (type: string) => string {
  return (type) => activeShortNoun(nounSpecFor(null, type))
}

/** "Casa › Piano terra › Cucina"; null when the area is not in the list. */
export function areaPathLabel(areas: readonly Area[], areaId: string): string | null {
  const chain = areaPath(areas, areaId)
  return chain.length === 0 ? null : chain.map((area) => area.name).join(AREA_PATH_SEPARATOR)
}

export function useActionTargetLabel(target: ActionTarget): string {
  const t = useUiText()
  const noun = useDeviceTypeNoun()
  const names = useDeviceLabelsByIds(target.kind === 'devices' ? target.ids : NO_IDS, 'compact')
  const { data: areas } = useDeviceManagerListAreas(undefined, {
    enabled: target.kind === 'domain' && target.areaId !== undefined,
  })
  if (target.kind === 'devices') return names.join(', ')
  if (target.kind === 'var') return target.name
  const what =
    target.deviceType === undefined
      ? t('uiLibrary.deviceActionPicker.allDevices', 'all devices')
      : t('uiLibrary.deviceActionPicker.allOfType', 'all {{type}}', {
          type: noun(target.deviceType).toLowerCase(),
        })
  if (target.areaId !== undefined) {
    // An unanswered list names no area yet (D315); an answered one without the id names the id.
    const where = areas === undefined ? '…' : (areaPathLabel(areas, target.areaId) ?? target.areaId)
    return t('uiLibrary.deviceActionPicker.inArea', '{{what}} in {{area}}', { what, area: where })
  }
  return target.roomId === undefined
    ? what
    : t('uiLibrary.deviceActionPicker.inRoom', '{{what}} in {{room}}', {
        what,
        room: target.roomId,
      })
}

export interface DomainChoices {
  readonly types: readonly {
    readonly value: DeviceType
    readonly label: string
  }[]
  readonly areas: readonly {
    readonly value: string
    readonly label: string
  }[]
}

/** The types the fleet holds and the areas that exist, for the "By area/type" form. Empty until each answered. */
export function useDomainChoices(): DomainChoices {
  const index = useDeviceNameIndex()
  const noun = useDeviceTypeNoun()
  const { data: areaList } = useDeviceManagerListAreas()
  const everyArea = areaList ?? []
  const areas = everyArea
    .map((area) => ({ value: area.id, label: areaPathLabel(everyArea, area.id) ?? area.name }))
    .sort((a, b) => a.label.localeCompare(b.label))
  if (index === null) return { types: [], areas }
  const types = new Set<DeviceType>()
  for (const device of index.byId.values()) {
    const type = Object.values(DeviceType).find((candidate) => candidate === device.type)
    if (type !== undefined) types.add(type)
  }
  return {
    types: [...types]
      .map((value) => ({ value, label: noun(value) }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    areas,
  }
}
