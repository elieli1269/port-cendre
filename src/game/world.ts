import * as THREE from "three";
import { BLOCKS, RACETRACK_PATH, RACETRACK_CHECKPOINTS, AIRPORT, CAFE, CAFE_SEATS, POLICE_STATION, HOUSE, WORLD, type Block } from "@/game/layout";

export type Box3 = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
};

export type NavNode = { x: number; z: number; links: number[] };

export type Medkit = {
  x: number;
  z: number;
  mesh: THREE.Group;
  ready: boolean;
  timer: number;
};

export type City = {
  colliders: Box3[];
  los: Box3[];
  nav: NavNode[];
  medkits: Medkit[];
  rain: THREE.BufferAttribute;
  cafeDoor: THREE.Group;
  cafeDoorCollider: Box3;
  policeDoor: THREE.Group;
  policeDoorCollider: Box3;
  waterMeshes: THREE.Mesh[];
  tvScreenMesh: THREE.Mesh;
  tableRemoteMesh: THREE.Group;
};

export function resolveCircle(x: number, z: number, r: number, boxes: Box3[]) {
  for (let pass = 0; pass < 3; pass++) {
    for (const b of boxes) {
      const cx = Math.max(b.minX, Math.min(b.maxX, x));
      const cz = Math.max(b.minZ, Math.min(b.maxZ, z));
      let dx = x - cx;
      let dz = z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 < 1e-10) {
        const left = x - b.minX;
        const right = b.maxX - x;
        const north = z - b.minZ;
        const south = b.maxZ - z;
        const m = Math.min(left, right, north, south);
        if (m === left) x = b.minX - r;
        else if (m === right) x = b.maxX + r;
        else if (m === north) z = b.minZ - r;
        else z = b.maxZ + r;
        continue;
      }
      const d = Math.sqrt(d2);
      const pen = r - d;
      x += (dx / d) * pen;
      z += (dz / d) * pen;
    }
  }
  return { x, z };
}

function raySlab(
  o1: number,
  d1: number,
  min1: number,
  max1: number,
  o2: number,
  d2: number,
  min2: number,
  max2: number,
  o3: number,
  d3: number,
  min3: number,
  max3: number,
): number | null {
  let tmin = 0;
  let tmax = 1e9;
  const axes: [number, number, number, number][] = [
    [o1, d1, min1, max1],
    [o2, d2, min2, max2],
    [o3, d3, min3, max3],
  ];
  for (const [o, d, mn, mx] of axes) {
    if (Math.abs(d) < 1e-8) {
      if (o < mn || o > mx) return null;
      continue;
    }
    let t1 = (mn - o) / d;
    let t2 = (mx - o) / d;
    if (t1 > t2) {
      const s = t1;
      t1 = t2;
      t2 = s;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  if (tmax < 0) return null;
  return tmin >= 0 ? tmin : tmax;
}

export function nearestBox(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  boxes: Box3[],
  maxT: number,
) {
  let best: number | null = null;
  for (const b of boxes) {
    const t = raySlab(ox, dx, b.minX, b.maxX, oy, dy, b.minY, b.maxY, oz, dz, b.minZ, b.maxZ);
    if (t !== null && t > 0.02 && t < maxT && (best === null || t < best)) best = t;
  }
  return best;
}

export function raySphere(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  cx: number,
  cy: number,
  cz: number,
  r: number,
) {
  const lx = cx - ox;
  const ly = cy - oy;
  const lz = cz - oz;
  const tca = lx * dx + ly * dy + lz * dz;
  if (tca < 0) return null;
  const d2 = lx * lx + ly * ly + lz * lz - tca * tca;
  const r2 = r * r;
  if (d2 > r2) return null;
  const t = tca - Math.sqrt(r2 - d2);
  return t > 0.02 ? t : null;
}

export function losClear(x0: number, z0: number, x1: number, z1: number, boxes: Box3[]) {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 0.08) return true;
  const invx = dx / len;
  const invz = dz / len;
  for (const b of boxes) {
    const t = raySlab(x0, invx, b.minX, b.maxX, 0, 0, -1, 1, z0, invz, b.minZ, b.maxZ);
    if (t !== null && t > 0.15 && t < len - 0.15) return false;
  }
  return true;
}

function makeAsphaltTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new THREE.CanvasTexture(canvas);
  const img = ctx.createImageData(512, 512);
  for (let i = 0; i < 512 * 512; i++) {
    const n = 28 + Math.random() * 26;
    img.data[i * 4] = n;
    img.data[i * 4 + 1] = n + 1;
    img.data[i * 4 + 2] = n + 3;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(40, 40);
  return tex;
}

function makeCheckerTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new THREE.CanvasTexture(canvas);
  const sz = 16;
  for (let y = 0; y < 64; y += sz) {
    for (let x = 0; x < 256; x += sz) {
      const white = (Math.floor(x / sz) + Math.floor(y / sz)) % 2 === 0;
      ctx.fillStyle = white ? "#ffffff" : "#111111";
      ctx.fillRect(x, y, sz, sz);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRunwayMarkingTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new THREE.CanvasTexture(canvas);
  ctx.fillStyle = "#1e2228";
  ctx.fillRect(0, 0, 256, 1024);
  // Threshold piano keys
  ctx.fillStyle = "#ffffff";
  for (let i = 20; i < 236; i += 22) {
    ctx.fillRect(i, 20, 14, 90);
    ctx.fillRect(i, 1024 - 110, 14, 90);
  }
  // Heading numbers
  ctx.font = "bold 64px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("27", 128, 180);
  ctx.save();
  ctx.translate(128, 1024 - 160);
  ctx.rotate(Math.PI);
  ctx.fillText("09", 0, 0);
  ctx.restore();
  // Centerline dashes
  for (let y = 240; y < 1024 - 240; y += 80) {
    ctx.fillRect(122, y, 12, 48);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildCity(scene: THREE.Scene, renderer: THREE.WebGLRenderer): City {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const asphalt = makeAsphaltTexture();
  asphalt.anisotropy = aniso;

  // GTA 6 / Vice City Sunset Sky & Atmosphere
  scene.background = new THREE.Color(0x28162e);
  scene.fog = new THREE.FogExp2(0x28162e, 0.008);

  const hemi = new THREE.HemisphereLight(0xffb896, 0x1a2e46, 1.4);
  scene.add(hemi);

  // Golden hour tropical sun
  const sun = new THREE.DirectionalLight(0xff9955, 2.8);
  sun.position.set(-60, 38, -60);
  sun.castShadow = true;
  sun.shadow.mapSize.width = 2048;
  sun.shadow.mapSize.height = 2048;
  sun.shadow.camera.near = 5;
  sun.shadow.camera.far = 180;
  const d = 80;
  sun.shadow.camera.left = -d;
  sun.shadow.camera.right = d;
  sun.shadow.camera.top = d;
  sun.shadow.camera.bottom = -d;
  scene.add(sun);

  // Sunset Sun visual orb in the horizon
  const sunMesh = new THREE.Mesh(
    new THREE.SphereGeometry(7, 32, 24),
    new THREE.MeshBasicMaterial({ color: 0xff7b22, fog: false }),
  );
  sunMesh.position.set(-130, 24, -130);
  scene.add(sunMesh);

  // Sol principal / asphalt terrain (190m x 190m)
  const groundMat = new THREE.MeshStandardMaterial({
    map: asphalt,
    roughness: 0.94,
    metalness: 0.02,
  });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(190, 190), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // Plage de sable doré tropical (North coast)
  const sandMat = new THREE.MeshStandardMaterial({
    color: 0xdec18a,
    roughness: 0.9,
    metalness: 0.02,
  });
  const sand = new THREE.Mesh(new THREE.PlaneGeometry(190, 30), sandMat);
  sand.rotation.x = -Math.PI / 2;
  sand.position.set(0, 0.01, -78);
  scene.add(sand);

  // Grand Océan Turquoise réaliste avec vagues & reflets
  const waterMeshes: THREE.Mesh[] = [];
  const waterTexCanvas = document.createElement("canvas");
  waterTexCanvas.width = 256;
  waterTexCanvas.height = 256;
  const wctx = waterTexCanvas.getContext("2d")!;
  wctx.fillStyle = "#16688a";
  wctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 420; i++) {
    const x = (i * 53) % 256;
    const y = (i * 97) % 256;
    wctx.fillStyle = i % 2 === 0 ? "rgba(120, 235, 255, 0.16)" : "rgba(8, 45, 70, 0.22)";
    wctx.beginPath();
    wctx.ellipse(x, y, 16, 4, 0.2, 0, Math.PI * 2);
    wctx.fill();
  }
  const waterTex = new THREE.CanvasTexture(waterTexCanvas);
  waterTex.wrapS = THREE.RepeatWrapping;
  waterTex.wrapT = THREE.RepeatWrapping;
  waterTex.repeat.set(16, 10);

  const oceanMat = new THREE.MeshStandardMaterial({
    color: 0x1680a4,
    map: waterTex,
    roughness: 0.08,
    metalness: 0.45,
    transparent: true,
    opacity: 0.88,
  });
  const ocean = new THREE.Mesh(new THREE.PlaneGeometry(280, 160, 36, 24), oceanMat);
  ocean.rotation.x = -Math.PI / 2;
  ocean.position.set(0, -0.35, -160);
  ocean.userData.waterAmp = 0.22;
  scene.add(ocean);
  waterMeshes.push(ocean);

  const colliders: Box3[] = [];
  const los: Box3[] = [];

  const pushBox = (box: Box3, blocksLos: boolean) => {
    colliders.push(box);
    if (blocksLos) los.push(box);
  };

  // Limites du Monde (+/- 74m)
  const boundLimit = WORLD - 1;
  pushBox({ minX: -boundLimit, maxX: boundLimit, minY: 0, maxY: 1.2, minZ: -boundLimit - 2, maxZ: -boundLimit }, true);
  pushBox({ minX: -boundLimit, maxX: boundLimit, minY: 0, maxY: 4.5, minZ: boundLimit, maxZ: boundLimit + 2 }, true);
  pushBox({ minX: -boundLimit - 2, maxX: -boundLimit, minY: 0, maxY: 4.5, minZ: -boundLimit, maxZ: boundLimit }, true);
  pushBox({ minX: boundLimit, maxX: boundLimit + 2, minY: 0, maxY: 4.5, minZ: -boundLimit, maxZ: boundLimit }, true);

  // Murets / Barrières périphériques modernes
  const seawallMat = new THREE.MeshStandardMaterial({ color: 0x3d444e, roughness: 0.85 });
  const seawall = new THREE.Mesh(new THREE.BoxGeometry(boundLimit * 2, 1.2, 1.2), seawallMat);
  seawall.position.set(0, 0.6, -boundLimit);
  scene.add(seawall);

  const southWall = new THREE.Mesh(new THREE.BoxGeometry(boundLimit * 2, 3.5, 1.2), seawallMat);
  southWall.position.set(0, 1.75, boundLimit);
  scene.add(southWall);

  const eastWall = new THREE.Mesh(new THREE.BoxGeometry(1.2, 3.5, boundLimit * 2), seawallMat);
  eastWall.position.set(boundLimit, 1.75, 0);
  scene.add(eastWall);

  const westWall = new THREE.Mesh(new THREE.BoxGeometry(1.2, 3.5, boundLimit * 2), seawallMat);
  westWall.position.set(-boundLimit, 1.75, 0);
  scene.add(westWall);

  // -------------------------------------------------------------
  // PISTE D'AVIATION / RUNWAY (AÉROPORT)
  // -------------------------------------------------------------
  const runwayTex = makeRunwayMarkingTexture();
  const runwayMat = new THREE.MeshStandardMaterial({
    map: runwayTex,
    roughness: 0.85,
    metalness: 0.05,
  });
  const runway = new THREE.Mesh(new THREE.PlaneGeometry(AIRPORT.width, AIRPORT.length), runwayMat);
  runway.rotation.x = -Math.PI / 2;
  runway.position.set(AIRPORT.x, 0.02, AIRPORT.z);
  scene.add(runway);

  // Feux de balisage piste (Runway edge lights: vert au seuil, blanc au centre, rouge au bout)
  const bulbGeo = new THREE.SphereGeometry(0.18, 8, 8);
  const greenBulb = new THREE.MeshBasicMaterial({ color: 0x00ff88 });
  const whiteBulb = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const redBulb = new THREE.MeshBasicMaterial({ color: 0xff1122 });

  for (let z = -AIRPORT.length / 2; z <= AIRPORT.length / 2; z += 12) {
    const mat = z === -AIRPORT.length / 2 ? greenBulb : z === AIRPORT.length / 2 ? redBulb : whiteBulb;
    const l1 = new THREE.Mesh(bulbGeo, mat);
    l1.position.set(AIRPORT.x - AIRPORT.width / 2 - 0.4, 0.15, z);
    const l2 = new THREE.Mesh(bulbGeo, mat);
    l2.position.set(AIRPORT.x + AIRPORT.width / 2 + 0.4, 0.15, z);
    scene.add(l1, l2);
  }

  // -------------------------------------------------------------
  // PISTE DE COURSE (CIRCUIT GRAND PRIX)
  // -------------------------------------------------------------
  const trackMat = new THREE.MeshStandardMaterial({
    color: 0x16181c,
    roughness: 0.88,
    metalness: 0.06,
  });
  const curbRed = new THREE.MeshStandardMaterial({ color: 0xcc2222, roughness: 0.6 });
  const curbWhite = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 });
  const curbGeo = new THREE.BoxGeometry(1.2, 0.15, 0.5);

  // Génération du ruban de piste et des vibreurs le long de RACETRACK_PATH
  for (let i = 0; i < RACETRACK_PATH.length; i++) {
    const p1 = RACETRACK_PATH[i];
    const p2 = RACETRACK_PATH[(i + 1) % RACETRACK_PATH.length];
    const dx = p2.x - p1.x;
    const dz = p2.z - p1.z;
    const segLen = Math.hypot(dx, dz);
    const angle = Math.atan2(dz, dx);
    const midX = (p1.x + p2.x) / 2;
    const midZ = (p1.z + p2.z) / 2;

    // Segment de route en asphalte de 11.5m de large
    const segMesh = new THREE.Mesh(new THREE.PlaneGeometry(segLen + 1, 11.5), trackMat);
    segMesh.rotation.x = -Math.PI / 2;
    segMesh.rotation.z = -angle;
    segMesh.position.set(midX, 0.03, midZ);
    scene.add(segMesh);

    // Vibreurs bicolores rouge/blanc sur le bord extérieur
    const perpX = -Math.sin(angle);
    const perpZ = Math.cos(angle);
    const steps = Math.floor(segLen / 1.5);
    for (let s = 0; s < steps; s++) {
      const t = (s + 0.5) / steps;
      const px = p1.x + dx * t;
      const pz = p1.z + dz * t;
      // Bord gauche
      const curb1 = new THREE.Mesh(curbGeo, s % 2 === 0 ? curbRed : curbWhite);
      curb1.position.set(px + perpX * 5.8, 0.08, pz + perpZ * 5.8);
      curb1.rotation.y = -angle;
      // Bord droit
      const curb2 = new THREE.Mesh(curbGeo, s % 2 === 0 ? curbWhite : curbRed);
      curb2.position.set(px - perpX * 5.8, 0.08, pz - perpZ * 5.8);
      curb2.rotation.y = -angle;
      scene.add(curb1, curb2);
    }
  }

  // Ligne de départ / arrivée à damier (Start / Finish line)
  const checkerTex = makeCheckerTexture();
  const finishMat = new THREE.MeshStandardMaterial({
    map: checkerTex,
    roughness: 0.5,
    metalness: 0.1,
  });
  const finishLine = new THREE.Mesh(new THREE.PlaneGeometry(11.5, 3.2), finishMat);
  finishLine.rotation.x = -Math.PI / 2;
  finishLine.position.set(-44, 0.04, 35);
  scene.add(finishLine);

  // Portiques / Arches Checkpoints avec néons holographiques
  const archPylonMat = new THREE.MeshStandardMaterial({ color: 0x22262e, metalness: 0.8, roughness: 0.3 });
  const neonCyan = new THREE.MeshStandardMaterial({ color: 0x00f0ff, emissive: 0x00e1ff, emissiveIntensity: 2.5 });
  const neonPink = new THREE.MeshStandardMaterial({ color: 0xff007f, emissive: 0xff007f, emissiveIntensity: 2.5 });

  RACETRACK_CHECKPOINTS.forEach((cp, idx) => {
    const arch = new THREE.Group();
    const p1 = new THREE.Mesh(new THREE.BoxGeometry(0.5, 6, 0.5), archPylonMat);
    p1.position.set(-6, 3, 0);
    const p2 = new THREE.Mesh(new THREE.BoxGeometry(0.5, 6, 0.5), archPylonMat);
    p2.position.set(6, 3, 0);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(12.5, 0.6, 0.6), archPylonMat);
    beam.position.set(0, 5.8, 0);
    const neon = new THREE.Mesh(new THREE.BoxGeometry(11.8, 0.15, 0.15), idx === 0 ? neonPink : neonCyan);
    neon.position.set(0, 5.4, 0);
    arch.add(p1, p2, beam, neon);
    arch.position.set(cp.x, 0, cp.z);
    arch.rotation.y = idx === 0 || idx === 1 ? 0 : idx === 2 ? Math.PI / 4 : idx === 4 ? -Math.PI / 3 : Math.PI / 2;
    scene.add(arch);
  });

  // -------------------------------------------------------------
  // BÂTIMENTS MODULAIRES GTA 6 (Skyscrapers, Hotels, Villas, Hangars)
  // -------------------------------------------------------------
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x2c3540, roughness: 0.5, metalness: 0.3 });
  const windowLit = new THREE.MeshStandardMaterial({
    color: 0xffe2a0,
    emissive: 0xffb74d,
    emissiveIntensity: 1.6,
    roughness: 0.2,
  });

  BLOCKS.forEach((block, idx) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(block.hw * 2, block.h, block.hd * 2), wallMat);
    mesh.position.set(block.x, block.h / 2, block.z);
    mesh.userData.prop = "block";
    mesh.userData.blockIdx = idx;
    scene.add(mesh);

    // Collider du bâtiment
    const box: Box3 = {
      minX: block.x - block.hw,
      maxX: block.x + block.hw,
      minY: 0,
      maxY: block.h,
      minZ: block.z - block.hd,
      maxZ: block.z + block.hd,
    };
    pushBox(box, true);
  });

  // Lignes médianes jaunes de circulation urbaine
  const dashGeo = new THREE.BoxGeometry(0.18, 0.02, 1.4);
  const dashMat = new THREE.MeshStandardMaterial({
    color: 0xffcc00,
    emissive: 0xff9900,
    emissiveIntensity: 0.4,
    roughness: 0.4,
  });
  const dashes: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  // Avenue centrale X = 0 (boulevard bord de mer)
  for (let z = -65; z <= 65; z += 4) {
    dummy.position.set(0, 0.04, z);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    dashes.push(dummy.matrix.clone());
  }
  // Boulevard transversal Z = 0
  for (let x = -30; x <= 35; x += 4) {
    dummy.position.set(x, 0.04, 0);
    dummy.rotation.set(0, Math.PI / 2, 0);
    dummy.updateMatrix();
    dashes.push(dummy.matrix.clone());
  }

  if (dashes.length) {
    const mesh = new THREE.InstancedMesh(dashGeo, dashMat, dashes.length);
    dashes.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
    mesh.instanceMatrix.needsUpdate = true;
    scene.add(mesh);
  }

  // -------------------------------------------------------------
  // RÉSEAU DE NAVIGATION NPC (NAV NODES)
  // -------------------------------------------------------------
  const nav: NavNode[] = [];
  const index = new Map<string, number>();
  const step = 8;
  const extent = 64;

  for (let ix = -extent; ix <= extent; ix += step) {
    for (let iz = -extent; iz <= extent; iz += step) {
      const x = ix;
      const z = iz;
      const inside = colliders.some(
        (c) => x > c.minX + 0.6 && x < c.maxX - 0.6 && z > c.minZ + 0.6 && z < c.maxZ - 0.6 && c.maxY > 1,
      );
      if (inside) continue;
      index.set(`${ix},${iz}`, nav.length);
      nav.push({ x, z, links: [] });
    }
  }

  const lookup = (ix: number, iz: number) => index.get(`${ix},${iz}`);
  for (let ix = -extent; ix <= extent; ix += step) {
    for (let iz = -extent; iz <= extent; iz += step) {
      const self = lookup(ix, iz);
      if (self === undefined) continue;
      for (const [dx, dz] of [
        [step, 0],
        [-step, 0],
        [0, step],
        [0, -step],
      ]) {
        const other = lookup(ix + dx, iz + dz);
        if (other === undefined) continue;
        if (losClear(nav[self].x, nav[self].z, nav[other].x, nav[other].z, los)) {
          nav[self].links.push(other);
        }
      }
    }
  }

  if (nav.length === 0) nav.push({ x: 0, z: 20, links: [] });

  // -------------------------------------------------------------
  // KITS DE SOIN / MEDKITS
  // -------------------------------------------------------------
  const crossMat = new THREE.MeshStandardMaterial({
    color: 0x00f0ff,
    emissive: 0x00e1ff,
    emissiveIntensity: 0.8,
    roughness: 0.3,
  });
  const caseMat = new THREE.MeshStandardMaterial({ color: 0x222830, roughness: 0.4 });
  const medkits: Medkit[] = [];
  const spots: [number, number][] = [
    [0, 20],
    [-44, 25],
    [54, 30],
    [-20, -35],
    [20, 20],
    [0, -40],
  ];

  for (const [x, z] of spots) {
    const mesh = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.35), caseMat);
    const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.08), crossMat);
    const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.24), crossMat);
    c1.position.y = 0.18;
    c2.position.y = 0.18;
    mesh.add(box, c1, c2);
    mesh.position.set(x, 0.75, z);
    scene.add(mesh);
    medkits.push({ x, z, mesh, ready: true, timer: 0 });
  }

  // Particules météo tropicales subtiles
  const rainCount = 120;
  const rainPositions = new Float32Array(rainCount * 3);
  for (let i = 0; i < rainCount; i++) {
    rainPositions[i * 3] = (Math.random() - 0.5) * 80;
    rainPositions[i * 3 + 1] = Math.random() * 20;
    rainPositions[i * 3 + 2] = (Math.random() - 0.5) * 80;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPositions, 3));
  const rain = new THREE.Points(
    rainGeo,
    new THREE.PointsMaterial({ color: 0xffccaa, size: 0.04, transparent: true, opacity: 0.25, depthWrite: false }),
  );
  rain.frustumCulled = false;
  scene.add(rain);

  // --- CAFÉ VICE CITY (Bâtiment entrable avec porte ouvrante et intérieur) ---
  const cafeGroup = new THREE.Group();
  const cafeWallMat = new THREE.MeshStandardMaterial({ color: 0xf4e4d0, roughness: 0.78 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x3b2416, roughness: 0.65 });
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x6e472b, roughness: 0.6 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xffd7a8,
    emissive: 0xff9a44,
    emissiveIntensity: 0.2,
    transparent: true,
    opacity: 0.36,
    roughness: 0.15,
  });

  const addCafeWall = (cx: number, cy: number, cz: number, w: number, h: number, d: number, collide = true, mat: THREE.Material = cafeWallMat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(cx, cy, cz);
    m.castShadow = true;
    m.receiveShadow = true;
    cafeGroup.add(m);
    if (collide) {
      const box: Box3 = {
        minX: cx - w / 2,
        maxX: cx + w / 2,
        minY: cy - h / 2,
        maxY: cy + h / 2,
        minZ: cz - d / 2,
        maxZ: cz + d / 2,
      };
      colliders.push(box);
      los.push(box);
    }
  };

  const cx = CAFE.x;
  const cz = CAFE.z;
  const hw = CAFE.hw;
  const hd = CAFE.hd;
  const ch = CAFE.h;
  const wt = 0.35;

  // Sol & Plafond chaleureux du Café
  const ceilingMat = new THREE.MeshStandardMaterial({ color: 0xe6d3be, roughness: 0.85 });
  addCafeWall(cx, 0.03, cz, hw * 2, 0.06, hd * 2, false, floorMat);
  addCafeWall(cx, ch + 0.15, cz, hw * 2 + 0.6, 0.3, hd * 2 + 0.6, false, ceilingMat);

  // Murs arrière, gauche, droit + boiseries basses
  addCafeWall(cx, ch / 2, cz + hd - wt / 2, hw * 2, ch, wt);
  addCafeWall(cx - hw + wt / 2, ch / 2, cz, wt, ch, hd * 2);
  addCafeWall(cx + hw - wt / 2, ch / 2, cz, wt, ch, hd * 2);
  addCafeWall(cx, 0.55, cz + hd - wt - 0.04, hw * 2 - 0.4, 1.1, 0.08, false, trimMat);
  addCafeWall(cx - hw + wt + 0.04, 0.55, cz, 0.08, 1.1, hd * 2 - 0.4, false, trimMat);
  addCafeWall(cx + hw - wt - 0.04, 0.55, cz, 0.08, 1.1, hd * 2 - 0.4, false, trimMat);

  // Cadres lumineux Vice City sur les murs latéraux
  const artMat1 = new THREE.MeshStandardMaterial({ color: 0xff2a85, emissive: 0xff2a85, emissiveIntensity: 0.65, roughness: 0.3 });
  const artMat2 = new THREE.MeshStandardMaterial({ color: 0x00d4ff, emissive: 0x00d4ff, emissiveIntensity: 0.65, roughness: 0.3 });
  for (const [ax, az, mat] of [
    [cx - hw + wt + 0.06, cz - 1.2, artMat1],
    [cx - hw + wt + 0.06, cz + 1.8, artMat2],
    [cx + hw - wt - 0.06, cz - 1.2, artMat2],
    [cx + hw - wt - 0.06, cz + 1.8, artMat1],
  ] as const) {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.05, 1.45), trimMat);
    frame.position.set(ax, 2.35, az);
    const canvasArt = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.85, 1.25), mat);
    canvasArt.position.set(ax, 2.35, az);
    cafeGroup.add(frame, canvasArt);
  }

  // Façade avant (z = cz - hd) avec ouverture de porte au centre (doorWidth = 2.2)
  const fz = cz - hd + wt / 2;
  const sideW = hw - CAFE.doorWidth / 2;
  // Bas des murs avant + vitrines
  addCafeWall(cx - CAFE.doorWidth / 2 - sideW / 2, 0.55, fz, sideW, 1.1, wt);
  addCafeWall(cx + CAFE.doorWidth / 2 + sideW / 2, 0.55, fz, sideW, 1.1, wt);
  addCafeWall(cx - CAFE.doorWidth / 2 - sideW / 2, 2.25, fz, sideW - 0.3, 2.3, 0.08, false, glassMat);
  addCafeWall(cx + CAFE.doorWidth / 2 + sideW / 2, 2.25, fz, sideW - 0.3, 2.3, 0.08, false, glassMat);
  addCafeWall(cx - CAFE.doorWidth / 2 - sideW / 2, 4.1, fz, sideW, 1.4, wt, false);
  addCafeWall(cx + CAFE.doorWidth / 2 + sideW / 2, 4.1, fz, sideW, 1.4, wt, false);
  // Linteau au-dessus de la porte
  addCafeWall(cx, 3.7, fz, CAFE.doorWidth + 0.2, 2.2, wt, false);

  // Enseigne néon CAFÉ VICE
  const neonMat = new THREE.MeshStandardMaterial({
    color: 0xff8c42,
    emissive: 0xff5500,
    emissiveIntensity: 2.0,
    roughness: 0.2,
  });
  const sign = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.7, 0.22), neonMat);
  sign.position.set(cx, 3.65, cz - hd - 0.15);
  cafeGroup.add(sign);

  // Comptoir détaillé, étagère à bouteilles & machine à espresso au fond
  addCafeWall(cx, 0.52, cz + 2.8, 6.2, 1.04, 0.9, true, trimMat);
  const counterTop = new THREE.Mesh(
    new THREE.BoxGeometry(6.4, 0.08, 1.05),
    new THREE.MeshStandardMaterial({ color: 0x7c4a2d, roughness: 0.35, metalness: 0.1 }),
  );
  counterTop.position.set(cx, 1.08, cz + 2.8);
  const brassRail = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.03, 6.0, 10),
    new THREE.MeshStandardMaterial({ color: 0xe6b84c, metalness: 0.88, roughness: 0.22 }),
  );
  brassRail.rotation.z = Math.PI / 2;
  brassRail.position.set(cx, 0.22, cz + 2.25);
  cafeGroup.add(counterTop, brassRail);

  const espresso = new THREE.Mesh(
    new THREE.BoxGeometry(0.9, 0.5, 0.5),
    new THREE.MeshStandardMaterial({ color: 0xd0d8e0, metalness: 0.85, roughness: 0.2 }),
  );
  espresso.position.set(cx - 1.5, 1.36, cz + 2.8);
  const espressoGlow = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.08, 0.04),
    new THREE.MeshStandardMaterial({ color: 0xff9933, emissive: 0xff6600, emissiveIntensity: 1.8 }),
  );
  espressoGlow.position.set(cx - 1.5, 1.48, cz + 2.54);
  const pastryDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2),
    glassMat,
  );
  pastryDome.position.set(cx + 1.5, 1.12, cz + 2.75);
  cafeGroup.add(espresso, espressoGlow, pastryDome);

  // Étagère lumineuse avec bouteilles derrière Rico
  const shelf = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.08, 0.35), trimMat);
  shelf.position.set(cx, 1.85, cz + hd - wt - 0.2);
  cafeGroup.add(shelf);
  const bottleColors = [0xff4466, 0x33dd88, 0xffaa22, 0x33ccff, 0xcc55ff, 0xff7722];
  for (let i = 0; i < 10; i++) {
    const col = bottleColors[i % bottleColors.length];
    const bottle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.065, 0.28 + (i % 3) * 0.04, 10),
      new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.45, roughness: 0.15, transparent: true, opacity: 0.88 }),
    );
    bottle.position.set(cx - 2.0 + i * 0.44, 2.04, cz + hd - wt - 0.2);
    cafeGroup.add(bottle);
  }

  // 3 tables rondes avec bougies + chaises en bois 4 pieds
  const chairMat = new THREE.MeshStandardMaterial({ color: 0x8b4513, roughness: 0.68 });
  const candleMat = new THREE.MeshStandardMaterial({ color: 0xfff0b3, emissive: 0xffaa33, emissiveIntensity: 1.6 });
  const tablePositions: [number, number][] = [
    [cx - 3.4, cz - 0.8],
    [cx + 3.4, cz - 0.8],
    [cx + 3.2, cz + 1.4],
  ];
  for (const [tx, tz] of tablePositions) {
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 0.07, 18), trimMat);
    top.position.set(tx, 0.82, tz);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.18, 0.82, 10), trimMat);
    leg.position.set(tx, 0.41, tz);
    const candle = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.12, 8), candleMat);
    candle.position.set(tx, 0.91, tz);
    cafeGroup.add(top, leg, candle);
  }
  for (const seat of CAFE_SEATS) {
    const chair = new THREE.Group();
    const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.07, 0.5), chairMat);
    cushion.position.y = 0.48;
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.46, 0.07), chairMat);
    back.position.set(0, 0.74, -0.21);
    for (const [lx, lz] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]] as const) {
      const cLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.024, 0.48, 6), trimMat);
      cLeg.position.set(lx, 0.24, lz);
      chair.add(cLeg);
    }
    chair.add(cushion, back);
    chair.position.set(seat.x, 0, seat.z);
    chair.rotation.y = seat.yaw;
    cafeGroup.add(chair);
  }

  // Suspensions lumineuses & éclairage chaleureux du plafond et de Rico
  const lampShadeMat = new THREE.MeshStandardMaterial({ color: 0xffd28a, emissive: 0xff9f40, emissiveIntensity: 1.5, roughness: 0.3 });
  for (const [lx, lz] of [[cx - 2.2, cz - 0.5], [cx + 2.2, cz - 0.5], [cx, cz + 2.4]] as const) {
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1.3, 6), trimMat);
    cord.position.set(lx, ch - 0.65, lz);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.22, 12, 1, true), lampShadeMat);
    shade.position.set(lx, ch - 1.3, lz);
    cafeGroup.add(cord, shade);
  }
  const cafeLight = new THREE.PointLight(0xffc98a, 14.0, 22, 1.2);
  cafeLight.position.set(cx, 3.4, cz);
  const barLight = new THREE.PointLight(0xffe0b2, 10.0, 14, 1.3);
  barLight.position.set(cx, 3.1, cz + 2.4);
  cafeGroup.add(cafeLight, barLight);

  // Porte battante 3D (pivot gauche)
  const cafeDoor = new THREE.Group();
  cafeDoor.position.set(CAFE.doorX - CAFE.doorWidth / 2, 0, CAFE.doorZ);
  const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(CAFE.doorWidth, 2.55, 0.12), trimMat);
  doorFrame.position.set(CAFE.doorWidth / 2, 1.275, 0);
  const doorGlass = new THREE.Mesh(new THREE.BoxGeometry(CAFE.doorWidth - 0.36, 1.8, 0.14), glassMat);
  doorGlass.position.set(CAFE.doorWidth / 2, 1.45, 0);
  const handle = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, 0.35, 0.24),
    new THREE.MeshStandardMaterial({ color: 0xf6e05e, metalness: 0.9, roughness: 0.2 }),
  );
  handle.position.set(CAFE.doorWidth - 0.24, 1.1, 0);
  cafeDoor.add(doorFrame, doorGlass, handle);
  cafeGroup.add(cafeDoor);

  const cafeDoorCollider: Box3 = {
    minX: CAFE.doorX - CAFE.doorWidth / 2,
    maxX: CAFE.doorX + CAFE.doorWidth / 2,
    minY: 0,
    maxY: 2.6,
    minZ: CAFE.doorZ - 0.22,
    maxZ: CAFE.doorZ + 0.22,
  };
  colliders.push(cafeDoorCollider);
  cafeGroup.userData.cull = { x: CAFE.x, z: CAFE.z, radius: 10, maxDist: 75 };
  scene.add(cafeGroup);

  // --- COMMISSARIAT DE POLICE (VICE PD - entrable avec porte ouvrante) ---
  const pdGroup = new THREE.Group();
  const pdWallMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.72 });
  const pdBlueMat = new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.5 });
  const pdFloorMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55 });
  const pdGlassMat = new THREE.MeshStandardMaterial({
    color: 0x93c5fd,
    emissive: 0x3b82f6,
    emissiveIntensity: 0.25,
    transparent: true,
    opacity: 0.4,
    roughness: 0.15,
  });

  const addPdWall = (wx: number, wy: number, wz: number, w: number, h: number, d: number, collide = true, mat: THREE.Material = pdWallMat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(wx, wy, wz);
    m.castShadow = true;
    m.receiveShadow = true;
    pdGroup.add(m);
    if (collide) {
      const box: Box3 = {
        minX: wx - w / 2,
        maxX: wx + w / 2,
        minY: wy - h / 2,
        maxY: wy + h / 2,
        minZ: wz - d / 2,
        maxZ: wz + d / 2,
      };
      colliders.push(box);
      los.push(box);
    }
  };

  const px = POLICE_STATION.x;
  const pz = POLICE_STATION.z;
  const phw = POLICE_STATION.hw;
  const phd = POLICE_STATION.hd;
  const ph = POLICE_STATION.h;

  addPdWall(px, 0.03, pz, phw * 2, 0.06, phd * 2, false, pdFloorMat);
  addPdWall(px, ph + 0.18, pz, phw * 2 + 0.6, 0.36, phd * 2 + 0.6, false, pdBlueMat);
  addPdWall(px, ph / 2, pz + phd - wt / 2, phw * 2, ph, wt);
  addPdWall(px - phw + wt / 2, ph / 2, pz, wt, ph, phd * 2);
  addPdWall(px + phw - wt / 2, ph / 2, pz, wt, ph, phd * 2);

  const pfz = pz - phd + wt / 2;
  const pSideW = phw - POLICE_STATION.doorWidth / 2;
  addPdWall(px - POLICE_STATION.doorWidth / 2 - pSideW / 2, 0.55, pfz, pSideW, 1.1, wt, true, pdBlueMat);
  addPdWall(px + POLICE_STATION.doorWidth / 2 + pSideW / 2, 0.55, pfz, pSideW, 1.1, wt, true, pdBlueMat);
  addPdWall(px - POLICE_STATION.doorWidth / 2 - pSideW / 2, 2.25, pfz, pSideW - 0.3, 2.3, 0.08, false, pdGlassMat);
  addPdWall(px + POLICE_STATION.doorWidth / 2 + pSideW / 2, 2.25, pfz, pSideW - 0.3, 2.3, 0.08, false, pdGlassMat);
  addPdWall(px - POLICE_STATION.doorWidth / 2 - pSideW / 2, 4.3, pfz, pSideW, 1.8, wt, false);
  addPdWall(px + POLICE_STATION.doorWidth / 2 + pSideW / 2, 4.3, pfz, pSideW, 1.8, wt, false);
  addPdWall(px, 3.9, pfz, POLICE_STATION.doorWidth + 0.2, 2.6, wt, false);

  // Enseigne lumineuse POLICE / VICE PD
  const pdNeonBlue = new THREE.Mesh(
    new THREE.BoxGeometry(4.8, 0.75, 0.24),
    new THREE.MeshStandardMaterial({ color: 0x3b82f6, emissive: 0x2563eb, emissiveIntensity: 2.2, roughness: 0.2 }),
  );
  pdNeonBlue.position.set(px, 4.0, pz - phd - 0.16);
  pdGroup.add(pdNeonBlue);

  // Bureau d'accueil pour porter plainte
  addPdWall(px, 0.55, pz + 2.4, 5.4, 1.1, 0.9, true, pdBlueMat);
  const pdLight = new THREE.PointLight(0x93c5fd, 4.5, 18, 1.4);
  pdLight.position.set(px, 3.6, pz);
  pdGroup.add(pdLight);

  // Porte battante du Commissariat
  const policeDoor = new THREE.Group();
  policeDoor.position.set(POLICE_STATION.doorX - POLICE_STATION.doorWidth / 2, 0, POLICE_STATION.doorZ);
  const pdDoorFrame = new THREE.Mesh(new THREE.BoxGeometry(POLICE_STATION.doorWidth, 2.55, 0.12), pdBlueMat);
  pdDoorFrame.position.set(POLICE_STATION.doorWidth / 2, 1.275, 0);
  const pdDoorGlass = new THREE.Mesh(new THREE.BoxGeometry(POLICE_STATION.doorWidth - 0.36, 1.8, 0.14), pdGlassMat);
  pdDoorGlass.position.set(POLICE_STATION.doorWidth / 2, 1.45, 0);
  policeDoor.add(pdDoorFrame, pdDoorGlass);
  pdGroup.add(policeDoor);

  const policeDoorCollider: Box3 = {
    minX: POLICE_STATION.doorX - POLICE_STATION.doorWidth / 2,
    maxX: POLICE_STATION.doorX + POLICE_STATION.doorWidth / 2,
    minY: 0,
    maxY: 2.6,
    minZ: POLICE_STATION.doorZ - 0.22,
    maxZ: POLICE_STATION.doorZ + 0.22,
  };
  colliders.push(policeDoorCollider);
  pdGroup.userData.cull = { x: POLICE_STATION.x, z: POLICE_STATION.z, radius: 11, maxDist: 75 };
  scene.add(pdGroup);

  // --- VILLA INTERACTIVE : Salon avec Canapé, TV 3D, Télécommande & Piscine réaliste ---
  const villaGroup = new THREE.Group();
  const marbleMat = new THREE.MeshStandardMaterial({ color: 0xefe9e1, roughness: 0.35, metalness: 0.05 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x5c3622, roughness: 0.65 });
  const sofaMat = new THREE.MeshStandardMaterial({ color: 0xf4ece4, roughness: 0.78 });
  const pillowMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.7 });

  // Terrasse & salon surélevé légèrement (y=0.04) pour un rendu propre
  const patio = new THREE.Mesh(new THREE.BoxGeometry(24, 0.08, 16), marbleMat);
  patio.position.set(HOUSE.x - 4, 0.02, HOUSE.z);
  patio.receiveShadow = true;
  villaGroup.add(patio);

  // Piscine à eau réaliste à côté de la maison
  const poolFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(8.6, 5.6),
    new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0369a1, emissiveIntensity: 0.35, roughness: 0.2 }),
  );
  poolFloor.rotation.x = -Math.PI / 2;
  poolFloor.position.set(HOUSE.poolX, 0.07, HOUSE.poolZ);
  villaGroup.add(poolFloor);

  for (const [rx, rz, rw, rd] of [
    [HOUSE.poolX, HOUSE.poolZ - 3.0, 9.4, 0.45],
    [HOUSE.poolX, HOUSE.poolZ + 3.0, 9.4, 0.45],
    [HOUSE.poolX - 4.5, HOUSE.poolZ, 0.45, 5.6],
    [HOUSE.poolX + 4.5, HOUSE.poolZ, 0.45, 5.6],
  ] as const) {
    const rim = new THREE.Mesh(new THREE.BoxGeometry(rw, 0.24, rd), marbleMat);
    rim.position.set(rx, 0.12, rz);
    rim.receiveShadow = true;
    villaGroup.add(rim);
  }

  const poolWaterTex = waterTex.clone();
  poolWaterTex.needsUpdate = true;
  poolWaterTex.repeat.set(3, 2);
  const poolWaterMat = new THREE.MeshStandardMaterial({
    color: 0x22d3ee,
    map: poolWaterTex,
    roughness: 0.04,
    metalness: 0.3,
    transparent: true,
    opacity: 0.78,
  });
  const poolWater = new THREE.Mesh(new THREE.PlaneGeometry(8.6, 5.6, 20, 14), poolWaterMat);
  poolWater.rotation.x = -Math.PI / 2;
  poolWater.position.set(HOUSE.poolX, 0.19, HOUSE.poolZ);
  poolWater.userData.waterAmp = 0.045;
  villaGroup.add(poolWater);
  waterMeshes.push(poolWater);

  const poolGlow = new THREE.PointLight(0x38bdf8, 6.0, 14, 1.4);
  poolGlow.position.set(HOUSE.poolX, 1.4, HOUSE.poolZ);
  villaGroup.add(poolGlow);

  // Canapé 3 places face à la TV
  const sofa = new THREE.Group();
  const sBase = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.36, 0.95), sofaMat);
  sBase.position.y = 0.22;
  const sBack = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.52, 0.22), sofaMat);
  sBack.position.set(0, 0.56, -0.36);
  const sArmL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.48, 0.95), sofaMat);
  sArmL.position.set(-1.19, 0.42, 0);
  const sArmR = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.48, 0.95), sofaMat);
  sArmR.position.set(1.19, 0.42, 0);
  const pilL = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.32, 0.16), pillowMat);
  pilL.position.set(-0.78, 0.52, -0.18);
  pilL.rotation.x = 0.2;
  const pilR = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.32, 0.16), pillowMat);
  pilR.position.set(0.78, 0.52, -0.18);
  pilR.rotation.x = 0.2;
  sofa.add(sBase, sBack, sArmL, sArmR, pilL, pilR);
  sofa.position.set(HOUSE.sofaX, 0, HOUSE.sofaZ);
  villaGroup.add(sofa);

  // Table basse & Télécommande posée dessus
  const cTable = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.34, 0.7), woodMat);
  cTable.position.set(HOUSE.x, 0.2, HOUSE.sofaZ + 1.45);
  villaGroup.add(cTable);

  const tableRemoteMesh = new THREE.Group();
  const rBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, 0.025, 0.24),
    new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.4 }),
  );
  const rBtn = new THREE.Mesh(
    new THREE.BoxGeometry(0.025, 0.01, 0.025),
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 0.8 }),
  );
  rBtn.position.set(0, 0.014, -0.08);
  tableRemoteMesh.add(rBody, rBtn);
  tableRemoteMesh.position.set(HOUSE.x + 0.2, 0.39, HOUSE.sofaZ + 1.45);
  tableRemoteMesh.rotation.y = 0.35;
  villaGroup.add(tableRemoteMesh);

  // Meuble TV & Grand Écran Plat 3D
  const tvStand = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.52, 0.55), woodMat);
  tvStand.position.set(HOUSE.tvX, 0.28, HOUSE.tvZ);
  const tvFrame = new THREE.Mesh(
    new THREE.BoxGeometry(2.5, 1.44, 0.08),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.6, roughness: 0.3 }),
  );
  tvFrame.position.set(HOUSE.tvX, 1.38, HOUSE.tvZ);
  const tvScreenMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2.34, 1.3),
    new THREE.MeshBasicMaterial({ color: 0x111827 }),
  );
  tvScreenMesh.position.set(HOUSE.tvX, 1.38, HOUSE.tvZ - 0.045);
  tvScreenMesh.rotation.y = Math.PI;
  const tvLight = new THREE.PointLight(0xfff1dc, 8.0, 15, 1.3);
  tvLight.position.set(HOUSE.x, 2.8, HOUSE.z - 1.0);
  villaGroup.add(tvStand, tvFrame, tvScreenMesh, tvLight);
  villaGroup.userData.cull = { x: HOUSE.x - 4, z: HOUSE.z, radius: 16, maxDist: 42 };

  scene.add(villaGroup);

  return {
    colliders,
    los,
    nav,
    medkits,
    rain: rainGeo.getAttribute("position") as THREE.BufferAttribute,
    cafeDoor,
    cafeDoorCollider,
    policeDoor,
    policeDoorCollider,
    waterMeshes,
    tvScreenMesh,
    tableRemoteMesh,
  };
}
