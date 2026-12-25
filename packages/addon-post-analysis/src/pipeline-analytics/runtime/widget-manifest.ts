/**
 * Widget bundle contribution (S7) — pure static manifest. Analytics owns the
 * audio-metrics + zone-analytics caps, so the per-camera live charts (audio
 * dBFS, occupancy, motion histogram, detection histogram) and the live panels
 * (audio metrics card, occupancy panel) ship from this addon's bundle.
 * Admin-ui's <WidgetRegistryProvider> imports
 * /api/addon-widgets/pipeline-analytics/widgets.mjs?v=<mtime>;
 * <WidgetSlot widgetId="pipeline-analytics/<stableId>" deviceId={…}/> mounts
 * each one.
 */
import { DeviceType, type IAddonWidgetsSourceProvider } from '@dominevo/types'

/** The remote-module coordinates shared by every analytics widget. */
const REMOTE_NAME = 'addon_pipeline_analytics_widgets'
const EXPOSED_MODULE = './widgets'

export function createAnalyticsWidgetsProvider(): IAddonWidgetsSourceProvider {
  return {
    listWidgets: async () => [
      {
        tab: 'device-tab',
        label: 'Audio history',
        labelKey: 'post-analysis:widget.audio-history-chart.label',
        kind: 'remote' as const,
        remote: {
          remoteName: REMOTE_NAME,
          exposedModule: EXPOSED_MODULE,
          componentKey: 'audio-history-chart',
        },
        // Analytics widgets read device data — never mounted pre-auth.
        preAuth: false,
        stableId: 'audio-history-chart',
        description: 'Sound level over time',
        descriptionKey: 'post-analysis:widget.audio-history-chart.description',
        icon: 'activity',
        bundle: 'remoteEntry.js',
        hosts: ['device-tab', 'dashboard'] as const,
        requires: {
          deviceContext: true,
          integrationContext: false,
          deviceTypes: [DeviceType.Camera],
        },
        defaultSize: 'lg' as const,
        allowedSizes: ['md', 'lg', 'xl'] as const,
        defaultColumns: 12,
        defaultRows: 3,
      },
      {
        tab: 'device-tab',
        label: 'Audio now',
        labelKey: 'post-analysis:widget.audio-metrics-panel.label',
        kind: 'remote' as const,
        remote: {
          remoteName: REMOTE_NAME,
          exposedModule: EXPOSED_MODULE,
          componentKey: 'audio-metrics-panel',
        },
        // Analytics widgets read device data — never mounted pre-auth.
        preAuth: false,
        stableId: 'audio-metrics-panel',
        description: 'Level and recognised sound',
        descriptionKey: 'post-analysis:widget.audio-metrics-panel.description',
        icon: 'mic',
        bundle: 'remoteEntry.js',
        hosts: ['device-tab', 'dashboard'] as const,
        requires: {
          deviceContext: true,
          integrationContext: false,
          deviceTypes: [DeviceType.Camera],
        },
        defaultSize: 'md' as const,
        allowedSizes: ['sm', 'md', 'lg'] as const,
        defaultColumns: 6,
        defaultRows: 2,
      },
      {
        tab: 'device-tab',
        label: 'Occupancy history',
        labelKey: 'post-analysis:widget.occupancy-history-chart.label',
        kind: 'remote' as const,
        remote: {
          remoteName: REMOTE_NAME,
          exposedModule: EXPOSED_MODULE,
          componentKey: 'occupancy-history-chart',
        },
        // Analytics widgets read device data — never mounted pre-auth.
        preAuth: false,
        stableId: 'occupancy-history-chart',
        description: 'How many there were over time',
        descriptionKey: 'post-analysis:widget.occupancy-history-chart.description',
        icon: 'users',
        bundle: 'remoteEntry.js',
        hosts: ['device-tab', 'dashboard'] as const,
        requires: {
          deviceContext: true,
          integrationContext: false,
          deviceTypes: [DeviceType.Camera],
        },
        defaultSize: 'lg' as const,
        allowedSizes: ['md', 'lg', 'xl'] as const,
        defaultColumns: 12,
        defaultRows: 3,
      },
      {
        tab: 'device-tab',
        label: 'Motion history',
        labelKey: 'post-analysis:widget.motion-history-chart.label',
        kind: 'remote' as const,
        remote: {
          remoteName: REMOTE_NAME,
          exposedModule: EXPOSED_MODULE,
          componentKey: 'motion-history-chart',
        },
        // Analytics widgets read device data — never mounted pre-auth.
        preAuth: false,
        stableId: 'motion-history-chart',
        description: 'When something moved',
        descriptionKey: 'post-analysis:widget.motion-history-chart.description',
        icon: 'activity',
        bundle: 'remoteEntry.js',
        hosts: ['device-tab', 'dashboard'] as const,
        requires: {
          deviceContext: true,
          integrationContext: false,
          deviceTypes: [DeviceType.Camera],
        },
        defaultSize: 'lg' as const,
        allowedSizes: ['md', 'lg', 'xl'] as const,
        defaultColumns: 12,
        defaultRows: 3,
      },
      {
        tab: 'device-tab',
        label: 'Detection history',
        labelKey: 'post-analysis:widget.detection-history-chart.label',
        kind: 'remote' as const,
        remote: {
          remoteName: REMOTE_NAME,
          exposedModule: EXPOSED_MODULE,
          componentKey: 'detection-history-chart',
        },
        // Analytics widgets read device data — never mounted pre-auth.
        preAuth: false,
        stableId: 'detection-history-chart',
        description: 'People, vehicles and animals over time',
        descriptionKey: 'post-analysis:widget.detection-history-chart.description',
        icon: 'eye',
        bundle: 'remoteEntry.js',
        hosts: ['device-tab', 'dashboard'] as const,
        requires: {
          deviceContext: true,
          integrationContext: false,
          deviceTypes: [DeviceType.Camera],
        },
        defaultSize: 'lg' as const,
        allowedSizes: ['md', 'lg', 'xl'] as const,
        defaultColumns: 12,
        defaultRows: 3,
      },
      {
        tab: 'device-tab',
        label: 'Occupancy now',
        labelKey: 'post-analysis:widget.live-occupancy-panel.label',
        kind: 'remote' as const,
        remote: {
          remoteName: REMOTE_NAME,
          exposedModule: EXPOSED_MODULE,
          componentKey: 'live-occupancy-panel',
        },
        // Analytics widgets read device data — never mounted pre-auth.
        preAuth: false,
        stableId: 'live-occupancy-panel',
        description: 'How many there are in each zone',
        descriptionKey: 'post-analysis:widget.live-occupancy-panel.description',
        icon: 'layers',
        bundle: 'remoteEntry.js',
        hosts: ['device-tab', 'dashboard'] as const,
        requires: {
          deviceContext: true,
          integrationContext: false,
          deviceTypes: [DeviceType.Camera],
        },
        defaultSize: 'md' as const,
        allowedSizes: ['sm', 'md', 'lg'] as const,
        defaultColumns: 6,
        defaultRows: 2,
      },
      {
        tab: 'device-tab',
        label: 'Live Stats',
        labelKey: 'post-analysis:widget.live-stats.label',
        kind: 'remote' as const,
        remote: {
          remoteName: REMOTE_NAME,
          exposedModule: EXPOSED_MODULE,
          componentKey: 'live-stats',
        },
        // Analytics widgets read device data — never mounted pre-auth.
        preAuth: false,
        stableId: 'live-stats',
        description:
          'Aggregated live-telemetry tab — occupancy, audio metrics, and the audio/occupancy/motion/detection history charts in one layout.',
        descriptionKey: 'post-analysis:widget.live-stats.description',
        icon: 'activity',
        bundle: 'remoteEntry.js',
        hosts: ['device-tab'] as const,
        requires: {
          deviceContext: true,
          integrationContext: false,
          deviceTypes: [DeviceType.Camera],
        },
        defaultSize: 'xl' as const,
        allowedSizes: ['lg', 'xl'] as const,
        defaultColumns: 12,
        defaultRows: 6,
      },
    ],
  }
}
