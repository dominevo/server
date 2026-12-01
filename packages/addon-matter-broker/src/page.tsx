/// <reference types="vite/client" />
import './index.css'
import { type AddonPageProps, AddonMeshPage, mountAddonPage } from '@dominevo/ui-library'
import { useT } from './i18n/index.js'

/** The network page of this addon: the shared mesh page over this addon's own custom actions. */
export default function MatterNetworkPage(props: AddonPageProps) {
  const { t } = useT()
  return <AddonMeshPage trpc={props.trpc} addonId="matter-broker" title={t('page.title')} />
}

// Standalone dev shell (`npm run dev:page`).
if (import.meta.env?.DEV && document.getElementById('root')) {
  // i18n-ignore: dev-only standalone shell, never shown in the hub
  mountAddonPage(MatterNetworkPage, { title: 'Matter network' })
}
