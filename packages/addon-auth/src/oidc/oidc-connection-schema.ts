/**
 * OIDC connection form schema — drives ConfigFormBuilder in Settings
 * (DataTable + ItemFormDialog). Storage stays keychain via
 * `secretStatePaths` (`providers[id].clientSecret`).
 */
import type { ConfigUISchema } from '@dominevo/types'

export const DEFAULT_OIDC_ICON = 'shield-check'

export const OIDC_CONNECTION_FORM_SCHEMA: ConfigUISchema = {
  sections: [
    {
      id: 'identity',
      title: 'Identity',
      titleKey: 'auth:oidc_connection_form.s_identity.title',
      description:
        "Setup: register a web app at your identity provider and copy its client id and secret. Set the provider's redirect URI to https://<this-hub>/addon/auth-oidc/<id>/callback, with the id you chose for this connection. Each user then links their account from My access, Linked sign-in accounts; no user is created or matched by email.",
      descriptionKey: 'auth:oidc_connection_form.s_identity.description',
      columns: 2,
      fields: [
        {
          type: 'text',
          key: 'displayName',
          label: 'Display name',
          labelKey: 'auth:oidc_connection_form.s_identity.displayName.label',
          description: 'Shown on the login button.',
          descriptionKey: 'auth:oidc_connection_form.s_identity.displayName.description',
          default: 'OpenID Connect',
        },
        {
          type: 'icon',
          key: 'icon',
          label: 'Icon',
          labelKey: 'auth:oidc_connection_form.s_identity.icon.label',
          description: 'Shown on the login button.',
          descriptionKey: 'auth:oidc_connection_form.s_identity.icon.description',
          default: DEFAULT_OIDC_ICON,
        },
      ],
    },
    {
      id: 'idp',
      title: 'Identity provider',
      titleKey: 'auth:oidc_connection_form.s_idp.title',
      columns: 2,
      fields: [
        {
          type: 'text',
          key: 'issuerUrl',
          label: 'Issuer URL',
          labelKey: 'auth:oidc_connection_form.s_idp.issuerUrl.label',
          description:
            'IdP base URL — discovery doc lives at <issuer>/.well-known/openid-configuration.',
          descriptionKey: 'auth:oidc_connection_form.s_idp.issuerUrl.description',
          default: '',
        },
        {
          type: 'text',
          key: 'clientId',
          label: 'Client ID',
          labelKey: 'auth:oidc_connection_form.s_idp.clientId.label',
          default: '',
        },
        {
          type: 'password',
          key: 'clientSecret',
          label: 'Client Secret',
          labelKey: 'auth:oidc_connection_form.s_idp.clientSecret.label',
          showToggle: true,
          default: '',
        },
        {
          type: 'text',
          key: 'redirectUri',
          label: 'Redirect URI override',
          labelKey: 'auth:oidc_connection_form.s_idp.redirectUri.label',
          description:
            'Optional — leave empty. Empty: a sign-in returns to the hub address it was started from (LAN, mesh or public, as listed on the Network page). Set: pins that one callback.',
          descriptionKey: 'auth:oidc_connection_form.s_idp.redirectUri.description',
          default: '',
        },
        {
          type: 'text',
          key: 'scopes',
          label: 'Scopes',
          labelKey: 'auth:oidc_connection_form.s_idp.scopes.label',
          description: 'Space-separated.',
          descriptionKey: 'auth:oidc_connection_form.s_idp.scopes.description',
          default: 'openid profile email',
        },
        {
          type: 'select',
          key: 'usernameClaim',
          label: 'Username claim',
          labelKey: 'auth:oidc_connection_form.s_idp.usernameClaim.label',
          default: 'preferred_username',
          options: [
            {
              value: 'preferred_username',
              label: 'preferred_username',
              labelKey: 'auth:oidc_connection_form.s_idp.usernameClaim.o_preferred_username.label',
            },
            {
              value: 'email',
              label: 'email',
              labelKey: 'auth:oidc_connection_form.s_idp.usernameClaim.o_email.label',
            },
            {
              value: 'sub',
              label: 'sub (user id)',
              labelKey: 'auth:oidc_connection_form.s_idp.usernameClaim.o_sub.label',
            },
          ],
        },
      ],
    },
  ],
}

export const OIDC_CONNECTION_CREATE_VALUES: Record<string, unknown> = {
  displayName: 'OpenID Connect',
  icon: DEFAULT_OIDC_ICON,
  issuerUrl: '',
  clientId: '',
  clientSecret: '',
  redirectUri: '',
  scopes: 'openid profile email',
  usernameClaim: 'preferred_username',
}
