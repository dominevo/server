/**
 * `configure` toolset: writes. Every tool here is two-step through the
 * mutation gate (D836): a call without `confirm_token` is a dry run that
 * changes nothing and returns a one-shot token bound to the exact arguments;
 * the same call with that token applies it. There is no flag that skips this.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { registerConfigureP3bTools } from './configure-p3b.js'
import type { McpContext } from './context.js'
import { registerAddonTools } from './configure-addons.js'
import { registerCameraAdoptTools } from './configure-camera-adopt.js'
import { registerCameraProbeTool } from './configure-camera-probe.js'
import { registerCameraTools } from './configure-cameras.js'
import { registerSecretDropTools } from './configure-secret-drop.js'
import { registerNotifierTools } from './configure-notifiers.js'
import { registerSetupApplyTools } from './setup-register.js'

export function registerConfigureTools(server: McpServer, ctx: McpContext): void {
  registerAddonTools(server, ctx)
  registerCameraTools(server, ctx)
  registerCameraAdoptTools(server, ctx)
  registerCameraProbeTool(server, ctx)
  registerNotifierTools(server, ctx)
  registerSecretDropTools(server, ctx)
  registerConfigureP3bTools(server, ctx)
  registerSetupApplyTools(server, ctx)
}
