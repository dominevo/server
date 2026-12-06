/**
 * Home with a single node: the hub alone. Loaded after `home`, so it replaces
 * the topology; everything else on the page is the `home` fixture.
 */
import { defineFixtures } from './_define'
import { HOME_TOPOLOGY } from './home'

export default defineFixtures({
  area: 'home-one-node',
  description: 'Home: the hub is the only node',
  handlers: {
    'nodes.topology': HOME_TOPOLOGY.slice(0, 1),
  },
})
