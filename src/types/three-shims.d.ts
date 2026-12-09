declare module "three" {
  export type Vector2 = any;
  export type Vector3 = any;
  export type Box3 = any;
  export type Plane = any;
  export type Ray = any;
  export type Color = any;
  export type Scene = any;
  export type Group = any;
  export type Mesh = any;
  export type InstancedMesh = any;
  export type Object3D = any;
  export type Material = any;
  export type MeshStandardMaterial = any;
  export type MeshBasicMaterial = any;
  export type SpriteMaterial = any;
  export type LineBasicMaterial = any;
  export type BufferGeometry = any;
  export type BoxGeometry = any;
  export type PlaneGeometry = any;
  export type SphereGeometry = any;
  export type CylinderGeometry = any;
  export type ConeGeometry = any;
  export type CapsuleGeometry = any;
  export type CircleGeometry = any;
  export type RingGeometry = any;
  export type TorusGeometry = any;
  export type EdgesGeometry = any;
  export type Float32BufferAttribute = any;
  export class CurvePath<T = any> {
    curves: any[];
    add(...args: any[]): any;
    getLength(): number;
    getPointAt(u: number, optionalTarget?: any): any;
    getTangentAt(u: number, optionalTarget?: any): any;
    [key: string]: any;
  }
  export type LineCurve3 = any;
  export type LineSegments = any;
  export type Sprite = any;
  export type CanvasTexture = any;
  export type PerspectiveCamera = any;
  export type WebGLRenderer = any;
  export type DirectionalLight = any;
  export type HemisphereLight = any;
  export type Fog = any;
  export type Raycaster = any;
  export type PMREMGenerator = any;
  export type Intersection<T = any> = any;

  export const Vector2: any;
  export const Vector3: any;
  export const Box3: any;
  export const Plane: any;
  export const Ray: any;
  export const Color: any;
  export const Scene: any;
  export const Group: any;
  export const Mesh: any;
  export const InstancedMesh: any;
  export const Object3D: any;
  export const MeshStandardMaterial: any;
  export const MeshBasicMaterial: any;
  export const SpriteMaterial: any;
  export const LineBasicMaterial: any;
  export const BufferGeometry: any;
  export const BoxGeometry: any;
  export const PlaneGeometry: any;
  export const SphereGeometry: any;
  export const CylinderGeometry: any;
  export const ConeGeometry: any;
  export const CapsuleGeometry: any;
  export const CircleGeometry: any;
  export const RingGeometry: any;
  export const TorusGeometry: any;
  export const EdgesGeometry: any;
  export const Float32BufferAttribute: any;
  export const LineCurve3: any;
  export const LineSegments: any;
  export const Sprite: any;
  export const CanvasTexture: any;
  export const PerspectiveCamera: any;
  export const WebGLRenderer: any;
  export const DirectionalLight: any;
  export const HemisphereLight: any;
  export const Fog: any;
  export const Raycaster: any;
  export const PMREMGenerator: any;
  export const MathUtils: any;
  export const DoubleSide: any;
  export const ACESFilmicToneMapping: any;
  export const PCFSoftShadowMap: any;
  export const SRGBColorSpace: any;
  export const ClampToEdgeWrapping: any;
  export const AdditiveBlending: any;
  export const NormalBlending: any;
  const _default: any;
  export default _default;
}

declare module "three/examples/jsm/*" {
  export const OrbitControls: any;
  export const RoomEnvironment: any;
  const _default: any;
  export default _default;
}

declare module "three-pathfinding" {
  export class Pathfinding {
    static createZone(...args: any[]): any;
    setZoneData(...args: any[]): void;
    getGroup(...args: any[]): number;
    getClosestNode(...args: any[]): any;
    findPath(...args: any[]): any[] | null;
    [key: string]: any;
  }
  const _default: any;
  export default _default;
}
