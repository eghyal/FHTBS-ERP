export type BopEdgeKind = "CONSUMPTIVE" | "CONTROL_ONLY" | "COMPONENT" | "QC_GATE";
export type WipTransferMode = "FULL_WOT" | "FIXED_BATCH" | "PIECE_FLOW";

export interface BopGraphNode {
  id: string;
  processName: string;
  nodeType: string;
  stationId: string | null;
  stepSequence: number;
  isQcGate: boolean;
  predecessorIds: string[];
  transferMode?: WipTransferMode | null;
}

export interface BopGraphEdge {
  id: string;
  fromStepId: string;
  toStepId: string;
  edgeKind: BopEdgeKind;
  transferMode: WipTransferMode;
  fixedBatchQty?: number | null;
  recipeNumerator: number;
  recipeDenominator: number;
  isIntraStation: boolean;
}

export interface BopDagValidationResult {
  valid: boolean;
  topologicalOrder: string[];
  cycles: string[][];
  missingNodeIds: Array<{ stepId: string; missingPredecessorId: string }>;
  selfLoopIds: string[];
}

/**
 * Normalizes legacy transfer_mode values to canonical WipTransferMode.
 * Confirmed rule: ALL edges (both inter-station and intra-station) default to FULL_WOT
 * unless Engineering explicitly opted in to FIXED_BATCH or PIECE_FLOW.
 */
export function resolveCanonicalTransferMode(
  explicitMode?: string | null,
): WipTransferMode {
  const upper = String(explicitMode || "").trim().toUpperCase();
  if (upper === "PIECE_FLOW") return "PIECE_FLOW";
  if (upper === "FIXED_BATCH") return "FIXED_BATCH";
  return "FULL_WOT";
}

/**
 * Builds canonical edges from BOP nodes and optional explicit edge overrides.
 */
export function buildBopEdges(
  nodes: BopGraphNode[],
  explicitEdges?: Partial<BopGraphEdge>[],
): BopGraphEdge[] {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const explicitByPair = new Map<string, Partial<BopGraphEdge>>();
  for (const e of explicitEdges || []) {
    if (e.fromStepId && e.toStepId) {
      explicitByPair.set(`${e.fromStepId}::${e.toStepId}`, e);
    }
  }

  const edges: BopGraphEdge[] = [];
  for (const target of nodes) {
    for (const predId of target.predecessorIds || []) {
      const source = nodeMap.get(predId);
      const override = explicitByPair.get(`${predId}::${target.id}`);
      const isIntraStation = Boolean(
        source?.stationId &&
          target.stationId &&
          source.stationId === target.stationId,
      );

      let defaultKind: BopEdgeKind = "CONSUMPTIVE";
      if (source?.isQcGate) {
        defaultKind = "QC_GATE";
      } else if (String(source?.nodeType || "").toUpperCase() === "PRODUCT") {
        defaultKind = "COMPONENT";
      }

      const rawMode =
        override?.transferMode ||
        source?.transferMode ||
        target.transferMode ||
        "FULL_WOT";

      edges.push({
        id: override?.id || `${predId}->${target.id}`,
        fromStepId: predId,
        toStepId: target.id,
        edgeKind: (override?.edgeKind as BopEdgeKind) || defaultKind,
        transferMode: resolveCanonicalTransferMode(rawMode),
        fixedBatchQty:
          override?.fixedBatchQty && override.fixedBatchQty > 0
            ? Number(override.fixedBatchQty)
            : null,
        recipeNumerator: Math.max(0.0001, Number(override?.recipeNumerator || 1)),
        recipeDenominator: Math.max(0.0001, Number(override?.recipeDenominator || 1)),
        isIntraStation,
      });
    }
  }

  return edges;
}

/**
 * Validates that the BOP process graph is a valid DAG with no cycles,
 * no self-loops, and no dangling missing predecessor IDs.
 */
export function validateBopDag(nodes: BopGraphNode[]): BopDagValidationResult {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const missingNodeIds: Array<{ stepId: string; missingPredecessorId: string }> = [];
  const selfLoopIds: string[] = [];

  const adj = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const n of nodes) {
    adj.set(n.id, []);
    inDegree.set(n.id, 0);
  }

  for (const n of nodes) {
    for (const predId of n.predecessorIds || []) {
      if (predId === n.id) {
        selfLoopIds.push(n.id);
        continue;
      }
      if (!nodeMap.has(predId)) {
        missingNodeIds.push({ stepId: n.id, missingPredecessorId: predId });
        continue;
      }
      adj.get(predId)!.push(n.id);
      inDegree.set(n.id, (inDegree.get(n.id) || 0) + 1);
    }
  }

  // Kahn's topological sort (ordered deterministically by stepSequence)
  const queue = nodes
    .filter((n) => (inDegree.get(n.id) || 0) === 0)
    .sort((a, b) => a.stepSequence - b.stepSequence)
    .map((n) => n.id);

  const topologicalOrder: string[] = [];
  const workingInDeg = new Map(inDegree);

  while (queue.length > 0) {
    const curr = queue.shift()!;
    topologicalOrder.push(curr);
    const nexts = adj.get(curr) || [];
    for (const nxt of nexts) {
      const deg = (workingInDeg.get(nxt) || 0) - 1;
      workingInDeg.set(nxt, deg);
      if (deg === 0) {
        queue.push(nxt);
        queue.sort(
          (a, b) =>
            (nodeMap.get(a)?.stepSequence || 0) -
            (nodeMap.get(b)?.stepSequence || 0),
        );
      }
    }
  }

  // Extract cycle chains if topologicalOrder.length < nodes.length
  const cycles: string[][] = [];
  if (topologicalOrder.length < nodes.length || selfLoopIds.length > 0) {
    const color = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
    const stack: string[] = [];

    const dfs = (u: string) => {
      color.set(u, 1);
      stack.push(u);
      for (const v of adj.get(u) || []) {
        const c = color.get(v) || 0;
        if (c === 1) {
          const idx = stack.indexOf(v);
          if (idx >= 0) {
            cycles.push([...stack.slice(idx), v]);
          }
        } else if (c === 0) {
          dfs(v);
        }
      }
      stack.pop();
      color.set(u, 2);
    };

    for (const sId of selfLoopIds) {
      cycles.push([sId, sId]);
    }
    for (const n of nodes) {
      if ((color.get(n.id) || 0) === 0) {
        dfs(n.id);
      }
    }
  }

  const valid =
    missingNodeIds.length === 0 &&
    selfLoopIds.length === 0 &&
    cycles.length === 0 &&
    topologicalOrder.length === nodes.length;

  return {
    valid,
    topologicalOrder,
    cycles,
    missingNodeIds,
    selfLoopIds,
  };
}

/**
 * Computes required upstream input units for a single WOT across an incoming edge.
 * Under FULL_WOT (default for all edges including intra-station), a WOT of target Q_w
 * (including a tail WOT of size 5) requires (Q_w * recipeNumerator / recipeDenominator) units
 * completed, QC-released, and explicitly transferred for that WOT.
 */
export function computeRequiredEdgeInputQty(
  targetWotQty: number,
  edge: Pick<BopGraphEdge, "edgeKind" | "transferMode" | "fixedBatchQty" | "recipeNumerator" | "recipeDenominator">,
): number {
  const ratio =
    Math.max(0.0001, edge.recipeNumerator || 1) /
    Math.max(0.0001, edge.recipeDenominator || 1);

  if (edge.edgeKind === "CONTROL_ONLY") {
    return 0;
  }

  if (edge.transferMode === "PIECE_FLOW") {
    return Math.ceil(1 * ratio * 10000) / 10000;
  }

  if (edge.transferMode === "FIXED_BATCH" && edge.fixedBatchQty && edge.fixedBatchQty > 0) {
    const batch = Math.min(targetWotQty, edge.fixedBatchQty);
    return Math.round(batch * ratio * 10000) / 10000;
  }

  // FULL_WOT (default for inter-station and intra-station, including explicit tail lots)
  return Math.round(targetWotQty * ratio * 10000) / 10000;
}
