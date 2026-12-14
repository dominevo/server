/**
 * The Areas page (`/system/settings?tab=areas`): one tree three levels deep (a house with
 * floors and rooms, a garden beside it), devices assigned at several levels, and
 * a handful of unassigned ones so the Unassigned entry has something to show.
 * Invented data only.
 */
import { defineFixtures } from './_define'

const area = (id: string, name: string, parentId: string | null, extra: object = {}) => ({
  id,
  name,
  parentId,
  ...extra,
})

const device = (
  id: number,
  name: string,
  type: string,
  areaId: string | null,
  extra: object = {},
) => ({
  id,
  stableId: `dev-${id}`,
  addonId: 'provider-reolink',
  type,
  name,
  location: null,
  areaId,
  disabled: false,
  parentDeviceId: null,
  role: null,
  online: true,
  probed: true,
  features: [],
  isCamera: type === 'camera',
  config: {},
  secretConfigPaths: [],
  metadata: {},
  ...extra,
})

export default defineFixtures({
  area: 'areas',
  description:
    'Areas page: a tree of 9 areas over three levels (one with an icon and a description), devices at several levels, three unassigned',
  handlers: {
    'deviceManager.listAreas': [
      area('home', 'Home', null, { icon: 'house', description: 'The main house and its floors.' }),
      area('ground', 'Ground floor', 'home'),
      area('kitchen', 'Kitchen', 'ground', { icon: 'utensils' }),
      area('living', 'Living room', 'ground'),
      area('garage', 'Garage', 'ground'),
      area('first', 'First floor', 'home'),
      area('bedroom', 'Master bedroom', 'first'),
      area('garden', 'Garden', null),
      area('pool', 'Pool', 'garden'),
    ],
    'deviceManager.listAll': [
      device(201, 'Front door camera', 'camera', 'home'),
      device(202, 'Kitchen camera', 'camera', 'kitchen'),
      device(203, 'Kitchen window', 'sensor', 'kitchen', { isCamera: false }),
      device(204, 'Living room camera', 'camera', 'living'),
      device(205, 'Garage door', 'sensor', 'garage', { isCamera: false }),
      device(206, 'Bedroom camera', 'camera', 'bedroom'),
      device(207, 'Garden camera', 'camera', 'garden'),
      device(208, 'Pool camera', 'camera', 'pool'),
      device(209, 'Driveway camera', 'camera', null),
      device(210, 'Hallway sensor', 'sensor', null, { isCamera: false }),
      device(211, 'Attic camera', 'camera', null),
    ],
    'mut:deviceManager.setDeviceArea': null,
  },
})
