import type { HealthPorts } from '../health/health-reads.js'
import { NO_FIGURES } from '../health/node-resources.js'

/** A hub where none of the sources of the system widgets is installed. */
export const NO_HEALTH_PORTS: HealthPorts = {
  standing: () => null,
  directory: async () => null,
  storage: () => null,
  recordings: () => null,
  runners: () => [],
  loadOf: async () => null,
  figuresOf: () => NO_FIGURES,
}
