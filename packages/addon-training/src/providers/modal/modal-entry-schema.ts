/**
 * Modal entry form schema — same shape NC uses for `kind.configSchema`
 * (`ConfigFormBuilder` + `type: 'password'`). Storage is the account record, whose secret is
 * a keychain marker (D787); this schema drives the account form of the instances table.
 */
import type { ConfigUISchema } from '@dominevo/types'
import { MODAL_DEFAULT_GPU, MODAL_GPUS, MODAL_REGIONS } from './modal-pricing.js'

export const MODAL_ENTRY_CONFIG_SCHEMA: ConfigUISchema = {
  sections: [
    {
      id: 'credentials',
      title: 'Credentials',
      titleKey: 'training:modal_entry.s_credentials.title',
      columns: 2,
      fields: [
        {
          type: 'text',
          key: 'tokenId',
          label: 'Token id',
          labelKey: 'training:modal_entry.s_credentials.tokenId.label',
          placeholder: 'ak-…',
        },
        {
          type: 'password',
          key: 'tokenSecret',
          label: 'Token secret',
          labelKey: 'training:modal_entry.s_credentials.tokenSecret.label',
          placeholder: 'as-…',
          showToggle: true,
        },
        {
          type: 'text',
          key: 'environment',
          label: 'Environment',
          labelKey: 'training:modal_entry.s_credentials.environment.label',
          placeholder: 'Optional workspace environment',
        },
      ],
    },
    {
      id: 'defaults',
      title: 'Defaults',
      titleKey: 'training:modal_entry.s_defaults.title',
      columns: 2,
      fields: [
        {
          type: 'select',
          key: 'gpuType',
          label: 'GPU',
          labelKey: 'training:modal_entry.s_defaults.gpuType.label',
          default: MODAL_DEFAULT_GPU,
          options: MODAL_GPUS.map((g) => ({ value: g.id, label: g.label })),
        },
        {
          type: 'select',
          key: 'region',
          label: 'Region',
          labelKey: 'training:modal_entry.s_defaults.region.label',
          default: '',
          options: MODAL_REGIONS.map((r) => ({ value: r.id, label: r.label })),
        },
        {
          type: 'number',
          key: 'costCapUsd',
          label: 'Cost cap (USD)',
          labelKey: 'training:modal_entry.s_defaults.costCapUsd.label',
          default: 5,
          min: 0,
          step: 0.5,
        },
        {
          type: 'number',
          key: 'maxRuntimeHours',
          label: 'Max runtime (hours)',
          labelKey: 'training:modal_entry.s_defaults.maxRuntimeHours.label',
          default: 4,
          min: 0.1,
          step: 0.5,
        },
        {
          type: 'number',
          key: 'failedDatasetGraceHours',
          label: 'Failed-job dataset grace (hours)',
          labelKey: 'training:modal_entry.s_defaults.failedDatasetGraceHours.label',
          default: 24,
          min: 0,
          step: 1,
        },
      ],
    },
  ],
}
