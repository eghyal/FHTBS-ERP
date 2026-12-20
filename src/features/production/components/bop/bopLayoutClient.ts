import type { Edge, Node } from "@xyflow/react";
import {
  buildBopFlowLayout,
  hydrateBopNodesWithHandlers,
  type BopLayoutOptions,
  type BopSerializableCpmAnalysis,
} from "./bopLayoutEngine";
import type {
  BopLayoutWorkerRequest,
  BopLayoutWorkerResponse,
} from "./bopLayoutWorker";

let sharedWorker: Worker | null = null;
let workerUnavailable = false;
let nextRequestId = 0;

interface PendingJob {
  resolve: (result: { nodes: Node[]; edges: Edge[] }) => void;
  reject: (err: unknown) => void;
  onAddChild: BopLayoutOptions["onAddChild"];
  onAddParallel: BopLayoutOptions["onAddParallel"];
  onDelete: BopLayoutOptions["onDelete"];
}

const pendingJobs = new Map<number, PendingJob>();

function getBopWorker(): Worker | null {
  if (workerUnavailable || typeof Worker === "undefined") {
    return null;
  }
  if (sharedWorker) {
    return sharedWorker;
  }
  try {
    sharedWorker = new Worker(new URL("./bopLayoutWorker.ts", import.meta.url), {
      type: "module",
    });
    sharedWorker.onmessage = (event: MessageEvent<BopLayoutWorkerResponse>) => {
      const { requestId, nodes, edges, error } = event.data || {};
      const job = pendingJobs.get(requestId);
      if (!job) return;
      pendingJobs.delete(requestId);
      if (error || !nodes || !edges) {
        job.reject(new Error(error || "Empty worker layout response"));
        return;
      }
      job.resolve({
        nodes: hydrateBopNodesWithHandlers(nodes as Node[], {
          onAddChild: job.onAddChild,
          onAddParallel: job.onAddParallel,
          onDelete: job.onDelete,
        }),
        edges: edges as Edge[],
      });
    };
    sharedWorker.onerror = (err) => {
      workerUnavailable = true;
      for (const [id, job] of pendingJobs.entries()) {
        pendingJobs.delete(id);
        job.reject(err);
      }
      try {
        sharedWorker?.terminate();
      } catch {}
      sharedWorker = null;
    };
    return sharedWorker;
  } catch {
    workerUnavailable = true;
    return null;
  }
}

function serializeCpmAnalysis(
  cpm: BopLayoutOptions["cpmAnalysis"],
): BopSerializableCpmAnalysis | null {
  if (!cpm) return null;
  return {
    ...cpm,
    criticalNodeIds:
      cpm.criticalNodeIds instanceof Set
        ? Array.from(cpm.criticalNodeIds)
        : cpm.criticalNodeIds,
    criticalEdgeIds:
      cpm.criticalEdgeIds instanceof Set
        ? Array.from(cpm.criticalEdgeIds)
        : cpm.criticalEdgeIds,
  };
}

/**
 * Offloads medium/large BOP layout passes (> 8 steps) to a background Web Worker,
 * seamlessly falling back to synchronous execution for small graphs or environments without Workers.
 */
export async function computeBopFlowLayoutAsync(
  options: BopLayoutOptions,
): Promise<{ nodes: Node[]; edges: Edge[] }> {
  const {
    stepsList,
    projectBoms,
    inventoryItems,
    stations,
    machines,
    selectedStepIds,
    cpmAnalysis,
    validationResult,
    highlightCpm,
    onAddChild,
    onAddParallel,
    onDelete,
  } = options;

  if (!stepsList || stepsList.length <= 8) {
    return buildBopFlowLayout(options);
  }

  const worker = getBopWorker();
  if (!worker) {
    return buildBopFlowLayout(options);
  }

  const requestId = ++nextRequestId;
  const message: BopLayoutWorkerRequest = {
    requestId,
    payload: {
      stepsList,
      projectBoms,
      inventoryItems,
      stations,
      machines,
      selectedStepIds,
      cpmAnalysis: serializeCpmAnalysis(cpmAnalysis),
      validationResult,
      highlightCpm,
    },
  };

  try {
    return await new Promise<{ nodes: Node[]; edges: Edge[] }>((resolve, reject) => {
      pendingJobs.set(requestId, {
        resolve,
        reject,
        onAddChild,
        onAddParallel,
        onDelete,
      });
      worker.postMessage(message);
    });
  } catch {
    return buildBopFlowLayout(options);
  }
}
