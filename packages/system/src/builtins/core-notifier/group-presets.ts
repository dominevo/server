import type { GroupLookPreset } from '@dominevo/types'

/**
 * The look catalogue (planning#1259 S2.3b): a name, a glyph and a colour, and for some an `imageUrl` the
 * operator's browser asks the hub to import once (`importImageUrl`) when the preset is picked. Data, not
 * per-service code; no image is shipped and the hub never fetches one on its own.
 */
export const GROUP_LOOK_PRESETS: readonly GroupLookPreset[] = [
  {
    id: 'home-assistant',
    name: 'Homeassistant',
    glyph: 'home',
    color: '#17A2B8',
    family: 'service',
    imageUrl:
      'https://www.drupal.org/files/project-images/home-assistant-social-media-logo-round.png',
  },
  {
    id: 'scrypted',
    name: 'Scrypted',
    glyph: 'camera',
    color: '#6F42C1',
    family: 'service',
    imageUrl:
      'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQIFuncmk2AVu2LX3sQkmvbvoh1OjTVQt8CEsSA8pvGYw&s',
  },
  {
    id: 'unraid',
    name: 'Unraid',
    glyph: 'gear',
    color: '#EFEFEF',
    family: 'service',
    imageUrl: 'https://avatars.githubusercontent.com/u/42099010?s=200&v=4',
  },
  {
    id: 'unraid-alt',
    name: 'Unraid Alt',
    glyph: 'gear',
    color: '#FD7E14',
    family: 'service',
    imageUrl:
      'https://notifier-api.zentik.app/api/v1/attachments/5c90332a-9d4a-438a-8816-144bc5812a76/download/public',
  },
  {
    id: 'servarr',
    name: 'Servarr',
    glyph: 'package',
    color: '#343A40',
    family: 'service',
    imageUrl: 'https://avatars.githubusercontent.com/u/57051827?s=280&v=4',
  },
  {
    id: 'uptime-kuma',
    name: 'Uptime kuma',
    glyph: 'shield',
    color: '#20C997',
    family: 'service',
    imageUrl:
      'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQnIg3QZRQjQHTfdvS8hznyk9AelqjmI5_T1A&s',
  },
  {
    id: 'github',
    name: 'GitHub',
    glyph: 'gear',
    color: '#FFFFFF',
    family: 'service',
    imageUrl: 'https://cdn-icons-png.flaticon.com/256/25/25231.png',
  },
  {
    id: 'grafana',
    name: 'Grafana',
    glyph: 'flame',
    color: '#FFFFFF',
    family: 'service',
    imageUrl:
      'https://notifier-api.zentik.app/api/v1/attachments/4472f508-e951-406e-92a9-5f8a8e9b4876/download/public',
  },
  {
    id: 'expo',
    name: 'Expo',
    glyph: 'star',
    color: '#FFFFFF',
    family: 'service',
    imageUrl:
      'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSeTtxOBT1pm6PRzlyJXTOKbMNjHttPuyAiZyq322RJbg&s=10',
  },
  {
    id: 'authentik',
    name: 'Authentik',
    glyph: 'shield',
    color: '#FD7E14',
    family: 'service',
    imageUrl:
      'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcS7hVC3Er1meNSBtXnI4PRzaAJ8A0nQUxiAgQ&s',
  },
  {
    id: 'railway',
    name: 'Railway',
    glyph: 'gear',
    color: '#F8F8F8',
    family: 'service',
    imageUrl: 'https://railway.app/brand/logo-dark.svg',
  },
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
