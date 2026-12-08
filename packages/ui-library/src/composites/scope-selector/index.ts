// v3 DeviceSelector editor — shared by the raw ScopePicker row and the simple
// Access panel, so one wire shape has exactly one editor.
export {
  DeviceScopeSelector,
  type DeviceScopeSelectorProps,
  type DeviceSelectorTab,
  describeDeviceSelector,
  type SelectorDevice,
  tabForSelector,
} from './DeviceScopeSelector'
export { DeviceScopeList, type DeviceScopeListProps } from './DeviceScopeList'
export {
  ScopeList,
  ScopeSelector,
  type ScopeListProps,
  type ScopeOption,
  type ScopeSelectorProps,
} from './ScopeSelector'
export { type ScopeItemsOptions, useDeviceScopeItems, useScopeItems } from './use-scope-items'
