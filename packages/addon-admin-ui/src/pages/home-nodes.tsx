/**
 * Home → Nodes: one collapsible card per node with its CPU and RAM split into
 * what Dominevo holds and what the rest of the system holds. Every number comes
 * from `nodes.topology`, which Home already reads (no new read). A missing
 * measurement is "—", never 0, and an offline node is shown as offline.
 */
import type { TopologyNode } from "@dominevo/types";
import {
  Button,
  CollapsibleCard,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Progress,
  StatusBadge,
} from "@dominevo/ui-library";
import { LineChart } from "lucide-react";
import { type ReactElement, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { LoadTab } from "../components/cluster/load/LoadTab";
import {
  type ResourceSplit,
  defaultExpandedNodeIds,
  formatMemoryTotal,
  formatNodeUptime,
  formatPercent,
  nodeResources,
  orderNodes,
} from "./home-nodes-model";

interface ResourceBarProps {
  readonly label: string;
  readonly split: ResourceSplit;
  readonly testId: string;
  /** Draw the Dominevo / system legend (RAM). CPU is the node total only. */
  readonly showSplit: boolean;
}

function ResourceBar({
  label,
  split,
  testId,
  showSplit,
}: ResourceBarProps): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="space-y-1" data-testid={testId}>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium text-foreground">{label}</span>
        <span
          className="tabular-nums text-foreground"
          data-testid={`${testId}-total`}
        >
          {formatPercent(split.total)}
        </span>
      </div>
      {split.total === null ? (
        // Unknown: an empty track, never the indeterminate (pulsing) bar.
        <div className="h-2 w-full rounded-full bg-surface-hover" aria-hidden />
      ) : split.dominevo === null ? (
        // Total known, split unknown: the total in the neutral segment.
        <Progress value={0} trail={split.total} aria-label={label} />
      ) : (
        <Progress
          value={split.dominevo}
          trail={split.system}
          aria-label={label}
        />
      )}
      {showSplit && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-foreground-muted">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-primary" aria-hidden />
            {t("home.nodes.dominevo", "Dominevo")}{" "}
            <span className="tabular-nums" data-testid={`${testId}-dominevo`}>
              {formatPercent(split.dominevo)}
            </span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className="h-2 w-2 rounded-full bg-foreground-subtle"
              aria-hidden
            />
            {t("home.nodes.system", "System")}{" "}
            <span className="tabular-nums" data-testid={`${testId}-system`}>
              {formatPercent(split.system)}
            </span>
          </span>
        </div>
      )}
    </div>
  );
}

function NodeFact({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-foreground-muted">{label}</dt>
      <dd className="truncate tabular-nums text-foreground">{value}</dd>
    </div>
  );
}

interface NodeCardBodyProps {
  readonly node: TopologyNode;
  readonly onOpenHistory: () => void;
}

function NodeCardBody({
  node,
  onOpenHistory,
}: NodeCardBodyProps): ReactElement {
  const { t } = useTranslation();
  if (!node.isOnline) {
    return (
      <div className="space-y-2">
        <p
          className="text-sm text-foreground-muted"
          data-testid={`home-node-${node.id}-offline`}
        >
          {t(
            "home.nodes.offlineBody",
            "This node is offline, so it reports no measurements.",
          )}
        </p>
        <Link
          to={`/system/nodes?node=${encodeURIComponent(node.id)}`}
          className="text-xs text-primary hover:underline"
        >
          {t("home.nodes.openNode", "Open node")}
        </Link>
      </div>
    );
  }
  const resources = nodeResources(node);
  return (
    <div className="space-y-3">
      <ResourceBar
        label={t("home.nodes.cpu", "CPU")}
        split={resources.cpu}
        showSplit={false}
        testId={`home-node-${node.id}-cpu`}
      />
      <ResourceBar
        label={t("home.nodes.ram", "RAM")}
        split={resources.memory}
        showSplit
        testId={`home-node-${node.id}-ram`}
      />
      <dl className="grid grid-cols-3 gap-2 text-xs">
        <NodeFact
          label={t("home.nodes.cores", "Cores")}
          value={
            Number.isFinite(node.cpuCores) && node.cpuCores > 0
              ? String(node.cpuCores)
              : "—"
          }
        />
        <NodeFact
          label={t("home.nodes.memory", "Memory")}
          value={formatMemoryTotal(node.memoryMB)}
        />
        <NodeFact
          label={t("home.nodes.uptime", "Uptime")}
          value={formatNodeUptime(node)}
        />
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to={`/system/nodes?node=${encodeURIComponent(node.id)}`}
          className="text-xs text-primary hover:underline"
        >
          {t("home.nodes.openNode", "Open node")}
        </Link>
        <Button variant="secondary" size="sm" onClick={onOpenHistory}>
          <LineChart className="h-3.5 w-3.5" aria-hidden />
          {t("home.nodes.history", "Load history")}
        </Button>
      </div>
    </div>
  );
}

function NodeCardHeader({
  node,
}: {
  readonly node: TopologyNode;
}): ReactElement {
  const { t } = useTranslation();
  const resources = node.isOnline ? nodeResources(node) : null;
  return (
    <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
      <span className="min-w-0 truncate text-sm font-medium text-foreground">
        {node.name}
      </span>
      <span className="flex shrink-0 items-center gap-2 text-xs text-foreground-muted">
        {resources !== null && (
          <span
            className="hidden tabular-nums sm:inline"
            data-testid={`home-node-${node.id}-summary`}
          >
            {t("home.nodes.summary", "CPU {{cpu}} · RAM {{ram}}", {
              cpu: formatPercent(resources.cpu.total),
              ram: formatPercent(resources.memory.total),
            })}
          </span>
        )}
        <StatusBadge
          status={node.isOnline ? "online" : "offline"}
          label={
            node.isOnline
              ? t("home.nodes.online", "Online")
              : t("home.nodes.offline", "Offline")
          }
        />
      </span>
    </div>
  );
}

/** The cards of every node: a lone node, or the hub, starts open; each agent opens on demand. */
export function NodeCards({
  nodes,
}: {
  readonly nodes: readonly TopologyNode[];
}): ReactElement {
  const { t } = useTranslation();
  const [toggled, setToggled] = useState<Readonly<Record<string, boolean>>>({});
  const [historyOf, setHistoryOf] = useState<TopologyNode | null>(null);
  const defaults = defaultExpandedNodeIds(nodes);
  return (
    <div className="space-y-2 p-3" data-testid="home-node-cards">
      {orderNodes(nodes).map((node) => (
        <CollapsibleCard
          key={node.id}
          expanded={toggled[node.id] ?? defaults.has(node.id)}
          onExpandedChange={(next) =>
            setToggled((prev) => ({ ...prev, [node.id]: next }))
          }
          header={<NodeCardHeader node={node} />}
        >
          <div data-testid={`home-node-${node.id}-body`}>
            <NodeCardBody
              node={node}
              onOpenHistory={() => setHistoryOf(node)}
            />
          </div>
        </CollapsibleCard>
      ))}
      <Dialog
        open={historyOf !== null}
        onOpenChange={(open) => !open && setHistoryOf(null)}
      >
        <DialogContent width="xl" placement="sheet-on-mobile" scroll="body">
          <DialogHeader>
            <DialogTitle>
              {t("home.nodes.historyTitle", "Load history: {{name}}", {
                name: historyOf?.name ?? "",
              })}
            </DialogTitle>
          </DialogHeader>
          <DialogBody>
            {historyOf !== null && (
              <LoadTab nodeId={historyOf.id} isHub={historyOf.isHub} />
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </div>
  );
}
