/**
 * Entry of the Net tools rn-plugin: the host loads this bundle, checks `hostApi` and mounts the default
 * export. Only the host's modules are imported; the hub is reached through the kit's cap client.
 *
 * `hostApi` stays at 5 so a viewer older than the host API 9 kit still loads the app. A viewer that carries
 * the API 9 exports (`supportsMultiHost`) gets the multi-host shell; an older one gets the page it always had.
 */
import React from 'react'
import * as kit from '@dominevo/viewer-kit'
import { NetPluginApp } from './NetPluginApp.js'
import { NetShell } from './NetShell.js'
import { supportsMultiHost } from './net-gate.js'

export const hostApi = 5

const MULTI_HOST = supportsMultiHost(kit)

export default function NetApp(): React.JSX.Element {
  return MULTI_HOST ? <NetShell /> : <NetPluginApp />
}
