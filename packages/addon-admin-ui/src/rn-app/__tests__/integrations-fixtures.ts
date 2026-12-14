/** Hub answers of the Integrations section as they arrive on the wire (unparsed), shared by its specs. */
export const RAW_INTEGRATIONS = [
  {
    id: 'int_1',
    addonId: 'provider-cam',
    name: 'Garage recorder',
    enabled: true,
    info: {},
    createdAt: 1,
    updatedAt: 2,
    processState: 'running',
  },
  {
    id: 'int_2',
    addonId: 'provider-cam',
    name: 'Standalone cameras',
    enabled: false,
    info: {},
    createdAt: 1,
    updatedAt: 2,
    processState: 'running',
  },
  {
    id: 'int_3',
    addonId: 'provider-hub',
    name: 'Éclair bridge',
    enabled: true,
    info: { fixed: true },
    createdAt: 1,
    updatedAt: 2,
    processState: 'crashed',
  },
]

const TYPE = {
  description: '',
  iconUrl: null,
  color: '',
  instanceMode: 'multiple',
  discoveryMode: 'manual',
  kind: 'device-provider',
  brokerKind: null,
  supportsLocationImport: false,
  canTest: true,
  existingInstances: [],
  canAdd: true,
}

export const RAW_TYPES = [
  {
    ...TYPE,
    addonId: 'provider-cam',
    name: 'Cameras',
    description: 'Network cameras',
    mode: 'account',
  },
  {
    ...TYPE,
    addonId: 'provider-rtsp',
    name: 'Streams',
    mode: 'standalone',
    canTest: false,
  },
  {
    ...TYPE,
    addonId: 'provider-hub',
    name: 'Bridge',
    mode: 'account',
    canAdd: false,
    existingInstances: [{ id: 'int_3', name: 'Éclair bridge' }],
  },
  {
    ...TYPE,
    addonId: 'provider-cloud',
    name: 'Cloud home',
    mode: 'broker',
    kind: 'device-adoption',
  },
]

const DEVICE = {
  stableId: 's',
  location: null,
  disabled: false,
  parentDeviceId: null,
  online: true,
  features: [],
  isCamera: true,
  config: {},
}

export const RAW_DEVICES = [
  {
    ...DEVICE,
    id: 1,
    addonId: 'provider-cam',
    type: 'nvr',
    name: 'Recorder',
    integrationId: 'int_1',
  },
  // A recorder's camera is a device of its own.
  {
    ...DEVICE,
    id: 2,
    addonId: 'provider-cam',
    type: 'camera',
    name: 'Driveway',
    integrationId: 'int_1',
    parentDeviceId: 1,
    online: false,
  },
  {
    ...DEVICE,
    id: 3,
    addonId: 'provider-hub',
    type: 'container',
    name: 'Plug',
    integrationId: 'int_3',
  },
  // A container's entity is represented by its parent: not counted.
  {
    ...DEVICE,
    id: 4,
    addonId: 'provider-hub',
    type: 'switch',
    name: 'Plug relay',
    integrationId: 'int_3',
    parentDeviceId: 3,
  },
  // A row from before devices named their integration: the first integration of its addon owns it.
  {
    ...DEVICE,
    id: 5,
    addonId: 'provider-cam',
    type: 'camera',
    name: 'Old camera',
  },
  // Names an integration nobody lists: owned by none.
  {
    ...DEVICE,
    id: 6,
    addonId: 'provider-cam',
    type: 'camera',
    name: 'Stray',
    integrationId: 'int_gone',
  },
]

export const RAW_INSTANCE = {
  id: 'int_1',
  name: 'Garage recorder',
  configured: true,
  enabled: true,
  kind: 'recorder',
  formValues: {
    host: '10.0.0.5',
    port: 443,
    password: { $secret: 'ref', v: 1, set: true },
    secure: true,
  },
  status: {
    state: 'error',
    label: 'Sign-in failed',
    detail: 'The recorder refused the password',
  },
  lastCheckedAt: 1_700_000_000_000,
}

export const RAW_DESCRIPTION = {
  role: 'devices',
  instanceMode: 'multiple',
  kind: 'account',
  canTest: true,
  kinds: [{ id: 'recorder', label: 'Recorder', functionCap: 'device-provider' }],
}

export const RAW_FORM = {
  sections: [
    {
      id: 'connection',
      title: 'Connection',
      fields: [
        {
          type: 'text',
          key: 'host',
          label: 'Host',
          required: true,
          placeholder: '192.168.1.10',
        },
        {
          type: 'number',
          key: 'port',
          label: 'Port',
          default: 443,
          min: 1,
          max: 65_535,
        },
        {
          type: 'password',
          key: 'password',
          label: 'Password',
          required: true,
        },
        { type: 'boolean', key: 'secure', label: 'Use TLS', default: true },
        {
          type: 'select',
          key: 'transport',
          label: 'Transport',
          default: 'tcp',
          options: [
            { value: 'tcp', label: 'TCP' },
            { value: 'udp', label: 'UDP' },
          ],
        },
        { type: 'tags', key: 'labels', label: 'Labels' },
        { type: 'separator' },
        {
          type: 'group',
          key: 'advanced',
          label: 'Advanced',
          fields: [
            { type: 'textarea', key: 'notes', label: 'Notes' },
            { type: 'text', key: 'token', label: 'Token', secret: true },
            {
              type: 'text',
              key: 'proxy',
              label: 'Proxy',
              showWhen: { field: 'secure', equals: false },
            },
          ],
        },
      ],
    },
  ],
}
