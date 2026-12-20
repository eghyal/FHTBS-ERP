// Vision WASM runtimes loaded lazily from CDN to keep production build lightweight
const MEDIAPIPE_CDN_BASE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3";
const ORT_CDN_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist";

interface Detection {
  categories?: Array<{ categoryName?: string; score?: number }>;
  boundingBox?: { originX: number; originY: number; width: number; height: number };
}

interface ImageSegmenterMask {
  width: number;
  height: number;
  getAsFloat32Array(): Float32Array;
}

interface ImageSegmenterResult {
  confidenceMasks?: ImageSegmenterMask[];
  close?(): void;
}

interface ImageSegmenter {
  segmentForVideo(video: HTMLVideoElement, timestampMs: number): ImageSegmenterResult;
}

interface ObjectDetector {
  detectForVideo(video: HTMLVideoElement, timestampMs: number): { detections?: Detection[] };
}

interface MediaPipeVisionModule {
  FilesetResolver: {
    forVisionTasks(wasmPath: string): Promise<unknown>;
  };
  ImageSegmenter: {
    createFromOptions(vision: unknown, options: Record<string, unknown>): Promise<ImageSegmenter>;
  };
  ObjectDetector: {
    createFromOptions(vision: unknown, options: Record<string, unknown>): Promise<ObjectDetector>;
  };
}

interface OrtTensor {
  data: Float32Array | ArrayLike<number>;
  dims: readonly number[];
  dispose?(): void;
}

interface OrtInferenceSession {
  inputNames: readonly string[];
  run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>;
}

interface OrtModule {
  env: {
    wasm: {
      wasmPaths: string;
      numThreads: number;
      simd: boolean;
    };
    logLevel: string;
  };
  InferenceSession: {
    create(modelPath: string, options: Record<string, unknown>): Promise<OrtInferenceSession>;
  };
  Tensor: new (type: string, data: Float32Array, dims: number[]) => OrtTensor;
}

let mediaPipeModulePromise: Promise<MediaPipeVisionModule> | null = null;
let ortModulePromise: Promise<OrtModule> | null = null;
let loadedOrtModule: OrtModule | null = null;

async function loadMediaPipeVision(): Promise<MediaPipeVisionModule> {
  if (!mediaPipeModulePromise) {
    const cdnUrl = `${MEDIAPIPE_CDN_BASE}/vision_bundle.mjs`;
    mediaPipeModulePromise = import(/* @vite-ignore */ cdnUrl) as Promise<MediaPipeVisionModule>;
  }
  return mediaPipeModulePromise;
}

async function loadOrtModule(): Promise<OrtModule> {
  if (loadedOrtModule) return loadedOrtModule;
  if (!ortModulePromise) {
    const cdnUrl = `${ORT_CDN_BASE}/ort.all.min.mjs`;
    ortModulePromise = (import(/* @vite-ignore */ cdnUrl) as Promise<OrtModule>).then((mod) => {
      loadedOrtModule = mod;
      return mod;
    });
  }
  return ortModulePromise;
}

export type VirtualBackgroundMode = "NONE" | "BLUR" | "IMAGE" | "HOST_BANNER";
export type VideoQualityPreset = "AUTO" | "PERFORMANCE_540P" | "HD_720P";
export type CompositorBackend = "WebGL2" | "Canvas2D-Fast" | "STANDBY";

export type PostureStatusCode =
  | "IDLE"
  | "BALANCED"
  | "TILTED"
  | "SLOUCHING"
  | "OFF_CENTER"
  | "UNAVAILABLE";

export interface PoseKeypoint2D {
  x: number; // Normalized [0..1] in source frame space
  y: number; // Normalized [0..1] in source frame space
  score: number;
}

export interface PostureMetrics {
  status: PostureStatusCode;
  label: string;
  hint: string;
  shoulderTiltDeg: number;
  forwardLeanRatio: number;
  centeredness: number;
  keypoints: PoseKeypoint2D[];
}

export interface VirtualBackgroundConfig {
  mode: VirtualBackgroundMode;
  imageUrl: string | null;
  blurPx?: number;
  preserveHeldItems?: boolean;
  enablePostureDetection?: boolean;
  qualityPreset?: VideoQualityPreset;
  targetFps?: number;
}

export type VisionEngineName =
  | "MediaPipe+MMPose-WebGPU"
  | "MediaPipe+MMPose-WASM"
  | "MediaPipe-Only"
  | "IDLE";

export interface VirtualBackgroundStatus {
  ready: boolean;
  loading: boolean;
  engine: VisionEngineName;
  compositor?: CompositorBackend;
  fps?: number;
  frameTimeMs?: number;
  resolutionLabel?: string;
  mmposeStride?: number;
  detectedCount?: number;
  posture: PostureMetrics;
  error: string | null;
}

// External CDN WASM runtimes + same-origin allowlisted model endpoints
const MEDIAPIPE_WASM_PATH = `${MEDIAPIPE_CDN_BASE}/wasm`;
const LOCAL_ONNX_WASM_PATH = `${ORT_CDN_BASE}/`;
const MEDIAPIPE_SEGMENTER_MODEL = "/models/vision/selfie_segmenter_landscape.tflite";
const MEDIAPIPE_DETECTOR_MODEL = "/models/vision/efficientdet_lite0.tflite";
const MMPOSE_RTMPOSE_MODEL = "/models/vision/rtmpose-s.onnx";

// OpenMMLab MMPose RTMPose-Small TopDown SimCC dimensions & ImageNet RGB normalization
const RTMPOSE_INPUT_W = 192;
const RTMPOSE_INPUT_H = 256;
const RTMPOSE_NUM_KEYPOINTS = 17;
const RTMPOSE_SIMCC_SPLIT_RATIO = 2;
const IMAGENET_MEAN = [123.675, 116.28, 103.53] as const;
const IMAGENET_STD = [58.395, 57.12, 57.375] as const;

// Held/meeting item COCO labels recognized by MediaPipe ObjectDetector
const HELD_ITEM_LABELS = new Set<string>([
  "bottle",
  "cup",
  "laptop",
  "cell phone",
  "book",
  "keyboard",
  "mouse",
]);

// COCO-17 upper-body skeletal connections for local-only posture guide overlay
export const COCO_UPPER_BODY_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [3, 1], // left ear -> left eye
  [1, 0], // left eye -> nose
  [0, 2], // nose -> right eye
  [2, 4], // right eye -> right ear
  [5, 6], // left shoulder -> right shoulder
  [5, 7], // left shoulder -> left elbow
  [7, 9], // left elbow -> left wrist
  [6, 8], // right shoulder -> right elbow
  [8, 10], // right elbow -> right wrist
  [5, 11], // left shoulder -> left hip
  [6, 12], // right shoulder -> right hip
  [11, 12], // left hip -> right hip
];

export const DEFAULT_POSTURE_METRICS: PostureMetrics = {
  status: "IDLE",
  label: "Posture Standby",
  hint: "Enable camera to check meeting posture",
  shoulderTiltDeg: 0,
  forwardLeanRatio: 0,
  centeredness: 1,
  keypoints: [],
};

interface NormalizedBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label: string;
  score: number;
}

interface SharedUnifiedEngineBundle {
  segmenter: ImageSegmenter;
  detector: ObjectDetector | null;
  poseSession: OrtInferenceSession | null;
  poseInputName: string;
  engine: VisionEngineName;
}

let sharedEnginePromise: Promise<SharedUnifiedEngineBundle> | null = null;
// Strictly monotonic MediaPipe VIDEO timestamp across calls/re-inits
let lastMpTimestampMs = 0;

function nextMonotonicTimestampMs(): number {
  const now = Math.round(performance.now());
  lastMpTimestampMs = now > lastMpTimestampMs ? now : lastMpTimestampMs + 1;
  return lastMpTimestampMs;
}

function configureOrtEnv(ort: OrtModule) {
  ort.env.wasm.wasmPaths = LOCAL_ONNX_WASM_PATH;
  // Single-threaded SIMD avoids SharedArrayBuffer errors inside embedded iframes
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.simd = true;
  ort.env.logLevel = "error";
}

async function createMediaPipeSegmenter(
  mp: MediaPipeVisionModule,
  vision: unknown,
): Promise<ImageSegmenter> {
  try {
    return await mp.ImageSegmenter.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: MEDIAPIPE_SEGMENTER_MODEL,
        delegate: "GPU",
      },
      runningMode: "VIDEO",
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    });
  } catch {
    return await mp.ImageSegmenter.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: MEDIAPIPE_SEGMENTER_MODEL,
        delegate: "CPU",
      },
      runningMode: "VIDEO",
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    });
  }
}

async function createMediaPipeDetector(
  mp: MediaPipeVisionModule,
  vision: unknown,
): Promise<ObjectDetector | null> {
  const commonOptions = {
    runningMode: "VIDEO" as const,
    scoreThreshold: 0.34,
    maxResults: 8,
    categoryAllowlist: [
      "person",
      "cell phone",
      "cup",
      "bottle",
      "laptop",
      "book",
      "keyboard",
      "mouse",
    ],
  };

  try {
    return await mp.ObjectDetector.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: MEDIAPIPE_DETECTOR_MODEL,
        delegate: "GPU",
      },
      ...commonOptions,
    });
  } catch {
    try {
      return await mp.ObjectDetector.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: MEDIAPIPE_DETECTOR_MODEL,
          delegate: "CPU",
        },
        ...commonOptions,
      });
    } catch {
      return null;
    }
  }
}

async function createMmposeSession(): Promise<{
  session: OrtInferenceSession | null;
  backend: "WebGPU" | "WASM" | null;
  inputName: string;
}> {
  let ort: OrtModule;
  try {
    ort = await loadOrtModule();
  } catch {
    return { session: null, backend: null, inputName: "input" };
  }
  configureOrtEnv(ort);

  const hasWebGpu = typeof navigator !== "undefined" && "gpu" in navigator;
  if (hasWebGpu) {
    try {
      const session = await ort.InferenceSession.create(MMPOSE_RTMPOSE_MODEL, {
        executionProviders: ["webgpu"],
        graphOptimizationLevel: "all",
      });
      return {
        session,
        backend: "WebGPU",
        inputName: session.inputNames[0] || "input",
      };
    } catch {
      // Fall back to SIMD WASM when WebGPU ops/adapter are unavailable
    }
  }

  try {
    const session = await ort.InferenceSession.create(MMPOSE_RTMPOSE_MODEL, {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    });
    return {
      session,
      backend: "WASM",
      inputName: session.inputNames[0] || "input",
    };
  } catch {
    return { session: null, backend: null, inputName: "input" };
  }
}

async function getSharedUnifiedEngine(): Promise<SharedUnifiedEngineBundle> {
  if (sharedEnginePromise) return sharedEnginePromise;

  sharedEnginePromise = (async () => {
    const mp = await loadMediaPipeVision();
    const vision = await mp.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_PATH);

    const [segmenter, detector, mmpose] = await Promise.all([
      createMediaPipeSegmenter(mp, vision),
      createMediaPipeDetector(mp, vision),
      createMmposeSession(),
    ]);

    const engine: VisionEngineName =
      mmpose.backend === "WebGPU"
        ? "MediaPipe+MMPose-WebGPU"
        : mmpose.backend === "WASM"
          ? "MediaPipe+MMPose-WASM"
          : "MediaPipe-Only";

    return {
      segmenter,
      detector,
      poseSession: mmpose.session,
      poseInputName: mmpose.inputName,
      engine,
    };
  })().catch((err) => {
    sharedEnginePromise = null;
    throw err;
  });

  return sharedEnginePromise;
}

function loadCrossOriginImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => {
      const fallback = new Image();
      fallback.onload = () => resolve(fallback);
      fallback.onerror = () => reject(new Error("Failed to load background image."));
      fallback.src = url;
    };
    img.src = url;
  });
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  targetW: number,
  targetH: number,
) {
  const imgW = img.naturalWidth || img.width || targetW;
  const imgH = img.naturalHeight || img.height || targetH;
  if (!imgW || !imgH) return;

  const targetRatio = targetW / targetH;
  const imgRatio = imgW / imgH;

  let sx = 0;
  let sy = 0;
  let sw = imgW;
  let sh = imgH;

  if (imgRatio > targetRatio) {
    sw = imgH * targetRatio;
    sx = (imgW - sw) / 2;
  } else {
    sh = imgW / targetRatio;
    sy = (imgH - sh) / 2;
  }

  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function fastSigmoid(x: number): number {
  if (x >= 16) return 1;
  if (x <= -16) return 0;
  return 1 / (1 + Math.exp(-x));
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function distSq(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

function pointToBoxDistSq(px: number, py: number, box: NormalizedBox): number {
  const cx = Math.max(box.x1, Math.min(px, box.x2));
  const cy = Math.max(box.y1, Math.min(py, box.y2));
  return distSq(px, py, cx, cy);
}

function boxesIntersectWithMargin(
  a: NormalizedBox,
  b: NormalizedBox,
  margin: number,
): boolean {
  return !(
    a.x2 < b.x1 - margin ||
    a.x1 > b.x2 + margin ||
    a.y2 < b.y1 - margin ||
    a.y1 > b.y2 + margin
  );
}

// ============================================================================
// HIGH-SPEED WEBGL2 SHADER COMPOSITOR (QUARTER-RES SEPARABLE BLUR + GPU MASK)
// ============================================================================

const QUAD_VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// Pass 1: Temporal EMA mask smoothing + held-item super-ellipse boost + MMPose torso stabilizer
const MASK_REFINE_FRAG_SHADER = `#version 300 es
precision mediump float;
in vec2 v_uv;

uniform sampler2D u_rawMask;
uniform sampler2D u_prevMask;
uniform float u_emaAlpha;
uniform int u_heldCount;
uniform vec4 u_heldBoxes[6];
uniform float u_hasTorso;
uniform vec4 u_torsoBox;

out vec4 fragColor;

void main() {
  float raw = texture(u_rawMask, v_uv).r;
  float prev = texture(u_prevMask, v_uv).r;
  float ema = mix(prev, raw, u_emaAlpha);
  float alpha = smoothstep(0.24, 0.72, ema);

  // Convert bottom-left UV to top-down [0..1] space matching detector & pose coords
  vec2 p = vec2(v_uv.x, 1.0 - v_uv.y);

  for (int i = 0; i < 6; i++) {
    if (i >= u_heldCount) break;
    vec4 b = u_heldBoxes[i];
    vec2 c = (b.xy + b.zw) * 0.5;
    vec2 r = max(vec2(0.01), (b.zw - b.xy) * 0.5 + vec2(0.01));
    vec2 d = abs(p - c) / r;
    vec2 d2 = d * d;
    float normDist = sqrt(d2.x * d2.x + d2.y * d2.y);
    float boost = 1.0 - smoothstep(0.72, 1.12, normDist);
    alpha = max(alpha, boost);
  }

  if (u_hasTorso > 0.5) {
    if (p.y >= u_torsoBox.y && p.y <= u_torsoBox.w) {
      float tCx = (u_torsoBox.x + u_torsoBox.z) * 0.5;
      float tRx = max(0.015, (u_torsoBox.z - u_torsoBox.x) * 0.48);
      float dx = abs(p.x - tCx) / tRx;
      if (dx <= 0.85) {
        alpha = max(alpha, 0.92);
      }
    }
  }

  // .r preserves temporal EMA continuity; .g stores refined foreground matte
  fragColor = vec4(ema, alpha, 0.0, 1.0);
}
`;

// Pass 2: Quarter-res separable 9-tap Gaussian blur (runs H pass then V pass)
const SEPARABLE_BLUR_FRAG_SHADER = `#version 300 es
precision mediump float;
in vec2 v_uv;

uniform sampler2D u_tex;
uniform vec2 u_step;

out vec4 fragColor;

void main() {
  vec4 sum = texture(u_tex, v_uv) * 0.227027;
  sum += texture(u_tex, clamp(v_uv + u_step * 1.384615, 0.0, 1.0)) * 0.1945946;
  sum += texture(u_tex, clamp(v_uv - u_step * 1.384615, 0.0, 1.0)) * 0.1945946;
  sum += texture(u_tex, clamp(v_uv + u_step * 3.230769, 0.0, 1.0)) * 0.1216216;
  sum += texture(u_tex, clamp(v_uv - u_step * 3.230769, 0.0, 1.0)) * 0.1216216;
  sum += texture(u_tex, clamp(v_uv + u_step * 5.076923, 0.0, 1.0)) * 0.054054;
  sum += texture(u_tex, clamp(v_uv - u_step * 5.076923, 0.0, 1.0)) * 0.054054;
  sum += texture(u_tex, clamp(v_uv + u_step * 6.923077, 0.0, 1.0)) * 0.016216;
  sum += texture(u_tex, clamp(v_uv - u_step * 6.923077, 0.0, 1.0)) * 0.016216;
  fragColor = vec4(sum.rgb, 1.0);
}
`;

// Pass 3: Full-res composite with feathered 5-tap edge mask over blurred/image/gradient backdrop
const COMPOSITE_FRAG_SHADER = `#version 300 es
precision mediump float;
in vec2 v_uv;

uniform sampler2D u_videoTex;
uniform sampler2D u_blurTex;
uniform sampler2D u_bgTex;
uniform sampler2D u_refinedMask;
uniform vec2 u_maskTexel;
uniform vec4 u_bgUvTransform; // (scaleX, scaleY, offsetX, offsetY)
uniform int u_bgMode; // 0 = BLUR, 1 = IMAGE, 2 = GRADIENT, 3 = RAW

out vec4 fragColor;

void main() {
  vec3 fg = texture(u_videoTex, v_uv).rgb;

  if (u_bgMode == 3) {
    fragColor = vec4(fg, 1.0);
    return;
  }

  // Soft edge anti-aliasing across neighboring mask texels
  float m0 = texture(u_refinedMask, v_uv).g;
  float m1 = texture(u_refinedMask, clamp(v_uv + vec2(u_maskTexel.x, 0.0), 0.0, 1.0)).g;
  float m2 = texture(u_refinedMask, clamp(v_uv - vec2(u_maskTexel.x, 0.0), 0.0, 1.0)).g;
  float m3 = texture(u_refinedMask, clamp(v_uv + vec2(0.0, u_maskTexel.y), 0.0, 1.0)).g;
  float m4 = texture(u_refinedMask, clamp(v_uv - vec2(0.0, u_maskTexel.y), 0.0, 1.0)).g;
  float alpha = m0 * 0.40 + (m1 + m2 + m3 + m4) * 0.15;

  vec3 bg;
  if (u_bgMode == 0) {
    bg = texture(u_blurTex, v_uv).rgb;
  } else if (u_bgMode == 1) {
    vec2 bgUv = v_uv * u_bgUvTransform.xy + u_bgUvTransform.zw;
    bg = texture(u_bgTex, bgUv).rgb;
  } else {
    float g = clamp((v_uv.x + (1.0 - v_uv.y)) * 0.5, 0.0, 1.0);
    bg = mix(vec3(0.078, 0.094, 0.125), vec3(0.043, 0.051, 0.071), g);
  }

  fragColor = vec4(mix(bg, fg, alpha), 1.0);
}
`;

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Failed to allocate WebGL shader.");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || "Shader compile error";
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

function createProgram(
  gl: WebGL2RenderingContext,
  vertSrc: string,
  fragSrc: string,
): WebGLProgram {
  const vert = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    throw new Error("Failed to create WebGL program.");
  }
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program) || "Program link error";
    gl.deleteProgram(program);
    throw new Error(info);
  }
  return program;
}

class WebGL2Compositor {
  public readonly gl: WebGL2RenderingContext;
  private vao: WebGLVertexArrayObject;
  private quadVbo: WebGLBuffer;

  private maskProg: WebGLProgram;
  private blurProg: WebGLProgram;
  private compProg: WebGLProgram;

  private videoTex: WebGLTexture;
  private bgTex: WebGLTexture;
  private rawMaskTex: WebGLTexture;
  private maskTexPair: [WebGLTexture, WebGLTexture];
  private maskFboPair: [WebGLFramebuffer, WebGLFramebuffer];
  private blurTexA: WebGLTexture;
  private blurFboA: WebGLFramebuffer;
  private blurTexB: WebGLTexture;
  private blurFboB: WebGLFramebuffer;

  private maskW = 0;
  private maskH = 0;
  private blurW = 0;
  private blurH = 0;
  private outW = 0;
  private outH = 0;
  private maskWriteIdx = 0;
  private hasPrevMask = false;
  private hasBgTex = false;
  private bgImgW = 1;
  private bgImgH = 1;
  private disposed = false;

  // Cached uniform locations
  private uMaskLocs: {
    rawMask: WebGLUniformLocation | null;
    prevMask: WebGLUniformLocation | null;
    emaAlpha: WebGLUniformLocation | null;
    heldCount: WebGLUniformLocation | null;
    heldBoxes: WebGLUniformLocation | null;
    hasTorso: WebGLUniformLocation | null;
    torsoBox: WebGLUniformLocation | null;
  };
  private uBlurLocs: {
    tex: WebGLUniformLocation | null;
    step: WebGLUniformLocation | null;
  };
  private uCompLocs: {
    videoTex: WebGLUniformLocation | null;
    blurTex: WebGLUniformLocation | null;
    bgTex: WebGLUniformLocation | null;
    refinedMask: WebGLUniformLocation | null;
    maskTexel: WebGLUniformLocation | null;
    bgUvTransform: WebGLUniformLocation | null;
    bgMode: WebGLUniformLocation | null;
  };

  private heldFlat = new Float32Array(24); // 6 boxes * 4 floats

  constructor(gl: WebGL2RenderingContext, outW: number, outH: number, maskW: number, maskH: number) {
    this.gl = gl;

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) throw new Error("Failed to allocate WebGL buffers.");
    this.vao = vao;
    this.quadVbo = vbo;

    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.maskProg = createProgram(gl, QUAD_VERTEX_SHADER, MASK_REFINE_FRAG_SHADER);
    this.blurProg = createProgram(gl, QUAD_VERTEX_SHADER, SEPARABLE_BLUR_FRAG_SHADER);
    this.compProg = createProgram(gl, QUAD_VERTEX_SHADER, COMPOSITE_FRAG_SHADER);

    this.uMaskLocs = {
      rawMask: gl.getUniformLocation(this.maskProg, "u_rawMask"),
      prevMask: gl.getUniformLocation(this.maskProg, "u_prevMask"),
      emaAlpha: gl.getUniformLocation(this.maskProg, "u_emaAlpha"),
      heldCount: gl.getUniformLocation(this.maskProg, "u_heldCount"),
      heldBoxes: gl.getUniformLocation(this.maskProg, "u_heldBoxes"),
      hasTorso: gl.getUniformLocation(this.maskProg, "u_hasTorso"),
      torsoBox: gl.getUniformLocation(this.maskProg, "u_torsoBox"),
    };
    this.uBlurLocs = {
      tex: gl.getUniformLocation(this.blurProg, "u_tex"),
      step: gl.getUniformLocation(this.blurProg, "u_step"),
    };
    this.uCompLocs = {
      videoTex: gl.getUniformLocation(this.compProg, "u_videoTex"),
      blurTex: gl.getUniformLocation(this.compProg, "u_blurTex"),
      bgTex: gl.getUniformLocation(this.compProg, "u_bgTex"),
      refinedMask: gl.getUniformLocation(this.compProg, "u_refinedMask"),
      maskTexel: gl.getUniformLocation(this.compProg, "u_maskTexel"),
      bgUvTransform: gl.getUniformLocation(this.compProg, "u_bgUvTransform"),
      bgMode: gl.getUniformLocation(this.compProg, "u_bgMode"),
    };

    this.videoTex = this.createClampTexture(gl.LINEAR);
    this.bgTex = this.createClampTexture(gl.LINEAR);
    this.rawMaskTex = this.createClampTexture(gl.LINEAR);

    const mTex0 = this.createClampTexture(gl.LINEAR);
    const mTex1 = this.createClampTexture(gl.LINEAR);
    const mFbo0 = gl.createFramebuffer()!;
    const mFbo1 = gl.createFramebuffer()!;
    this.maskTexPair = [mTex0, mTex1];
    this.maskFboPair = [mFbo0, mFbo1];

    this.blurTexA = this.createClampTexture(gl.LINEAR);
    this.blurFboA = gl.createFramebuffer()!;
    this.blurTexB = this.createClampTexture(gl.LINEAR);
    this.blurFboB = gl.createFramebuffer()!;

    this.resizeOutput(outW, outH);
    this.resizeMask(maskW, maskH);
  }

  private createClampTexture(filter: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new Error("Failed to allocate WebGL texture.");
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    return tex;
  }

  private allocateRgbaTexAndAttachFbo(
    tex: WebGLTexture,
    fbo: WebGLFramebuffer,
    w: number,
    h: number,
  ) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  }

  public resizeOutput(w: number, h: number) {
    if (this.disposed) return;
    if (w === this.outW && h === this.outH) return;
    this.outW = w;
    this.outH = h;

    const targetBlurW = Math.max(120, Math.floor(w / 4));
    const targetBlurH = Math.max(68, Math.floor(h / 4));
    if (targetBlurW !== this.blurW || targetBlurH !== this.blurH) {
      this.blurW = targetBlurW;
      this.blurH = targetBlurH;
      this.allocateRgbaTexAndAttachFbo(this.blurTexA, this.blurFboA, targetBlurW, targetBlurH);
      this.allocateRgbaTexAndAttachFbo(this.blurTexB, this.blurFboB, targetBlurW, targetBlurH);
      this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    }
  }

  public resizeMask(w: number, h: number) {
    if (this.disposed) return;
    if (w === this.maskW && h === this.maskH) return;
    const gl = this.gl;
    this.maskW = w;
    this.maskH = h;
    this.hasPrevMask = false;

    gl.bindTexture(gl.TEXTURE_2D, this.rawMaskTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, null);

    this.allocateRgbaTexAndAttachFbo(this.maskTexPair[0], this.maskFboPair[0], w, h);
    this.allocateRgbaTexAndAttachFbo(this.maskTexPair[1], this.maskFboPair[1], w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  public resetTemporalMask() {
    this.hasPrevMask = false;
  }

  public setBackgroundImage(img: HTMLImageElement | null) {
    if (this.disposed) return;
    if (!img) {
      this.hasBgTex = false;
      return;
    }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    this.bgImgW = img.naturalWidth || img.width || 1;
    this.bgImgH = img.naturalHeight || img.height || 1;
    this.hasBgTex = true;
  }

  public renderRawFrame(video: HTMLVideoElement) {
    if (this.disposed || this.gl.isContextLost()) return;
    const gl = this.gl;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.outW, this.outH);
    gl.useProgram(this.compProg);
    gl.uniform1i(this.uCompLocs.videoTex, 0);
    gl.uniform1i(this.uCompLocs.bgMode, 3);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  public renderComposite(params: {
    video: HTMLVideoElement;
    quantizedMask: Uint8Array;
    maskW: number;
    maskH: number;
    mode: VirtualBackgroundMode;
    blurPx: number;
    emaAlpha: number;
    heldItems: NormalizedBox[];
    torsoBox: [number, number, number, number] | null;
  }) {
    if (this.disposed || this.gl.isContextLost()) return;
    const gl = this.gl;
    const { video, quantizedMask, maskW, maskH, mode, blurPx, emaAlpha, heldItems, torsoBox } = params;

    if (maskW !== this.maskW || maskH !== this.maskH) {
      this.resizeMask(maskW, maskH);
    }

    gl.bindVertexArray(this.vao);

    // Upload video texture once per frame
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);

    // Upload single-channel quantized mask (256x144 = ~36 KB)
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.rawMaskTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, maskW, maskH, gl.RED, gl.UNSIGNED_BYTE, quantizedMask);

    // Pass 1: Temporal EMA + Held Items + Shoulder Stabilizer -> maskFboPair[writeIdx]
    const writeIdx = this.maskWriteIdx;
    const prevIdx = 1 - writeIdx;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.maskFboPair[writeIdx]);
    gl.viewport(0, 0, this.maskW, this.maskH);
    gl.useProgram(this.maskProg);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTexPair[prevIdx]);

    gl.uniform1i(this.uMaskLocs.rawMask, 1);
    gl.uniform1i(this.uMaskLocs.prevMask, 2);
    gl.uniform1f(this.uMaskLocs.emaAlpha, this.hasPrevMask ? emaAlpha : 1.0);

    const heldCount = Math.min(6, heldItems.length);
    for (let i = 0; i < heldCount; i++) {
      const b = heldItems[i];
      const off = i * 4;
      this.heldFlat[off] = b.x1;
      this.heldFlat[off + 1] = b.y1;
      this.heldFlat[off + 2] = b.x2;
      this.heldFlat[off + 3] = b.y2;
    }
    gl.uniform1i(this.uMaskLocs.heldCount, heldCount);
    gl.uniform4fv(this.uMaskLocs.heldBoxes, this.heldFlat);

    if (torsoBox) {
      gl.uniform1f(this.uMaskLocs.hasTorso, 1.0);
      gl.uniform4f(this.uMaskLocs.torsoBox, torsoBox[0], torsoBox[1], torsoBox[2], torsoBox[3]);
    } else {
      gl.uniform1f(this.uMaskLocs.hasTorso, 0.0);
    }

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.hasPrevMask = true;
    this.maskWriteIdx = prevIdx;

    // Pass 2: Quarter-res Separable Blur (only needed for BLUR mode)
    let compMode = 2; // GRADIENT fallback
    if (mode === "BLUR") {
      compMode = 0;
      const radiusFactor = Math.max(0.6, blurPx / 12);
      gl.useProgram(this.blurProg);
      gl.viewport(0, 0, this.blurW, this.blurH);

      // Horizontal blur: videoTex -> blurFboA
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFboA);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
      gl.uniform1i(this.uBlurLocs.tex, 0);
      gl.uniform2f(this.uBlurLocs.step, radiusFactor / this.blurW, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Vertical blur: blurTexA -> blurFboB
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFboB);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.blurTexA);
      gl.uniform1i(this.uBlurLocs.tex, 3);
      gl.uniform2f(this.uBlurLocs.step, 0, radiusFactor / this.blurH);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    } else if ((mode === "IMAGE" || mode === "HOST_BANNER") && this.hasBgTex) {
      compMode = 1;
    }

    // Pass 3: Final Full-Res Composite -> Output Canvas Backbuffer
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.outW, this.outH);
    gl.useProgram(this.compProg);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    gl.uniform1i(this.uCompLocs.videoTex, 0);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTexPair[writeIdx]);
    gl.uniform1i(this.uCompLocs.refinedMask, 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.blurTexB);
    gl.uniform1i(this.uCompLocs.blurTex, 3);

    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    gl.uniform1i(this.uCompLocs.bgTex, 4);

    gl.uniform2f(this.uCompLocs.maskTexel, 1.35 / this.maskW, 1.35 / this.maskH);
    gl.uniform1i(this.uCompLocs.bgMode, compMode);

    if (compMode === 1) {
      const targetRatio = this.outW / Math.max(1, this.outH);
      const imgRatio = this.bgImgW / Math.max(1, this.bgImgH);
      let sx = 1;
      let sy = 1;
      let ox = 0;
      let oy = 0;
      if (imgRatio > targetRatio) {
        sx = targetRatio / imgRatio;
        ox = (1 - sx) * 0.5;
      } else {
        sy = imgRatio / targetRatio;
        oy = (1 - sy) * 0.5;
      }
      gl.uniform4f(this.uCompLocs.bgUvTransform, sx, sy, ox, oy);
    }

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    if (!gl.isContextLost()) {
      gl.deleteTexture(this.videoTex);
      gl.deleteTexture(this.bgTex);
      gl.deleteTexture(this.rawMaskTex);
      gl.deleteTexture(this.maskTexPair[0]);
      gl.deleteTexture(this.maskTexPair[1]);
      gl.deleteTexture(this.blurTexA);
      gl.deleteTexture(this.blurTexB);
      gl.deleteFramebuffer(this.maskFboPair[0]);
      gl.deleteFramebuffer(this.maskFboPair[1]);
      gl.deleteFramebuffer(this.blurFboA);
      gl.deleteFramebuffer(this.blurFboB);
      gl.deleteBuffer(this.quadVbo);
      gl.deleteVertexArray(this.vao);
      gl.deleteProgram(this.maskProg);
      gl.deleteProgram(this.blurProg);
      gl.deleteProgram(this.compProg);
    }
  }
}

/**
 * High-Frame-Rate Unified MediaPipe (Primary Segmentation + Object Detection) &
 * MMPose RTMPose-S ONNX (Secondary Async Pose/Posture Estimation) Processor.
 *
 * Performance Architecture:
 * 1. Primary MediaPipe `selfie_segmenter_landscape` runs every frame (~24-30 FPS), quantized to Uint8Array.
 * 2. WebGL2 Fragment Shader Compositor runs GPU EMA mask smoothing, held-item boost, MMPose torso
 *    stabilization, quarter-resolution separable 2-pass blur, and static-cached background blend (<2ms).
 *    (Falls back seamlessly to downscaled Canvas2D-Fast if WebGL2 is unavailable.)
 * 3. `requestVideoFrameCallback` + background 33ms watchdog keeps steady 30 FPS output stream.
 * 4. MMPose `rtmpose-s` ONNX runs asynchronously (`isPoseRunning` lock) on adaptive stride (8-20 frames)
 *    so ONNX inference never stalls frame rendering.
 * 5. Frame-budget monitor adapts 720p <-> 540p automatically in AUTO mode when frame time > 24ms.
 */
export class VirtualBackgroundProcessor {
  private sourceVideo: HTMLVideoElement;
  private outputCanvas: HTMLCanvasElement;
  private glCompositor: WebGL2Compositor | null = null;
  private compositorBackend: CompositorBackend = "STANDBY";

  // Canvas2D-Fast fallback buffers (lazily allocated only if WebGL2 is unavailable)
  private outputCtx: CanvasRenderingContext2D | null = null;
  private maskCanvas: HTMLCanvasElement | null = null;
  private maskCtx: CanvasRenderingContext2D | null = null;
  private maskImageData: ImageData | null = null;
  private fgCanvas: HTMLCanvasElement | null = null;
  private fgCtx: CanvasRenderingContext2D | null = null;
  private blurScratchCanvas: HTMLCanvasElement | null = null;
  private blurScratchCtx: CanvasRenderingContext2D | null = null;
  private bgCacheCanvas: HTMLCanvasElement | null = null;
  private bgCacheCtx: CanvasRenderingContext2D | null = null;
  private bgCacheDirty = true;

  // Compact quantized mask buffer (for WebGL2 R8 upload) + EMA fallback buffer (for Canvas2D)
  private maskW = 256;
  private maskH = 144;
  private quantizedMaskBuffer = new Uint8Array(256 * 144);
  private prevMaskBuffer: Float32Array | null = null;

  // MMPose RTMPose 192x256 top-down affine crop canvas + reusable tensor buffer
  private poseInferCanvas: HTMLCanvasElement;
  private poseInferCtx: CanvasRenderingContext2D;
  private poseTensorBuffer: Float32Array;
  private isPoseRunning = false;

  private bgImage: HTMLImageElement | null = null;
  private loadedBgUrl: string | null = null;

  private config: VirtualBackgroundConfig = {
    mode: "NONE",
    imageUrl: null,
    blurPx: 12,
    preserveHeldItems: true,
    enablePostureDetection: true,
    qualityPreset: "AUTO",
    targetFps: 30,
  };

  private bundle: SharedUnifiedEngineBundle | null = null;
  private engine: VisionEngineName = "IDLE";
  private isDisposed = false;
  private isPaused = false;
  private isProcessingFrame = false;

  // Dual pacing: requestVideoFrameCallback for exact camera frame sync + watchdog timer for backgrounded tabs
  private rvfcId: number | null = null;
  private watchdogTimerId: number | null = null;
  private isLoopActive = false;
  private lastProcessStartedAt = 0;

  // Adaptive frame counters, FPS telemetry & frame budget hysteresis
  private frameCounter = 0;
  private lastDetectedCount = 0;
  private lastStatusEmitAt = 0;
  private emaFrameTimeMs = 10;
  private renderedTimestamps: number[] = [];
  private measuredFps = 0;
  private autoMaxW = 1280;
  private overBudgetFrames = 0;
  private underBudgetFrames = 0;
  private lastResolutionChangeAt = 0;

  private cachedSpeakerBox: NormalizedBox | null = null;
  private cachedHeldItems: NormalizedBox[] = [];
  private smoothedKeypoints: PoseKeypoint2D[] = [];
  private currentPosture: PostureMetrics = DEFAULT_POSTURE_METRICS;

  private outputStream: MediaStream | null = null;
  private outputTrack: MediaStreamTrack | null = null;
  private onStatusChange?: (status: VirtualBackgroundStatus) => void;

  private outW = 960;
  private outH = 540;
  private readonly maskEmaAlpha = 0.52;

  constructor(onStatusChange?: (status: VirtualBackgroundStatus) => void) {
    this.onStatusChange = onStatusChange;

    this.sourceVideo = document.createElement("video");
    this.sourceVideo.autoplay = true;
    this.sourceVideo.playsInline = true;
    this.sourceVideo.muted = true;

    this.outputCanvas = document.createElement("canvas");
    this.outputCanvas.width = this.outW;
    this.outputCanvas.height = this.outH;

    this.initCompositor();

    this.poseInferCanvas = document.createElement("canvas");
    this.poseInferCanvas.width = RTMPOSE_INPUT_W;
    this.poseInferCanvas.height = RTMPOSE_INPUT_H;
    this.poseInferCtx = this.poseInferCanvas.getContext("2d", {
      willReadFrequently: true,
    })!;
    this.poseTensorBuffer = new Float32Array(3 * RTMPOSE_INPUT_H * RTMPOSE_INPUT_W);
  }

  private initCompositor() {
    try {
      const gl = this.outputCanvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: true,
        desynchronized: true,
        powerPreference: "high-performance",
      });
      if (gl) {
        this.glCompositor = new WebGL2Compositor(gl, this.outW, this.outH, this.maskW, this.maskH);
        this.compositorBackend = "WebGL2";

        this.outputCanvas.addEventListener(
          "webglcontextlost",
          (e) => {
            e.preventDefault();
            this.glCompositor?.resetTemporalMask();
          },
          false,
        );
        this.outputCanvas.addEventListener(
          "webglcontextrestored",
          () => {
            if (this.isDisposed) return;
            try {
              const restoredGl = this.outputCanvas.getContext("webgl2", {
                alpha: false,
                antialias: false,
                depth: false,
                stencil: false,
                preserveDrawingBuffer: true,
                desynchronized: true,
                powerPreference: "high-performance",
              });
              if (restoredGl) {
                this.glCompositor = new WebGL2Compositor(
                  restoredGl,
                  this.outW,
                  this.outH,
                  this.maskW,
                  this.maskH,
                );
                if (this.bgImage) {
                  this.glCompositor.setBackgroundImage(this.bgImage);
                }
                this.compositorBackend = "WebGL2";
              }
            } catch {
              this.glCompositor = null;
            }
          },
          false,
        );
        return;
      }
    } catch {
      this.glCompositor = null;
    }

    // Fallback: Canvas2D-Fast
    this.enableCanvas2DFallback();
  }

  private enableCanvas2DFallback() {
    this.glCompositor?.dispose();
    this.glCompositor = null;
    this.outputCtx = this.outputCanvas.getContext("2d", {
      alpha: false,
      desynchronized: true,
    });
    if (!this.outputCtx) {
      // If canvas previously held a WebGL context, replace element cleanly
      const fresh = document.createElement("canvas");
      fresh.width = this.outW;
      fresh.height = this.outH;
      this.outputCanvas = fresh;
      this.outputCtx = fresh.getContext("2d", { alpha: false, desynchronized: true });
      this.outputStream = null;
      this.outputTrack = null;
    }

    this.maskCanvas = document.createElement("canvas");
    this.maskCanvas.width = this.maskW;
    this.maskCanvas.height = this.maskH;
    this.maskCtx = this.maskCanvas.getContext("2d", { willReadFrequently: true });

    this.fgCanvas = document.createElement("canvas");
    this.fgCanvas.width = this.outW;
    this.fgCanvas.height = this.outH;
    this.fgCtx = this.fgCanvas.getContext("2d");

    this.blurScratchCanvas = document.createElement("canvas");
    this.blurScratchCanvas.width = Math.max(120, Math.floor(this.outW / 8));
    this.blurScratchCanvas.height = Math.max(68, Math.floor(this.outH / 8));
    this.blurScratchCtx = this.blurScratchCanvas.getContext("2d");

    this.bgCacheCanvas = document.createElement("canvas");
    this.bgCacheCanvas.width = this.outW;
    this.bgCacheCanvas.height = this.outH;
    this.bgCacheCtx = this.bgCacheCanvas.getContext("2d", { alpha: false });
    this.bgCacheDirty = true;

    this.compositorBackend = "Canvas2D-Fast";
  }

  private getEffectiveMaxWidth(): number {
    const preset = this.config.qualityPreset || "AUTO";
    if (preset === "PERFORMANCE_540P") return 960;
    if (preset === "HD_720P") return 1280;
    return this.autoMaxW;
  }

  private getAdaptivePoseStride(): number {
    if (this.emaFrameTimeMs > 22) return 20;
    if (this.emaFrameTimeMs > 16) return 12;
    return 8;
  }

  private getAdaptiveDetectorStride(): number {
    return this.emaFrameTimeMs > 18 ? 24 : 14;
  }

  private getResolutionLabel(): string {
    return this.outH >= 700 ? "720p" : this.outH >= 500 ? "540p" : `${this.outH}p`;
  }

  private buildStatusPayload(partial?: Partial<VirtualBackgroundStatus>): VirtualBackgroundStatus {
    return {
      ready: true,
      loading: false,
      engine: this.engine,
      compositor: this.shouldRunEngine() ? this.compositorBackend : "STANDBY",
      fps: this.measuredFps,
      frameTimeMs: Math.round(this.emaFrameTimeMs * 10) / 10,
      resolutionLabel: this.getResolutionLabel(),
      mmposeStride: this.getAdaptivePoseStride(),
      detectedCount: this.lastDetectedCount,
      posture: this.currentPosture,
      error: null,
      ...partial,
    };
  }

  private emitStatus(status: VirtualBackgroundStatus) {
    if (!this.isDisposed) {
      this.onStatusChange?.(status);
    }
  }

  private shouldRunEngine(): boolean {
    return (
      this.config.mode !== "NONE" || this.config.enablePostureDetection === true
    );
  }

  public async setSourceStream(rawStream: MediaStream | null): Promise<void> {
    if (this.isDisposed) return;
    if (!rawStream || rawStream.getVideoTracks().length === 0) {
      this.sourceVideo.srcObject = null;
      return;
    }

    const videoOnly = new MediaStream([rawStream.getVideoTracks()[0]]);
    this.sourceVideo.srcObject = videoOnly;

    try {
      await this.sourceVideo.play();
    } catch {
      // Autoplay resumes once camera metadata resolves
    }

    this.syncDimensionsFromVideo();
  }

  private syncDimensionsFromVideo() {
    const vw = this.sourceVideo.videoWidth;
    const vh = this.sourceVideo.videoHeight;
    if (!vw || !vh) return;

    const maxW = this.getEffectiveMaxWidth();
    const scale = vw > maxW ? maxW / vw : 1;
    const targetW = Math.max(320, Math.round((vw * scale) / 2) * 2);
    const targetH = Math.max(180, Math.round((vh * scale) / 2) * 2);

    if (targetW !== this.outW || targetH !== this.outH) {
      this.outW = targetW;
      this.outH = targetH;
      this.outputCanvas.width = targetW;
      this.outputCanvas.height = targetH;
      this.glCompositor?.resizeOutput(targetW, targetH);

      if (this.fgCanvas) {
        this.fgCanvas.width = targetW;
        this.fgCanvas.height = targetH;
      }
      if (this.blurScratchCanvas) {
        this.blurScratchCanvas.width = Math.max(120, Math.floor(targetW / 8));
        this.blurScratchCanvas.height = Math.max(68, Math.floor(targetH / 8));
      }
      if (this.bgCacheCanvas) {
        this.bgCacheCanvas.width = targetW;
        this.bgCacheCanvas.height = targetH;
        this.bgCacheDirty = true;
      }
    }
  }

  public async updateConfig(
    nextConfig: VirtualBackgroundConfig,
  ): Promise<MediaStreamTrack | null> {
    if (this.isDisposed) return null;
    const prevPreset = this.config.qualityPreset;
    this.config = {
      mode: nextConfig.mode,
      imageUrl: nextConfig.imageUrl,
      blurPx: nextConfig.blurPx ?? 12,
      preserveHeldItems: nextConfig.preserveHeldItems !== false,
      enablePostureDetection: nextConfig.enablePostureDetection !== false,
      qualityPreset: nextConfig.qualityPreset || "AUTO",
      targetFps: nextConfig.targetFps ?? 30,
    };

    if (prevPreset !== this.config.qualityPreset && this.config.qualityPreset === "AUTO") {
      this.autoMaxW = 1280;
      this.overBudgetFrames = 0;
      this.underBudgetFrames = 0;
    }
    this.syncDimensionsFromVideo();

    if (!this.shouldRunEngine()) {
      this.stopLoop();
      this.prevMaskBuffer = null;
      this.glCompositor?.resetTemporalMask();
      this.cachedHeldItems = [];
      this.cachedSpeakerBox = null;
      this.smoothedKeypoints = [];
      this.currentPosture = DEFAULT_POSTURE_METRICS;
      this.measuredFps = 0;
      this.renderedTimestamps = [];
      this.emitStatus(
        this.buildStatusPayload({
          ready: true,
          loading: false,
          engine: "IDLE",
          compositor: "STANDBY",
          fps: 0,
          detectedCount: 0,
          posture: DEFAULT_POSTURE_METRICS,
        }),
      );
      return null;
    }

    if (
      (this.config.mode === "IMAGE" || this.config.mode === "HOST_BANNER") &&
      this.config.imageUrl
    ) {
      if (this.loadedBgUrl !== this.config.imageUrl || !this.bgImage) {
        try {
          const img = await loadCrossOriginImage(this.config.imageUrl);
          if (this.isDisposed) return null;
          this.bgImage = img;
          this.loadedBgUrl = this.config.imageUrl;
          this.glCompositor?.setBackgroundImage(img);
          this.bgCacheDirty = true;
        } catch (err: any) {
          this.emitStatus(
            this.buildStatusPayload({
              ready: false,
              loading: false,
              error: err?.message || "Could not load background image.",
            }),
          );
        }
      }
    } else {
      this.bgImage = null;
      this.loadedBgUrl = null;
      this.glCompositor?.setBackgroundImage(null);
      this.bgCacheDirty = true;
    }

    // Lazy-initialize unified MediaPipe + MMPose engine bundle
    if (!this.bundle) {
      this.emitStatus(
        this.buildStatusPayload({
          ready: false,
          loading: true,
          engine: "IDLE",
          detectedCount: 0,
        }),
      );
      try {
        const loaded = await getSharedUnifiedEngine();
        if (this.isDisposed) return null;
        this.bundle = loaded;
        this.engine = loaded.engine;
        this.emitStatus(this.buildStatusPayload({ ready: true, loading: false }));
      } catch (err: any) {
        this.emitStatus(
          this.buildStatusPayload({
            ready: false,
            loading: false,
            engine: "IDLE",
            posture: {
              ...DEFAULT_POSTURE_METRICS,
              status: "UNAVAILABLE",
              label: "Vision Unavailable",
              hint: "Could not initialize MediaPipe + MMPose vision assets.",
            },
            error: err?.message || "Failed to initialize MediaPipe + MMPose engine.",
          }),
        );
        return null;
      }
    } else {
      this.emitStatus(this.buildStatusPayload({ ready: true, loading: false }));
    }

    this.startLoop();

    // When only Posture Detection is active without background replacement,
    // keep raw WebRTC camera track untouched (zero re-encoding overhead)
    if (this.config.mode === "NONE") {
      return null;
    }

    this.ensureOutputStream();
    return this.outputTrack;
  }

  private ensureOutputStream() {
    if (!this.outputStream || !this.outputTrack || this.outputTrack.readyState === "ended") {
      const targetFps = this.config.targetFps ?? 30;
      const captureFn =
        (this.outputCanvas as any).captureStream ||
        (this.outputCanvas as any).mozCaptureStream;
      if (typeof captureFn === "function") {
        this.outputStream = captureFn.call(this.outputCanvas, targetFps);
        this.outputTrack = this.outputStream?.getVideoTracks()[0] || null;
      }
    }
  }

  public getOutputTrack(): MediaStreamTrack | null {
    if (this.config.mode === "NONE") return null;
    this.ensureOutputStream();
    return this.outputTrack;
  }

  public setPaused(paused: boolean) {
    this.isPaused = paused;
    if (paused) {
      this.prevMaskBuffer = null;
      this.glCompositor?.resetTemporalMask();
      this.smoothedKeypoints = [];
      this.renderedTimestamps = [];
      this.measuredFps = 0;
    }
  }

  private scheduleNextFrameCallback() {
    if (!this.isLoopActive || this.isDisposed) return;
    const videoAny = this.sourceVideo as any;
    if (typeof videoAny.requestVideoFrameCallback === "function") {
      this.rvfcId = videoAny.requestVideoFrameCallback(() => {
        this.rvfcId = null;
        if (!this.isLoopActive || this.isDisposed) return;
        this.processFrame();
        this.scheduleNextFrameCallback();
      });
    }
  }

  private startLoop() {
    if (this.isLoopActive) return;
    this.isLoopActive = true;
    this.scheduleNextFrameCallback();

    // Watchdog timer guarantees 30 FPS even without requestVideoFrameCallback or in background tabs
    this.watchdogTimerId = window.setInterval(() => {
      if (!this.isLoopActive || this.isDisposed) return;
      const now = performance.now();
      const targetInterval = Math.max(28, Math.round(1000 / (this.config.targetFps || 30)));
      if (now - this.lastProcessStartedAt >= targetInterval - 2) {
        this.processFrame();
      }
    }, 33);
  }

  private stopLoop() {
    this.isLoopActive = false;
    if (this.rvfcId !== null) {
      const videoAny = this.sourceVideo as any;
      if (typeof videoAny.cancelVideoFrameCallback === "function") {
        try {
          videoAny.cancelVideoFrameCallback(this.rvfcId);
        } catch {}
      }
      this.rvfcId = null;
    }
    if (this.watchdogTimerId !== null) {
      window.clearInterval(this.watchdogTimerId);
      this.watchdogTimerId = null;
    }
  }

  /**
   * Stage 1b: Parse MediaPipe ObjectDetector detections into normalized speaker ROI + held-item boxes
   */
  private updateDetectionsFromMediaPipe(ts: number) {
    const detector = this.bundle?.detector;
    if (!detector) return;

    const vw = this.sourceVideo.videoWidth || this.outW;
    const vh = this.sourceVideo.videoHeight || this.outH;
    if (!vw || !vh) return;

    const res = detector.detectForVideo(this.sourceVideo, ts);
    const detections: Detection[] = res?.detections || [];

    let bestPerson: NormalizedBox | null = null;
    const heldItems: NormalizedBox[] = [];

    for (let i = 0; i < detections.length; i++) {
      const det = detections[i];
      const cat = det.categories?.[0];
      const bbox = det.boundingBox;
      if (!cat || !bbox) continue;

      const label = (cat.categoryName || "").toLowerCase();
      const box: NormalizedBox = {
        x1: clamp01(bbox.originX / vw),
        y1: clamp01(bbox.originY / vh),
        x2: clamp01((bbox.originX + bbox.width) / vw),
        y2: clamp01((bbox.originY + bbox.height) / vh),
        label,
        score: cat.score || 0,
      };

      if (box.x2 - box.x1 < 0.02 || box.y2 - box.y1 < 0.02) continue;

      if (label === "person") {
        const area = (box.x2 - box.x1) * (box.y2 - box.y1);
        const bestArea = bestPerson
          ? (bestPerson.x2 - bestPerson.x1) * (bestPerson.y2 - bestPerson.y1)
          : 0;
        if (!bestPerson || area * box.score > bestArea * bestPerson.score) {
          bestPerson = box;
        }
      } else if (HELD_ITEM_LABELS.has(label)) {
        heldItems.push(box);
      }
    }

    if (bestPerson) {
      if (this.cachedSpeakerBox) {
        const a = 0.45;
        this.cachedSpeakerBox = {
          x1: a * bestPerson.x1 + (1 - a) * this.cachedSpeakerBox.x1,
          y1: a * bestPerson.y1 + (1 - a) * this.cachedSpeakerBox.y1,
          x2: a * bestPerson.x2 + (1 - a) * this.cachedSpeakerBox.x2,
          y2: a * bestPerson.y2 + (1 - a) * this.cachedSpeakerBox.y2,
          label: "person",
          score: bestPerson.score,
        };
      } else {
        this.cachedSpeakerBox = bestPerson;
      }
    }

    this.cachedHeldItems = heldItems;
  }

  /**
   * Compute 3:4 aspect-locked TopDown Affine crop box in source video pixels
   */
  private computePoseRoiPixels(vw: number, vh: number): {
    sx: number;
    sy: number;
    sw: number;
    sh: number;
  } {
    const box = this.cachedSpeakerBox || {
      x1: 0.18,
      y1: 0.04,
      x2: 0.82,
      y2: 0.98,
      label: "person",
      score: 1,
    };

    const bx = box.x1 * vw;
    const by = box.y1 * vh;
    const bw = Math.max(64, (box.x2 - box.x1) * vw);
    const bh = Math.max(64, (box.y2 - box.y1) * vh);
    const cx = bx + bw * 0.5;
    const cy = by + bh * 0.5;

    const targetRatio = RTMPOSE_INPUT_W / RTMPOSE_INPUT_H;
    let sw = bw * 1.25;
    let sh = bh * 1.25;
    if (sw / sh > targetRatio) {
      sh = sw / targetRatio;
    } else {
      sw = sh * targetRatio;
    }

    const sx = cx - sw * 0.5;
    const sy = cy - sh * 0.5;
    return { sx, sy, sw, sh };
  }

  /**
   * Stage 2 (Non-Blocking Async): Secondary MMPose RTMPose-S ONNX inference + SimCC decoding.
   * Captures the 192x256 ROI tensor synchronously (<0.25ms), then awaits ORT inference without
   * blocking the 30 FPS segmentation & WebGL2 render pipeline.
   */
  private triggerMmposeInferenceAsync(): void {
    const session = this.bundle?.poseSession;
    const inputName = this.bundle?.poseInputName;
    if (!session || !inputName || this.isPoseRunning || this.isDisposed) return;

    const vw = this.sourceVideo.videoWidth || this.outW;
    const vh = this.sourceVideo.videoHeight || this.outH;
    if (!vw || !vh) return;

    this.isPoseRunning = true;

    const { sx, sy, sw, sh } = this.computePoseRoiPixels(vw, vh);

    this.poseInferCtx.fillStyle = "rgb(114, 114, 114)";
    this.poseInferCtx.fillRect(0, 0, RTMPOSE_INPUT_W, RTMPOSE_INPUT_H);
    this.poseInferCtx.drawImage(
      this.sourceVideo,
      sx,
      sy,
      sw,
      sh,
      0,
      0,
      RTMPOSE_INPUT_W,
      RTMPOSE_INPUT_H,
    );

    const imgData = this.poseInferCtx.getImageData(
      0,
      0,
      RTMPOSE_INPUT_W,
      RTMPOSE_INPUT_H,
    ).data;
    const planeSize = RTMPOSE_INPUT_W * RTMPOSE_INPUT_H;
    const buf = this.poseTensorBuffer;
    const m0 = IMAGENET_MEAN[0];
    const m1 = IMAGENET_MEAN[1];
    const m2 = IMAGENET_MEAN[2];
    const s0 = 1 / IMAGENET_STD[0];
    const s1 = 1 / IMAGENET_STD[1];
    const s2 = 1 / IMAGENET_STD[2];

    for (let i = 0; i < planeSize; i++) {
      const p = i * 4;
      buf[i] = (imgData[p] - m0) * s0;
      buf[planeSize + i] = (imgData[p + 1] - m1) * s1;
      buf[planeSize * 2 + i] = (imgData[p + 2] - m2) * s2;
    }

    const ort = loadedOrtModule;
    if (!ort) return;

    const inputTensor = new ort.Tensor("float32", new Float32Array(buf), [
      1,
      3,
      RTMPOSE_INPUT_H,
      RTMPOSE_INPUT_W,
    ]);

    void session
      .run({ [inputName]: inputTensor })
      .then((outputs) => {
        inputTensor.dispose?.();
        if (this.isDisposed) {
          Object.values(outputs).forEach((t) => t.dispose?.());
          return;
        }

        const outputTensors = Object.values(outputs);
        if (outputTensors.length < 2) {
          outputTensors.forEach((t) => t.dispose?.());
          return;
        }

        const expectedBinsX = RTMPOSE_INPUT_W * RTMPOSE_SIMCC_SPLIT_RATIO;
        const expectedBinsY = RTMPOSE_INPUT_H * RTMPOSE_SIMCC_SPLIT_RATIO;

        let simccXTensor = outputTensors[0];
        let simccYTensor = outputTensors[1];
        if (
          simccXTensor.dims[simccXTensor.dims.length - 1] === expectedBinsY &&
          simccYTensor.dims[simccYTensor.dims.length - 1] === expectedBinsX
        ) {
          simccXTensor = outputTensors[1];
          simccYTensor = outputTensors[0];
        }

        const xData = simccXTensor.data as Float32Array;
        const yData = simccYTensor.data as Float32Array;
        const binsX = Number(simccXTensor.dims[simccXTensor.dims.length - 1]) || expectedBinsX;
        const binsY = Number(simccYTensor.dims[simccYTensor.dims.length - 1]) || expectedBinsY;
        const numKpts = Math.min(
          RTMPOSE_NUM_KEYPOINTS,
          Number(simccXTensor.dims[1]) || RTMPOSE_NUM_KEYPOINTS,
        );

        const decoded: PoseKeypoint2D[] = [];
        for (let k = 0; k < numKpts; k++) {
          const xOffset = k * binsX;
          let bestXIdx = 0;
          let bestXVal = -Infinity;
          for (let b = 0; b < binsX; b++) {
            const val = xData[xOffset + b];
            if (val > bestXVal) {
              bestXVal = val;
              bestXIdx = b;
            }
          }

          const yOffset = k * binsY;
          let bestYIdx = 0;
          let bestYVal = -Infinity;
          for (let b = 0; b < binsY; b++) {
            const val = yData[yOffset + b];
            if (val > bestYVal) {
              bestYVal = val;
              bestYIdx = b;
            }
          }

          const cropNormX = bestXIdx / (RTMPOSE_SIMCC_SPLIT_RATIO * RTMPOSE_INPUT_W);
          const cropNormY = bestYIdx / (RTMPOSE_SIMCC_SPLIT_RATIO * RTMPOSE_INPUT_H);
          const frameNormX = clamp01((sx + cropNormX * sw) / vw);
          const frameNormY = clamp01((sy + cropNormY * sh) / vh);
          const score = Math.min(fastSigmoid(bestXVal), fastSigmoid(bestYVal));

          decoded.push({ x: frameNormX, y: frameNormY, score });
        }

        simccXTensor.dispose?.();
        simccYTensor.dispose?.();

        if (this.smoothedKeypoints.length !== decoded.length) {
          this.smoothedKeypoints = decoded;
        } else {
          const kpAlpha = 0.55;
          for (let i = 0; i < decoded.length; i++) {
            const cur = decoded[i];
            const prev = this.smoothedKeypoints[i];
            if (cur.score > 0.25) {
              this.smoothedKeypoints[i] = {
                x: kpAlpha * cur.x + (1 - kpAlpha) * prev.x,
                y: kpAlpha * cur.y + (1 - kpAlpha) * prev.y,
                score: kpAlpha * cur.score + (1 - kpAlpha) * prev.score,
              };
            } else {
              this.smoothedKeypoints[i] = {
                ...prev,
                score: prev.score * 0.85,
              };
            }
          }
        }

        this.currentPosture = this.evaluatePosture(this.smoothedKeypoints);
      })
      .catch(() => {
        inputTensor.dispose?.();
      })
      .finally(() => {
        this.isPoseRunning = false;
      });
  }

  /**
   * Compute meeting ergonomics from MMPose COCO-17 upper-body keypoints
   */
  private evaluatePosture(kpts: PoseKeypoint2D[]): PostureMetrics {
    if (kpts.length < 7) {
      return {
        ...DEFAULT_POSTURE_METRICS,
        status: "IDLE",
        label: "Scanning Posture",
        hint: "Step into camera view for posture check",
        keypoints: kpts,
      };
    }

    const nose = kpts[0];
    const lShoulder = kpts[5];
    const rShoulder = kpts[6];

    if (lShoulder.score < 0.35 || rShoulder.score < 0.35) {
      return {
        status: "OFF_CENTER",
        label: "Shoulders Out of Frame",
        hint: "Center your shoulders in view for ergonomic tracking",
        shoulderTiltDeg: 0,
        forwardLeanRatio: 0,
        centeredness: 0.4,
        keypoints: kpts,
      };
    }

    const shoulderDx = Math.abs(rShoulder.x - lShoulder.x);
    const shoulderDy = rShoulder.y - lShoulder.y;
    const rawTiltRad = Math.atan2(shoulderDy, Math.max(0.05, rShoulder.x - lShoulder.x));
    let shoulderTiltDeg = (rawTiltRad * 180) / Math.PI;
    if (shoulderTiltDeg > 90) shoulderTiltDeg -= 180;
    if (shoulderTiltDeg < -90) shoulderTiltDeg += 180;
    const absTiltDeg = Math.abs(shoulderTiltDeg);

    const shoulderMidX = (lShoulder.x + rShoulder.x) * 0.5;
    const shoulderMidY = (lShoulder.y + rShoulder.y) * 0.5;
    const centeredness = clamp01(1 - Math.abs(shoulderMidX - 0.5) * 2.4);

    const neckHeight = Math.max(0, shoulderMidY - nose.y);
    const forwardLeanRatio =
      nose.score >= 0.35 && shoulderDx > 0.06
        ? Number((neckHeight / shoulderDx).toFixed(2))
        : 0.38;

    let status: PostureStatusCode = "BALANCED";
    let label = "Posture Balanced";
    let hint = "Shoulders level and seated alignment is steady";

    if (Math.abs(shoulderMidX - 0.5) > 0.22) {
      status = "OFF_CENTER";
      label = "Off-Center Framing";
      hint = "Shift slightly toward the center of the camera";
    } else if (absTiltDeg >= 8.5) {
      status = "TILTED";
      label = "Shoulder Tilt";
      hint = `Shoulders tilted ~${Math.round(absTiltDeg)}° — level your posture`;
    } else if (nose.score >= 0.35 && forwardLeanRatio < 0.24) {
      status = "SLOUCHING";
      label = "Forward Lean / Slouch";
      hint = "Sit upright and raise chin slightly away from screen";
    }

    return {
      status,
      label,
      hint,
      shoulderTiltDeg: Math.round(absTiltDeg * 10) / 10,
      forwardLeanRatio,
      centeredness: Math.round(centeredness * 100) / 100,
      keypoints: kpts,
    };
  }

  private selectFusedHeldItems(): NormalizedBox[] {
    if (this.config.preserveHeldItems === false || this.cachedHeldItems.length === 0) {
      return [];
    }

    const handAnchors: PoseKeypoint2D[] = [];
    for (const idx of [9, 10, 7, 8]) {
      const kp = this.smoothedKeypoints[idx];
      if (kp && kp.score >= 0.3) {
        handAnchors.push(kp);
      }
    }

    const wristReachRadiusSq = 0.19 * 0.19;
    const speakerBox = this.cachedSpeakerBox;

    return this.cachedHeldItems.filter((item) => {
      if (handAnchors.some((kp) => pointToBoxDistSq(kp.x, kp.y, item) <= wristReachRadiusSq)) {
        return true;
      }
      if (speakerBox && boxesIntersectWithMargin(item, speakerBox, 0.08)) {
        return true;
      }
      return !speakerBox && handAnchors.length === 0;
    });
  }

  private computeTorsoBox(): [number, number, number, number] | null {
    const lShoulder = this.smoothedKeypoints[5];
    const rShoulder = this.smoothedKeypoints[6];
    if (!lShoulder || !rShoulder || lShoulder.score < 0.45 || rShoulder.score < 0.45) {
      return null;
    }
    const minX = clamp01(Math.min(lShoulder.x, rShoulder.x));
    const maxX = clamp01(Math.max(lShoulder.x, rShoulder.x));
    const topY = clamp01(Math.min(lShoulder.y, rShoulder.y));
    const botY = clamp01(Math.max(lShoulder.y, rShoulder.y) + 0.25);
    return [minX, topY, maxX, botY];
  }

  private fuseAndRefineMaskCanvas2D(
    rawMask: Float32Array,
    width: number,
    height: number,
    heldItems: NormalizedBox[],
  ) {
    if (!this.maskCtx || !this.maskCanvas) return;

    if (width !== this.maskW || height !== this.maskH) {
      this.maskW = width;
      this.maskH = height;
      this.maskCanvas.width = width;
      this.maskCanvas.height = height;
      this.maskImageData = null;
      this.prevMaskBuffer = null;
    }

    const pixelCount = width * height;
    if (!this.maskImageData) {
      this.maskImageData = this.maskCtx.createImageData(width, height);
    }
    if (!this.prevMaskBuffer || this.prevMaskBuffer.length !== pixelCount) {
      this.prevMaskBuffer = new Float32Array(rawMask);
    }

    const data = this.maskImageData.data;
    const prev = this.prevMaskBuffer;
    const alpha = this.maskEmaAlpha;
    const invAlpha = 1 - alpha;

    for (let i = 0; i < pixelCount; i++) {
      const smoothed = alpha * rawMask[i] + invAlpha * prev[i];
      prev[i] = smoothed;
      const a = Math.round(smoothstep(0.24, 0.72, smoothed) * 255);
      const idx = i * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = a;
    }

    for (let h = 0; h < heldItems.length; h++) {
      const box = heldItems[h];
      const bx1 = Math.max(0, Math.floor((box.x1 - 0.01) * width));
      const by1 = Math.max(0, Math.floor((box.y1 - 0.01) * height));
      const bx2 = Math.min(width - 1, Math.ceil((box.x2 + 0.01) * width));
      const by2 = Math.min(height - 1, Math.ceil((box.y2 + 0.01) * height));
      const cx = (bx1 + bx2) * 0.5;
      const cy = (by1 + by2) * 0.5;
      const rx = Math.max(1, (bx2 - bx1) * 0.5);
      const ry = Math.max(1, (by2 - by1) * 0.5);

      for (let y = by1; y <= by2; y++) {
        const dy = (y - cy) / ry;
        const rowOff = y * width;
        for (let x = bx1; x <= bx2; x++) {
          const dx = (x - cx) / rx;
          const normDist = Math.sqrt(dx * dx * dx * dx + dy * dy * dy * dy);
          const boost = Math.round(smoothstep(1.12, 0.72, normDist) * 255);
          const idx = (rowOff + x) * 4 + 3;
          if (boost > data[idx]) {
            data[idx] = boost;
          }
        }
      }
    }

    const torso = this.computeTorsoBox();
    if (torso) {
      const minX = Math.max(0, Math.floor(torso[0] * width));
      const topY = Math.max(0, Math.floor(torso[1] * height));
      const maxX = Math.min(width - 1, Math.ceil(torso[2] * width));
      const botY = Math.min(height - 1, Math.ceil(torso[3] * height));
      const cx = (minX + maxX) * 0.5;
      const rx = Math.max(2, (maxX - minX) * 0.48);

      for (let y = topY; y <= botY; y++) {
        const rowOff = y * width;
        for (let x = minX; x <= maxX; x++) {
          const dx = Math.abs(x - cx) / rx;
          if (dx <= 0.85) {
            const idx = (rowOff + x) * 4 + 3;
            if (data[idx] < 235) data[idx] = 235;
          }
        }
      }
    }

    this.maskCtx.putImageData(this.maskImageData, 0, 0);
  }

  private renderCanvas2DFast(
    rawMask: Float32Array,
    segW: number,
    segH: number,
    fusedHeldItems: NormalizedBox[],
  ) {
    if (!this.outputCtx || !this.fgCtx || !this.fgCanvas || !this.maskCanvas) return;

    this.fuseAndRefineMaskCanvas2D(rawMask, segW, segH, fusedHeldItems);

    // Cut speaker + wrist-anchored held items using fast bilinear mask upscale (zero expensive full-res blur)
    this.fgCtx.save();
    this.fgCtx.globalCompositeOperation = "source-over";
    this.fgCtx.clearRect(0, 0, this.outW, this.outH);
    this.fgCtx.drawImage(this.sourceVideo, 0, 0, this.outW, this.outH);
    this.fgCtx.globalCompositeOperation = "destination-in";
    this.fgCtx.imageSmoothingEnabled = true;
    this.fgCtx.drawImage(this.maskCanvas, 0, 0, this.outW, this.outH);
    this.fgCtx.restore();

    this.outputCtx.save();
    this.outputCtx.globalCompositeOperation = "source-over";
    if (this.config.mode === "BLUR" && this.blurScratchCanvas && this.blurScratchCtx) {
      const bw = this.blurScratchCanvas.width;
      const bh = this.blurScratchCanvas.height;
      this.blurScratchCtx.drawImage(this.sourceVideo, 0, 0, bw, bh);
      this.outputCtx.imageSmoothingEnabled = true;
      this.outputCtx.filter = "blur(3px)";
      const pad = 16;
      this.outputCtx.drawImage(
        this.blurScratchCanvas,
        -pad,
        -pad,
        this.outW + pad * 2,
        this.outH + pad * 2,
      );
      this.outputCtx.filter = "none";
    } else if (
      (this.config.mode === "IMAGE" || this.config.mode === "HOST_BANNER") &&
      this.bgImage &&
      this.bgCacheCanvas &&
      this.bgCacheCtx
    ) {
      if (this.bgCacheDirty) {
        this.bgCacheCtx.fillStyle = "#0c0e13";
        this.bgCacheCtx.fillRect(0, 0, this.outW, this.outH);
        drawCoverImage(this.bgCacheCtx, this.bgImage, this.outW, this.outH);
        this.bgCacheDirty = false;
      }
      this.outputCtx.drawImage(this.bgCacheCanvas, 0, 0, this.outW, this.outH);
    } else {
      const grad = this.outputCtx.createLinearGradient(0, 0, this.outW, this.outH);
      grad.addColorStop(0, "#141820");
      grad.addColorStop(1, "#0b0d12");
      this.outputCtx.fillStyle = grad;
      this.outputCtx.fillRect(0, 0, this.outW, this.outH);
    }

    this.outputCtx.drawImage(this.fgCanvas, 0, 0, this.outW, this.outH);
    this.outputCtx.restore();
  }

  private adaptFrameBudget(frameElapsedMs: number, now: number) {
    this.emaFrameTimeMs = 0.2 * frameElapsedMs + 0.8 * this.emaFrameTimeMs;

    this.renderedTimestamps.push(now);
    const cutoff = now - 1000;
    while (this.renderedTimestamps.length > 0 && this.renderedTimestamps[0] < cutoff) {
      this.renderedTimestamps.shift();
    }
    if (this.renderedTimestamps.length >= 2) {
      const spanMs = Math.max(
        200,
        this.renderedTimestamps[this.renderedTimestamps.length - 1] - this.renderedTimestamps[0],
      );
      this.measuredFps = Math.min(
        60,
        Math.round(((this.renderedTimestamps.length - 1) * 1000) / spanMs),
      );
    }

    if ((this.config.qualityPreset || "AUTO") !== "AUTO") return;

    if (this.emaFrameTimeMs > 24 && this.autoMaxW > 960) {
      this.overBudgetFrames += 1;
      this.underBudgetFrames = 0;
      if (this.overBudgetFrames >= 12 && now - this.lastResolutionChangeAt > 3000) {
        this.autoMaxW = 960;
        this.overBudgetFrames = 0;
        this.lastResolutionChangeAt = now;
        this.syncDimensionsFromVideo();
      }
    } else if (this.emaFrameTimeMs < 13 && this.autoMaxW < 1280) {
      this.underBudgetFrames += 1;
      this.overBudgetFrames = 0;
      if (this.underBudgetFrames >= 60 && now - this.lastResolutionChangeAt > 6000) {
        this.autoMaxW = 1280;
        this.underBudgetFrames = 0;
        this.lastResolutionChangeAt = now;
        this.syncDimensionsFromVideo();
      }
    } else {
      this.overBudgetFrames = Math.max(0, this.overBudgetFrames - 1);
      this.underBudgetFrames = Math.max(0, this.underBudgetFrames - 1);
    }
  }

  private processFrame() {
    if (
      this.isDisposed ||
      this.isPaused ||
      this.isProcessingFrame ||
      !this.shouldRunEngine() ||
      !this.bundle
    ) {
      return;
    }

    if (this.sourceVideo.readyState < 2 || this.sourceVideo.videoWidth === 0) {
      return;
    }

    const frameStart = performance.now();
    this.lastProcessStartedAt = frameStart;
    this.isProcessingFrame = true;
    this.frameCounter += 1;

    let segResult: ImageSegmenterResult | null = null;

    try {
      this.syncDimensionsFromVideo();
      const ts = nextMonotonicTimestampMs();
      const needsMask = this.config.mode !== "NONE";

      // Stage 1a: Primary MediaPipe ImageSegmenter (every active masking frame)
      let segMaskData: Float32Array | null = null;
      let segW = this.maskW;
      let segH = this.maskH;

      if (needsMask) {
        segResult = this.bundle.segmenter.segmentForVideo(this.sourceVideo, ts);
        const masks = segResult.confidenceMasks;
        if (masks && masks.length > 0) {
          const personMask = masks[masks.length - 1];
          segW = personMask.width;
          segH = personMask.height;
          segMaskData = personMask.getAsFloat32Array();
        }
      }

      // Stage 1b: Primary MediaPipe ObjectDetector (extended adaptive stride, skipped if neither items nor ROI needed)
      const detectorStride = this.getAdaptiveDetectorStride();
      const needsDetector =
        (needsMask && this.config.preserveHeldItems !== false) ||
        this.config.enablePostureDetection !== false;
      if (
        this.bundle.detector &&
        needsDetector &&
        (!this.cachedSpeakerBox || this.frameCounter % detectorStride === 1)
      ) {
        this.updateDetectionsFromMediaPipe(ts);
      }

      // Stage 2: Secondary MMPose RTMPose-S ONNX (non-blocking async on adaptive stride)
      const poseStride = this.getAdaptivePoseStride();
      if (
        this.bundle.poseSession &&
        !this.isPoseRunning &&
        (this.config.enablePostureDetection !== false ||
          (needsMask && this.config.preserveHeldItems !== false)) &&
        (this.smoothedKeypoints.length === 0 || this.frameCounter % poseStride === 1)
      ) {
        this.triggerMmposeInferenceAsync();
      }

      if (this.isDisposed || !this.shouldRunEngine()) {
        return;
      }

      const fusedHeldItems = this.selectFusedHeldItems();
      this.lastDetectedCount = (this.cachedSpeakerBox ? 1 : 0) + fusedHeldItems.length;

      if (needsMask) {
        if (!segMaskData) {
          this.drawRawFallback();
        } else if (this.glCompositor && !this.glCompositor.gl.isContextLost()) {
          const pixelCount = segW * segH;
          if (this.quantizedMaskBuffer.length !== pixelCount) {
            this.quantizedMaskBuffer = new Uint8Array(pixelCount);
          }
          const q = this.quantizedMaskBuffer;
          for (let i = 0; i < pixelCount; i++) {
            const v = segMaskData[i];
            q[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
          }

          this.glCompositor.renderComposite({
            video: this.sourceVideo,
            quantizedMask: q,
            maskW: segW,
            maskH: segH,
            mode: this.config.mode,
            blurPx: this.config.blurPx ?? 12,
            emaAlpha: this.maskEmaAlpha,
            heldItems: fusedHeldItems,
            torsoBox: this.computeTorsoBox(),
          });
        } else {
          this.renderCanvas2DFast(segMaskData, segW, segH, fusedHeldItems);
        }
      }

      const now = performance.now();
      this.adaptFrameBudget(now - frameStart, now);

      // Throttle telemetry emissions to ~3Hz for smooth FPS/posture readout without React thrash
      if (now - this.lastStatusEmitAt >= 350) {
        this.lastStatusEmitAt = now;
        this.emitStatus(this.buildStatusPayload());
      }
    } catch {
      this.drawRawFallback();
    } finally {
      segResult?.close?.();
      this.isProcessingFrame = false;
    }
  }

  private drawRawFallback() {
    if (this.sourceVideo.readyState < 2) return;
    if (this.glCompositor && !this.glCompositor.gl.isContextLost()) {
      this.glCompositor.renderRawFrame(this.sourceVideo);
    } else if (this.outputCtx) {
      this.outputCtx.drawImage(this.sourceVideo, 0, 0, this.outW, this.outH);
    }
  }

  public dispose() {
    this.isDisposed = true;
    this.stopLoop();
    this.glCompositor?.dispose();
    this.glCompositor = null;
    if (this.outputTrack) {
      try {
        this.outputTrack.stop();
      } catch {}
      this.outputTrack = null;
    }
    this.outputStream = null;
    this.sourceVideo.srcObject = null;
    this.prevMaskBuffer = null;
    this.bgImage = null;
    this.loadedBgUrl = null;
    this.smoothedKeypoints = [];
  }
}
