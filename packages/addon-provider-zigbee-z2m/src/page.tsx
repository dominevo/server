/// <reference types="vite/client" />
import './index.css'
import { type AddonPageProps, AddonMeshPage, mountAddonPage } from '@dominevo/ui-library'
import { useT } from './i18n/index.js'

/** The network page of this addon: the shared mesh page over this addon's own custom actions. */
export default function Z2mNetworkPage(props: AddonPageProps) {
  const { t } = useT()
  return (
    <AddonMeshPage
      trpc={props.trpc}
      addonId="provider-zigbee-z2m"
      title={t('page.title')}
      removeMessage={t('page.removeMessage')}
    />
  )
}

// Standalone dev shell (`npm run dev:page`).
if (import.meta.env?.DEV && document.getElementById('root')) {
  // i18n-ignore: dev-only standalone shell, never shown in the hub
  mountAddonPage(Z2mNetworkPage, { title: 'Zigbee network' })
}
