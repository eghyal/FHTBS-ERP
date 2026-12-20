declare module "pngjs" {
  import type { EventEmitter } from "node:events";

  export interface PNGOptions {
    width?: number;
    height?: number;
    colorType?: number;
    fill?: boolean;
  }

  export class PNG extends EventEmitter {
    width: number;
    height: number;
    data: Buffer;
    constructor(options?: PNGOptions);
    pack(): NodeJS.ReadableStream;
  }
}
