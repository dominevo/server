/** Strings of the shell: the section bar, the shared read states, the placeholders. Keys start with `shell.`. */
import type { AdminStrings } from '../translate.js'

export const SHELL_EN: AdminStrings = {
  'shell.sections.home': 'Home',
  'shell.sections.devices': 'Devices',
  'shell.sections.integrations': 'Integrations',
  'shell.sections.system': 'System',
  'shell.settings.title': 'Settings',
  'shell.refresh': 'Refresh data',
  'shell.retry': 'Retry',
  'shell.read.failed': 'The hub did not answer',
  'shell.read.unavailable': 'This hub cannot answer that yet',
  'shell.read.unavailableBody':
    'The hub runs a version without this feature. Update the hub, then retry.',
  'shell.read.malformed': 'The hub answered in a shape this app does not know',
  'shell.read.malformedBody': 'Update the app or the hub so both speak the same version.',
  'shell.read.partFailed': '{{part}} could not be read. Tap to retry.',
  'shell.read.stale': '{{part}}: the last refresh failed, this is the previous answer.',
  'shell.comingSoon.title': 'Coming soon',
  'shell.comingSoon.body': 'This section is not in the app yet. Use the web Admin for it.',
  'shell.adminOnly.title': 'Administrators only',
  'shell.adminOnly.body':
    'This app manages the hub. Sign in with an administrator account to use it.',
}

export const SHELL_IT: AdminStrings = {
  'shell.sections.home': 'Home',
  'shell.sections.devices': 'Dispositivi',
  'shell.sections.integrations': 'Integrazioni',
  'shell.sections.system': 'Sistema',
  'shell.settings.title': 'Impostazioni',
  'shell.refresh': 'Aggiorna i dati',
  'shell.retry': 'Riprova',
  'shell.read.failed': "L'hub non ha risposto",
  'shell.read.unavailable': "L'hub non sa ancora rispondere",
  'shell.read.unavailableBody':
    "L'hub usa una versione senza questa funzione. Aggiorna l'hub, poi riprova.",
  'shell.read.malformed': "L'hub ha risposto in una forma che questa app non conosce",
  'shell.read.malformedBody': "Aggiorna l'app o l'hub in modo che usino la stessa versione.",
  'shell.read.partFailed': '{{part}}: lettura non riuscita. Tocca per riprovare.',
  'shell.read.stale':
    "{{part}}: l'ultimo aggiornamento non è riuscito, questa è la risposta precedente.",
  'shell.comingSoon.title': 'In arrivo',
  'shell.comingSoon.body': "Questa sezione non è ancora nell'app. Usa l'Admin web.",
  'shell.adminOnly.title': 'Solo amministratori',
  'shell.adminOnly.body':
    "Questa app gestisce l'hub. Accedi con un account amministratore per usarla.",
}
