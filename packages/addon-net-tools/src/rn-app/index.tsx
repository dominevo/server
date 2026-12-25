/**
 * Entry of the Net tools rn-plugin: the host loads this bundle, checks `hostApi` and mounts the default
 * export. Only the host's modules are imported; the hub is reached through the kit's cap client.
 *
 * `hostApi` is 13: every screen scroller is the kit's `KitScreenScroll` (planning#1268), so a viewer older than
 * that does not load the app. The API 9 gate (`supportsMultiHost`) stays: it picks the multi-host shell by
 * the exports a host really carries.
 */
import React from 'react'
import * as kit from '@dominevo/viewer-kit'
import { NetPluginApp } from './NetPluginApp.js'
import { NetShell } from './NetShell.js'
import { ProblemProvider } from './NetProblem.js'
import { NetUploadsProvider } from './NetUploads.js'
import { OpenFilesProvider } from './OpenFiles.js'
import { supportsMultiHost } from './net-gate.js'

export const hostApi = 13

const MULTI_HOST = supportsMultiHost(kit)

export default function NetApp(): React.JSX.Element {
  // The uploads and the open file sit above the whole app: no screen of it going away stops a file on the wire or
  // drops a text being edited.
  return (
    <NetUploadsProvider>
      {MULTI_HOST ? (
        <ProblemProvider>
          <OpenFilesProvider>
            <NetShell />
          </OpenFilesProvider>
        </ProblemProvider>
      ) : (
        <NetPluginApp />
      )}
    </NetUploadsProvider>
  )
}
