/**
 * Dev shell — standalone runner for addon page development.
 * Uses DevShell from @dominevo/ui for login, theme, and tRPC client setup.
 */
import './index.css'
import { DevShell } from '@dominevo/ui-library'
import ReactDOM from 'react-dom/client'
import BenchmarkPage from './page'

ReactDOM.createRoot(document.getElementById('root')!).render(
  // i18n-ignore: dev-only standalone shell, never shown in the hub
  <DevShell serverUrl="https://localhost:4443" title="Benchmark">
    {({ trpc, theme }) => (
      <BenchmarkPage
        trpc={trpc}
        theme={{ isDark: theme.resolvedMode === 'dark' }}
        navigate={(p: string) => console.log('nav:', p)}
      />
    )}
  </DevShell>,
)
