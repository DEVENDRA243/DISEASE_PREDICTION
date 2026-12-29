import * as THREE from "three";

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function smoothstep(x, edge0, edge1) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function clamp(x, lo, hi) {
  return Math.max(lo, Math.min(hi, x));
}

export function buildCellGeometry(S, R, cellCfg) {
  const { radius, thickness, dent, rim, asymmetry } = cellCfg;
  const positions = [];
  const colors = [];
  const uvs = [];
  const indices = [];

  for (let j = 0; j <= R; j++) {
    const phi = (Math.PI * j) / R;
    const r = Math.sin(phi);
    const profile =
      1 - dent + dent * ((2.2 + 0.9 * rim) * r * r - (0.8 + 0.5 * rim) * Math.pow(r, 4));
    const halfH = thickness * Math.cos(phi) * profile;
    const occ = 1 - dent * 0.68 * (1 - smoothstep(r, 0.12, 0.88));

    for (let i = 0; i <= S; i++) {
      const theta = (2 * Math.PI * i) / S;
      const irreg =
        asymmetry *
        (0.46 * Math.sin(3 * theta + 0.4) +
          0.26 * Math.cos(5 * theta - 2 * phi) +
          0.18 * Math.sin(9 * theta + 3 * phi));
      const d = radius * r * (1 + irreg * r);
      const x = d * Math.cos(theta);
      const y = d * Math.sin(theta);
      const z = halfH * (1 + 0.6 * irreg) + asymmetry * 0.16 * r * r * Math.sin(4 * theta + 2 * phi);
      positions.push(x, y, z);
      colors.push(occ, occ, occ);
      uvs.push(i / S, j / R);
    }
  }

  const row = S + 1;
  for (let j = 0; j < R; j++) {
    for (let i = 0; i < S; i++) {
      const a = j * row + i;
      const b = a + 1;
      const c = (j + 1) * row + i;
      const d = c + 1;
      if (j !== 0) indices.push(a, c, b);
      if (j !== R - 1) indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();

  // Average normals across seam and snap poles
  const norm = geom.getAttribute("normal");
  const nArr = norm.array;
  for (let j = 1; j < R; j++) {
    const a = j * row * 3;
    const b = (j * row + S) * 3;
    const nx = nArr[a] + nArr[b];
    const ny = nArr[a + 1] + nArr[b + 1];
    const nz = nArr[a + 2] + nArr[b + 2];
    const len = Math.hypot(nx, ny, nz) || 1;
    nArr[a] = nArr[b] = nx / len;
    nArr[a + 1] = nArr[b + 1] = ny / len;
    nArr[a + 2] = nArr[b + 2] = nz / len;
  }
  for (let i = 0; i <= S; i++) {
    const top = i * 3;
    const bot = (R * row + i) * 3;
    nArr[top] = 0;
    nArr[top + 1] = 0;
    nArr[top + 2] = 1;
    nArr[bot] = 0;
    nArr[bot + 1] = 0;
    nArr[bot + 2] = -1;
  }
  norm.needsUpdate = true;
  return geom;
}

export function getCellSurfaceDepth(cellCfg) {
  const { thickness, dent, rim } = cellCfg;
  let maxH = 0;
  for (let k = 0; k <= 128; k++) {
    const phi = (Math.PI * 0.5 * k) / 128;
    const r = Math.sin(phi);
    const profile =
      1 - dent + dent * ((2.2 + 0.9 * rim) * r * r - (0.8 + 0.5 * rim) * Math.pow(r, 4));
    const h = Math.abs(thickness * Math.cos(phi) * profile);
    if (h > maxH) maxH = h;
  }
  return maxH;
}

export function buildCellHullPoints(cellCfg) {
  const { radius, thickness, dent, rim } = cellCfg;
  const pts = [0, 0, thickness * (1 - dent), 0, 0, -thickness * (1 - dent)];
  const rings = 9;
  const segs = 16;
  for (let j = 1; j < rings; j++) {
    const phi = (Math.PI * j) / rings;
    const r = Math.sin(phi);
    const profile =
      1 - dent + dent * ((2.2 + 0.9 * rim) * r * r - (0.8 + 0.5 * rim) * Math.pow(r, 4));
    const z = thickness * Math.cos(phi) * profile;
    const d = radius * r;
    for (let i = 0; i < segs; i++) {
      const theta = (2 * Math.PI * i) / segs;
      pts.push(d * Math.cos(theta), d * Math.sin(theta), z);
    }
  }
  return new Float32Array(pts);
}

export function createMembraneTexture(size = 512, seed = 91) {
  const rng = mulberry32(seed);
  const octaves = [
    { grid: 8, weight: 0.18 },
    { grid: 24, weight: 0.23 },
    { grid: 64, weight: 0.3 },
    { grid: 160, weight: 0.29 },
  ];
  const lattices = octaves.map(({ grid }) => {
    const arr = new Float32Array(grid * grid);
    for (let i = 0; i < arr.length; i++) arr[i] = rng();
    return { grid, arr };
  });

  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let val = 0;
      for (let o = 0; o < octaves.length; o++) {
        const { grid, arr } = lattices[o];
        const gx = u * grid;
        const gy = v * grid;
        const x0 = Math.floor(gx) % grid;
        const y0 = Math.floor(gy) % grid;
        const x1 = (x0 + 1) % grid;
        const y1 = (y0 + 1) % grid;
        const fx = gx - Math.floor(gx);
        const fy = gy - Math.floor(gy);
        const sx = fx * fx * (3 - 2 * fx);
        const sy = fy * fy * (3 - 2 * fy);
        const a = arr[y0 * grid + x0];
        const b = arr[y0 * grid + x1];
        const c = arr[y1 * grid + x0];
        const d = arr[y1 * grid + x1];
        const n = a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
        val += n * octaves[o].weight;
      }
      const byte = Math.max(0, Math.min(255, Math.round(val * 255)));
      const idx = (y * size + x) * 4;
      data[idx] = byte;
      data[idx + 1] = byte;
      data[idx + 2] = byte;
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function createCellMaterial(baseHex, membraneTex, settings, cacheKey) {
  const { cell, light } = settings;
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(baseHex),
    roughness: cell.roughness,
    metalness: 0,
    clearcoat: cell.clearcoat,
    clearcoatRoughness: 0.3,
    sheen: cell.sheen,
    sheenColor: new THREE.Color("#f76579"),
    sheenRoughness: 0.6,
    envMapIntensity: light.reflection,
    vertexColors: true,
  });

  mat.customProgramCacheKey = () => `cardiolab-rbc-${cacheKey}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uMembrane = { value: membraneTex };
    shader.uniforms.uTexStrength = { value: cell.texture };
    shader.uniforms.uTexScale = { value: cell.textureScale };
    shader.uniforms.uScatter = { value: cell.scatter };

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vObjPos;
        varying vec3 vObjNormal;`
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vObjPos = position;
        vObjNormal = normalize(normal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D uMembrane;
        uniform float uTexStrength;
        uniform float uTexScale;
        uniform float uScatter;
        varying vec3 vObjPos;
        varying vec3 vObjNormal;
        float sampleTriplanar(vec3 p, vec3 n) {
          vec3 w = pow(abs(n), vec3(4.0));
          w /= max(dot(w, vec3(1.0)), 1e-4);
          float sx = texture2D(uMembrane, p.yz).r;
          float sy = texture2D(uMembrane, p.zx).r;
          float sz = texture2D(uMembrane, p.xy).r;
          return sx * w.x + sy * w.y + sz * w.z;
        }`
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        float mAlbedo = sampleTriplanar(vObjPos * (uTexScale * 0.23), normalize(vObjNormal));
        diffuseColor.rgb *= mix(1.0, 0.72 + 0.5 * mAlbedo, min(3.0 * uTexStrength, 1.0));`
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        float hBump = sampleTriplanar(vObjPos * uTexScale, normalize(vObjNormal));
        vec3 dpx = dFdx(vViewPosition);
        vec3 dpy = dFdy(vViewPosition);
        float dhx = dFdx(hBump);
        float dhy = dFdy(hBump);
        vec3 r1 = cross(dpy, normal);
        vec3 r2 = cross(normal, dpx);
        float det = dot(dpx, r1);
        if (abs(det) > 1e-6) {
          vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
          normal = normalize(abs(det) * normal - uTexStrength * 14.0 * grad);
        }`
      )
      .replace(
        "#include <opaque_fragment>",
        `vec3 viewDirS = normalize(vViewPosition);
        float fresnelS = pow(1.0 - clamp(dot(normal, viewDirS), 0.0, 1.0), 2.6);
        vec3 backLightDir = normalize(vec3(0.6, 0.8, -0.5));
        float backS = pow(clamp(dot(-normal, backLightDir), 0.0, 1.0), 2.0);
        outgoingLight += vec3(0.7, 0.018, 0.035) * uScatter * (0.4 * fresnelS + 0.24 * backS);
        #include <opaque_fragment>`
      );
  };
  return mat;
}

export function createEnvironmentMap(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color("#10151b");

  const makeCard = (hex, intensity, pos, w, h) => {
    const color = new THREE.Color(hex).multiplyScalar(intensity);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })
    );
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
  };

  makeCard("#d6f1fa", 3.0, [7, 9, 4], 9, 5);
  makeCard("#ec2942", 2.0, [-7, -3, 3], 7, 8);
  makeCard("#9edfea", 2.5, [5, 4, -8], 5, 9);

  const envRT = pmrem.fromScene(envScene, 0.035);
  envScene.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) obj.material.dispose();
  });
  pmrem.dispose();
  return envRT;
}

export function createBackgroundTexture(settings) {
  const { light, effects } = settings;
  const W = 1536;
  const H = 864;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = effects.bg;
  ctx.fillRect(0, 0, W, H);

  const addGlow = (hex, cx, cy, radius, alpha) => {
    const c = new THREE.Color(hex);
    const r = Math.round(c.r * 255);
    const g = Math.round(c.g * 255);
    const b = Math.round(c.b * 255);
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    grad.addColorStop(0, `rgba(${r},${g},${b},${alpha})`);
    grad.addColorStop(0.45, `rgba(${r},${g},${b},${alpha * 0.4})`);
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  };

  addGlow(light.rimColor, 1450, -80, 1250, 0.7125);
  addGlow(light.keyColor, 1630, 100, 620, 0.6375);
  addGlow(light.fillColor, 90, 690, 820, 0.316);
  addGlow("#0b0d15", 730, 770, 550, 0.6);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export const GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uChromatic: { value: 0.0006 },
    uSaturation: { value: 1.08 },
    uVignette: { value: 0.36 },
    uGrain: { value: 0.025 },
    uTime: { value: 0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uChromatic;
    uniform float uSaturation;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uTime;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 offset = (vUv - 0.5) * uChromatic;
      float r = texture2D(tDiffuse, vUv + offset).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv - offset).b;
      vec3 col = vec3(r, g, b);

      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(lum), col, uSaturation);

      vec2 vigUv = (vUv - 0.5) * vec2(1.05, 1.0);
      float v = smoothstep(0.18, 0.73, length(vigUv));
      col *= (1.0 - uVignette * v);

      float n = hash12(vUv * 1200.0 + fract(uTime * 13.7) * 511.0);
      col += (n - 0.5) * uGrain * 0.25;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};
