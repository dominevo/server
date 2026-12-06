import type { TopologyNode } from "@dominevo/types";
import { describe, expect, it } from "vitest";
import {
  defaultExpandedNodeIds,
  formatMemoryTotal,
  formatNodeUptime,
  formatPercent,
  nodeResources,
  orderNodes,
} from "../home-nodes-model";

function node(over: Partial<TopologyNode> & { id: string }): TopologyNode {
  return {
    name: over.id,
    hostname: over.id,
    platform: "linux",
    arch: "x64",
    cpuModel: null,
    cpuCores: 4,
    memoryMB: 1000,
    engines: [],
    isHub: false,
    isOnline: true,
    cpuPercent: 50,
    memoryPercent: 40,
    uptime: 0,
    lastSeen: "",
    localIps: [],
    addons: [],
    processes: [],
    categories: [],
    rootPackage: null,
    ...over,
  };
}

const MB = 1024 * 1024;

type Process = TopologyNode["processes"][number];

function proc(over: Partial<Process> & { name: string }): Process {
  return {
    pid: 1,
    state: "running",
    cpuPercent: 0,
    memoryRss: 0,
    uptimeSeconds: 1,
    services: [],
    ...over,
  };
}

/**
 * The real shape (`cap-providers.ts`): the node's own "(core)" entry carries the
 * WHOLE node's current load as `cpuPercent`; a child's `cpuPercent` is a lifetime
 * average.
 */
function realProcesses(nodeLoad: number, mainRss: number): readonly Process[] {
  return [
    proc({ name: "hub (core)", cpuPercent: nodeLoad, memoryRss: mainRss }),
    proc({ name: "addon-a", cpuPercent: 3, memoryRss: 100 * MB }),
    proc({ name: "addon-b", cpuPercent: 2, memoryRss: 100 * MB }),
  ];
}

describe("defaultExpandedNodeIds", () => {
  it("a single node starts expanded", () => {
    expect([
      ...defaultExpandedNodeIds([node({ id: "solo", isHub: true })]),
    ]).toEqual(["solo"]);
  });

  it("hub plus agents: only the hub is expanded", () => {
    const ids = defaultExpandedNodeIds([
      node({ id: "a1" }),
      node({ id: "hub", isHub: true }),
      node({ id: "a2" }),
    ]);
    expect([...ids]).toEqual(["hub"]);
  });

  it("no nodes: nothing expanded", () => {
    expect(defaultExpandedNodeIds([]).size).toBe(0);
  });
});

describe("nodeResources", () => {
  it("CPU is the node total only: no Dominevo/system split from mixed measurements", () => {
    const r = nodeResources(
      node({
        id: "n",
        cpuPercent: 50,
        memoryPercent: 40,
        processes: realProcesses(50, 200 * MB),
      }),
    );
    expect(r.cpu).toEqual({ total: 50, dominevo: null, system: null });
  });

  it("RAM splits into Dominevo (main + children RSS) and the rest", () => {
    const r = nodeResources(
      node({
        id: "n",
        memoryMB: 1000,
        memoryPercent: 40,
        processes: realProcesses(50, 200 * MB),
      }),
    );
    // 200 + 100 + 100 MB of 1000 MB.
    expect(r.memory).toEqual({ total: 40, dominevo: 40, system: 0 });
  });

  it("a main entry with RSS 0 (an old agent) makes the Dominevo RAM unknown, not a small share", () => {
    const r = nodeResources(
      node({ id: "n", memoryPercent: 40, processes: realProcesses(50, 0) }),
    );
    expect(r.memory).toEqual({ total: 40, dominevo: null, system: null });
    expect(formatPercent(r.memory.dominevo)).toBe("—");
  });

  it("no main entry: the Dominevo RAM is unknown", () => {
    const r = nodeResources(
      node({
        id: "n",
        memoryPercent: 40,
        processes: [proc({ name: "addon-a", memoryRss: MB })],
      }),
    );
    expect(r.memory.dominevo).toBeNull();
  });

  it("an absent node status (memoryPercent null) leaves both totals unknown, not 0%", () => {
    const r = nodeResources(
      node({
        id: "n",
        cpuPercent: 0,
        memoryPercent: null,
        processes: realProcesses(0, 200 * MB),
      }),
    );
    expect(r.cpu.total).toBeNull();
    expect(r.memory.total).toBeNull();
    expect(formatPercent(r.cpu.total)).toBe("—");
  });

  it("the Dominevo RAM never exceeds the total", () => {
    const r = nodeResources(
      node({
        id: "n",
        memoryMB: 1000,
        memoryPercent: 10,
        processes: realProcesses(5, 800 * MB),
      }),
    );
    expect(r.memory).toEqual({ total: 10, dominevo: 10, system: 0 });
  });

  it("an offline node reports nothing, not zeros", () => {
    const r = nodeResources(
      node({ id: "n", isOnline: false, cpuPercent: 0, memoryPercent: 0 }),
    );
    expect(r.cpu.total).toBeNull();
    expect(r.memory.total).toBeNull();
  });
});

describe("node facts", () => {
  it('uptime and total RAM read "—" when unknown, never 0', () => {
    expect(
      formatNodeUptime(
        node({ id: "n", uptime: 4 * 86_400_000 + 3 * 3_600_000 }),
      ),
    ).toBe("4d 3h 0m");
    expect(formatNodeUptime(node({ id: "n", isOnline: false }))).toBe("—");
    expect(formatMemoryTotal(16_000)).toBe("15.6 GB");
    expect(formatMemoryTotal(0)).toBe("—");
    expect(formatMemoryTotal(null)).toBe("—");
  });
});

describe("orderNodes", () => {
  it("hub first, online agents next, offline last", () => {
    const order = orderNodes([
      node({ id: "off", isOnline: false }),
      node({ id: "b" }),
      node({ id: "hub", isHub: true }),
      node({ id: "a" }),
    ]).map((n) => n.id);
    expect(order).toEqual(["hub", "a", "b", "off"]);
  });
});
