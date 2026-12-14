/** Strings every settings sheet shares, whatever it edits. Keys start with `form.`. */
import type { AdminStrings } from '../translate.js'

export const FORM_EN: AdminStrings = {
  'form.required': 'Required',
  'form.notANumber': 'Enter a number',
  'form.tooSmall': 'At least {{min}}',
  'form.tooLarge': 'At most {{max}}',
  'form.tooLong': 'At most {{max}} characters',
  'form.patternMismatch': 'Not in the expected format',
  'form.notABoolean': 'Enter true or false',
  'form.notAChoice': 'Enter one of: {{choices}}',
  'form.readOnly': '{{label}}: {{value}}',
  'form.on': 'On',
  'form.off': 'Off',
  'form.secretSet': 'Set',
  'form.notSet': 'Not set',
  'form.noDestination': 'Nothing on the hub takes these settings: {{labels}}.',
}

export const FORM_IT: AdminStrings = {
  'form.required': 'Obbligatorio',
  'form.notANumber': 'Inserisci un numero',
  'form.tooSmall': 'Almeno {{min}}',
  'form.tooLarge': 'Al massimo {{max}}',
  'form.tooLong': 'Al massimo {{max}} caratteri',
  'form.patternMismatch': 'Non è nel formato previsto',
  'form.notABoolean': 'Inserisci true o false',
  'form.notAChoice': 'Inserisci uno tra: {{choices}}',
  'form.readOnly': '{{label}}: {{value}}',
  'form.on': 'Attivo',
  'form.off': 'Non attivo',
  'form.secretSet': 'Impostato',
  'form.notSet': 'Non impostato',
  'form.noDestination': "Niente sull'hub accetta queste impostazioni: {{labels}}.",
}
