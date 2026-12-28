/** A device as `deviceManager.listAll` lists it, for the fixtures of the links in Customize. */
export function linkedTriggerFixtureSource(
  id: number,
  type: string,
  name: string,
  location: string,
) {
  return {
    id,
    stableId: `${type}-${id}`,
    addonId: 'provider-homematic',
    type,
    name,
    location,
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
  }
}
