import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { BLOCKS, AIRPORT, HOUSE, type BlockStyle } from "@/game/layout";

export type ActorTemplate = {
  root: THREE.Object3D;
  idle: THREE.AnimationClip | null;
  walk?: THREE.AnimationClip | null;
  run: THREE.AnimationClip | null;
};

export type ModelKit = {
  cars: Record<string, THREE.Group>;
  planes: Record<string, THREE.Group>;
  buildings: Record<string, THREE.Object3D>;
  house: THREE.Object3D | null;
  palms: THREE.Object3D[];
  actor: THREE.Object3D | null;
  clips: { idle: THREE.AnimationClip | null; run: THREE.AnimationClip | null };
  hostiles: ActorTemplate[];
  civils: ActorTemplate[];
};

const CAR_FBX_MODELS = ["SportsCar2", "SportsCar", "Cop", "Taxi", "SUV", "NormalCar1"];
const PLANE_MODELS = ["SmallPlane", "MilitaryAirplane", "PrivatePlane"];
const BUILDING_GLTF_MODELS = [
  "Building1_Large",
  "Building2_Large",
  "Building3_Big",
  "Building4",
  "House1",
  "House2",
];

const STYLE: Record<BlockStyle, string[]> = {
  skyscraper: ["Building1_Large", "Building2_Large"],
  hotel: ["Building3_Big", "Building4"],
  villa: ["House1", "House2"],
  grandstand: ["Building4", "Building3_Big"],
  hangar: ["Building3_Big", "Building1_Large"],
};

export function enhanceCarMaterials(model: THREE.Object3D) {
  model.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const processMat = (mat: THREE.Material): THREE.Material => {
      const name = (mat.name || "").toLowerCase();
      // Phares avant LED
      if (name.includes("headlight") || name.includes("projector") || name.includes("whitelight") || name.includes("led")) {
        const m = (mat as THREE.MeshStandardMaterial).clone();
        m.emissive = new THREE.Color(0xfff5e0);
        m.emissiveIntensity = 3.5;
        m.roughness = 0.05;
        return m;
      }
      // Feux arrière néon rouge
      if (name.includes("taillight") || name.includes("redlight")) {
        const m = (mat as THREE.MeshStandardMaterial).clone();
        m.emissive = new THREE.Color(0xff1808);
        m.emissiveIntensity = 2.8;
        m.roughness = 0.1;
        return m;
      }
      // Vitres teintées
      if (name.includes("window") || name.includes("glass")) {
        return new THREE.MeshStandardMaterial({
          color: 0x141e28,
          roughness: 0.1,
          metalness: 0.85,
          transparent: true,
          opacity: 0.88,
        });
      }
      // Carrosserie laquée ultra-brillante GTA 6
      if (
        name.includes("body") ||
        name.includes("paint") ||
        name.includes("color") ||
        name.includes("car") ||
        name.includes("red") ||
        name.includes("orange")
      ) {
        const m = (mat as THREE.MeshStandardMaterial).clone();
        m.roughness = 0.18;
        m.metalness = 0.72;
        return m;
      }
      // Chromes & jantes
      if (name.includes("chrome") || name.includes("rim") || name.includes("metal")) {
        const m = (mat as THREE.MeshStandardMaterial).clone();
        m.roughness = 0.15;
        m.metalness = 0.95;
        return m;
      }
      // Pneus
      if (name.includes("tire") || name.includes("wheel") || name.includes("rubber")) {
        const m = (mat as THREE.MeshStandardMaterial).clone();
        m.roughness = 0.92;
        m.metalness = 0.04;
        return m;
      }
      return mat;
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(processMat);
    } else if (mesh.material) {
      mesh.material = processMat(mesh.material);
    }
  });
}

export function enhanceBuildingMaterials(model: THREE.Object3D) {
  model.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const processMat = (mat: THREE.Material): THREE.Material => {
      const name = (mat.name || "").toLowerCase();
      // Fenêtres et baies vitrées de tours
      if (name.includes("window") || name.includes("glass") || name.includes("yellow") || name.includes("light")) {
        const m = (mat as THREE.MeshStandardMaterial).clone();
        m.emissive = new THREE.Color(0xffbf69);
        m.emissiveIntensity = 1.4;
        m.roughness = 0.15;
        m.metalness = 0.6;
        return m;
      }
      // Béton / façades modernes
      if (mat instanceof THREE.MeshStandardMaterial) {
        const m = mat.clone();
        m.roughness = 0.75;
        m.metalness = 0.2;
        return m;
      }
      return mat;
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(processMat);
    } else if (mesh.material) {
      mesh.material = processMat(mesh.material);
    }
  });
}

export function fitVehicle(model: THREE.Object3D, targetLength: number) {
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.z, 0.01);
  const scale = targetLength / maxDim;
  model.scale.setScalar(scale);
  const lifted = new THREE.Box3().setFromObject(model);
  model.position.y -= lifted.min.y;
}

export function fitPlane(model: THREE.Object3D, targetWingspan: number) {
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 0.01);
  const scale = targetWingspan / maxDim;
  model.scale.setScalar(scale);
  const lifted = new THREE.Box3().setFromObject(model);
  model.position.y -= lifted.min.y;
}

export async function loadModelKit(): Promise<ModelKit> {
  const fbx = new FBXLoader();
  const gltf = new GLTFLoader();
  const draco = new DRACOLoader();
  draco.setDecoderPath("./draco/");
  gltf.setDRACOLoader(draco);

  const cars: Record<string, THREE.Group> = {};
  const planes: Record<string, THREE.Group> = {};
  const buildings: Record<string, THREE.Object3D> = {};
  const palms: THREE.Object3D[] = [];

  // 1. Chargement des Bâtiments Réalistes (GLTF)
  await Promise.all(
    BUILDING_GLTF_MODELS.map(async (name) => {
      try {
        const file = await gltf.loadAsync(`./models/city/${name}.glb`);
        enhanceBuildingMaterials(file.scene);
        buildings[name] = file.scene;
      } catch (err) {
        console.warn(`Bâtiment ${name} non chargé:`, err);
      }
    }),
  );

  // 2. Chargement des Palmiers Vice City (GLTF)
  for (const name of ["PalmTree_1", "PalmTree_2"]) {
    try {
      const file = await gltf.loadAsync(`./models/city/${name}.glb`);
      file.scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      palms.push(file.scene);
    } catch (err) {
      console.warn(`Palmier ${name} non chargé:`, err);
    }
  }

  // 3. Chargement des Supercars (Ferrari GLTF + Quaternius FBX)
  try {
    const ferrariFile = await gltf.loadAsync("./models/cars/ferrari.glb");
    enhanceCarMaterials(ferrariFile.scene);
    cars["ferrari"] = ferrariFile.scene;
  } catch (err) {
    console.warn("ferrari.glb non chargé:", err);
  }

  await Promise.all(
    CAR_FBX_MODELS.map(async (name) => {
      try {
        const file = await fbx.loadAsync(`./models/cars/${name}.fbx`);
        enhanceCarMaterials(file);
        cars[name] = file;
      } catch (err) {
        console.warn(`Voiture ${name}.fbx non chargée:`, err);
      }
    }),
  );

  // 4. Chargement des Avions (FBX)
  await Promise.all(
    PLANE_MODELS.map(async (name) => {
      try {
        const file = await fbx.loadAsync(`./models/cars/${name}.fbx`);
        enhanceCarMaterials(file);
        planes[name] = file;
      } catch (err) {
        console.warn(`Avion ${name}.fbx non chargé:`, err);
      }
    }),
  );

  // 5. Vrais personnages humains réalistes (ReadyPlayerMe + Michelle + Soldier)
  const hostiles: ActorTemplate[] = [];
  const civils: ActorTemplate[] = [];
  let soldierClips: THREE.AnimationClip[] = [];

  try {
    const soldierGltf = await gltf.loadAsync("./models/characters/Soldier.glb");
    soldierClips = soldierGltf.animations;
    hostiles.push(prepareGltfCharacter(soldierGltf.scene, soldierGltf.animations, { height: 1.84 }));
  } catch (err) {
    console.warn("Soldier.glb non chargé:", err);
  }

  // Extraction des animations de rotation Mixamo (Idle, Walk, Run) réutilisables sur tout squelette humain
  const retargetMixamoClips = (clips: THREE.AnimationClip[], stripMixamoPrefix: boolean): THREE.AnimationClip[] => {
    const out: THREE.AnimationClip[] = [];
    for (const clip of clips) {
      const lower = clip.name.toLowerCase();
      if (!lower.includes("idle") && !lower.includes("walk") && !lower.includes("run")) continue;
      const tracks: THREE.KeyframeTrack[] = [];
      for (const tr of clip.tracks) {
        if (!tr.name.endsWith(".quaternion")) continue;
        const cloned = tr.clone();
        if (stripMixamoPrefix) {
          cloned.name = cloned.name.replace("mixamorig:", "");
        }
        tracks.push(cloned);
      }
      if (tracks.length > 0) {
        out.push(new THREE.AnimationClip(clip.name, clip.duration, tracks));
      }
    }
    return out;
  };

  try {
    const rpmGltf = await gltf.loadAsync("./models/characters/readyplayer.me.glb");
    const rpmClips = retargetMixamoClips(soldierClips, true);
    for (const variant of [
      { height: 1.8, tint: null },
      { height: 1.82, tint: 0x2b303a },
      { height: 1.78, tint: 0x38bdf8 },
    ]) {
      civils.push(
        prepareGltfCharacter(rpmGltf.scene, rpmClips, {
          height: variant.height,
          tint: variant.tint,
        }),
      );
    }
  } catch (err) {
    console.warn("readyplayer.me.glb non chargé:", err);
  }

  try {
    const michelleGltf = await gltf.loadAsync("./models/characters/Michelle.glb");
    const michelleClips = retargetMixamoClips(soldierClips, false);
    for (const variant of [
      { height: 1.73, tint: null },
      { height: 1.75, tint: 0xff8fb1 },
    ]) {
      civils.push(
        prepareGltfCharacter(michelleGltf.scene, michelleClips, {
          height: variant.height,
          tint: variant.tint,
        }),
      );
    }
  } catch (err) {
    console.warn("Michelle.glb non chargé:", err);
  }

  // Fallback si les modèles réalistes ne sont pas disponibles
  if (civils.length === 0) {
    try {
      const citizenGltf = await gltf.loadAsync("./models/characters/citizen.glb");
      civils.push(prepareGltfCharacter(citizenGltf.scene, citizenGltf.animations, { height: 1.79, hideMeshes: ["Sword"] }));
    } catch (err) {
      console.warn("citizen.glb non chargé:", err);
    }
  }

  let house: THREE.Object3D | null = null;
  try {
    const houseGltf = await gltf.loadAsync("./models/city/sample_house.glb");
    enhanceBuildingMaterials(houseGltf.scene);
    house = houseGltf.scene;
  } catch (err) {
    console.warn("sample_house.glb non chargé:", err);
  }

  const actor: THREE.Object3D | null = civils[0]?.root ?? null;
  const idle: THREE.AnimationClip | null = civils[0]?.idle ?? null;
  const run: THREE.AnimationClip | null = civils[0]?.run ?? null;

  return { cars, planes, buildings, house, palms, actor, clips: { idle, run }, hostiles, civils };
}

function prepareGltfCharacter(
  scene: THREE.Group,
  animations: THREE.AnimationClip[],
  opts: { height: number; hideMeshes?: string[]; tint?: number | null },
): ActorTemplate {
  const root = cloneSkinned(scene);

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const clonedMats = mats.map((m) => {
        const c = m.clone() as THREE.MeshStandardMaterial;
        if (c && "roughness" in c) {
          c.roughness = Math.max(0.45, Math.min(0.85, c.roughness || 0.72));
          c.envMapIntensity = 0.9;
          if (
            opts.tint &&
            c.color &&
            !mesh.name.toLowerCase().includes("skin") &&
            !mesh.name.toLowerCase().includes("head") &&
            !mesh.name.toLowerCase().includes("eye") &&
            !mesh.name.toLowerCase().includes("teeth") &&
            !mesh.name.toLowerCase().includes("beard") &&
            !mesh.name.toLowerCase().includes("body")
          ) {
            c.color.multiply(new THREE.Color(opts.tint));
          }
        }
        return c;
      });
      mesh.material = Array.isArray(mesh.material) ? clonedMats : clonedMats[0];
      if (opts.hideMeshes && opts.hideMeshes.some((m) => mesh.name.includes(m))) {
        mesh.visible = false;
      }
    }
    const skinned = obj as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh && skinned.skeleton) {
      skinned.skeleton.pose();
      skinned.skeleton.update();
    }
  });

  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const h = Math.max(0.01, size.y);
  const s = opts.height / h;
  root.scale.multiplyScalar(s);
  root.updateMatrixWorld(true);

  const lifted = new THREE.Box3().setFromObject(root);
  const finalH = lifted.getSize(new THREE.Vector3()).y;
  if (finalH > 0.01 && Math.abs(finalH - opts.height) > 0.1) {
    root.scale.multiplyScalar(opts.height / finalH);
    root.updateMatrixWorld(true);
  }
  const grounded = new THREE.Box3().setFromObject(root);
  root.position.y = -grounded.min.y;

  const findClip = (...names: string[]) => {
    for (const name of names) {
      const match = animations.find((a) => a.name.toLowerCase().includes(name.toLowerCase()));
      if (match) return match;
    }
    return null;
  };

  const idle = findClip("idle_neutral", "idle", "stand") ?? animations[0] ?? null;
  const walk = findClip("walk") ?? animations[1] ?? animations[0] ?? null;
  const run = findClip("run", "sprint") ?? walk;

  return { root, idle, walk, run };
}

export function applyCityModels(scene: THREE.Scene, kit: ModelKit) {
  const blockFallbacks = new Map<number, THREE.Object3D>();
  scene.traverse((obj) => {
    if (obj.userData.prop === "block" && typeof obj.userData.blockIdx === "number") {
      blockFallbacks.set(obj.userData.blockIdx, obj);
    }
  });

  // 1. Placement des Nouveaux Bâtiments GTA 6 (Skyscrapers, Luxury Hotels, Villas, Hangars)
  BLOCKS.forEach((block, idx) => {
    const list = STYLE[block.style] ?? ["Building1_Large"];
    let template: THREE.Object3D | null = null;
    for (const candidate of list) {
      if (kit.buildings[candidate]) {
        template = kit.buildings[candidate];
        break;
      }
    }
    if (!template) return;

    const fallback = blockFallbacks.get(idx);
    if (fallback) fallback.visible = false;

    const building = template.clone(true);
    const box = new THREE.Box3().setFromObject(building);
    const size = box.getSize(new THREE.Vector3());

    // Scale pour occuper le bloc exactement
    const targetW = block.hw * 2;
    const targetD = block.hd * 2;
    const targetH = block.h;

    const sx = targetW / Math.max(0.1, size.x);
    const sz = targetD / Math.max(0.1, size.z);
    const sy = targetH / Math.max(0.1, size.y);

    building.scale.set(sx, sy, sz);
    const scaledBox = new THREE.Box3().setFromObject(building);
    const center = scaledBox.getCenter(new THREE.Vector3());
    building.position.set(block.x - center.x, -scaledBox.min.y, block.z - center.z);
    building.userData.cull = {
      x: block.x,
      z: block.z,
      radius: Math.max(block.hw, block.hd, block.h * 0.5) + 4,
      maxDist: 140,
    };
    building.matrixAutoUpdate = false;
    building.updateMatrix();
    scene.add(building);
  });

  // 2. Plantation des Palmiers Tropicaux Vice City
  if (kit.palms.length > 0) {
    const palmSpots: [number, number, number][] = [];
    // Boulevard côtier (Z = -64, face à l'océan)
    for (let x = -60; x <= 45; x += 9) {
      palmSpots.push([x, -64, 4.2]);
    }
    // Avenue centrale
    for (let z = -55; z <= 55; z += 14) {
      palmSpots.push([-6, z, 3.8]);
      palmSpots.push([6, z, 3.8]);
    }
    // Quartier des Villas bord de mer
    for (let x = -20; x <= 35; x += 8) {
      palmSpots.push([x, 54, 4.0]);
      palmSpots.push([x, 70, 4.0]);
    }
    // Autour de la piste de course
    for (let z = -40; z <= 40; z += 15) {
      palmSpots.push([-34, z, 3.8]);
    }

    palmSpots.forEach(([x, z, h], idx) => {
      const template = kit.palms[idx % kit.palms.length];
      const palm = template.clone(true);
      const box = new THREE.Box3().setFromObject(palm);
      const currH = Math.max(0.1, box.max.y - box.min.y);
      const s = h / currH;
      palm.scale.setScalar(s);
      palm.position.set(x, 0, z);
      palm.rotation.y = (idx * 1.3) % (Math.PI * 2);
      palm.userData.cull = { x, z, radius: 4, maxDist: 80 };
      palm.matrixAutoUpdate = false;
      palm.updateMatrix();
      scene.add(palm);
    });
  }

  // 3. Voitures de course et véhicules de patrouille stationnés
  const raceCars: { name: string; x: number; z: number; yaw: number; scaleLen: number }[] = [
    { name: "SportsCar2", x: -52, z: 22, yaw: 0, scaleLen: 4.4 }, // Pitlane supercar
    { name: "Cop", x: 11, z: 75, yaw: -Math.PI / 2, scaleLen: 4.4 }, // Voiture de police devant le commissariat
    { name: "Cop", x: 2, z: 12, yaw: Math.PI / 2, scaleLen: 4.3 },
  ];

  raceCars.forEach((item) => {
    const src = kit.cars[item.name] ?? kit.cars["SportsCar"] ?? kit.cars["ferrari"];
    if (!src) return;
    const model = src.clone(true);
    fitVehicle(model, item.scaleLen);
    enhanceCarMaterials(model);
    model.position.set(item.x, 0, item.z);
    model.rotation.y = item.yaw;
    model.userData.cull = { x: item.x, z: item.z, radius: 3.5, maxDist: 80 };
    model.matrixAutoUpdate = false;
    model.updateMatrix();
    scene.add(model);
  });

  // 4b. Maison / Villa 3D (sample_house.glb)
  if (kit.house) {
    const villa = kit.house.clone(true);
    const box = new THREE.Box3().setFromObject(villa);
    const size = box.getSize(new THREE.Vector3());
    const scale = 16.0 / Math.max(size.x, size.z, 0.1);
    villa.scale.setScalar(scale);
    const scaledBox = new THREE.Box3().setFromObject(villa);
    const center = scaledBox.getCenter(new THREE.Vector3());
    villa.position.set(HOUSE.x - center.x, -scaledBox.min.y, HOUSE.z - center.z);
    // Culling strict : la maison (193 meshes) n'est affichée que lorsqu'on est à proximité et dans le champ de vision
    villa.userData.cull = { x: HOUSE.x, z: HOUSE.z, radius: 13, maxDist: 52 };
    villa.matrixAutoUpdate = false;
    villa.updateMatrix();
    scene.add(villa);
  }

  // 4. Avion militaire décoratif stationné près du terminal aéroport
  const milPlane = kit.planes["MilitaryAirplane"] ?? kit.planes["PrivatePlane"];
  if (milPlane) {
    const jet = milPlane.clone(true);
    fitPlane(jet, 10.5);
    enhanceCarMaterials(jet);
    jet.position.set(AIRPORT.x + 14, 0, -10);
    jet.rotation.y = -Math.PI / 2;
    scene.add(jet);
  }
}

export const loadModels = loadModelKit;
