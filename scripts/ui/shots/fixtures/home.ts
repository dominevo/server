/**
 * Home (`/home`): the system-health page. Two nodes (the shell's topology), four
 * cameras (one offline, one switched off), three integrations (one crashed, one
 * disabled), two open alerts, one addon update, two storage locations (one with
 * an unknown capacity) and two running jobs. Invented data only.
 */
import { defineFixtures } from "./_define";
import { iso, NOW } from "./_time";

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;

const proc = (
  cpuPercent: number,
  memoryRss: number,
  name = "addon-runner",
) => ({
  pid: 4200,
  name,
  state: "running",
  cpuPercent,
  memoryRss,
  uptimeSeconds: 86_400,
  services: [],
});

const topologyNode = (
  id: string,
  name: string,
  isHub: boolean,
  isOnline: boolean,
  over: Record<string, unknown> = {},
) => ({
  id,
  name,
  hostname: id,
  platform: "linux",
  arch: "x64",
  cpuModel: "Intel(R) N100",
  cpuCores: 8,
  memoryMB: 16_000,
  engines: ["openvino"],
  isHub,
  isOnline,
  cpuPercent: 42.5,
  memoryPercent: 61.2,
  uptime: 4 * 86_400_000 + 3 * 3_600_000,
  lastSeen: iso(NOW),
  localIps: ["192.0.2.2"],
  addons: [],
  // The real shape: the node's own "(core)" entry carries the whole node load.
  processes: [
    proc(42.5, 2 * GB, "Hub (core)"),
    proc(6, 1.5 * GB),
    proc(2, 512 * MB),
  ],
  categories: [],
  rootPackage: { name: "@dominevo/server", version: "1.2.500" },
  ...over,
});

/** The hub, a healthy agent and an agent that went offline. */
export const HOME_TOPOLOGY = [
  topologyNode("hub", "Hub", true, true),
  topologyNode("garage-nuc", "Garage NUC", false, true, {
    cpuPercent: 18.2,
    memoryPercent: 33.4,
    cpuModel: "Intel(R) N100",
    processes: [proc(18.2, 600 * MB, "Garage NUC (core)"), proc(4, 400 * MB)],
    localIps: ["192.0.2.21"],
  }),
  topologyNode("attic-pi", "Attic agent", false, false, {
    cpuPercent: 0,
    memoryPercent: 0,
    uptime: 0,
    processes: [],
    localIps: ["192.0.2.22"],
  }),
];

const assignment = (detectionNodeId: string) => ({
  detectionNodeId,
  decoderNodeId: detectionNodeId,
  audioNodeId: null,
  sourceNodeId: "hub",
  pinned: { detection: false, decoder: false, audio: false },
  reasons: {},
});

const cameraStatus = (
  deviceId: number,
  nodeId: string,
  recording: { mode: string; active: boolean; storageBytes: number } | null,
) => ({
  deviceId,
  assignment: assignment(nodeId),
  source: { state: "ready" },
  broker: null,
  decoder: null,
  motion: null,
  detection: null,
  audio: null,
  recording,
});

const camera = (
  id: number,
  name: string,
  online: boolean,
  disabled: boolean,
) => ({
  id,
  stableId: `cam-${id}`,
  addonId: "provider-onvif",
  type: "camera",
  name,
  location: null,
  disabled,
  parentDeviceId: null,
  online,
  features: [],
  isCamera: true,
  config: {},
});

export default defineFixtures({
  area: "home",
  description:
    "Home: nodes, cameras, integrations, alerts, updates, storage and jobs",
  handlers: {
    "nodes.topology": HOME_TOPOLOGY,
    "pipelineOrchestrator.getPipelineAssignments": [
      { deviceId: 1, agentNodeId: "hub", pinned: false, reason: "balanced" },
      {
        deviceId: 3,
        agentNodeId: "garage-nuc",
        pinned: true,
        reason: "pinned",
      },
    ],
    "pipelineOrchestrator.getAudioAssignments": [],
    "pipelineOrchestrator.listAgentSettings": [
      "hub",
      "garage-nuc",
      "attic-pi",
    ].map((nodeId) => ({
      nodeId,
      settings: { detect: true, decode: true, detectWeight: 1 },
    })),
    "pipelineOrchestrator.getCameraStatuses": [
      cameraStatus(1, "hub", {
        mode: "continuous",
        active: true,
        storageBytes: 42 * GB,
      }),
      cameraStatus(2, "hub", {
        mode: "events",
        active: false,
        storageBytes: 3 * GB,
      }),
      cameraStatus(3, "garage-nuc", null),
    ],
    "deviceManager.listAll": [
      camera(1, "Front door", true, false),
      camera(2, "Driveway", false, false),
      camera(3, "Garden", true, false),
      camera(4, "Spare", false, true),
    ],
    "integrations.list": [
      {
        id: "int-1",
        addonId: "matter-broker",
        name: "Matter broker",
        enabled: true,
        info: {},
        createdAt: NOW,
        updatedAt: NOW,
        processState: "running",
      },
      {
        id: "int-2",
        addonId: "zigbee",
        name: "Zigbee",
        enabled: true,
        info: {},
        createdAt: NOW,
        updatedAt: NOW,
        processState: "crashed",
      },
      {
        id: "int-3",
        addonId: "mqtt-broker",
        name: "MQTT",
        enabled: false,
        info: {},
        createdAt: NOW,
        updatedAt: NOW,
        processState: "stopped",
      },
    ],
    "alerts.list": [
      {
        id: "al-1",
        category: "storage",
        severity: "warning",
        title: "Recordings disk is 82% full",
        message: "Retention will start pruning soon.",
        status: "active",
        read: false,
        createdAt: NOW,
        updatedAt: NOW,
        action: { href: "/system/storage", label: "Open storage" },
      },
      {
        id: "al-2",
        category: "agent.offline",
        severity: "error",
        title: "Attic agent went offline",
        message: "No heartbeat for 5 minutes.",
        status: "active",
        read: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    "addons.listUpdates": [
      {
        name: "@dominevo/addon-ai",
        currentVersion: "1.4.0",
        latestVersion: "1.5.0",
      },
    ],
    "storage.listLocations": [
      {
        id: "loc-1",
        type: "recordings",
        displayName: "Recordings disk",
        providerId: "local",
        config: {},
        enabled: true,
        mode: "active",
        capacity: {
          totalBytes: 2_000_000_000_000,
          availableBytes: 360_000_000_000,
        },
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: "loc-2",
        type: "eventMedia",
        displayName: "Event media (network share)",
        providerId: "smb",
        config: {},
        enabled: true,
        mode: "active",
        capacity: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    "jobs.list": [
      {
        jobId: "job-1",
        kind: "backup.run",
        producerAddonId: "backup",
        ownerUserId: "system",
        audience: "admin",
        titleKey: "activity.kind.backup_run",
        titleParams: {},
        state: "running",
        failure: null,
        progress: null,
        cancellable: false,
        createdAt: NOW,
        updatedAt: NOW,
        lastConfirmedAt: NOW,
        finishedAt: null,
      },
    ],
  },
});
