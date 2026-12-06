/**
 * System → Diagnostics → Terminal. Two views on `?view=`, never one table:
 *
 * - "Terminal devices" (`TerminalDevices`): Terminal instances — programs kept
 *   open on a node and exported as live cameras — and their live sessions.
 * - "Node shells" (`NodeShells`): one entry per node; a node's login shell
 *   starts only when an admin opens that node's section, and ends when the
 *   section is left or sits idle (`?node=` names the node).
 *
 * Admin-only: every capability method is `auth: 'admin'` and the route is
 * wrapped in `<ProtectedRoute requireAdmin>` in App.tsx.
 */
import { useTranslation } from 'react-i18next'
import { AdminViewSwitch } from '../../components/AdminViewSwitch'
import { NODE_SHELL_PARAM, NodeShells } from './terminal/NodeShells'
import { TerminalDevices } from './terminal/TerminalDevices'

export const TERMINAL_VIEW_DEVICES = 'devices'
export const TERMINAL_VIEW_SHELLS = 'shells'

export function TerminalPage() {
  const { t } = useTranslation()
  return (
    <AdminViewSwitch
      ariaLabel={t('terminalPage.views', 'Terminal views')}
      views={[
        {
          id: TERMINAL_VIEW_DEVICES,
          label: t('terminalPage.tabDevices', 'Terminal devices'),
          content: <TerminalDevices />,
        },
        {
          id: TERMINAL_VIEW_SHELLS,
          label: t('terminalPage.tabShells', 'Node shells'),
          content: <NodeShells />,
          ownedParams: [NODE_SHELL_PARAM],
        },
      ]}
    />
  )
}
