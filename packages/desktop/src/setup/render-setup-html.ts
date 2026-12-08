/**
 * The first-launch / change-config setup window, as a `data:text/html`
 * document — NODE product only (ADR-0402). It picks a role, hub or agent, and
 * configures the agent's hub connection (`render-node-setup.ts`).
 *
 * The viewer product has no setup window: it opens the bundled viewer, whose own
 * login page picks the hub (`setup-policy.ts`, planning#990).
 */
import type { NodeRole } from '../types'
import type { HubMode } from './hub-mode'
import { renderNodeSetup } from './render-node-setup'

export type { HubMode } from './hub-mode'

export interface SetupInitial {
  /** The effective role (`roleForProduct`), used only to preselect a radio. */
  readonly role: NodeRole
  readonly hubMode: HubMode
  readonly hubAddress: string
  readonly hubPort: number
  readonly agentName: string
  /** The agent's default name (`<short host name>-<arch>`), shown as the name field's placeholder. */
  readonly defaultAgentName: string
}

export function renderSetupHtml(initial: SetupInitial): string {
  return renderNodeSetup({
    isAgent: initial.role === 'agent',
    hubMode: initial.hubMode,
    hubAddress: initial.hubAddress,
    hubPort: initial.hubPort,
    agentName: initial.agentName,
    defaultAgentName: initial.defaultAgentName,
  })
}
