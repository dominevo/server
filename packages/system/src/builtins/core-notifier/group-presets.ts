import type { GroupLookPreset } from '@dominevo/types'

/**
 * The look catalogue (planning#1259 S2.3b): a name, a glyph and a colour. Data, not per-service
 * code. Artwork (images) is a later slice and rides the artifact store, never a hotlink.
 */
export const GROUP_LOOK_PRESETS: readonly GroupLookPreset[] = [
  {
    id: 'home-assistant',
    name: 'Home Assistant',
    glyph: 'home',
    color: '#18BCF2',
    family: 'service',
  },
  { id: 'scrypted', name: 'Scrypted', glyph: 'camera', color: '#6D28D9', family: 'service' },
  { id: 'unraid', name: 'Unraid', glyph: 'gear', color: '#F15A2C', family: 'service' },
  { id: 'servarr', name: 'Servarr', glyph: 'package', color: '#35C5F4', family: 'service' },
  { id: 'uptime-kuma', name: 'Uptime Kuma', glyph: 'shield', color: '#5CDD8B', family: 'service' },
  { id: 'github', name: 'GitHub', glyph: 'gear', color: '#24292F', family: 'service' },
  { id: 'grafana', name: 'Grafana', glyph: 'flame', color: '#F46800', family: 'service' },
  { id: 'expo', name: 'Expo', glyph: 'star', color: '#000020', family: 'service' },
  { id: 'authentik', name: 'Authentik', glyph: 'shield', color: '#FD4B2D', family: 'service' },
  { id: 'railway', name: 'Railway', glyph: 'gear', color: '#7C3AED', family: 'service' },
  { id: 'proxmox', name: 'Proxmox', glyph: 'gear', color: '#E57000', family: 'service' },
  { id: 'docker', name: 'Docker', glyph: 'package', color: '#2496ED', family: 'service' },
  { id: 'portainer', name: 'Portainer', glyph: 'package', color: '#13BEF9', family: 'service' },
  { id: 'plex', name: 'Plex', glyph: 'camera', color: '#E5A00D', family: 'service' },
  { id: 'jellyfin', name: 'Jellyfin', glyph: 'camera', color: '#9B59B6', family: 'service' },
  { id: 'pi-hole', name: 'Pi-hole', glyph: 'shield', color: '#C0392B', family: 'service' },
  { id: 'synology', name: 'Synology', glyph: 'droplet', color: '#2D79B6', family: 'service' },
  { id: 'truenas', name: 'TrueNAS', glyph: 'droplet', color: '#0095D5', family: 'service' },
  { id: 'watchtower', name: 'Watchtower', glyph: 'megaphone', color: '#1D4ED8', family: 'service' },
  {
    id: 'healthchecks',
    name: 'Healthchecks',
    glyph: 'thermometer',
    color: '#4CAF50',
    family: 'service',
  },
  { id: 'cloudflare', name: 'Cloudflare', glyph: 'flame', color: '#F38020', family: 'service' },
  { id: 'dominevo-media', name: 'Media', glyph: 'camera', color: '#3B82F6', family: 'dominevo' },
  { id: 'dominevo-admin', name: 'Admin', glyph: 'gear', color: '#64748B', family: 'dominevo' },
  { id: 'dominevo-viewer', name: 'Viewer', glyph: 'users', color: '#0EA5E9', family: 'dominevo' },
  { id: 'dominevo-alarm', name: 'Alarm', glyph: 'alarm', color: '#DC2626', family: 'dominevo' },
  {
    id: 'dominevo-security',
    name: 'Security',
    glyph: 'door',
    color: '#B91C1C',
    family: 'dominevo',
  },
  {
    id: 'dominevo-system',
    name: 'System updates',
    glyph: 'gear',
    color: '#4F46E5',
    family: 'dominevo',
  },
  {
    id: 'dominevo-automations',
    name: 'Automations',
    glyph: 'star',
    color: '#A855F7',
    family: 'dominevo',
  },
  { id: 'dominevo-energy', name: 'Energy', glyph: 'flame', color: '#EAB308', family: 'dominevo' },
  {
    id: 'dominevo-climate',
    name: 'Climate',
    glyph: 'thermometer',
    color: '#14B8A6',
    family: 'dominevo',
  },
]
