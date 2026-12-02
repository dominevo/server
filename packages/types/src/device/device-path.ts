/**
 * The ONE builder of the admin device-page URL. A device page is
 * `/devices/<id>`, a tab is `?tab=<id>`; every link, navigate call, search
 * hit, notification action and generated href spells it through here, so a
 * route change is one edit (guard `check-device-path-single-builder`).
 *
 * The result is a react-router path: it is resolved against the router's
 * basename by `navigate` / `<Link>`, and prefixed with the hub's origin by a
 * caller that needs an absolute URL.
 */

/** The query key that selects a tab of the device page. */
export const DEVICE_PAGE_TAB_PARAM = 'tab'

/** The Customize tab of the device page. */
export const DEVICE_CUSTOMIZE_TAB_ID = 'customize'

export interface DevicePathOptions {
  /** Open this tab of the device page (`?tab=`). */
  readonly tab?: string
}

/** `/devices/<id>`, optionally on a tab. The id is a registry device id. */
export function devicePath(deviceId: number | string, options: DevicePathOptions = {}): string {
  const base = `/devices/${encodeURIComponent(String(deviceId))}`
  if (options.tab === undefined || options.tab === '') return base
  return `${base}?${DEVICE_PAGE_TAB_PARAM}=${encodeURIComponent(options.tab)}`
}

/** The device's Customize tab. */
export function customizeDevicePath(deviceId: number | string): string {
  return devicePath(deviceId, { tab: DEVICE_CUSTOMIZE_TAB_ID })
}
