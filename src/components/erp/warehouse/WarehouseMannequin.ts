import * as THREE from "three";

export type MannequinFsmState = "idle" | "walk" | "turn" | "climb" | "arrive";

export interface MannequinUpdateInput {
  state: MannequinFsmState;
  posX: number;
  posY: number; // ground height or shelf climb foot height
  posZ: number;
  targetYaw: number; // atan2(fwdX, fwdZ)
  speedMps: number;
  climbElevationNorm?: number; // 0..1 when ascending/descending
  inspectPitch?: number; // upward look angle when viewing high shelves
}

export interface WarehouseMannequinRig {
  root: THREE.Group;
  setTheme: (isDark: boolean) => void;
  setOverheadHaloVisible: (visible: boolean) => void;
  snapToPose: (posX: number, posY: number, posZ: number, yaw: number) => void;
  update: (dt: number, input: MannequinUpdateInput) => void;
  getWorldPosition: (out: THREE.Vector3) => THREE.Vector3;
  getCurrentYaw: () => number;
}

function dampAngle(
  current: number,
  target: number,
  lambda: number,
  dt: number,
): number {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  const factor = 1 - Math.exp(-lambda * dt);
  return current + diff * factor;
}

/**
 * Procedural articulated 3D warehouse operator mannequin inspired by GDQuest's 3D mannequin:
 * - Hierarchical pivot rig grounded cleanly at floor y = 0
 * - Finite State Machine blending smoothly across Idle, Walk, Turn, Climb, and Arrive
 * - Zero external asset requests & zero per-frame allocations
 */
export function createWarehouseMannequinRig(
  initialDark = false,
): WarehouseMannequinRig {
  const root = new THREE.Group();
  root.name = "WarehouseOperatorMannequin";

  // PBR industrial materials
  const suitMat = new THREE.MeshStandardMaterial({
    color: initialDark ? 0x475569 : 0x334155,
    roughness: 0.72,
    metalness: 0.12,
  });
  const vestMat = new THREE.MeshStandardMaterial({
    color: 0xd97706,
    roughness: 0.56,
    metalness: 0.08,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x06b6d4,
    emissive: 0x0891b2,
    emissiveIntensity: 0.48,
    roughness: 0.35,
    metalness: 0.25,
  });
  const bootMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.78,
    metalness: 0.18,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xe2c7b0,
    roughness: 0.68,
    metalness: 0.04,
  });
  const helmetMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    roughness: 0.36,
    metalness: 0.16,
  });

  // Ground contact shadow disc (stays directly beneath feet)
  const contactShadowMat = new THREE.MeshBasicMaterial({
    color: 0x020617,
    transparent: true,
    opacity: initialDark ? 0.36 : 0.2,
    depthWrite: false,
  });
  const contactShadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.32, 24),
    contactShadowMat,
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.set(0, 0.014, 0);
  root.add(contactShadow);

  // Compact aerial step-platform ring (illuminates softly during L2+ tier climbs)
  const liftPadMat = new THREE.MeshStandardMaterial({
    color: 0x0891b2,
    emissive: 0x06b6d4,
    emissiveIntensity: 0.55,
    roughness: 0.32,
    metalness: 0.38,
    transparent: true,
    opacity: 0.9,
  });
  const liftPadMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.34, 0.38, 0.055, 24),
    liftPadMat,
  );
  liftPadMesh.position.set(0, -0.025, 0);
  liftPadMesh.visible = false;
  root.add(liftPadMesh);

  // Overhead Top-Down Blueprint Halo + Forward Heading Arrow (visible in Stage 1 Top View)
  const topBeaconGroup = new THREE.Group();
  topBeaconGroup.position.set(0, 0.06, 0);
  topBeaconGroup.visible = false;

  const haloRingMat = new THREE.MeshBasicMaterial({
    color: 0x06b6d4,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const haloRing = new THREE.Mesh(
    new THREE.RingGeometry(0.42, 0.56, 28),
    haloRingMat,
  );
  haloRing.rotation.x = -Math.PI / 2;
  haloRing.renderOrder = 24;
  topBeaconGroup.add(haloRing);

  const headingConeMat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.96,
    depthWrite: false,
  });
  const headingCone = new THREE.Mesh(
    new THREE.ConeGeometry(0.22, 0.42, 3),
    headingConeMat,
  );
  // Point cone forward along +Z in local mannequin space
  headingCone.rotation.x = Math.PI / 2;
  headingCone.position.set(0, 0.02, 0.72);
  headingCone.renderOrder = 25;
  topBeaconGroup.add(headingCone);

  root.add(topBeaconGroup);

  // Pelvis / Body Pivot (center of vertical stride bobbing)
  const bodyPivot = new THREE.Group();
  bodyPivot.position.set(0, 0.82, 0);
  root.add(bodyPivot);

  // Hip & Leg builder (+Z = forward, rotation.x < 0 swings forward, knee rotation.x > 0 bends back)
  const buildLeg = (sideX: number) => {
    const hip = new THREE.Group();
    hip.position.set(sideX, 0, 0);

    const thigh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.072, 0.25, 6, 10),
      suitMat,
    );
    thigh.position.set(0, -0.19, 0);
    thigh.castShadow = true;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.set(0, -0.38, 0);
    hip.add(knee);

    const shin = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.062, 0.24, 6, 10),
      suitMat,
    );
    shin.position.set(0, -0.18, 0);
    shin.castShadow = true;
    knee.add(shin);

    const boot = new THREE.Mesh(
      new THREE.BoxGeometry(0.135, 0.11, 0.22),
      bootMat,
    );
    boot.position.set(0, -0.385, 0.032);
    boot.castShadow = true;
    knee.add(boot);

    bodyPivot.add(hip);
    return { hip, knee };
  };

  const leftLeg = buildLeg(-0.105);
  const rightLeg = buildLeg(0.105);

  // Spine / Torso Pivot
  const torsoPivot = new THREE.Group();
  torsoPivot.position.set(0, 0.02, 0);
  bodyPivot.add(torsoPivot);

  const torsoCore = new THREE.Mesh(
    new THREE.BoxGeometry(0.36, 0.48, 0.22),
    vestMat,
  );
  torsoCore.position.set(0, 0.26, 0);
  torsoCore.castShadow = true;
  torsoPivot.add(torsoCore);

  // Reflective chest/back band facing forward (+Z) and back
  const chestBand = new THREE.Mesh(
    new THREE.BoxGeometry(0.372, 0.075, 0.232),
    trimMat,
  );
  chestBand.position.set(0, 0.31, 0);
  torsoPivot.add(chestBand);

  // Compact warehouse RF scanner pack on upper back (-Z)
  const backPack = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.26, 0.09),
    bootMat,
  );
  backPack.position.set(0, 0.3, -0.145);
  backPack.castShadow = true;
  torsoPivot.add(backPack);

  // Head + Safety Helmet Pivot
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.56, 0);
  torsoPivot.add(headPivot);

  const headSphere = new THREE.Mesh(
    new THREE.SphereGeometry(0.125, 14, 12),
    skinMat,
  );
  headSphere.position.set(0, 0.11, 0);
  headSphere.castShadow = true;
  headPivot.add(headSphere);

  const helmetDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.142, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
    helmetMat,
  );
  helmetDome.position.set(0, 0.125, 0);
  helmetDome.castShadow = true;
  headPivot.add(helmetDome);

  const helmetBrim = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.024, 0.13),
    helmetMat,
  );
  helmetBrim.position.set(0, 0.145, 0.115);
  headPivot.add(helmetBrim);

  const visorBeacon = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.032, 0.03),
    trimMat,
  );
  visorBeacon.position.set(0, 0.195, 0.128);
  headPivot.add(visorBeacon);

  // Left & Right Articulated Arms
  const buildArm = (sideX: number) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(sideX, 0.44, 0);

    const upperArm = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.052, 0.18, 6, 8),
      suitMat,
    );
    upperArm.position.set(0, -0.13, 0);
    upperArm.castShadow = true;
    shoulder.add(upperArm);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.25, 0);
    shoulder.add(elbow);

    const forearm = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.044, 0.16, 6, 8),
      suitMat,
    );
    forearm.position.set(0, -0.11, 0);
    forearm.castShadow = true;
    elbow.add(forearm);

    const glove = new THREE.Mesh(
      new THREE.SphereGeometry(0.048, 8, 8),
      bootMat,
    );
    glove.position.set(0, -0.22, 0);
    elbow.add(glove);

    torsoPivot.add(shoulder);
    return { shoulder, elbow };
  };

  const leftArm = buildArm(-0.24);
  const rightArm = buildArm(0.24);

  // FSM Animation internal scalar state (zero GC allocations per tick)
  let currentYaw = 0;
  let gaitPhase = 0;
  let idleTime = 0;
  let climbPhase = 0;

  return {
    root,
    setTheme: (isDark: boolean) => {
      suitMat.color.setHex(isDark ? 0x64748b : 0x334155);
      contactShadowMat.opacity = isDark ? 0.36 : 0.2;
      haloRingMat.color.setHex(isDark ? 0x22d3ee : 0x0891b2);
    },
    setOverheadHaloVisible: (visible: boolean) => {
      topBeaconGroup.visible = visible;
    },
    snapToPose: (posX: number, posY: number, posZ: number, yaw: number) => {
      root.position.set(posX, posY, posZ);
      currentYaw = yaw;
      root.rotation.y = yaw;
      liftPadMesh.visible = posY > 0.12;
      contactShadow.visible = posY <= 0.12;
    },
    getWorldPosition: (out: THREE.Vector3) => out.copy(root.position),
    getCurrentYaw: () => currentYaw,
    update: (dt: number, input: MannequinUpdateInput) => {
      const safeDt = Math.min(0.06, Math.max(0.001, dt));
      root.position.set(input.posX, input.posY, input.posZ);

      currentYaw = dampAngle(currentYaw, input.targetYaw, 10.5, safeDt);
      root.rotation.y = currentYaw;

      const elevated = input.posY > 0.12;
      liftPadMesh.visible = elevated;
      contactShadow.visible = !elevated;

      let targetHipL = 0;
      let targetHipR = 0;
      let targetKneeL = 0;
      let targetKneeR = 0;
      let targetArmL = 0;
      let targetArmR = 0;
      let targetElbowL = -0.18;
      let targetElbowR = -0.18;
      let targetTorsoPitch = 0;
      let targetTorsoTwist = 0;
      let targetBodyY = 0.82;
      let targetHeadPitch = -(input.inspectPitch ?? 0) * 0.65;

      if (input.state === "walk") {
        const strideFreq = Math.max(2.6, Math.min(9.5, input.speedMps * 2.95));
        gaitPhase = (gaitPhase + safeDt * strideFreq) % (Math.PI * 2);
        const s = Math.sin(gaitPhase);
        const c = Math.cos(gaitPhase);

        const legAmp = 0.52;
        const armAmp = 0.4;
        targetHipL = -s * legAmp;
        targetHipR = s * legAmp;
        // Knee flexes backward when lifting recovery leg
        targetKneeL = Math.max(0, c) * 0.58 + 0.08;
        targetKneeR = Math.max(0, -c) * 0.58 + 0.08;
        targetArmL = s * armAmp;
        targetArmR = -s * armAmp;
        targetElbowL = -0.26 - Math.max(0, s) * 0.22;
        targetElbowR = -0.26 - Math.max(0, -s) * 0.22;
        targetTorsoPitch = 0.065;
        targetTorsoTwist = s * 0.06;
        targetBodyY = 0.82 + Math.abs(s) * 0.028;
      } else if (input.state === "climb") {
        climbPhase = (climbPhase + safeDt * 4.8) % (Math.PI * 2);
        const cs = Math.sin(climbPhase);
        targetHipL = -0.18 + cs * 0.14;
        targetHipR = -0.18 - cs * 0.14;
        targetKneeL = 0.24 + Math.max(0, cs) * 0.22;
        targetKneeR = 0.24 + Math.max(0, -cs) * 0.22;
        // Operator hands steady on lift rail / reach up toward rack shelf
        targetArmL = -0.78 + cs * 0.16;
        targetArmR = -0.78 - cs * 0.16;
        targetElbowL = -0.62;
        targetElbowR = -0.62;
        targetTorsoPitch = -0.04;
        targetBodyY = 0.81 + Math.abs(cs) * 0.015;
        targetHeadPitch = THREE.MathUtils.clamp(
          -(input.inspectPitch ?? 0.35),
          -0.55,
          0.1,
        );
      } else if (input.state === "arrive") {
        idleTime = (idleTime + safeDt * 2.4) % (Math.PI * 2);
        const breath = Math.sin(idleTime);
        targetArmR = -0.92 + breath * 0.04; // Raise right hand subtly toward stocked shelf
        targetElbowR = -0.45;
        targetArmL = -0.12;
        targetElbowL = -0.28;
        targetTorsoTwist = 0.12;
        targetBodyY = 0.82 + breath * 0.006;
        targetHeadPitch = THREE.MathUtils.clamp(
          -(input.inspectPitch ?? 0.2),
          -0.52,
          0.15,
        );
      } else {
        // Idle / Turn posture
        idleTime = (idleTime + safeDt * 2.2) % (Math.PI * 2);
        const breath = Math.sin(idleTime);
        targetBodyY = 0.82 + breath * 0.007;
        targetArmL = breath * 0.025;
        targetArmR = -breath * 0.025;
        targetElbowL = -0.16;
        targetElbowR = -0.16;
      }

      const jointLambda = 13;
      bodyPivot.position.y = THREE.MathUtils.damp(
        bodyPivot.position.y,
        targetBodyY,
        jointLambda,
        safeDt,
      );
      torsoPivot.rotation.x = THREE.MathUtils.damp(
        torsoPivot.rotation.x,
        targetTorsoPitch,
        jointLambda,
        safeDt,
      );
      torsoPivot.rotation.y = THREE.MathUtils.damp(
        torsoPivot.rotation.y,
        targetTorsoTwist,
        jointLambda,
        safeDt,
      );
      headPivot.rotation.x = THREE.MathUtils.damp(
        headPivot.rotation.x,
        targetHeadPitch,
        10,
        safeDt,
      );

      leftLeg.hip.rotation.x = THREE.MathUtils.damp(
        leftLeg.hip.rotation.x,
        targetHipL,
        jointLambda,
        safeDt,
      );
      rightLeg.hip.rotation.x = THREE.MathUtils.damp(
        rightLeg.hip.rotation.x,
        targetHipR,
        jointLambda,
        safeDt,
      );
      leftLeg.knee.rotation.x = THREE.MathUtils.damp(
        leftLeg.knee.rotation.x,
        targetKneeL,
        jointLambda,
        safeDt,
      );
      rightLeg.knee.rotation.x = THREE.MathUtils.damp(
        rightLeg.knee.rotation.x,
        targetKneeR,
        jointLambda,
        safeDt,
      );

      leftArm.shoulder.rotation.x = THREE.MathUtils.damp(
        leftArm.shoulder.rotation.x,
        targetArmL,
        jointLambda,
        safeDt,
      );
      rightArm.shoulder.rotation.x = THREE.MathUtils.damp(
        rightArm.shoulder.rotation.x,
        targetArmR,
        jointLambda,
        safeDt,
      );
      leftArm.elbow.rotation.x = THREE.MathUtils.damp(
        leftArm.elbow.rotation.x,
        targetElbowL,
        jointLambda,
        safeDt,
      );
      rightArm.elbow.rotation.x = THREE.MathUtils.damp(
        rightArm.elbow.rotation.x,
        targetElbowR,
        jointLambda,
        safeDt,
      );
    },
  };
}
