// Utility for analyzing Bill of Processes (BOP) Directed Acyclic Graph (DAG)
// Handles Precedence, Sequential Lineage (A -> B), and Parallel Branch Detection (A // C)

export interface BopStepGraphNode {
  id: string;
  process_name?: string;
  name?: string;
  predecessor_ids?: string[] | string;
  node_type?: string;
  step_sequence?: number;
  [key: string]: any;
}

export interface BopDAG {
  nodesMap: Map<string, BopStepGraphNode>;
  adjacencyList: Map<string, string[]>; // stepId -> successors (downstream steps)
  predecessorsList: Map<string, string[]>; // stepId -> predecessors (upstream steps)
}

/**
 * Parses predecessor IDs from raw field (handles JSON string, array, or empty values)
 */
export function parsePredecessorIds(raw: string[] | string | undefined | null): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.filter(Boolean);
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch (e) {
    return [];
  }
}

/**
 * Builds directed graph structures (adjacency and predecessor lists) from BOP steps
 */
export function buildBopDAG(steps: BopStepGraphNode[]): BopDAG {
  const nodesMap = new Map<string, BopStepGraphNode>();
  const adjacencyList = new Map<string, string[]>();
  const predecessorsList = new Map<string, string[]>();

  // Initialize
  steps.forEach((step) => {
    nodesMap.set(step.id, step);
    adjacencyList.set(step.id, []);
    predecessorsList.set(step.id, []);
  });

  // Populate edges
  steps.forEach((step) => {
    const preds = parsePredecessorIds(step.predecessor_ids);
    predecessorsList.set(step.id, preds);

    preds.forEach((predId) => {
      if (adjacencyList.has(predId)) {
        adjacencyList.get(predId)!.push(step.id);
      }
    });
  });

  return { nodesMap, adjacencyList, predecessorsList };
}

/**
 * Checks if targetId is reachable from startId going downstream along the successor edges (startId -> ... -> targetId)
 */
export function isReachableDownstream(startId: string, targetId: string, dag: BopDAG): boolean {
  if (startId === targetId) return true;
  const visited = new Set<string>();
  const queue: string[] = [startId];
  let guard = 0;

  while (queue.length > 0 && guard < 1000) {
    guard++;
    const current = queue.shift()!;
    if (current === targetId && current !== startId) return true;

    if (!visited.has(current)) {
      visited.add(current);
      const successors = dag.adjacencyList.get(current) || [];
      for (const succ of successors) {
        if (succ === targetId) return true;
        if (!visited.has(succ)) {
          queue.push(succ);
        }
      }
    }
  }

  return false;
}

export type BopProductRole = "MATERIAL_INPUT" | "WIP_SUB_ASSY" | "FINISHED_GOOD";

/**
 Topologically resolves the role of a PRODUCT card in the BOP DAG:
 * - MATERIAL_INPUT: No incoming predecessors (feeds into downstream process)
 * - WIP_SUB_ASSY: Has both incoming predecessors and outgoing successors (IPQC gate & intermediate sub-assembly)
 * - FINISHED_GOOD: Has incoming predecessors and no outgoing successors (Final QC output)
 */
export function resolveBopProductRole(
  stepId: string,
  steps: BopStepGraphNode[],
): BopProductRole {
  const step = steps.find((s) => s.id === stepId);
  if (!step) return "MATERIAL_INPUT";

  const validIds = new Set(steps.map((s) => s.id));
  const incomingPreds = parsePredecessorIds(step.predecessor_ids).filter((pid) =>
    validIds.has(pid),
  );
  const outgoingSteps = steps.filter((s) =>
    parsePredecessorIds(s.predecessor_ids).includes(stepId),
  );

  if (incomingPreds.length === 0) return "MATERIAL_INPUT";
  if (outgoingSteps.length > 0) return "WIP_SUB_ASSY";
  return "FINISHED_GOOD";
}

/**
 * Checks if updating `stepIdToUpdate` with `candidatePredIds` would introduce a cycle in the BOP DAG.
 */
export function checkHasCycle(
  stepIdToUpdate: string,
  candidatePredIds: string[],
  currentSteps: BopStepGraphNode[],
): boolean {
  if (candidatePredIds.includes(stepIdToUpdate)) return true;

  const predMap = new Map<string, string[]>();
  currentSteps.forEach((s) => {
    predMap.set(
      s.id,
      s.id === stepIdToUpdate
        ? candidatePredIds
        : parsePredecessorIds(s.predecessor_ids),
    );
  });

  for (const startPredId of candidatePredIds) {
    const queue = [startPredId];
    const visited = new Set<string>();
    let bfsGuard = 0;

    while (queue.length > 0 && bfsGuard < 1000) {
      bfsGuard++;
      const curr = queue.shift()!;
      if (curr === stepIdToUpdate) return true;

      if (!visited.has(curr)) {
        visited.add(curr);
        const currPreds = predMap.get(curr) || [];
        for (const p of currPreds) {
          if (!visited.has(p)) {
            queue.push(p);
          }
        }
      }
    }
  }

  return false;
}


export type BopRelationType = "SAME" | "SEQUENTIAL_DOWNSTREAM" | "SEQUENTIAL_UPSTREAM" | "PARALLEL";

export interface BopRelationshipResult {
  relationType: BopRelationType;
  isAllowedForMultitask: boolean;
  stepAName: string;
  stepBName: string;
  description: string;
}

/**
 * Analyzes relationship between two BOP steps:
 * - A -> B (Sequential Downstream): Manpower in A can multitask to B (auto-pausing A).
 * - B -> A (Sequential Upstream): Manpower in B can multitask to A.
 * - A // C (Parallel/Independent): Manpower in A CANNOT be assigned to C simultaneously.
 */
export function getBopRelationship(stepAId: string, stepBId: string, allSteps: BopStepGraphNode[]): BopRelationshipResult {
  if (stepAId === stepBId) {
    const step = allSteps.find(s => s.id === stepAId);
    const name = step?.process_name || step?.name || stepAId;
    return {
      relationType: "SAME",
      isAllowedForMultitask: false,
      stepAName: name,
      stepBName: name,
      description: `Same Step (${name})`,
    };
  }

  const dag = buildBopDAG(allSteps);
  const stepA = dag.nodesMap.get(stepAId);
  const stepB = dag.nodesMap.get(stepBId);

  const stepAName = stepA?.process_name || stepA?.name || stepAId;
  const stepBName = stepB?.process_name || stepB?.name || stepBId;

  // Check if A is ancestor of B (A -> ... -> B)
  const isADownstreamToB = isReachableDownstream(stepAId, stepBId, dag);
  if (isADownstreamToB) {
    return {
      relationType: "SEQUENTIAL_DOWNSTREAM",
      isAllowedForMultitask: true,
      stepAName,
      stepBName,
      description: `Sequential Lineage (${stepAName} ➔ ${stepBName})`,
    };
  }

  // Check if B is ancestor of A (B -> ... -> A)
  const isBDownstreamToA = isReachableDownstream(stepBId, stepAId, dag);
  if (isBDownstreamToA) {
    return {
      relationType: "SEQUENTIAL_UPSTREAM",
      isAllowedForMultitask: true,
      stepAName,
      stepBName,
      description: `Sequential Lineage (${stepBName} ➔ ${stepAName})`,
    };
  }

  // Neither is reachable from the other -> Parallel / Independent branch
  return {
    relationType: "PARALLEL",
    isAllowedForMultitask: false,
    stepAName,
    stepBName,
    description: `Independent Parallel Process (${stepAName} // ${stepBName})`,
  };
}

export interface ManpowerSequentialValidation {
  isValid: boolean;
  conflictType: "NONE" | "SAME_STEP" | "PARALLEL_CONFLICT";
  conflictStepName?: string;
  sequentialStepName?: string;
  message: string;
}

/**
 * Validates if an operator already assigned to certain steps can take on a target step
 */
export function validateManpowerSequentialAssignment(
  targetBopId: string,
  existingAssignedBopIds: string[],
  allSteps: BopStepGraphNode[]
): ManpowerSequentialValidation {
  if (existingAssignedBopIds.length === 0) {
    return {
      isValid: true,
      conflictType: "NONE",
      message: "Operator is available for assignment.",
    };
  }

  const targetStep = allSteps.find(s => s.id === targetBopId);
  const targetName = targetStep?.process_name || targetStep?.name || targetBopId;

  for (const existingId of existingAssignedBopIds) {
    const relation = getBopRelationship(existingId, targetBopId, allSteps);

    if (relation.relationType === "SAME") {
      return {
        isValid: false,
        conflictType: "SAME_STEP",
        conflictStepName: relation.stepAName,
        message: `Operator is already assigned to process "${relation.stepAName}". Duplicate assignment is not required.`,
      };
    }

    if (relation.relationType === "PARALLEL") {
      return {
        isValid: false,
        conflictType: "PARALLEL_CONFLICT",
        conflictStepName: relation.stepAName,
        message: `Operator cannot be assigned to process "${targetName}" because they are already assigned to parallel process "${relation.stepAName}". Operators may only multi-task across sequential steps (Sequential Lineage: A ➔ B).`,
      };
    }
  }

  const firstExisting = allSteps.find(s => s.id === existingAssignedBopIds[0]);
  const existingName = firstExisting?.process_name || firstExisting?.name || existingAssignedBopIds[0];

  return {
    isValid: true,
    conflictType: "NONE",
    sequentialStepName: existingName,
    message: `Sequential multi-stage assignment (${existingName} ➔ ${targetName}) is permitted. The upstream process will automatically pause while the operator is active on this stage to maximize labor efficiency.`,
  };
}

/**
 * Recursively collects all upstream PRODUCT nodes feeding into a given BOP step.
 */
export function getUpstreamProductNodes(
  stepId: string,
  allSteps: BopStepGraphNode[],
  visited = new Set<string>(),
): BopStepGraphNode[] {
  if (visited.has(stepId)) return [];
  visited.add(stepId);

  const step = allSteps.find((s) => s.id === stepId);
  if (!step) return [];

  const preds = parsePredecessorIds(step.predecessor_ids);
  const productsFound: BopStepGraphNode[] = [];

  for (const pId of preds) {
    const pStep = allSteps.find((s) => s.id === pId);
    if (pStep) {
      if (pStep.node_type === "PRODUCT") {
        productsFound.push(pStep);
      } else {
        productsFound.push(...getUpstreamProductNodes(pId, allSteps, visited));
      }
    }
  }

  return productsFound;
}

export interface BopTopologicalSortResult {
  sortedSteps: BopStepGraphNode[];
  hasCycle: boolean;
  cycleNodeIds: string[];
}

/**
 * Deterministic Kahn's Topological Sort for BOP DAG.
 * Also identifies any nodes trapped in a directed cycle.
 */
export function topologicalSortBopSteps<T extends BopStepGraphNode>(
  steps: T[],
): { sortedSteps: T[]; hasCycle: boolean; cycleNodeIds: string[] } {
  const validIds = new Set(steps.map((s) => s.id));
  const nodeMap = new Map<string, T>();
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();

  steps.forEach((s) => {
    nodeMap.set(s.id, s);
    inDegree.set(s.id, 0);
    adj.set(s.id, []);
  });

  steps.forEach((s) => {
    const preds = Array.from(
      new Set(parsePredecessorIds(s.predecessor_ids).filter((pid) => validIds.has(pid))),
    );
    inDegree.set(s.id, preds.length);
    preds.forEach((pid) => {
      adj.get(pid)?.push(s.id);
    });
  });

  // Deterministic tie-breaking by step_sequence then original index
  const indexMap = new Map<string, number>();
  steps.forEach((s, idx) => indexMap.set(s.id, idx));

  const queue: string[] = [];
  steps.forEach((s) => {
    if ((inDegree.get(s.id) || 0) === 0) {
      queue.push(s.id);
    }
  });
  queue.sort((a, b) => {
    const sa = Number(nodeMap.get(a)?.step_sequence || 0);
    const sb = Number(nodeMap.get(b)?.step_sequence || 0);
    if (sa !== sb) return sa - sb;
    return (indexMap.get(a) || 0) - (indexMap.get(b) || 0);
  });

  const sortedSteps: T[] = [];
  let guard = 0;
  while (queue.length > 0 && guard < steps.length * 4 + 10) {
    guard++;
    const currId = queue.shift()!;
    const currNode = nodeMap.get(currId);
    if (currNode) sortedSteps.push(currNode);

    const nexts = adj.get(currId) || [];
    for (const nxt of nexts) {
      const nextDeg = (inDegree.get(nxt) || 0) - 1;
      inDegree.set(nxt, nextDeg);
      if (nextDeg === 0) {
        queue.push(nxt);
      }
    }
    if (queue.length > 1) {
      queue.sort((a, b) => {
        const sa = Number(nodeMap.get(a)?.step_sequence || 0);
        const sb = Number(nodeMap.get(b)?.step_sequence || 0);
        if (sa !== sb) return sa - sb;
        return (indexMap.get(a) || 0) - (indexMap.get(b) || 0);
      });
    }
  }

  const visitedSet = new Set(sortedSteps.map((s) => s.id));
  const cycleNodeIds = steps.filter((s) => !visitedSet.has(s.id)).map((s) => s.id);

  // Append cyclic remainder deterministically so layout/UI can still render & highlight them
  if (cycleNodeIds.length > 0) {
    cycleNodeIds.forEach((id) => {
      const n = nodeMap.get(id);
      if (n) sortedSteps.push(n);
    });
  }

  return {
    sortedSteps,
    hasCycle: cycleNodeIds.length > 0,
    cycleNodeIds,
  };
}

export interface BopCpmNodeMetrics {
  stepId: string;
  durationMinutes: number;
  es: number;
  ef: number;
  ls: number;
  lf: number;
  totalFloat: number;
  dagDepth: number;
  isCriticalPath: boolean;
  isBottleneckStep: boolean;
  isCycleNode: boolean;
}

export interface BopStationLoadMetric {
  stationId: string;
  stationName: string;
  stepCount: number;
  totalCycleMinutes: number;
  totalSetupTeardownMinutes: number;
  effectiveLoadMinutes: number;
  utilizationPct: number;
  isBottleneckStation: boolean;
}

export interface BopCpmAnalysisResult {
  hasCycle: boolean;
  cycleNodeIds: string[];
  criticalPathMinutes: number;
  totalProcessMinutes: number;
  maxDagDepth: number;
  bottleneckStepId: string | null;
  bottleneckStepName: string | null;
  bottleneckStepMinutes: number;
  bottleneckStationId: string | null;
  bottleneckStationName: string | null;
  bottleneckStationMinutes: number;
  lineBalancingEfficiencyPct: number;
  taktTimeMinutes: number | null;
  nodeMetrics: Record<string, BopCpmNodeMetrics>;
  criticalNodeIds: Set<string>;
  criticalEdgeIds: Set<string>;
  stationLoads: BopStationLoadMetric[];
}

function getEffectiveStepDurationMinutes(step: BopStepGraphNode): number {
  const nodeType = String(step.node_type || "PROCESS").toUpperCase();
  if (nodeType === "PRODUCT") {
    return 0;
  }
  const ct = Number(step.cycle_time_minutes);
  const setup = Math.max(0, Number(step.setup_time_minutes) || 0);
  const teardown = Math.max(0, Number(step.teardown_time_minutes) || 0);
  const baseCt = Number.isFinite(ct) && ct > 0 ? ct : 0;
  return Number((baseCt + setup + teardown).toFixed(2));
}

/**
 * Computes true topological Critical Path Method (CPM), Float/Slack,
 * Workstation Bottleneck Load, and Line Balancing Efficiency (LBE %) for a BOP DAG.
 */
export function computeBopCpmAndBottlenecks(
  steps: BopStepGraphNode[],
  stations: { id: string; station_code?: string; station_name?: string }[] = [],
  options?: {
    targetOrderQty?: number;
    availableShiftMinutes?: number;
  },
): BopCpmAnalysisResult {
  const empty: BopCpmAnalysisResult = {
    hasCycle: false,
    cycleNodeIds: [],
    criticalPathMinutes: 0,
    totalProcessMinutes: 0,
    maxDagDepth: 0,
    bottleneckStepId: null,
    bottleneckStepName: null,
    bottleneckStepMinutes: 0,
    bottleneckStationId: null,
    bottleneckStationName: null,
    bottleneckStationMinutes: 0,
    lineBalancingEfficiencyPct: 100,
    taktTimeMinutes: null,
    nodeMetrics: {},
    criticalNodeIds: new Set<string>(),
    criticalEdgeIds: new Set<string>(),
    stationLoads: [],
  };

  if (!steps || steps.length === 0) return empty;

  const { sortedSteps, hasCycle, cycleNodeIds } = topologicalSortBopSteps(steps);
  const cycleSet = new Set(cycleNodeIds);
  const validIds = new Set(steps.map((s) => s.id));

  const predsMap = new Map<string, string[]>();
  const succsMap = new Map<string, string[]>();
  steps.forEach((s) => {
    const preds = Array.from(
      new Set(
        parsePredecessorIds(s.predecessor_ids).filter(
          (pid) => validIds.has(pid) && pid !== s.id,
        ),
      ),
    );
    predsMap.set(s.id, preds);
    succsMap.set(s.id, []);
  });
  steps.forEach((s) => {
    (predsMap.get(s.id) || []).forEach((pid) => {
      succsMap.get(pid)?.push(s.id);
    });
  });

  // Forward Pass (strict topological order, ignoring back-edges on cycle nodes)
  const esMap: Record<string, number> = {};
  const efMap: Record<string, number> = {};
  const depthMap: Record<string, number> = {};
  const durMap: Record<string, number> = {};

  for (const s of sortedSteps) {
    const dur = getEffectiveStepDurationMinutes(s);
    durMap[s.id] = dur;
    const preds = (predsMap.get(s.id) || []).filter((pid) => !cycleSet.has(pid));
    const maxPredEf =
      preds.length > 0 ? Math.max(...preds.map((pid) => efMap[pid] ?? 0)) : 0;
    const maxPredDepth =
      preds.length > 0 ? Math.max(...preds.map((pid) => depthMap[pid] ?? 0)) : -1;
    esMap[s.id] = Number(maxPredEf.toFixed(2));
    efMap[s.id] = Number((maxPredEf + dur).toFixed(2));
    depthMap[s.id] = preds.length > 0 ? maxPredDepth + 1 : 0;
  }

  const criticalPathMinutes = Number(
    Math.max(0, ...Object.values(efMap)).toFixed(2),
  );
  const maxDagDepth = Math.max(0, ...Object.values(depthMap));

  // Backward Pass (reverse topological order)
  const lsMap: Record<string, number> = {};
  const lfMap: Record<string, number> = {};
  const floatMap: Record<string, number> = {};

  for (let i = sortedSteps.length - 1; i >= 0; i--) {
    const s = sortedSteps[i];
    const dur = durMap[s.id] || 0;
    const succs = (succsMap.get(s.id) || []).filter((sid) => !cycleSet.has(sid));
    const minSuccLs =
      succs.length > 0
        ? Math.min(...succs.map((sid) => lsMap[sid] ?? criticalPathMinutes))
        : criticalPathMinutes;
    lfMap[s.id] = Number(minSuccLs.toFixed(2));
    lsMap[s.id] = Number(Math.max(0, minSuccLs - dur).toFixed(2));
    floatMap[s.id] = Number(Math.max(0, lsMap[s.id] - (esMap[s.id] ?? 0)).toFixed(2));
  }

  // Identify bottleneck PROCESS step (highest effective duration among PROCESS nodes)
  const processSteps = steps.filter(
    (s) => String(s.node_type || "PROCESS").toUpperCase() === "PROCESS",
  );
  let bottleneckStepId: string | null = null;
  let bottleneckStepName: string | null = null;
  let bottleneckStepMinutes = 0;
  let totalProcessMinutes = 0;

  processSteps.forEach((s) => {
    const dur = durMap[s.id] || 0;
    totalProcessMinutes += dur;
    if (dur > bottleneckStepMinutes) {
      bottleneckStepMinutes = dur;
      bottleneckStepId = s.id;
      bottleneckStepName = s.process_name || s.name || s.id;
    }
  });
  totalProcessMinutes = Number(totalProcessMinutes.toFixed(2));

  // Aggregate Station Workload & Line Balancing Efficiency
  const stationLookup = new Map<string, { id: string; name: string }>();
  stations.forEach((st) => {
    const label = st.station_name || st.station_code || st.id;
    if (st.id) stationLookup.set(st.id, { id: st.id, name: label });
    if (st.station_code) stationLookup.set(st.station_code, { id: st.id || st.station_code, name: label });
  });

  const stationBuckets = new Map<
    string,
    {
      stationId: string;
      stationName: string;
      stepCount: number;
      totalCycleMinutes: number;
      totalSetupTeardownMinutes: number;
      effectiveLoadMinutes: number;
    }
  >();

  processSteps.forEach((s) => {
    const rawStId = String(s.station_id || "").trim();
    if (!rawStId) return;
    const resolved = stationLookup.get(rawStId) || {
      id: rawStId,
      name: rawStId,
    };
    const ct = Math.max(0, Number(s.cycle_time_minutes) || 0);
    const setupTear =
      Math.max(0, Number(s.setup_time_minutes) || 0) +
      Math.max(0, Number(s.teardown_time_minutes) || 0);
    const eff = ct + setupTear;
    const existing = stationBuckets.get(resolved.id);
    if (!existing) {
      stationBuckets.set(resolved.id, {
        stationId: resolved.id,
        stationName: resolved.name,
        stepCount: 1,
        totalCycleMinutes: ct,
        totalSetupTeardownMinutes: setupTear,
        effectiveLoadMinutes: eff,
      });
    } else {
      existing.stepCount += 1;
      existing.totalCycleMinutes = Number((existing.totalCycleMinutes + ct).toFixed(2));
      existing.totalSetupTeardownMinutes = Number(
        (existing.totalSetupTeardownMinutes + setupTear).toFixed(2),
      );
      existing.effectiveLoadMinutes = Number(
        (existing.effectiveLoadMinutes + eff).toFixed(2),
      );
    }
  });

  let bottleneckStationId: string | null = null;
  let bottleneckStationName: string | null = null;
  let bottleneckStationMinutes = 0;

  for (const b of stationBuckets.values()) {
    if (b.effectiveLoadMinutes > bottleneckStationMinutes) {
      bottleneckStationMinutes = b.effectiveLoadMinutes;
      bottleneckStationId = b.stationId;
      bottleneckStationName = b.stationName;
    }
  }

  const stationLoads: BopStationLoadMetric[] = Array.from(stationBuckets.values())
    .map((b) => ({
      ...b,
      utilizationPct:
        bottleneckStationMinutes > 0
          ? Math.round((b.effectiveLoadMinutes / bottleneckStationMinutes) * 100)
          : 0,
      isBottleneckStation:
        bottleneckStationMinutes > 0 && b.stationId === bottleneckStationId,
    }))
    .sort((a, b) => b.effectiveLoadMinutes - a.effectiveLoadMinutes);

  const activeStationCount = stationLoads.length;
  const lineBalancingEfficiencyPct =
    activeStationCount > 0 && bottleneckStationMinutes > 0
      ? Math.min(
          100,
          Math.round(
            (stationLoads.reduce((acc, s) => acc + s.effectiveLoadMinutes, 0) /
              (activeStationCount * bottleneckStationMinutes)) *
              100,
          ),
        )
      : processSteps.length > 0 && bottleneckStepMinutes > 0
        ? Math.min(
            100,
            Math.round(
              (totalProcessMinutes / (processSteps.length * bottleneckStepMinutes)) *
                100,
            ),
          )
        : 100;

  const targetQty = Number(options?.targetOrderQty || 0);
  const availShiftMin = Number(options?.availableShiftMinutes || 480);
  const taktTimeMinutes =
    targetQty > 0 && availShiftMin > 0
      ? Number((availShiftMin / targetQty).toFixed(2))
      : null;

  const criticalNodeIds = new Set<string>();
  const criticalEdgeIds = new Set<string>();
  const nodeMetrics: Record<string, BopCpmNodeMetrics> = {};

  steps.forEach((s) => {
    const floatVal = floatMap[s.id] ?? 0;
    const isCritical =
      !cycleSet.has(s.id) &&
      criticalPathMinutes > 0 &&
      floatVal <= 0.5;
    if (isCritical) {
      criticalNodeIds.add(s.id);
    }
    nodeMetrics[s.id] = {
      stepId: s.id,
      durationMinutes: durMap[s.id] || 0,
      es: esMap[s.id] || 0,
      ef: efMap[s.id] || 0,
      ls: lsMap[s.id] || 0,
      lf: lfMap[s.id] || 0,
      totalFloat: floatVal,
      dagDepth: depthMap[s.id] || 0,
      isCriticalPath: isCritical,
      isBottleneckStep:
        bottleneckStepMinutes > 0 && s.id === bottleneckStepId,
      isCycleNode: cycleSet.has(s.id),
    };
  });

  // Mark edges on the critical path: both endpoints critical AND ef[u] == es[v]
  steps.forEach((s) => {
    if (!criticalNodeIds.has(s.id)) return;
    const preds = predsMap.get(s.id) || [];
    preds.forEach((pid) => {
      if (
        criticalNodeIds.has(pid) &&
        Math.abs((efMap[pid] || 0) - (esMap[s.id] || 0)) <= 0.5
      ) {
        criticalEdgeIds.add(`edge_${pid}_to_${s.id}`);
      }
    });
  });

  return {
    hasCycle,
    cycleNodeIds,
    criticalPathMinutes,
    totalProcessMinutes,
    maxDagDepth,
    bottleneckStepId,
    bottleneckStepName,
    bottleneckStepMinutes,
    bottleneckStationId,
    bottleneckStationName,
    bottleneckStationMinutes,
    lineBalancingEfficiencyPct,
    taktTimeMinutes,
    nodeMetrics,
    criticalNodeIds,
    criticalEdgeIds,
    stationLoads,
  };
}

export interface BopValidationIssue {
  code:
    | "NO_STATIONS"
    | "NO_PROCESS_STEPS"
    | "EMPTY_NAME"
    | "DAG_CYCLE"
    | "MISSING_CYCLE_TIME"
    | "UNASSIGNED_STATION"
    | "DANGLING_PRODUCT"
    | "BOM_UNDER_ALLOCATED"
    | "BOM_OVER_ALLOCATED";
  severity: "ERROR" | "WARNING";
  nodeId?: string;
  bomId?: string;
  message: string;
}

export interface BopValidationResult {
  isValid: boolean;
  errors: BopValidationIssue[];
  warnings: BopValidationIssue[];
  nodeIssuesMap: Record<string, BopValidationIssue[]>;
  bomAllocationPctMap: Record<string, number>;
}

/**
 * Authoritative strict BOP routing validator shared by Frontend (BopEditor)
 * and Backend (/api/production/bop/sync & /api/projects/:id/bop/authorize).
 * Blocks strictly on:
 * - DAG cycles
 * - Missing/empty process names
 * - Missing/zero cycle_time_minutes on PROCESS steps
 * - Missing workstation registration or unassigned PROCESS steps
 * - Dangling (disconnected) PRODUCT nodes
 * - Project BOM items not 100% allocated (<99.9% or >100.1%)
 */
export function validateBopRouting(params: {
  steps: BopStepGraphNode[];
  stations: { id?: string; station_code?: string }[];
  projectBoms: { id: string; item_name?: string; item_code?: string }[];
}): BopValidationResult {
  const { steps = [], stations = [], projectBoms = [] } = params;
  const errors: BopValidationIssue[] = [];
  const warnings: BopValidationIssue[] = [];
  const nodeIssuesMap: Record<string, BopValidationIssue[]> = {};

  const pushIssue = (issue: BopValidationIssue) => {
    if (issue.severity === "ERROR") errors.push(issue);
    else warnings.push(issue);
    if (issue.nodeId) {
      if (!nodeIssuesMap[issue.nodeId]) nodeIssuesMap[issue.nodeId] = [];
      nodeIssuesMap[issue.nodeId].push(issue);
    }
  };

  if (stations.length < 1) {
    pushIssue({
      code: "NO_STATIONS",
      severity: "ERROR",
      message: "At least 1 workstation must be registered for this project.",
    });
  }

  const processSteps = steps.filter(
    (s) => String(s.node_type || "PROCESS").toUpperCase() === "PROCESS",
  );
  if (processSteps.length === 0) {
    pushIssue({
      code: "NO_PROCESS_STEPS",
      severity: "ERROR",
      message: "At least 1 manufacturing PROCESS step is required.",
    });
  }

  // 1. DAG Cycle check via Kahn's sort
  const topo = topologicalSortBopSteps(steps);
  if (topo.hasCycle) {
    topo.cycleNodeIds.forEach((cid) => {
      const node = steps.find((s) => s.id === cid);
      pushIssue({
        code: "DAG_CYCLE",
        severity: "ERROR",
        nodeId: cid,
        message: `Circular DAG dependency detected involving "${node?.process_name || cid}".`,
      });
    });
  }

  const validStationIds = new Set(
    stations.flatMap((st) => [st.id, st.station_code].filter(Boolean) as string[]),
  );
  const validStepIds = new Set(steps.map((s) => s.id));
  const incomingCountMap = new Map<string, number>();
  const outgoingCountMap = new Map<string, number>();
  steps.forEach((s) => {
    incomingCountMap.set(s.id, 0);
    outgoingCountMap.set(s.id, 0);
  });
  steps.forEach((s) => {
    const preds = parsePredecessorIds(s.predecessor_ids).filter((pid) =>
      validStepIds.has(pid),
    );
    incomingCountMap.set(s.id, preds.length);
    preds.forEach((pid) => {
      outgoingCountMap.set(pid, (outgoingCountMap.get(pid) || 0) + 1);
    });
  });

  // 2. Per-node checks
  steps.forEach((s) => {
    const name = String(s.process_name || "").trim();
    const isProduct = String(s.node_type || "PROCESS").toUpperCase() === "PRODUCT";

    if (!name) {
      pushIssue({
        code: "EMPTY_NAME",
        severity: "ERROR",
        nodeId: s.id,
        message: `Step #${s.step_sequence || "?"} is missing a process/node name.`,
      });
    }

    if (!isProduct) {
      const stId = String(s.station_id || "").trim();
      if (!stId || (validStationIds.size > 0 && !validStationIds.has(stId))) {
        pushIssue({
          code: "UNASSIGNED_STATION",
          severity: "ERROR",
          nodeId: s.id,
          message: `Process "${name || s.id}" is not assigned to an active workstation.`,
        });
      }

      const ct = Number(s.cycle_time_minutes);
      if (!Number.isFinite(ct) || ct <= 0) {
        pushIssue({
          code: "MISSING_CYCLE_TIME",
          severity: "ERROR",
          nodeId: s.id,
          message: `Process "${name || s.id}" must have a valid cycle time (> 0 min).`,
        });
      }
    } else {
      const inc = incomingCountMap.get(s.id) || 0;
      const out = outgoingCountMap.get(s.id) || 0;
      if (inc === 0 && out === 0) {
        pushIssue({
          code: "DANGLING_PRODUCT",
          severity: "ERROR",
          nodeId: s.id,
          message: `Product node "${name || s.id}" is disconnected (no incoming or outgoing edge).`,
        });
      }
    }
  });

  // 3. Strict 100% BOM Allocation Check
  const bomAllocationMap = new Map<string, number>();
  projectBoms.forEach((b) => bomAllocationMap.set(String(b.id), 0));

  steps.forEach((s) => {
    if (String(s.node_type || "").toUpperCase() !== "PRODUCT") return;
    let allocs: any[] = [];
    try {
      allocs =
        typeof s.bom_allocations === "string"
          ? JSON.parse(s.bom_allocations)
          : Array.isArray(s.bom_allocations)
            ? s.bom_allocations
            : [];
    } catch (_) {
      allocs = [];
    }
    allocs.forEach((a: any) => {
      if (!a?.bom_id) return;
      const key = String(a.bom_id);
      const frac = Number(a.fraction ?? 1);
      if (Number.isFinite(frac) && frac > 0) {
        bomAllocationMap.set(key, (bomAllocationMap.get(key) || 0) + frac);
      }
    });
  });

  const bomAllocationPctMap: Record<string, number> = {};
  projectBoms.forEach((b) => {
    const totalFrac = bomAllocationMap.get(String(b.id)) || 0;
    const pct = Math.round(totalFrac * 100);
    bomAllocationPctMap[String(b.id)] = pct;

    if (totalFrac < 0.999) {
      pushIssue({
        code: "BOM_UNDER_ALLOCATED",
        severity: "ERROR",
        bomId: String(b.id),
        message: `BOM material "${b.item_name || b.item_code || b.id}" is only ${pct}% allocated (100% required).`,
      });
    } else if (totalFrac > 1.001) {
      pushIssue({
        code: "BOM_OVER_ALLOCATED",
        severity: "ERROR",
        bomId: String(b.id),
        message: `BOM material "${b.item_name || b.item_code || b.id}" is over-allocated at ${pct}% (max 100%).`,
      });
    }
  });

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    nodeIssuesMap,
    bomAllocationPctMap,
  };
}

export interface SmartBopPriorityAnalysis {
  priorityTier: "CRITICAL_MAIN" | "CORE_PROCESS" | "SUPPORTING";
  priorityLabel: string;
  priorityScore: number;
  downstreamProcessCount: number;
  totalProcessCount: number;
  isCriticalPath: boolean;
  floatMinutes: number;
  dagDepth: number;
  maxDagDepth: number;
  consumingProcessName: string;
  reason: string;
}

/**
 * Automatically evaluates the Manufacturing Procurement Priority of a material allocated
 * to a given BOP step (PRODUCT or PROCESS node) using true topological CPM analysis:
 * 1. Downstream Process Blocking Impact (how many downstream PROCESS nodes depend on it)
 * 2. True Topological CPM Critical Path & Float Slack (Kahn's algorithm)
 * 3. BOP DAG Depth & Material Role
 */
export function analyzeBopNodeMaterialPriority(
  stepId: string,
  allSteps: BopStepGraphNode[],
  materialLabel = "",
): SmartBopPriorityAnalysis {
  const processNodes = allSteps.filter(
    (s) => String(s.node_type || "PROCESS").toUpperCase() === "PROCESS",
  );
  const effectiveProcessNodes =
    processNodes.length > 0 ? processNodes : allSteps;
  const totalProcessCount = Math.max(1, effectiveProcessNodes.length);

  const dag = buildBopDAG(allSteps);
  const currentStep = dag.nodesMap.get(stepId) || allSteps[0];

  if (!currentStep) {
    return {
      priorityTier: "CRITICAL_MAIN",
      priorityLabel: "Critical",
      priorityScore: 85,
      downstreamProcessCount: 1,
      totalProcessCount: 1,
      isCriticalPath: true,
      floatMinutes: 0,
      dagDepth: 0,
      maxDagDepth: 0,
      consumingProcessName: "Process 1",
      reason: "CPM · Blocks 1/1 steps",
    };
  }

  // Find the target PROCESS node that consumes this PRODUCT node (or the PROCESS node itself)
  let targetProcess = currentStep;
  if (String(currentStep.node_type || "").toUpperCase() === "PRODUCT") {
    const directConsumer = effectiveProcessNodes.find((p) =>
      parsePredecessorIds(p.predecessor_ids).includes(currentStep.id),
    );
    const directProducer = effectiveProcessNodes.find((p) =>
      parsePredecessorIds(currentStep.predecessor_ids).includes(p.id),
    );
    targetProcess =
      directConsumer || directProducer || effectiveProcessNodes[0] || currentStep;
  }

  // Run true topological CPM (giving fallback 20m duration only for draft priority scoring if CT missing)
  const stepsWithFallbackDuration = allSteps.map((s) => ({
    ...s,
    cycle_time_minutes:
      String(s.node_type || "PROCESS").toUpperCase() === "PRODUCT"
        ? 0
        : Math.max(1, Number(s.cycle_time_minutes) || 20),
  }));
  const cpm = computeBopCpmAndBottlenecks(stepsWithFallbackDuration);
  const targetMetric = cpm.nodeMetrics[targetProcess.id];

  // Count how many PROCESS nodes are impacted (targetProcess + downstream reachable PROCESS nodes)
  let downstreamProcessCount = 0;
  effectiveProcessNodes.forEach((proc) => {
    if (
      proc.id === targetProcess.id ||
      isReachableDownstream(targetProcess.id, proc.id, dag) ||
      isReachableDownstream(currentStep.id, proc.id, dag)
    ) {
      downstreamProcessCount++;
    }
  });
  if (downstreamProcessCount === 0) {
    const targetSeq = Number(targetProcess.step_sequence || 1);
    downstreamProcessCount = Math.max(
      1,
      effectiveProcessNodes.filter(
        (p, idx) => Number(p.step_sequence || idx + 1) >= targetSeq,
      ).length,
    );
  }

  const blockingRatio = Math.min(
    1,
    downstreamProcessCount / Math.max(1, totalProcessCount),
  );
  const floatMinutes = Math.round(targetMetric?.totalFloat || 0);
  const isCriticalPath = Boolean(targetMetric?.isCriticalPath ?? floatMinutes <= 1);
  const dagDepth = targetMetric?.dagDepth || 0;
  const maxDagDepth = Math.max(1, cpm.maxDagDepth);

  const matUpper = String(materialLabel || "").toUpperCase();
  const isConsumableOrFinishing =
    /CONSUMABLE|FASTENER|BOLT|NUT|WASHER|SCREW|PACKAGING|CARTON|LABEL|PAINT|THINNER|ABRASIVE|FINISHING/.test(
      matUpper,
    );

  // 1. Downstream Process Blocking Score (0 - 40 pts)
  const blockingScore = Math.round(blockingRatio * 40);

  // 2. CPM Critical Path Score (0 - 35 pts)
  const cpmScore = isCriticalPath ? 35 : floatMinutes <= 15 ? 20 : 8;

  // 3. BOP Node Depth & Role Score (0 - 25 pts)
  let depthScore = 14;
  if (isConsumableOrFinishing) {
    depthScore = 4;
  } else if (dagDepth === 0 || blockingRatio >= 0.75) {
    depthScore = 25;
  } else if (downstreamProcessCount <= 1 && totalProcessCount >= 3) {
    depthScore = 5;
  }

  const priorityScore = Math.min(
    100,
    Math.max(10, blockingScore + cpmScore + depthScore),
  );

  let priorityTier: "CRITICAL_MAIN" | "CORE_PROCESS" | "SUPPORTING" =
    "CORE_PROCESS";
  let priorityLabel = "Core Process";

  if (
    !isConsumableOrFinishing &&
    (priorityScore >= 68 || (dagDepth === 0 && isCriticalPath))
  ) {
    priorityTier = "CRITICAL_MAIN";
    priorityLabel = "Critical";
  } else if (
    isConsumableOrFinishing ||
    priorityScore < 38 ||
    (downstreamProcessCount <= 1 && totalProcessCount >= 3 && !isCriticalPath)
  ) {
    priorityTier = "SUPPORTING";
    priorityLabel = "Supporting";
  } else {
    priorityTier = "CORE_PROCESS";
    priorityLabel = "Core Process";
  }

  const cpmTag = isCriticalPath ? "CPM" : `Float ${floatMinutes}m`;
  const blockTag = `Blocks ${downstreamProcessCount}/${totalProcessCount} steps`;

  return {
    priorityTier,
    priorityLabel,
    priorityScore,
    downstreamProcessCount,
    totalProcessCount,
    isCriticalPath,
    floatMinutes,
    dagDepth,
    maxDagDepth,
    consumingProcessName:
      targetProcess.process_name || targetProcess.name || "Process",
    reason: `${cpmTag} · ${blockTag}`,
  };
}



