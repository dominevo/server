/**
 * Entry of the Homematic CCU rn-plugin: the host loads this bundle, checks `hostApi` and mounts the
 * default export. Only the host's modules are imported; the CCU is reached through the kit's cap client.
 */
import { CcuPluginApp } from './CcuPluginApp.js'

export const hostApi = 13
export default CcuPluginApp
