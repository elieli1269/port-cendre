import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { BLOCKS, type BlockStyle } from "@/game/layout";

export type ActorTemplate = {
  root: THREE.Object3D;
  idle: THREE.AnimationClip | null;
  run: THREE.AnimationClip | null;
};

export type ModelKit = {
  cars: Record<string, THREE.Group>;
  buildings: Record<string, THREE.Object3D>;
  actor: THREE.Object3D | null;
  clips: { idle: THREE.AnimationClip | null; run: THREE.AnimationClip | null };
  hostiles: ActorTemplate[];
  civils: ActorTemplate[];
};

const CARS = ["sedan-sports", "sedan", "taxi", "police", "van", "suv", "hatchback-sports"];
const NEW_CAR_MODELS_FBX = ["Cop", "Taxi", "SportsCar", "SUV", "NormalCar1"];
const BUILDINGS = [
  "building-a",
  "building-c",
  "building-e",
  "building-skyscraper-a",
  "building-skyscraper-c",
  "low-detail-building-a",
  "low-detail-building-d",
  "low-detail-building-g",
];
const NEW_BUILDING_MODELS = [
  "House1",
  "House2",
  "Building1_Large",
  "Building2_Large",
  "Building3_Big",
  "Building4",
];

const STYLE: Record<BlockStyle, string[]> = {
  warehouse: ["Building3_Big", "building-e", "building-c"],
  tower: ["Building1_Large", "Building2_Large", "building-skyscraper-c", "building-skyscraper-a"],
  shop: ["Building4", "House2", "building-a", "building-c"],
  kiosk: ["House1", "House2", "low-detail-building-d", "low-detail-building-g"],
};

export function enhanceCarMaterials(model: THREE.Object3D) {
  model.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const processMat = (mat: THREE.Material): THREE.Material => {
      const name = (mat.name || "").toLowerCase();
      // Phares avant émissifs
      if (name.includes("headlight") || name.includes("projector") || name.includes("whitelight") || name.includes("led")) {
        const m = (mat as THREE.MeshStandardMaterial).clone();
        m.emissive = new THREE.Color(0xfff2d4);
        m.emissiveIntensity = 3.2;
        m.roughness = 0.1;
        return m;
      }
      // Feux arrière rouges
      if (name.includes("taillight") || name.includes("redlight")) {
        const m = (mat as THREE.MeshStandardMaterial).clone();
        m.emissive = new THREE.Color(0xff1808);
        m.emissiveIntensity = 2.6;
        m.roughness = 0.15;
        return m;
      }
      // Gyrophare police bleu
      if (name.includes("bluelight")) {
        const m = (mat as THREE.MeshStandardMaterial).clone();
        m.emissive = new THREE.Color(0x1177ff);
        m.emissiveIntensity = 4.0;
        return m;
      }
      // Vitres teintées
      if (name.includes("window") || name.includes("glass")) {
        return new THREE.MeshStandardMaterial({
          color: 0x141e28,
          roughness: 0.12,
          metalness: 0.75,
          transparent: true,
          opacity: 0.88,
        });
      }
      // Carrosserie laquée
      if (
        name.includes("body") ||
        name.includes("orange") ||
        name.includes("white") ||
        name.includes("paint") ||
        name.includes("color")
      ) {
        const m = (mat as THREE.MeshStandardMaterial).clone();
        m.roughness = 0.28;
        m.metalness = 0.65;
        return m;
      }
      // Jantes et chromes
      if (name.includes("chrome") || name.includes("rim") || name.includes("metal")) {
        const m = (mat as THREE.MeshStandardMaterial).clone();
        m.roughness = 0.18;
        m.metalness = 0.92;
        return m;
      }
      // Pneus
      if (name.includes("tire") || name.includes("wheel") || name.includes("rubber")) {
        const m = (mat as THREE.MeshStandardMaterial).clone();
        m.roughness = 0.9;
        m.metalness = 0.05;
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
      // Fenêtres éclairées de nuit
      if (name.includes("yellow") || name.includes("lightyellow") || name.includes("window") || name.includes("glass")) {
        const m = (mat as THREE.MeshStandardMaterial).clone();
        m.emissive = new THREE.Color(0xffcb6b);
        m.emissiveIntensity = 1.35;
        m.roughness = 0.25;
        return m;
      }
      // Murs et façades
      if (
        name.includes("grey") ||
        name.includes("darkgrey") ||
        name.includes("beige") ||
        name.includes("brown") ||
        name.includes("white")
      ) {
        const m = (mat as THREE.MeshStandardMaterial).clone();
        m.roughness = 0.88;
        m.metalness = 0.08;
        return m;
      }
      // Toitures
      if (name.includes("red") || name.includes("darkred") || name.includes("roof")) {
        const m = (mat as THREE.MeshStandardMaterial).clone();
        m.roughness = 0.78;
        m.metalness = 0.15;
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

function primaryMesh(root: THREE.Object3D): THREE.Mesh | null {
  let found: THREE.Mesh | null = null;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!found && mesh.isMesh) found = mesh;
  });
  return found;
}

function prepareGltfCharacter(
  scene: THREE.Group,
  animations: THREE.AnimationClip[],
  options?: {
    height?: number;
    hideMeshes?: string[];
  },
): ActorTemplate {
  if (options?.hideMeshes) {
    scene.traverse((obj) => {
      if (options.hideMeshes!.includes(obj.name)) {
        obj.visible = false;
      }
    });
  }

  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });

  const box = new THREE.Box3().setFromObject(scene);
  const height = Math.max(0.01, box.max.y - box.min.y);
  const targetH = options?.height ?? 1.82;
  const scale = targetH / height;
  scene.scale.setScalar(scale);
  scene.position.y = -box.min.y * scale;

  let idle: THREE.AnimationClip | null = null;
  let run: THREE.AnimationClip | null = null;

  for (const clip of animations) {
    const name = clip.name.toLowerCase();
    if (!idle && name.includes("idle")) idle = clip;
    if (!run && (name.includes("run") || name.includes("walk") || name.includes("sprint"))) run = clip;
  }
  if (!idle && animations.length > 0) idle = animations[0];
  if (!run && animations.length > 1) run = animations[1];

  return { root: scene, idle, run };
}

export async function loadModels(): Promise<ModelKit> {
  const gltf = new GLTFLoader();
  const fbx = new FBXLoader();
  const cars: Record<string, THREE.Group | THREE.Object3D> = {};
  const buildings: Record<string, THREE.Object3D> = {};

  // 1. Chargement des nouveaux bâtiments et maisons 3D réalistes (GLTF)
  await Promise.all([
    ...NEW_BUILDING_MODELS.map(async (name) => {
      try {
        const file = await gltf.loadAsync(`/models/city/${name}.glb`);
        enhanceBuildingMaterials(file.scene);
        buildings[name] = file.scene;
      } catch (err) {
        console.warn(`Bâtiment ${name} ignoré:`, err);
      }
    }),
    ...BUILDINGS.map(async (name) => {
      try {
        const file = await gltf.loadAsync(`/models/city/${name}.glb`);
        enhanceBuildingMaterials(file.scene);
        buildings[name] = file.scene;
      } catch (err) {
        console.warn(`Bâtiment fallback ${name} ignoré:`, err);
      }
    }),
  ]);

  // 2. Chargement des voitures réalistes (Ferrari GLTF + Voitures Quaternius FBX + Voitures Kenney)
  try {
    const ferrariFile = await gltf.loadAsync("/models/cars/ferrari.glb");
    enhanceCarMaterials(ferrariFile.scene);
    cars["ferrari"] = ferrariFile.scene;
  } catch (err) {
    console.warn("ferrari.glb non chargé", err);
  }

  await Promise.all(
    NEW_CAR_MODELS_FBX.map(async (name) => {
      try {
        const file = await fbx.loadAsync(`/models/cars/${name}.fbx`);
        enhanceCarMaterials(file);
        cars[name] = file;
      } catch (err) {
        console.warn(`Voiture ${name}.fbx non chargée:`, err);
      }
    }),
  );

  await Promise.all(
    CARS.map(async (name) => {
      try {
        const file = await gltf.loadAsync(`/models/cars/${name}.glb`);
        enhanceCarMaterials(file.scene);
        cars[name] = file.scene;
      } catch (err) {
        console.warn(`Voiture fallback ${name} non chargée:`, err);
      }
    }),
  );

  const hostiles: ActorTemplate[] = [];
  const civils: ActorTemplate[] = [];

  // 3. Modèles de personnages
  try {
    const soldierGltf = await gltf.loadAsync("/models/characters/Soldier.glb");
    hostiles.push(prepareGltfCharacter(soldierGltf.scene, soldierGltf.animations, { height: 1.84 }));
  } catch (err) {
    console.warn("Soldier.glb non chargé", err);
  }

  try {
    const gangsterGltf = await gltf.loadAsync("/models/characters/gangster.glb");
    hostiles.push(
      prepareGltfCharacter(gangsterGltf.scene, gangsterGltf.animations, {
        height: 1.82,
        hideMeshes: [
          "Sniper",
          "SMG",
          "RocketLauncher",
          "Revolver",
          "Revolver_Small",
          "GrenadeLauncher",
          "ShortCannon",
          "Shotgun",
          "Sniper_2",
          "Shovel",
          "Knife_2",
          "Knife_1",
        ],
      }),
    );
  } catch (err) {
    console.warn("gangster.glb non chargé", err);
  }

  try {
    const citizenGltf = await gltf.loadAsync("/models/characters/citizen.glb");
    civils.push(
      prepareGltfCharacter(citizenGltf.scene, citizenGltf.animations, {
        height: 1.78,
        hideMeshes: ["Sword"],
      }),
    );
  } catch (err) {
    console.warn("citizen.glb non chargé", err);
  }

  let actor: THREE.Object3D | null = null;
  let idle: THREE.AnimationClip | null = null;
  let run: THREE.AnimationClip | null = null;

  if (hostiles.length > 0) {
    actor = hostiles[0].root;
    idle = hostiles[0].idle;
    run = hostiles[0].run;
  } else {
    try {
      const tex = new THREE.TextureLoader();
      const [body, skin, idleFile, runFile] = await Promise.all([
        fbx.loadAsync("/models/characters/characterMedium.fbx"),
        tex.loadAsync("/models/characters/survivorMaleB.png"),
        fbx.loadAsync("/models/characters/idle.fbx"),
        fbx.loadAsync("/models/characters/run.fbx"),
      ]);
      skin.colorSpace = THREE.SRGBColorSpace;
      body.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.material = new THREE.MeshStandardMaterial({ map: skin, roughness: 0.72, metalness: 0.02 });
      });
      const box = new THREE.Box3().setFromObject(body);
      const height = Math.max(0.01, box.max.y - box.min.y);
      const scale = 1.78 / height;
      body.scale.setScalar(scale);
      body.position.y = -box.min.y * scale;
      actor = body;
      idle = idleFile.animations[0] ?? null;
      run = runFile.animations[0] ?? null;
    } catch (err) {
      console.warn("personnage 3D ignoré", err);
    }
  }

  return { cars: cars as Record<string, THREE.Group>, buildings, actor, clips: { idle, run }, hostiles, civils };
}

function fitCar(model: THREE.Object3D, length: number) {
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const s = length / Math.max(size.x, size.z, 0.01);
  model.scale.setScalar(s);
  const lifted = new THREE.Box3().setFromObject(model);
  model.position.y -= lifted.min.y;
}

export function applyCityModels(scene: THREE.Scene, kit: ModelKit) {
  scene.traverse((obj) => {
    if (obj.userData.prop === "block" || obj.userData.prop === "windows" || obj.userData.prop === "parked") {
      obj.visible = false;
    }
  });

  const buckets = new Map<string, THREE.Matrix4[]>();
  const dummy = new THREE.Object3D();
  BLOCKS.forEach((block, index) => {
    const list = STYLE[block.style];
    let name = list[0];
    for (const candidate of list) {
      if (kit.buildings[candidate]) {
        name = candidate;
        break;
      }
    }
    const root = kit.buildings[name];
    if (!root) return;
    const mesh = primaryMesh(root);
    if (!mesh) return;
    root.updateWorldMatrix(true, true);
    const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
    if (size.x < 0.05 || size.y < 0.05 || size.z < 0.05) return;
    let s = Math.min(4.2, Math.max(2.0, 3.2 / size.y));
    let nx = 1;
    let nz = 1;
    let ny = 1;
    const pack = () => {
      nx = Math.max(1, Math.round((block.hw * 2) / (size.x * s)));
      nz = Math.max(1, Math.round((block.hd * 2) / (size.z * s)));
      ny = Math.max(1, Math.round(block.h / (size.y * s)));
      while (nx * nz * ny > 4 && ny > 1) ny -= 1;
      while (nx * nz * ny > 4 && nx > 1) nx -= 1;
      while (nx * nz * ny > 4 && nz > 1) nz -= 1;
      const limit = Math.min(
        (block.hw * 2) / (nx * size.x),
        (block.hd * 2) / (nz * size.z),
        block.h / (ny * size.y),
      );
      if (s > limit) s = limit;
    };
    pack();
    const fw = size.x * s;
    const fd = size.z * s;
    const fh = size.y * s;
    const mList = buckets.get(name) ?? [];
    buckets.set(name, mList);
    for (let iy = 0; iy < ny; iy++) {
      for (let iz = 0; iz < nz; iz++) {
        for (let ix = 0; ix < nx; ix++) {
          dummy.position.set(
            block.x - (nx * fw) / 2 + fw * (ix + 0.5),
            iy * fh,
            block.z - (nz * fd) / 2 + fd * (iz + 0.5),
          );
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(s);
          dummy.updateMatrix();
          mList.push(dummy.matrix.clone());
        }
      }
    }
  });

  for (const [name, matrices] of buckets) {
    const root = kit.buildings[name];
    if (!root || matrices.length === 0) continue;

    const meshes: THREE.Mesh[] = [];
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) meshes.push(obj as THREE.Mesh);
    });

    if (meshes.length === 0) continue;

    for (const mesh of meshes) {
      mesh.updateWorldMatrix(true, false);
      const inst = new THREE.InstancedMesh(mesh.geometry, mesh.material, matrices.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      matrices.forEach((matrix, i) => {
        const m = matrix.clone().multiply(mesh.matrix);
        inst.setMatrixAt(i, m);
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      scene.add(inst);
    }
  }

  const parked: THREE.Object3D[] = [];
  scene.traverse((obj) => {
    if (obj.userData.prop === "parked") parked.push(obj);
  });
  const files = [
    "ferrari",
    "SportsCar",
    "Cop",
    "Taxi",
    "SUV",
    "NormalCar1",
    "police",
    "taxi",
    "sedan-sports",
    "sedan",
    "van",
    "suv",
  ];
  parked.forEach((spot, index) => {
    const name = files[index % files.length];
    const src = kit.cars[name] ?? kit.cars["sedan-sports"] ?? kit.cars["sedan"];
    if (!src) return;
    const model = src.clone(true);
    fitCar(model, 4.15);
    enhanceCarMaterials(model);
    const holder = new THREE.Group();
    holder.position.copy(spot.position);
    holder.rotation.copy(spot.rotation);
    holder.add(model);
    scene.add(holder);
  });
}
