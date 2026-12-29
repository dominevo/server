/**
 * Static strings the gallery's samples show (planning#1208). Sample content,
 * not product copy: it never reaches an operator, and it lives in a `.ts` file
 * so the component entries carry no literal text of their own.
 */
// i18n-ignore-start: sample content shown by the gallery, never operator copy
export const FX = {
  save: 'Save',
  cancel: 'Cancel',
  delete: 'Delete',
  add: 'Add',
  label: 'Name',
  hint: 'Shown in the device list.',
  name: 'Front door',
  value: 'front-door',
  placeholder: 'Type to search',
  problem: 'The name is already used.',
  title: 'Add a camera',
  body: 'The camera is added to the selected node and starts recording once it is online.',
  tabOne: 'Overview',
  tabTwo: 'Settings',
  tabThree: 'History',
  emptyTitle: 'No cameras yet',
  emptyBody: 'Add a camera to see it here.',
  errorTitle: 'Could not load',
  errorBody: 'The hub did not answer. Try again in a moment.',
  secret: 'correct-horse-battery',
  tip: 'What this setting does, in one sentence.',
  section: 'Streams',
  rowLabel: 'Resolution',
  rowValue: '1920 x 1080',
  code: 'GET /api/devices?limit=20',
  toastTitle: 'Saved',
  toastBody: 'The change is live.',
  kebab: 'Rename',
  crumbHome: 'System',
  crumbPage: 'Nodes',
  crumbLeaf: 'Hub',
  pageTitle: 'Nodes',
  pageSubtitle: 'Machines that run Dominevo.',
  confirmBody: 'This removes the camera and its settings. Recordings are kept.',
  options: [
    { value: 'a', label: 'Main stream' },
    { value: 'b', label: 'Sub stream' },
    { value: 'c', label: 'Snapshot', disabled: true },
  ],
  optionsWithLines: [
    { value: 'a', label: 'Main stream', detail: 'The full picture, for a large screen.' },
    { value: 'b', label: 'Sub stream', detail: 'A smaller picture, for a phone.' },
    {
      value: 'c',
      label: 'Snapshot',
      detail: 'This camera sends no still pictures. Turn them on in its settings.',
      disabled: true,
    },
  ],
} as const
// i18n-ignore-end;

export interface FixtureRow {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly status: 'online' | 'offline' | 'degraded'
  readonly streams: number
}

export const FIXTURE_ROWS: readonly FixtureRow[] = [
  {
    id: 'r1',
    name: 'Front door',
    kind: 'Camera',
    status: 'online',
    streams: 2,
  },
  { id: 'r2', name: 'Garage', kind: 'Camera', status: 'degraded', streams: 1 },
  {
    id: 'r3',
    name: 'Hallway sensor',
    kind: 'Sensor',
    status: 'offline',
    streams: 0,
  },
]
