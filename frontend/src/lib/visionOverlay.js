import * as THREE from "three";
import { mulberry32, smoothstep, clamp } from "./bloodGeometry";

const GLYPH_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ+-./: ";

function createGlyphAtlas() {
  const cols = 14;
  const rows = Math.ceil(GLYPH_CHARS.length / cols);
  const cellW = 48;
  const cellH = 64;
  const canvas = document.createElement("canvas");
  canvas.width = cols * cellW;
  canvas.height = rows * cellH;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#ffffff";
  ctx.font = '600 44px "Courier New", monospace';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const map = {};
  for (let i = 0; i < GLYPH_CHARS.length; i++) {
    const ch = GLYPH_CHARS[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    ctx.fillText(ch, col * cellW + cellW / 2, row * cellH + cellH / 2 + 2);
    const u0 = col / cols;
    const u1 = (col + 1) / cols;
    const v1 = 1 - row / rows;
    const v0 = 1 - (row + 1) / rows;
    map[ch] = [u0, v0, u1, v1];
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return { tex, map };
}

class TextBatch {
  constructor(maxChars, atlas) {
    this.maxChars = maxChars;
    this.atlas = atlas;
    this.positions = new Float32Array(maxChars * 6 * 3);
    this.uvs = new Float32Array(maxChars * 6 * 2);
    this.geom = new THREE.BufferGeometry();
    this.geom.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    this.geom.setAttribute("uv", new THREE.BufferAttribute(this.uvs, 2));
    this.mat = new THREE.MeshBasicMaterial({
      map: atlas.tex,
      color: 0xffffff,
      transparent: true,
      opacity: 1,
      toneMapped: false,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this.geom, this.mat);
    this.mesh.frustumCulled = false;
    this.cursor = 0;
  }

  reset() {
    this.cursor = 0;
  }

  push(text, x, y, glyphW, glyphH, align = "left") {
    const upper = text.toUpperCase();
    let startX = x;
    if (align === "right") startX = x - upper.length * glyphW;
    for (let i = 0; i < upper.length; i++) {
      if (this.cursor >= this.maxChars) break;
      const uv = this.atlas.map[upper[i]] || this.atlas.map[" "];
      const x0 = startX + i * glyphW;
      const x1 = x0 + glyphW;
      const y0 = y;
      const y1 = y + glyphH;

      const p = this.cursor * 18;
      this.positions[p] = x0; this.positions[p + 1] = y0; this.positions[p + 2] = 0;
      this.positions[p + 3] = x1; this.positions[p + 4] = y0; this.positions[p + 5] = 0;
      this.positions[p + 6] = x1; this.positions[p + 7] = y1; this.positions[p + 8] = 0;
      this.positions[p + 9] = x0; this.positions[p + 10] = y0; this.positions[p + 11] = 0;
      this.positions[p + 12] = x1; this.positions[p + 13] = y1; this.positions[p + 14] = 0;
      this.positions[p + 15] = x0; this.positions[p + 16] = y1; this.positions[p + 17] = 0;

      const u = this.cursor * 12;
      this.uvs[u] = uv[0]; this.uvs[u + 1] = uv[1];
      this.uvs[u + 2] = uv[2]; this.uvs[u + 3] = uv[1];
      this.uvs[u + 4] = uv[2]; this.uvs[u + 5] = uv[3];
      this.uvs[u + 6] = uv[0]; this.uvs[u + 7] = uv[1];
      this.uvs[u + 8] = uv[2]; this.uvs[u + 9] = uv[3];
      this.uvs[u + 10] = uv[0]; this.uvs[u + 11] = uv[3];

      this.cursor++;
    }
  }

  commit(opacity) {
    this.geom.setDrawRange(0, this.cursor * 6);
    this.geom.attributes.position.needsUpdate = true;
    this.geom.attributes.uv.needsUpdate = true;
    this.mat.opacity = opacity;
  }

  dispose() {
    this.geom.dispose();
    this.mat.dispose();
  }
}

function fmtSigned(v) {
  const s = v >= 0 ? "+" : "-";
  return `${s}${Math.abs(v).toFixed(2)}`;
}

export class VisionOverlay {
  constructor(settings, surfaceDepth) {
    this.settings = settings;
    this.R = settings.cell.radius;
    this.h = this.R * settings.vision.margin;
    this.offsetZ = surfaceDepth + settings.vision.offset;
    this.scene = new THREE.Scene();
    this.root = new THREE.Group();
    this.plane = new THREE.Group();
    this.plane.position.z = this.offsetZ;
    this.root.add(this.plane);
    this.scene.add(this.root);
    this.frontFacing = true;

    this.atlas = createGlyphAtlas();
    this.materials = [];
    this.geometries = [];

    const makeLineMat = (opacity) => {
      const m = new THREE.LineBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity,
        toneMapped: false,
        depthTest: true,
        depthWrite: false,
      });
      this.materials.push(m);
      return m;
    };

    const addLines = (verts, mat) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
      this.geometries.push(g);
      const l = new THREE.LineSegments(g, mat);
      l.frustumCulled = false;
      this.plane.add(l);
      return l;
    };

    // 1. Dashed square frame
    const h = this.h;
    const dash = h / 65;
    const frameVerts = [];
    const addDashedEdge = (x0, y0, x1, y1, periodMult) => {
      const len = Math.hypot(x1 - x0, y1 - y0);
      const dx = (x1 - x0) / len;
      const dy = (y1 - y0) / len;
      const step = dash * periodMult;
      for (let d = 0; d < len; d += step) {
        const end = Math.min(d + dash, len);
        frameVerts.push(x0 + dx * d, y0 + dy * d, 0, x0 + dx * end, y0 + dy * end, 0);
      }
    };
    addDashedEdge(-h, h, h, h, 3);
    addDashedEdge(-h, -h, h, -h, 3);
    addDashedEdge(h, -h, h, h, 4);
    addDashedEdge(-h, -h, -h, h, 4);
    this.frameMat = makeLineMat(0.27);
    addLines(frameVerts, this.frameMat);

    // 2. Rulers (121 outward ticks top/bottom) + corner brackets
    const rulerVerts = [];
    for (let i = 0; i <= 120; i++) {
      const x = -h + (2 * h * i) / 120;
      const tLen = i % 10 === 0 ? 0.055 * h : i % 5 === 0 ? 0.033 * h : 0.015 * h;
      rulerVerts.push(x, h, 0, x, h + tLen, 0);
      rulerVerts.push(x, -h, 0, x, -h - tLen, 0);
    }
    const cLen = 0.085 * h;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        rulerVerts.push(sx * h, sy * h, 0, sx * (h - cLen), sy * h, 0);
        rulerVerts.push(sx * h, sy * h, 0, sx * h, sy * (h - cLen), 0);
      }
    }
    this.rulerMat = makeLineMat(0.72);
    addLines(rulerVerts, this.rulerMat);

    // 3. Dynamic markers (7 points)
    this.rng = mulberry32(513);
    this.markerCount = 7;
    this.markers = [];
    for (let i = 0; i < this.markerCount; i++) {
      const angle = (2 * Math.PI * i) / this.markerCount + 0.1;
      const rad = 0.68 * this.R;
      const x = Math.cos(angle) * rad;
      const y = Math.sin(angle) * rad;
      this.markers.push({
        x,
        y,
        sx: x,
        sy: y,
        tx: x,
        ty: y,
        startT: 0,
        dur: 2 + this.rng() * 3,
        phase: this.rng() * Math.PI * 2,
      });
    }

    this.markerVerts = new Float32Array(this.markerCount * 8 * 2 * 3);
    const mGeom = new THREE.BufferGeometry();
    mGeom.setAttribute("position", new THREE.BufferAttribute(this.markerVerts, 3));
    this.geometries.push(mGeom);
    this.markerMat = makeLineMat(0.95);
    const mLines = new THREE.LineSegments(mGeom, this.markerMat);
    mLines.frustumCulled = false;
    this.plane.add(mLines);

    // 4. Nearest-2 links
    this.linkVerts = new Float32Array(this.markerCount * 2 * 2 * 3);
    const lGeom = new THREE.BufferGeometry();
    lGeom.setAttribute("position", new THREE.BufferAttribute(this.linkVerts, 3));
    this.geometries.push(lGeom);
    this.linkMat = makeLineMat(0.52);
    this.linkLines = new THREE.LineSegments(lGeom, this.linkMat);
    this.linkLines.frustumCulled = false;
    this.plane.add(this.linkLines);

    // 5. Leader lines
    this.leaderVerts = new Float32Array(this.markerCount * 2 * 3);
    const ldGeom = new THREE.BufferGeometry();
    ldGeom.setAttribute("position", new THREE.BufferAttribute(this.leaderVerts, 3));
    this.geometries.push(ldGeom);
    this.leaderMat = makeLineMat(0.55);
    this.leaderLines = new THREE.LineSegments(ldGeom, this.leaderMat);
    this.leaderLines.frustumCulled = false;
    this.plane.add(this.leaderLines);

    // 6. Horizontal scan chord
    this.scanVerts = new Float32Array(4 * 3);
    const sGeom = new THREE.BufferGeometry();
    sGeom.setAttribute("position", new THREE.BufferAttribute(this.scanVerts, 3));
    this.geometries.push(sGeom);
    this.scanMat = makeLineMat(0.33);
    const sLines = new THREE.LineSegments(sGeom, this.scanMat);
    sLines.frustumCulled = false;
    this.plane.add(sLines);

    // 7. Label backdrops
    this.bgVerts = new Float32Array(this.markerCount * 6 * 3);
    const bgGeom = new THREE.BufferGeometry();
    bgGeom.setAttribute("position", new THREE.BufferAttribute(this.bgVerts, 3));
    this.geometries.push(bgGeom);
    this.bgMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.17,
      toneMapped: false,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.materials.push(this.bgMat);
    const bgMesh = new THREE.Mesh(bgGeom, this.bgMat);
    bgMesh.frustumCulled = false;
    this.plane.add(bgMesh);

    // 8. Text batch (labels + captions)
    this.textBatch = new TextBatch(360, this.atlas);
    this.plane.add(this.textBatch.mesh);

    this._localCam = new THREE.Vector3();
    this._invMat = new THREE.Matrix4();
    this._euler = new THREE.Euler(0, 0, 0, "YXZ");
  }

  update(heroObj, camera, sceneTime, impactPulse) {
    this.root.position.copy(heroObj.position);
    this.root.quaternion.copy(heroObj.quaternion);
    this.root.scale.copy(heroObj.scale);
    this.root.updateMatrixWorld(true);

    // Flip plane toward camera with hysteresis ±0.3
    this._invMat.copy(this.root.matrixWorld).invert();
    this._localCam.copy(camera.position).applyMatrix4(this._invMat);
    if (this.frontFacing && this._localCam.z < -0.3) {
      this.frontFacing = false;
      this.plane.position.z = -this.offsetZ;
      this.plane.rotation.y = Math.PI;
    } else if (!this.frontFacing && this._localCam.z > 0.3) {
      this.frontFacing = true;
      this.plane.position.z = this.offsetZ;
      this.plane.rotation.y = 0;
    }

    const a = Math.min(1, 1 + 0.2 * impactPulse);
    this.frameMat.opacity = 0.27 * a;
    this.rulerMat.opacity = 0.72 * a;
    this.markerMat.opacity = 0.95 * a;
    this.linkMat.opacity = 0.52 * a;
    this.leaderMat.opacity = 0.55 * a;
    this.scanMat.opacity = 0.33 * a;
    this.bgMat.opacity = 0.17 * a;

    // Update marker positions in analysis time (2x scene time)
    const T = sceneTime * 2;
    const Tq = Math.floor(T * 9) / 9;
    const sector = (2 * Math.PI) / this.markerCount;
    const bSize = 0.0737;
    const arm = bSize * 0.52;
    const h = this.h;

    let mv = 0;
    for (let i = 0; i < this.markerCount; i++) {
      const m = this.markers[i];
      if (T >= m.startT + m.dur) {
        m.sx = m.x;
        m.sy = m.y;
        m.startT = T;
        m.dur = 2 + this.rng() * 3;
        const ang = i * sector + (this.rng() * 2 - 1) * sector * 0.4;
        const rad = (0.4 + this.rng() * 0.5) * this.R;
        m.tx = Math.cos(ang) * rad;
        m.ty = Math.sin(ang) * rad;
      }
      const u = smoothstep(T - m.startT, 0, m.dur);
      m.x = m.sx + (m.tx - m.sx) * u;
      m.y = m.sy + (m.ty - m.sy) * u;

      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          const cx = m.x + sx * bSize;
          const cy = m.y + sy * bSize;
          this.markerVerts[mv++] = cx;
          this.markerVerts[mv++] = cy;
          this.markerVerts[mv++] = 0;
          this.markerVerts[mv++] = cx - sx * arm;
          this.markerVerts[mv++] = cy;
          this.markerVerts[mv++] = 0;
          this.markerVerts[mv++] = cx;
          this.markerVerts[mv++] = cy;
          this.markerVerts[mv++] = 0;
          this.markerVerts[mv++] = cx;
          this.markerVerts[mv++] = cy - sy * arm;
          this.markerVerts[mv++] = 0;
        }
      }
    }
    this.plane.children[2].geometry.attributes.position.needsUpdate = true;

    // Nearest-2 marker links (deduplicated)
    const pairs = new Set();
    let lv = 0;
    for (let i = 0; i < this.markerCount; i++) {
      const dists = [];
      for (let j = 0; j < this.markerCount; j++) {
        if (i === j) continue;
        const dx = this.markers[i].x - this.markers[j].x;
        const dy = this.markers[i].y - this.markers[j].y;
        dists.push([dx * dx + dy * dy, j]);
      }
      dists.sort((a1, b1) => a1[0] - b1[0]);
      for (let k = 0; k < 2; k++) {
        const j = dists[k][1];
        const key = i < j ? `${i}-${j}` : `${j}-${i}`;
        if (pairs.has(key)) continue;
        pairs.add(key);
        this.linkVerts[lv++] = this.markers[i].x;
        this.linkVerts[lv++] = this.markers[i].y;
        this.linkVerts[lv++] = 0;
        this.linkVerts[lv++] = this.markers[j].x;
        this.linkVerts[lv++] = this.markers[j].y;
        this.linkVerts[lv++] = 0;
      }
    }
    this.linkLines.geometry.setDrawRange(0, lv / 3);
    this.linkLines.geometry.attributes.position.needsUpdate = true;

    // Horizontal scan chord
    const syScan = Math.sin(0.8 * T) * this.R;
    const halfChord = Math.sqrt(Math.max(0.01, this.R * this.R - syScan * syScan));
    const halfChord2 = halfChord * 0.98;
    this.scanVerts[0] = -halfChord; this.scanVerts[1] = syScan; this.scanVerts[2] = 0;
    this.scanVerts[3] = halfChord; this.scanVerts[4] = syScan; this.scanVerts[5] = 0;
    this.scanVerts[6] = -halfChord2; this.scanVerts[7] = syScan + 0.017; this.scanVerts[8] = 0;
    this.scanVerts[9] = halfChord2; this.scanVerts[10] = syScan + 0.017; this.scanVerts[11] = 0;
    this.plane.children[5].geometry.attributes.position.needsUpdate = true;

    // Labels with collision avoidance
    this.textBatch.reset();
    const gH = 0.11;
    const gW = 0.066;
    const placed = [];
    let ldv = 0;
    let bgv = 0;

    for (let i = 0; i < this.markerCount; i++) {
      const m = this.markers[i];
      const vVal = 0.18 * Math.sin(0.7 * Tq + m.phase);
      const label = `${String(i + 1).padStart(2, "0")} ${fmtSigned(m.x / this.R)} ${fmtSigned(
        m.y / this.R
      )} ${fmtSigned(vVal)}`;
      const textW = label.length * gW;
      const boxW = textW + 0.035;
      const lx = clamp(m.x + 1.6 * bSize, -h + 0.04, h - boxW - 0.04);
      let ly = clamp(m.y + 1.3 * bSize, -h + 0.04, h - gH - 0.04);
      let moved = false;

      for (let step = 1; step <= 8; step++) {
        const collides = placed.some(
          (p) => lx < p.x + p.w + 0.03 && lx + boxW + 0.03 > p.x && ly < p.y + p.h + 0.02 && ly + gH + 0.02 > p.y
        );
        if (!collides) break;
        const dir = step % 2 === 1 ? 1 : -1;
        const mag = Math.ceil(step / 2) * gH * 1.55;
        ly = clamp(m.y + 1.3 * bSize + dir * mag, -h + 0.04, h - gH - 0.04);
        moved = true;
      }
      placed.push({ x: lx, y: ly, w: boxW, h: gH });

      // Backdrop rect
      const bx0 = lx - 0.0175;
      const bx1 = bx0 + boxW;
      const by0 = ly;
      const by1 = ly + gH;
      this.bgVerts[bgv++] = bx0; this.bgVerts[bgv++] = by0; this.bgVerts[bgv++] = 0;
      this.bgVerts[bgv++] = bx1; this.bgVerts[bgv++] = by0; this.bgVerts[bgv++] = 0;
      this.bgVerts[bgv++] = bx1; this.bgVerts[bgv++] = by1; this.bgVerts[bgv++] = 0;
      this.bgVerts[bgv++] = bx0; this.bgVerts[bgv++] = by0; this.bgVerts[bgv++] = 0;
      this.bgVerts[bgv++] = bx1; this.bgVerts[bgv++] = by1; this.bgVerts[bgv++] = 0;
      this.bgVerts[bgv++] = bx0; this.bgVerts[bgv++] = by1; this.bgVerts[bgv++] = 0;

      if (moved) {
        this.leaderVerts[ldv++] = m.x;
        this.leaderVerts[ldv++] = m.y;
        this.leaderVerts[ldv++] = 0;
        this.leaderVerts[ldv++] = lx;
        this.leaderVerts[ldv++] = ly + gH * 0.5;
        this.leaderVerts[ldv++] = 0;
      }

      this.textBatch.push(label, lx, ly, gW, gH, "left");
    }
    this.plane.children[6].geometry.attributes.position.needsUpdate = true;
    this.leaderLines.geometry.setDrawRange(0, ldv / 3);
    this.leaderLines.geometry.attributes.position.needsUpdate = true;

    // Captions
    this._euler.setFromQuaternion(heroObj.quaternion, "YXZ");
    const yawDeg = THREE.MathUtils.radToDeg(this._euler.y);
    const capH = gH * 0.83;
    const capW = gW * 0.83;
    const frames = String(Math.floor(sceneTime * 24)).padStart(6, "0");
    const yawStr = `${yawDeg >= 0 ? "+" : "-"}${Math.abs(yawDeg).toFixed(2).padStart(5, "0")}`;
    this.textBatch.push(`MEMBRANE 01 / ORBIT ${yawStr}`, -h, h + 0.12, capW, capH, "left");
    this.textBatch.push(`${frames} FRAMES  07 PTS`, -h, -h - 0.19, capW, capH, "left");
    this.textBatch.push(
      impactPulse > 0.15 ? "IMPACT / TRACKING" : "LIVE / TRACKING",
      h,
      -h - 0.19,
      gW * 0.75,
      gH * 0.75,
      "right"
    );

    this.textBatch.commit(a);
  }

  dispose() {
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
    this.textBatch.dispose();
    this.atlas.tex.dispose();
  }
}
