import { useEffect, useRef } from "react";
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { BokehPass } from "three/examples/jsm/postprocessing/BokehPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import RAPIER from "@dimforge/rapier3d-compat";
import { SCENE_SETTINGS, HERO_ANCHOR, STAGED_CELLS } from "../lib/settings";
import {
  mulberry32,
  smoothstep,
  clamp,
  buildCellGeometry,
  buildCellHullPoints,
  getCellSurfaceDepth,
  createMembraneTexture,
  createCellMaterial,
  createEnvironmentMap,
  createBackgroundTexture,
  GRADE_SHADER,
} from "../lib/bloodGeometry";
import { VisionOverlay } from "../lib/visionOverlay";

function makeLane(i) {
  const rng = mulberry32(i * 607 + 1049);
  const sx = i % 4 < 2 ? 1 : -1;
  const sy = i % 2 === 0 ? 1 : -1;
  const outerX = sx * (0.4 + rng() * 0.43);
  const outerY = sy * (0.4 + rng() * 0.43);
  const innerX = (rng() * 2 - 1) * 0.525;
  const innerY = (rng() * 2 - 1) * 0.525;
  const phase = rng() * Math.PI * 2;
  const frequency = 0.7 + rng() * 0.6;
  const coverage = (((7 * i) % 10) + 0.5) / 10;
  const peripheral = coverage < SCENE_SETTINGS.flow.edgeCoverage;
  const aimSeed = mulberry32(i * 119 + 37)();
  return { sx, sy, outerX, outerY, innerX, innerY, phase, frequency, peripheral, aimSeed };
}

function sampleLane(lane, t, useOuter, spread) {
  const tau = t * lane.frequency;
  const width = clamp(0.85 + (spread - 1) * 0.15, 0.75, 1.05);
  const X = useOuter ? lane.outerX : lane.innerX;
  const Y = useOuter ? lane.outerY : lane.innerY;
  const x =
    width * X +
    0.9 * (0.115 * Math.sin(0.24 * tau + lane.phase) + 0.045 * Math.sin(0.51 * tau + 2 * lane.phase));
  const y =
    width * Y +
    0.9 * (0.11 * Math.cos(0.21 * tau + lane.phase) + 0.04 * Math.sin(0.43 * tau + 3 * lane.phase));
  const dx =
    0.9 *
    lane.frequency *
    (0.115 * 0.24 * Math.cos(0.24 * tau + lane.phase) + 0.045 * 0.51 * Math.cos(0.51 * tau + 2 * lane.phase));
  const dy =
    0.9 *
    lane.frequency *
    (-0.11 * 0.21 * Math.sin(0.21 * tau + lane.phase) + 0.04 * 0.43 * Math.cos(0.43 * tau + 3 * lane.phase));
  return { x, y, dx, dy };
}

export default function BloodScene({ frameRef, trackRef, onProgress, onReady, onError, onContextLost }) {
  const containerRef = useRef(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;
    let renderer = null;
    let composer = null;
    let world = null;
    let eventQueue = null;
    let overlay = null;
    let envRT = null;
    let bgTex = null;
    let membraneTex = null;
    const geometries = [];
    const materials = [];

    const isCompact = () =>
      window.matchMedia("(max-width: 767px)").matches ||
      (window.matchMedia("(pointer: coarse)").matches && window.innerHeight <= 480);

    async function init() {
      try {
        onProgress?.(10);
        const S = SCENE_SETTINGS;
        const fovRad = THREE.MathUtils.degToRad(S.camera.fov);
        const tanHalfFov = Math.tan(fovRad / 2);
        onProgress?.(35);

        await RAPIER.init();
        if (disposed) return;
        onProgress?.(60);

        const compact = isCompact();
        renderer = new THREE.WebGLRenderer({
          antialias: false,
          powerPreference: "high-performance",
        });
        renderer.setClearColor(S.effects.bg, 1);
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = S.effects.exposure;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        const maxPR = compact ? Math.min(S.effects.quality, 1.35) : S.effects.quality;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPR));
        const W = container.clientWidth || window.innerWidth;
        const H = container.clientHeight || window.innerHeight;
        renderer.setSize(W, H, false);
        renderer.autoClear = false;
        const canvas = renderer.domElement;
        canvas.setAttribute("aria-label", "Interactive 3D stream of red blood cells");
        canvas.style.width = "100%";
        canvas.style.height = "100%";
        canvas.style.display = "block";
        container.appendChild(canvas);

        const handleContextLost = (e) => {
          e.preventDefault();
          onContextLost?.();
        };
        canvas.addEventListener("webglcontextlost", handleContextLost);

        const scene = new THREE.Scene();
        bgTex = createBackgroundTexture(S);
        scene.background = bgTex;
        scene.fog = new THREE.FogExp2(S.effects.fogColor, S.effects.fog);

        envRT = createEnvironmentMap(renderer);
        scene.environment = envRT.texture;

        const aspect = W / Math.max(H, 1);
        const camera = new THREE.PerspectiveCamera(S.camera.fov, aspect, 0.1, 90);
        camera.zoom = compact ? S.camera.zoom * Math.min(1, aspect / 0.78) : S.camera.zoom;
        if (compact) camera.setViewOffset(W, H, 0, -H * 0.15, W, H);
        camera.position.set(0, 0, 16);
        camera.lookAt(HERO_ANCHOR[0], HERO_ANCHOR[1], HERO_ANCHOR[2]);
        camera.updateProjectionMatrix();

        // Lights
        const keyL = new THREE.DirectionalLight(S.light.keyColor, S.light.key);
        keyL.position.set(S.light.keyX, S.light.keyY, S.light.keyZ);
        scene.add(keyL);
        const fillL = new THREE.DirectionalLight(S.light.fillColor, S.light.fill);
        fillL.position.set(S.light.fillX, S.light.fillY, S.light.fillZ);
        scene.add(fillL);
        const rimL = new THREE.DirectionalLight(S.light.rimColor, S.light.rim);
        rimL.position.set(S.light.rimX, S.light.rimY, S.light.rimZ);
        scene.add(rimL);
        scene.add(new THREE.HemisphereLight("#b4d5e6", "#370511", S.light.ambient));

        // Geometries & materials
        membraneTex = createMembraneTexture(512, 91);
        const heroGeo = buildCellGeometry(144, 80, S.cell);
        const streamGeo = buildCellGeometry(88, 48, S.cell);
        const smallGeo = buildCellGeometry(24, 14, S.cell);
        geometries.push(heroGeo, streamGeo, smallGeo);

        const cellMat = createCellMaterial(S.cell.color, membraneTex, S, "main");
        const smallMat = createCellMaterial(S.particles.smallColor, membraneTex, S, "small");
        materials.push(cellMat, smallMat);

        // Hero cell
        const heroMesh = new THREE.Mesh(heroGeo, cellMat);
        heroMesh.scale.setScalar(S.flow.heroScale);
        heroMesh.position.set(HERO_ANCHOR[0], HERO_ANCHOR[1], HERO_ANCHOR[2]);
        const heroRestEuler = new THREE.Euler(
          THREE.MathUtils.degToRad(S.flow.heroTiltX),
          THREE.MathUtils.degToRad(S.flow.heroTiltY),
          THREE.MathUtils.degToRad(S.flow.heroTiltZ)
        );
        const heroRestQuat = new THREE.Quaternion().setFromEuler(heroRestEuler);
        heroMesh.quaternion.copy(heroRestQuat);
        scene.add(heroMesh);

        // Stream cells (65 active)
        const streamCount = S.flow.count;
        const streamRng = mulberry32(821);
        const recycleRng = mulberry32(1938);
        const streamInst = new THREE.InstancedMesh(streamGeo, cellMat, streamCount);
        streamInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        const streamData = [];
        const tmpColor = new THREE.Color();

        for (let i = 0; i < streamCount; i++) {
          let x = (streamRng() * 2 - 1) * 12.5;
          let y = (streamRng() * 2 - 1) * 8;
          let z = -9 - streamRng() * 28;
          let scale = 0.35 + streamRng() * 0.7;
          let rx, ry, rz;
          if (i < STAGED_CELLS.length) {
            [z, scale, rx, ry, rz] = STAGED_CELLS[i];
          } else {
            rx = streamRng() * Math.PI;
            ry = (streamRng() * 2 - 1) * 1.2;
            rz = streamRng() * Math.PI * 2;
          }
          const phase = streamRng() * Math.PI * 2;
          const pace = 0.65 + streamRng() * 0.65;
          const tint = streamRng();
          const spin = (streamRng() * 2 - 1) * 0.5;
          const finalScale = scale * (1 + (tint - 0.5) * S.flow.sizeVariation);
          const grey = 1 - tint * S.cell.variation;
          tmpColor.setRGB(grey, grey, grey);
          streamInst.setColorAt(i, tmpColor);

          const lane = makeLane(i);
          streamData.push({
            x,
            y,
            z,
            rx,
            ry,
            rz,
            phase,
            pace,
            tint,
            spin,
            scale: finalScale,
            lane,
            hitHero: false,
            passed: z > 3.3,
            lastHitTime: -10,
            aimOffsetX: 0.95 * Math.cos(1.7 * phase),
            aimOffsetY: 0.7 * Math.sin(1.7 * phase),
            prevPos: new THREE.Vector3(x * S.flow.spread, y * S.flow.spread, z),
            prevQuat: new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
            curScaleBuilt: 1,
          });
        }
        if (streamInst.instanceColor) streamInst.instanceColor.needsUpdate = true;
        scene.add(streamInst);

        // Small cells (85 active)
        const smallCount = S.particles.smallCount;
        const smallInst = new THREE.InstancedMesh(smallGeo, smallMat, smallCount);
        smallInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        const smallData = [];
        for (let i = 0; i < smallCount; i++) {
          const x = (streamRng() * 2 - 1) * 12.5;
          const y = (streamRng() * 2 - 1) * 8;
          const z = -30 + streamRng() * 41;
          const scale = (0.55 + streamRng() * 0.95) * S.particles.smallSize;
          const phase = streamRng() * Math.PI * 2;
          const pace = 0.7 + streamRng() * 0.8;
          smallData.push({
            x,
            y,
            z,
            scale,
            phase,
            pace,
            prevPos: new THREE.Vector3(x * S.flow.spread, y * S.flow.spread, z),
            prevQuat: new THREE.Quaternion().setFromEuler(new THREE.Euler(phase, 0.7 * phase, phase)),
          });
        }
        scene.add(smallInst);

        // Plasma dust (1000 points)
        const dustCount = S.particles.count;
        const dustRng = mulberry32(221);
        const dustPos = new Float32Array(dustCount * 3);
        const dustBase = new Float32Array(dustCount * 3);
        const dustPhase = new Float32Array(dustCount);
        const dustScale = new Float32Array(dustCount);
        const dustPace = new Float32Array(dustCount);

        for (let i = 0; i < dustCount; i++) {
          const x = (dustRng() * 2 - 1) * 15.5;
          const y = (dustRng() * 2 - 1) * 10.5;
          const z = -56 + dustRng() * 69;
          dustBase[i * 3] = x;
          dustBase[i * 3 + 1] = y;
          dustBase[i * 3 + 2] = z;
          dustPos[i * 3] = x;
          dustPos[i * 3 + 1] = y;
          dustPos[i * 3 + 2] = z;
          dustPhase[i] = dustRng() * Math.PI * 2;
          dustScale[i] = 0.4 + dustRng() * 1.3;
          dustPace[i] = 0.5 + dustRng();
        }
        const dustGeo = new THREE.BufferGeometry();
        dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
        dustGeo.setAttribute("aScale", new THREE.BufferAttribute(dustScale, 1));
        geometries.push(dustGeo);

        const dustMat = new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          uniforms: {
            uFocus: { value: S.camera.focus },
            uAperture: { value: S.camera.aperture },
            uPixelHeight: { value: H * renderer.getPixelRatio() },
            uSize: { value: S.particles.size },
            uOpacity: { value: S.particles.opacity },
            uColor: { value: new THREE.Color(S.particles.color) },
          },
          vertexShader: `
            attribute float aScale;
            uniform float uFocus;
            uniform float uAperture;
            uniform float uPixelHeight;
            uniform float uSize;
            varying float vDist;
            varying float vVis;
            varying float vDefocus;
            void main() {
              vec4 mv = modelViewMatrix * vec4(position, 1.0);
              vDist = -mv.z;
              vVis = smoothstep(-56.0, -32.0, position.z) * (1.0 - smoothstep(10.0, 16.0, position.z));
              vDefocus = min(abs(vDist - uFocus) * uAperture * 90.0, 5.0);
              gl_PointSize = clamp(uSize * aScale * uPixelHeight / max(vDist, 1.0) * (1.0 + vDefocus), 1.0, 55.0);
              gl_Position = projectionMatrix * mv;
            }
          `,
          fragmentShader: `
            uniform float uOpacity;
            uniform vec3 uColor;
            varying float vDist;
            varying float vVis;
            varying float vDefocus;
            void main() {
              vec2 c = gl_PointCoord * 2.0 - 1.0;
              float r = length(c);
              if (r > 1.0) discard;
              float disc = smoothstep(1.0, 0.25, r);
              float alpha = disc * uOpacity * exp(-0.018 * vDist) * vVis / (1.0 + 0.35 * vDefocus);
              gl_FragColor = vec4(uColor * (1.2 + 0.5 * disc), alpha);
            }
          `,
        });
        materials.push(dustMat);
        const dustPoints = new THREE.Points(dustGeo, dustMat);
        scene.add(dustPoints);

        // Rapier Physics World
        world = new RAPIER.World({ x: 0, y: 0, z: 0 });
        world.timestep = 1 / 90;
        world.numSolverIterations = 6;
        world.maxCcdSubsteps = 4;
        eventQueue = new RAPIER.EventQueue(true);

        const hullBase = buildCellHullPoints(S.cell);
        const makeScaledHull = (s) => {
          const out = new Float32Array(hullBase.length);
          for (let k = 0; k < hullBase.length; k++) out[k] = hullBase[k] * s;
          return out;
        };

        const bodyHandleToStream = new Map();

        const heroBodyDesc = RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(HERO_ANCHOR[0], HERO_ANCHOR[1], HERO_ANCHOR[2])
          .setRotation({ x: heroRestQuat.x, y: heroRestQuat.y, z: heroRestQuat.z, w: heroRestQuat.w })
          .setCanSleep(false)
          .setCcdEnabled(true)
          .setLinearDamping(0)
          .setAngularDamping(0);
        const heroBody = world.createRigidBody(heroBodyDesc);
        const heroColliderDesc = RAPIER.ColliderDesc.convexHull(makeScaledHull(S.flow.heroScale))
          .setMass(S.physics.heroMass)
          .setRestitution(S.physics.restitution)
          .setFriction(S.physics.friction)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
        const heroCollider = world.createCollider(heroColliderDesc, heroBody);

        const streamBodies = [];
        const streamColliders = [];
        for (let i = 0; i < streamCount; i++) {
          const d = streamData[i];
          const laneSample = sampleLane(d.lane, 0, d.lane.peripheral || d.passed, S.flow.spread);
          const halfH = Math.max(1.5, 16 - d.z) * tanHalfFov / camera.zoom;
          const halfW = halfH * aspect;
          const peel = smoothstep(d.z, 2, 12) * S.cell.radius * d.scale * 1.35;
          const initX = laneSample.x * halfW + d.lane.sx * peel;
          const initY = laneSample.y * halfH + d.lane.sy * peel;
          const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(d.rx, d.ry, d.rz));
          const growth = Math.max(0.015, smoothstep(d.z, -56, -34));
          const body = world.createRigidBody(
            RAPIER.RigidBodyDesc.dynamic()
              .setTranslation(initX, initY, d.z)
              .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
              .setCanSleep(false)
              .setCcdEnabled(true)
              .setLinearDamping(0)
              .setAngularDamping(0.22)
          );
          const col = world.createCollider(
            RAPIER.ColliderDesc.convexHull(makeScaledHull(d.scale * growth))
              .setMass(Math.max(0.003, Math.pow(d.scale, 3)))
              .setRestitution(S.physics.restitution)
              .setFriction(S.physics.friction),
            body
          );
          d.curScaleBuilt = d.scale * growth;
          d.prevPos.set(initX, initY, d.z);
          d.prevQuat.copy(q);
          streamBodies.push(body);
          streamColliders.push(col);
          bodyHandleToStream.set(col.handle, i);
        }

        const smallBodies = [];
        for (let i = 0; i < smallCount; i++) {
          const d = smallData[i];
          const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(d.phase, 0.7 * d.phase, d.phase));
          const body = world.createRigidBody(
            RAPIER.RigidBodyDesc.dynamic()
              .setTranslation(d.x * S.flow.spread, d.y * S.flow.spread, d.z)
              .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
              .setCanSleep(false)
              .setCcdEnabled(true)
              .setLinearDamping(0)
              .setAngularDamping(0.22)
          );
          world.createCollider(
            RAPIER.ColliderDesc.ball(S.cell.radius * d.scale * 0.65)
              .setMass(Math.max(0.003, Math.pow(d.scale, 3)))
              .setRestitution(S.physics.restitution)
              .setFriction(S.physics.friction),
            body
          );
          d.prevPos.set(d.x * S.flow.spread, d.y * S.flow.spread, d.z);
          d.prevQuat.copy(q);
          smallBodies.push(body);
        }

        // Vision overlay
        const surfaceDepth = getCellSurfaceDepth(S.cell);
        overlay = new VisionOverlay(S, surfaceDepth);

        // Post-processing composer
        composer = new EffectComposer(renderer);
        composer.setPixelRatio(renderer.getPixelRatio());
        composer.setSize(W, H);
        composer.addPass(new RenderPass(scene, camera));

        const bokehPass = new BokehPass(scene, camera, {
          focus: S.camera.focus,
          aperture: S.camera.aperture,
          maxblur: S.camera.blur,
        });
        const origBokehRender = bokehPass.render.bind(bokehPass);
        bokehPass.render = (ren, writeBuffer, readBuffer, deltaTime, maskActive) => {
          const savedBg = scene.background;
          const savedDust = dustPoints.visible;
          scene.background = null;
          dustPoints.visible = false;
          origBokehRender(ren, writeBuffer, readBuffer, deltaTime, maskActive);
          scene.background = savedBg;
          dustPoints.visible = savedDust;
        };
        composer.addPass(bokehPass);

        const bloomPass = new UnrealBloomPass(new THREE.Vector2(W, H), S.effects.bloom, 0.65, 0.85);
        composer.addPass(bloomPass);

        const gradePass = new ShaderPass(GRADE_SHADER);
        gradePass.uniforms.uChromatic.value = S.effects.chromatic;
        gradePass.uniforms.uSaturation.value = S.effects.saturation;
        gradePass.uniforms.uVignette.value = S.effects.vignette;
        gradePass.uniforms.uGrain.value = S.effects.grain;
        composer.addPass(gradePass);
        composer.addPass(new OutputPass());

        // Mouse parallax state
        const targetPtr = { x: 0, y: 0 };
        const smoothPtr = { x: 0, y: 0 };
        const onPointerMove = (e) => {
          if (e.pointerType === "touch" || e.target !== canvas) return;
          const rect = canvas.getBoundingClientRect();
          targetPtr.x = ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
          targetPtr.y = ((e.clientY - rect.top) / Math.max(rect.height, 1)) * 2 - 1;
        };
        const onPointerLeave = () => {
          targetPtr.x = 0;
          targetPtr.y = 0;
        };
        window.addEventListener("pointermove", onPointerMove, { passive: true });
        document.addEventListener("pointerleave", onPointerLeave);

        // Resize handler
        let curW = W;
        let curH = H;
        const onResize = () => {
          if (disposed || !renderer) return;
          const compactNow = isCompact();
          const nW = container.clientWidth || window.innerWidth;
          const nH = container.clientHeight || window.innerHeight;
          curW = nW;
          curH = nH;
          const nPR = Math.min(window.devicePixelRatio || 1, compactNow ? Math.min(S.effects.quality, 1.35) : S.effects.quality);
          renderer.setPixelRatio(nPR);
          renderer.setSize(nW, nH, false);
          composer.setPixelRatio(nPR);
          composer.setSize(nW, nH);
          const nAspect = nW / Math.max(nH, 1);
          camera.aspect = nAspect;
          camera.zoom = compactNow ? S.camera.zoom * Math.min(1, nAspect / 0.78) : S.camera.zoom;
          if (compactNow) camera.setViewOffset(nW, nH, 0, -nH * 0.15, nW, nH);
          else camera.clearViewOffset();
          camera.updateProjectionMatrix();
          dustMat.uniforms.uPixelHeight.value = nH * nPR;
        };
        window.addEventListener("resize", onResize);

        // Scratch objects
        const dummy = new THREE.Object3D();
        const tmpVec = new THREE.Vector3();
        const tmpVec2 = new THREE.Vector3();
        const tmpQuat = new THREE.Quaternion();
        const tmpQuat2 = new THREE.Quaternion();
        const errQuat = new THREE.Quaternion();
        const heroAnchorVec = new THREE.Vector3(HERO_ANCHOR[0], HERO_ANCHOR[1], HERO_ANCHOR[2]);

        const flowDir = THREE.MathUtils.degToRad(S.flow.direction);
        const dirCos = Math.cos(flowDir);
        const dirSin = Math.sin(flowDir);

        let accumulator = 0;
        let simTime = 0;
        let lastTime = performance.now();
        let impactPulse = 0;
        let scrollSmooth = 0;

        const stepPhysics = (dt) => {
          simTime += dt;
          const blend = 1 - Math.exp(-S.physics.drag * dt);
          const spinBlend = 1 - Math.exp(-0.55 * dt);
          const asp = curW / Math.max(curH, 1);

          // Save hero prev state
          const hPrevLin = heroBody.linvel();
          const hPrevAng = heroBody.angvel();
          const hPos = heroBody.translation();
          const hRot = heroBody.rotation();

          // Stream cells target velocities
          for (let i = 0; i < streamCount; i++) {
            const b = streamBodies[i];
            const d = streamData[i];
            const t = b.translation();
            const q = b.rotation();
            d.prevPos.set(t.x, t.y, t.z);
            d.prevQuat.set(q.x, q.y, q.z, q.w);

            if (t.z > 3.3) d.passed = true;

            const speed = S.flow.speed * 3.6 * d.pace;
            const halfH = (Math.max(1.5, 16 - t.z) * tanHalfFov) / camera.zoom;
            const halfW = halfH * asp;
            const useOuter = d.lane.peripheral || d.hitHero || d.passed;
            const targetingHero = !d.lane.peripheral && !d.hitHero && !d.passed && d.lane.aimSeed < S.physics.heroTargeting;

            let tvx, tvy, tvz;
            if (targetingHero) {
              const remZ = Math.max(HERO_ANCHOR[2] - t.z, 0);
              const shiftX = -dirCos * 0.09 * remZ;
              const shiftY = -dirSin * 0.09 * remZ;
              const tx = HERO_ANCHOR[0] + d.aimOffsetX + shiftX;
              const ty = HERO_ANCHOR[1] + d.aimOffsetY + shiftY;
              const travel = Math.max(remZ / speed, 0.4);
              tvx = clamp((tx - t.x) / travel, -0.8 * speed, 0.8 * speed) * 0.92;
              tvy = clamp((ty - t.y) / travel, -0.8 * speed, 0.8 * speed) * 0.92;
              tvz = speed * (1 + 0.126 * Math.sin(0.29 * simTime + d.phase));
            } else {
              const ls = sampleLane(d.lane, simTime, useOuter, S.flow.spread);
              const peel = smoothstep(t.z, 2, 12) * S.cell.radius * d.scale * 1.35;
              const targetX = ls.x * halfW + d.lane.sx * peel;
              const targetY = ls.y * halfH + d.lane.sy * peel;
              const u = clamp((t.z - 2) / 10, 0, 1);
              const peelSpeed = 0.6 * u * (1 - u) * speed * S.cell.radius * d.scale * 1.35;
              tvx = ls.dx * halfW - ls.x * tanHalfFov * asp * speed + (targetX - t.x) * 0.55 + d.lane.sx * peelSpeed;
              tvy = ls.dy * halfH - ls.y * tanHalfFov * speed + (targetY - t.y) * 0.55 + d.lane.sy * peelSpeed;
              tvz = speed * (1 + 0.126 * Math.sin(0.29 * simTime + d.phase));
            }

            const lv = b.linvel();
            b.setLinvel({ x: lv.x + (tvx - lv.x) * blend, y: lv.y + (tvy - lv.y) * blend, z: lv.z + (tvz - lv.z) * blend }, true);

            const av = b.angvel();
            const sx = Math.sin(d.phase) * S.flow.rotation;
            const sy = 0.7 * Math.cos(d.phase) * S.flow.rotation;
            const sz = 0.55 * Math.sin(2 * d.phase) * S.flow.rotation;
            b.setAngvel({ x: av.x + (sx - av.x) * spinBlend, y: av.y + (sy - av.y) * spinBlend, z: av.z + (sz - av.z) * spinBlend }, true);

            // Recycle
            if (t.z > 20 + S.cell.radius * d.scale || Math.abs(t.x) > Math.max(40, 1.6 * halfW) || Math.abs(t.y) > Math.max(30, 1.6 * halfH)) {
              const nz = -58 - recycleRng() * 5;
              d.hitHero = false;
              d.passed = false;
              const aa = recycleRng() * Math.PI * 2;
              const ar = S.cell.radius * S.flow.heroScale * (0.25 + recycleRng() * 0.55);
              d.aimOffsetX = Math.cos(aa) * ar;
              d.aimOffsetY = Math.sin(aa) * ar * 0.8;
              const lsR = sampleLane(d.lane, simTime, d.lane.peripheral, S.flow.spread);
              const nhH = (Math.max(1.5, 16 - nz) * tanHalfFov) / camera.zoom;
              const nx = lsR.x * nhH * asp;
              const ny = lsR.y * nhH;
              const nq = new THREE.Quaternion().setFromEuler(
                new THREE.Euler(recycleRng() * Math.PI, (recycleRng() * 2 - 1) * 1.2, recycleRng() * Math.PI * 2)
              );
              b.setTranslation({ x: nx, y: ny, z: nz }, true);
              b.setRotation({ x: nq.x, y: nq.y, z: nq.z, w: nq.w }, true);
              b.setLinvel({ x: 0, y: 0, z: speed }, true);
              d.prevPos.set(nx, ny, nz);
              d.prevQuat.copy(nq);
            }
          }

          // Small cells target velocities
          for (let i = 0; i < smallCount; i++) {
            const b = smallBodies[i];
            const d = smallData[i];
            const t = b.translation();
            const q = b.rotation();
            d.prevPos.set(t.x, t.y, t.z);
            d.prevQuat.set(q.x, q.y, q.z, q.w);

            const speed = S.particles.smallSpeed * 3.6 * d.pace;
            const wallX = Math.abs(t.x) > 18 ? -0.65 * (Math.abs(t.x) - 18) * Math.sign(t.x) : 0;
            const wallY = Math.abs(t.y) > 12.6 ? -0.65 * (Math.abs(t.y) - 12.6) * Math.sign(t.y) : 0;
            const tvx = dirCos * speed * 0.09 + Math.sin(0.4 * simTime + d.phase) * 0.47 * 0.42 + Math.sin(0.8 * simTime + 2 * d.phase) * 0.18 * 0.2 + wallX;
            const tvy = dirSin * speed * 0.09 + Math.cos(0.32 * simTime + d.phase) * 0.47 * 0.3 + Math.cos(0.7 * simTime + 2 * d.phase) * 0.18 * 0.16 + wallY;
            const lv = b.linvel();
            b.setLinvel({ x: lv.x + (tvx - lv.x) * blend, y: lv.y + (tvy - lv.y) * blend, z: lv.z + (speed - lv.z) * blend }, true);

            const av = b.angvel();
            b.setAngvel({
              x: av.x + (Math.sin(d.phase) * 0.55 - av.x) * spinBlend,
              y: av.y + (0.7 * Math.cos(d.phase) * 0.55 - av.y) * spinBlend,
              z: av.z + (0.55 * Math.sin(2 * d.phase) * 0.55 - av.z) * spinBlend,
            }, true);

            if (t.z > 20 + S.cell.radius * d.scale) {
              const nx = (recycleRng() * 2 - 1) * 11.5 * S.flow.spread;
              const ny = (recycleRng() * 2 - 1) * 7.5 * S.flow.spread;
              const nz = -58 - recycleRng() * 5;
              b.setTranslation({ x: nx, y: ny, z: nz }, true);
              d.prevPos.set(nx, ny, nz);
            }
          }

          // Hero damped spring tether
          const stiff = S.physics.heroReturn * S.physics.heroReturn;
          const damp = 2 * S.physics.heroDamping * S.physics.heroReturn;
          const ox = HERO_ANCHOR[0] - hPos.x;
          const oy = HERO_ANCHOR[1] - hPos.y;
          const oz = HERO_ANCHOR[2] - hPos.z;
          let hlx = hPrevLin.x + (ox * stiff - hPrevLin.x * damp) * dt;
          let hly = hPrevLin.y + (oy * stiff - hPrevLin.y * damp) * dt;
          let hlz = hPrevLin.z + (oz * stiff - hPrevLin.z * damp) * dt;

          tmpQuat.set(hRot.x, hRot.y, hRot.z, hRot.w);
          errQuat.copy(heroRestQuat).multiply(tmpQuat.clone().invert());
          if (errQuat.w < 0) errQuat.set(-errQuat.x, -errQuat.y, -errQuat.z, -errQuat.w);
          const halfAng = Math.acos(clamp(errQuat.w, -1, 1));
          const sinHalf = Math.sin(halfAng);
          const ax = sinHalf > 1e-5 ? (errQuat.x / sinHalf) * (2 * halfAng) : 0;
          const ay = sinHalf > 1e-5 ? (errQuat.y / sinHalf) * (2 * halfAng) : 0;
          const az = sinHalf > 1e-5 ? (errQuat.z / sinHalf) * (2 * halfAng) : 0;

          let hax = hPrevAng.x + (ax * stiff - hPrevAng.x * damp) * dt;
          let hay = hPrevAng.y + (ay * stiff - hPrevAng.y * damp) * dt;
          let haz = hPrevAng.z + (az * stiff - hPrevAng.z * damp) * dt;

          if (
            Math.hypot(ox, oy, oz) < 0.00015 &&
            2 * halfAng < 0.00015 &&
            Math.hypot(hlx, hly, hlz) < 0.001 &&
            Math.hypot(hax, hay, haz) < 0.001
          ) {
            heroBody.setTranslation({ x: HERO_ANCHOR[0], y: HERO_ANCHOR[1], z: HERO_ANCHOR[2] }, true);
            heroBody.setRotation({ x: heroRestQuat.x, y: heroRestQuat.y, z: heroRestQuat.z, w: heroRestQuat.w }, true);
            hlx = hly = hlz = hax = hay = haz = 0;
          }
          heroBody.setLinvel({ x: hlx, y: hly, z: hlz }, true);
          heroBody.setAngvel({ x: hax, y: hay, z: haz }, true);

          const beforeLin = { x: hlx, y: hly, z: hlz };
          const beforeAng = { x: hax, y: hay, z: haz };

          world.step(eventQueue);

          let heroImpacted = false;
          eventQueue.drainCollisionEvents((h1, h2, started) => {
            if (!started) return;
            if (h1 === heroCollider.handle || h2 === heroCollider.handle) {
              const other = h1 === heroCollider.handle ? h2 : h1;
              const idx = bodyHandleToStream.get(other);
              if (idx !== undefined) {
                const sd = streamData[idx];
                if (simTime - sd.lastHitTime > 0.5) {
                  sd.hitHero = true;
                  sd.lastHitTime = simTime;
                  heroImpacted = true;
                }
              }
            }
          });

          if (heroImpacted) {
            const afterLin = heroBody.linvel();
            const afterAng = heroBody.angvel();
            const dlx = (afterLin.x - beforeLin.x) * S.physics.heroImpact;
            const dly = (afterLin.y - beforeLin.y) * S.physics.heroImpact;
            const dlz = (afterLin.z - beforeLin.z) * S.physics.heroImpact;
            const dax = (afterAng.x - beforeAng.x) * S.physics.heroImpact;
            const day = (afterAng.y - beforeAng.y) * S.physics.heroImpact;
            const daz = (afterAng.z - beforeAng.z) * S.physics.heroImpact;

            const newLin = new THREE.Vector3(beforeLin.x + dlx, beforeLin.y + dly, beforeLin.z + dlz);
            if (newLin.length() > 2.5) newLin.setLength(2.5);
            const newAng = new THREE.Vector3(beforeAng.x + dax, beforeAng.y + day, beforeAng.z + daz);
            if (newAng.length() > 2.2) newAng.setLength(2.2);

            heroBody.setLinvel({ x: newLin.x, y: newLin.y, z: newLin.z }, true);
            heroBody.setAngvel({ x: newAng.x, y: newAng.y, z: newAng.z }, true);

            const mag = 2 * Math.hypot(dlx, dly, dlz) + Math.hypot(dax, day, daz);
            impactPulse = Math.min(1, Math.max(impactPulse, mag));
          }
          impactPulse *= Math.exp(-3.8 * dt);
        };

        const renderFrame = (now) => {
          if (disposed) return;
          rafId = requestAnimationFrame(renderFrame);

          const rawDt = Math.min((now - lastTime) / 1000, 0.05);
          lastTime = now;

          // Pause off-screen or when tab is hidden
          const track = trackRef?.current;
          let onScreen = true;
          let rawProgress = 0;
          const compactNow = isCompact();
          if (track) {
            const rect = track.getBoundingClientRect();
            onScreen = rect.bottom > 0 && rect.top < window.innerHeight;
            const scrollDist = compactNow
              ? Math.max(rect.height * 0.72, 1)
              : Math.max(track.offsetHeight - window.innerHeight, 1);
            rawProgress = clamp(-rect.top / scrollDist, 0, 1);
          }
          if (document.hidden || !onScreen) return;

          const pFactor = 1 - Math.exp(-11 * rawDt);
          if (Math.abs(rawProgress - scrollSmooth) < 0.0001) scrollSmooth = rawProgress;
          else scrollSmooth += (rawProgress - scrollSmooth) * pFactor;

          const centering = smoothstep(scrollSmooth, 0.1, 0.38);
          const retreat = 2.8 * smoothstep(scrollSmooth, 0.4, 0.72);
          const framing = compactNow ? 0 : smoothstep(scrollSmooth, 0.74, 1);

          const frameEl = frameRef?.current;
          if (frameEl) {
            const insetPx = 24 * framing;
            const sceneScale = compactNow
              ? 1
              : Math.max(1 - (2 * insetPx) / Math.max(curW, 1), 1 - (2 * insetPx) / Math.max(curH, 1));
            const contentScale = 16 / (16 + retreat);
            frameEl.style.setProperty("--hero-inset", `${insetPx.toFixed(2)}px`);
            frameEl.style.setProperty("--scene-scale", sceneScale.toFixed(5));
            frameEl.style.setProperty("--content-scale", contentScale.toFixed(5));
          }

          // Fixed physics steps
          accumulator = Math.min(accumulator + rawDt, 0.1);
          while (accumulator >= world.timestep) {
            stepPhysics(world.timestep);
            accumulator -= world.timestep;
          }
          const alpha = accumulator / world.timestep;

          // Update plasma dust
          const dArr = dustGeo.attributes.position.array;
          for (let i = 0; i < dustCount; i++) {
            const pace = dustPace[i];
            const phase = dustPhase[i];
            let bx = dustBase[i * 3] + rawDt * S.particles.speed * 0.13 * dirCos;
            let by = dustBase[i * 3 + 1] + rawDt * S.particles.speed * 0.13 * dirSin;
            let bz = dustBase[i * 3 + 2] + rawDt * S.particles.speed * pace * 3.6;
            if (bz > 18) {
              bx = (dustRng() * 2 - 1) * 15.5;
              by = (dustRng() * 2 - 1) * 10.5;
              bz = -58 - dustRng() * 5;
            }
            dustBase[i * 3] = bx;
            dustBase[i * 3 + 1] = by;
            dustBase[i * 3 + 2] = bz;
            dArr[i * 3] = bx + 0.6 * Math.sin(0.25 * simTime + phase);
            dArr[i * 3 + 1] = by + 0.36 * Math.cos(0.35 * simTime + phase);
            dArr[i * 3 + 2] = bz;
          }
          dustGeo.attributes.position.needsUpdate = true;

          // Smooth mouse parallax
          const ptrLerp = 1 - Math.exp(-rawDt / S.camera.parallaxSmoothing);
          smoothPtr.x += (targetPtr.x - smoothPtr.x) * ptrLerp;
          smoothPtr.y += (targetPtr.y - smoothPtr.y) * ptrLerp;
          const parScale = compactNow ? 0 : 1 - centering;
          camera.position.set(
            smoothPtr.x * S.camera.parallax * parScale,
            -smoothPtr.y * S.camera.parallax * 0.6 * parScale,
            16 + retreat
          );
          camera.lookAt(heroAnchorVec);

          const focusVal = S.camera.focus + retreat;
          bokehPass.uniforms.focus.value = focusVal;
          dustMat.uniforms.uFocus.value = focusVal;
          gradePass.uniforms.uTime.value = simTime;

          // Sync hero mesh
          const ht = heroBody.translation();
          const hr = heroBody.rotation();
          heroMesh.position.set(ht.x, ht.y, ht.z);
          heroMesh.quaternion.set(hr.x, hr.y, hr.z, hr.w);

          // Sync instanced stream cells
          for (let i = 0; i < streamCount; i++) {
            const d = streamData[i];
            const b = streamBodies[i];
            const t = b.translation();
            const q = b.rotation();
            tmpVec.copy(d.prevPos);
            tmpVec2.set(t.x, t.y, t.z);
            tmpVec.lerp(tmpVec2, alpha);
            tmpQuat.copy(d.prevQuat);
            tmpQuat2.set(q.x, q.y, q.z, q.w);
            tmpQuat.slerp(tmpQuat2, alpha);
            const gScale = d.scale * smoothstep(tmpVec.z, -56, -34);
            dummy.position.copy(tmpVec);
            dummy.quaternion.copy(tmpQuat);
            dummy.scale.setScalar(Math.max(0.001, gScale));
            dummy.updateMatrix();
            streamInst.setMatrixAt(i, dummy.matrix);
          }
          streamInst.instanceMatrix.needsUpdate = true;

          // Sync instanced small cells
          for (let i = 0; i < smallCount; i++) {
            const d = smallData[i];
            const b = smallBodies[i];
            const t = b.translation();
            const q = b.rotation();
            tmpVec.copy(d.prevPos);
            tmpVec2.set(t.x, t.y, t.z);
            tmpVec.lerp(tmpVec2, alpha);
            tmpQuat.copy(d.prevQuat);
            tmpQuat2.set(q.x, q.y, q.z, q.w);
            tmpQuat.slerp(tmpQuat2, alpha);
            const gScale = d.scale * smoothstep(tmpVec.z, -56, -34);
            dummy.position.copy(tmpVec);
            dummy.quaternion.copy(tmpQuat);
            dummy.scale.setScalar(Math.max(0.001, gScale));
            dummy.updateMatrix();
            smallInst.setMatrixAt(i, dummy.matrix);
          }
          smallInst.instanceMatrix.needsUpdate = true;

          // Composer render pass (with bokeh, bloom, grade)
          composer.render(rawDt);

          // Rebuild depth buffer cleanly & render sharp vision overlay occluded by nearer cells
          overlay.update(heroMesh, camera, simTime, impactPulse);
          renderer.clearDepth();
          const savedBg = scene.background;
          const savedDust = dustPoints.visible;
          scene.background = null;
          dustPoints.visible = false;
          const gl = renderer.getContext();
          gl.colorMask(false, false, false, false);
          renderer.render(scene, camera);
          gl.colorMask(true, true, true, true);
          scene.background = savedBg;
          dustPoints.visible = savedDust;
          renderer.render(overlay.scene, camera);
        };

        onProgress?.(90);
        renderFrame(performance.now());
        onProgress?.(100);
        onReady?.();

        return () => {
          window.removeEventListener("pointermove", onPointerMove);
          document.removeEventListener("pointerleave", onPointerLeave);
          window.removeEventListener("resize", onResize);
          canvas.removeEventListener("webglcontextlost", handleContextLost);
          if (canvas.parentNode === container) container.removeChild(canvas);
        };
      } catch (err) {
        console.error("CardioLab 3D scene error:", err);
        onError?.(err);
      }
    }

    let cleanupEvents = null;
    init().then((fn) => {
      cleanupEvents = fn || null;
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      cleanupEvents?.();
      overlay?.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      membraneTex?.dispose();
      bgTex?.dispose();
      envRT?.dispose();
      composer?.dispose();
      renderer?.dispose();
      eventQueue?.free?.();
      world?.free?.();
    };
  }, [frameRef, trackRef, onProgress, onReady, onError, onContextLost]);

  return <div ref={containerRef} className="scene-container" />;
}
