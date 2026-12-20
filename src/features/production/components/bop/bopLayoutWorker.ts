import {
  computeBopLayoutData,
  type BopSerializableLayoutOptions,
} from "./bopLayoutEngine";

export interface BopLayoutWorkerRequest {
  requestId: number;
  payload: BopSerializableLayoutOptions;
}

export interface BopLayoutWorkerResponse {
  requestId: number;
  nodes?: any[];
  edges?: any[];
  error?: string;
}

self.onmessage = (event: MessageEvent<BopLayoutWorkerRequest>) => {
  const { requestId, payload } = event.data;
  try {
    const result = computeBopLayoutData(payload);
    const response: BopLayoutWorkerResponse = {
      requestId,
      nodes: result.nodes,
      edges: result.edges,
    };
    self.postMessage(response);
  } catch (err: any) {
    const response: BopLayoutWorkerResponse = {
      requestId,
      error: err?.message || "BOP layout worker calculation failed",
    };
    self.postMessage(response);
  }
};
