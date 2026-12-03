import * as THREE from "three";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";

const torsoGeo = new THREE.BoxGeometry(0.46, 0.62, 0.26);
const headGeo = new THREE.SphereGeometry(0.16, 10, 8);
const limbGeo = new THREE.BoxGeometry(0.15, 0.7, 0.16);
const armGeo = new THREE.BoxGeometry(0.12, 0.48, 0.12);
const bandGeo = new THREE.BoxGeometry(0.5, 0.08, 0.3);
const gunGeo = new THREE.BoxGeometry(0.07, 0.08, 0.34);
const barGeo = new THREE.PlaneGeometry(0.72, 0.07);

for (const geo of [torsoGeo, headGeo, limbGeo, armGeo, bandGeo, gunGeo, barGeo]) {
  geo.userData.shared = true;
}

const skin = new THREE.MeshStandardMaterial({ color: 0xc4a48a, roughness: 0.72 });
const pants = new THREE.MeshStandardMaterial({ color: 0x1c2128, roughness: 0.86 });
const bandMat = new THREE.MeshStandardMaterial({
  color: 0xe2a04a,
  emissive: 0xe2a04a,
  emissiveIntensity: 0.55,
  roughness: 0.45,
});
const gunMat = new THREE.MeshStandardMaterial({ color: 0x1a1d21, metalness: 0.6, roughness: 0.4 });
const barMat = new THREE.MeshBasicMaterial({ color: 0xc44536 });
const clothHostile = new THREE.MeshStandardMaterial({ color: 0x7a342c, roughness: 0.8 });
const clothCivil = new THREE.MeshStandardMaterial({ color: 0x8d8678, roughness: 0.84 });

for (const mat of [skin, pants, bandMat, gunMat, barMat, clothHostile, clothCivil]) {
  mat.userData.shared = true;
}

export type ActorVisual = {
  group: THREE.Group;
  legs: [THREE.Group, THREE.Group];
  arms: [THREE.Group, THREE.Group];
  bar: THREE.Mesh;
  cloth: THREE.MeshStandardMaterial;
  mixer: THREE.AnimationMixer | null;
  idle: THREE.AnimationAction | null;
  walk: THREE.AnimationAction | null;
  run: THREE.AnimationAction | null;
  gait: "idle" | "walk" | "run";
};

export type ActorTemplate = {
  root: THREE.Object3D;
  idle: THREE.AnimationClip | null;
  walk?: THREE.AnimationClip | null;
  run: THREE.AnimationClip | null;
};

let hostileRoster: ActorTemplate[] = [];
let civilRoster: ActorTemplate[] = [];
let actorTemplate: ActorTemplate | null = null;
let hostileCounter = 0;
let civilCounter = 0;

export function setActorRoster(roster: {
  hostiles?: ActorTemplate[];
  civils?: ActorTemplate[];
}) {
  if (roster.hostiles && roster.hostiles.length > 0) hostileRoster = roster.hostiles;
  if (roster.civils && roster.civils.length > 0) civilRoster = roster.civils;
}

export function setActorTemplate(
  root: THREE.Object3D,
  clips: { idle: THREE.AnimationClip | null; run: THREE.AnimationClip | null },
) {
  actorTemplate = { root, idle: clips.idle, run: clips.run };
}

function pickTemplate(kind: "hostile" | "civil"): ActorTemplate | null {
  if (kind === "hostile" && hostileRoster.length > 0) {
    const pick = hostileRoster[hostileCounter % hostileRoster.length];
    hostileCounter++;
    return pick;
  }
  if (kind === "civil" && civilRoster.length > 0) {
    const pick = civilRoster[civilCounter % civilRoster.length];
    civilCounter++;
    return pick;
  }
  return actorTemplate;
}

function limb(geo: THREE.BoxGeometry, mat: THREE.Material, yPivot: number) {
  const pivot = new THREE.Group();
  pivot.position.y = yPivot;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = -geo.parameters.height / 2;
  pivot.add(mesh);
  return pivot;
}

export function makeActor(kind: "hostile" | "civil"): ActorVisual {
  if (hostileRoster.length > 0 || civilRoster.length > 0 || actorTemplate) return makeRigged(kind);
  const group = new THREE.Group();
  const cloth = (kind === "hostile" ? clothHostile : clothCivil).clone();
  cloth.userData.shared = false;
  cloth.emissive = new THREE.Color(0xc44536);
  cloth.emissiveIntensity = 0;

  const torso = new THREE.Mesh(torsoGeo, cloth);
  torso.position.y = 1.15;
  group.add(torso);

  const head = new THREE.Mesh(headGeo, skin);
  head.position.y = 1.66;
  group.add(head);

  const legL = limb(limbGeo, pants, 0.78);
  legL.position.x = -0.12;
  const legR = limb(limbGeo, pants, 0.78);
  legR.position.x = 0.12;
  group.add(legL, legR);

  const armL = limb(armGeo, cloth, 1.38);
  armL.position.x = -0.32;
  const armR = limb(armGeo, cloth, 1.38);
  armR.position.x = 0.32;
  group.add(armL, armR);

  if (kind === "hostile") {
    const band = new THREE.Mesh(bandGeo, bandMat);
    band.position.set(0, 1.28, 0.02);
    const gun = new THREE.Mesh(gunGeo, gunMat);
    gun.position.set(0.32, 1.05, -0.12);
    group.add(band, gun);
  }

  const bar = new THREE.Mesh(barGeo, barMat);
  bar.position.y = 2.08;
  bar.visible = kind === "hostile";
  group.add(bar);

  return { group, legs: [legL, legR], arms: [armL, armR], bar, cloth, mixer: null, idle: null, walk: null, run: null, gait: "idle" };
}

const blankLimbs = (): Pick<ActorVisual, "legs" | "arms"> => ({
  legs: [new THREE.Group(), new THREE.Group()],
  arms: [new THREE.Group(), new THREE.Group()],
});

function makeRigged(kind: "hostile" | "civil", template?: ActorTemplate): ActorVisual {
  const source = template ?? pickTemplate(kind);
  if (!source) return makeActor(kind);
  const group = new THREE.Group();
  const model = cloneSkinned(source.root) as THREE.Object3D;
  const materials: THREE.MeshStandardMaterial[] = [];
  model.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map((m) => {
        const cloned = m.clone();
        if ("emissive" in cloned) {
          (cloned as THREE.MeshStandardMaterial).emissive = new THREE.Color(
            kind === "hostile" ? 0xc44536 : 0x000000,
          );
          (cloned as THREE.MeshStandardMaterial).emissiveIntensity = 0;
          materials.push(cloned as THREE.MeshStandardMaterial);
        }
        return cloned;
      });
    } else if (mesh.material) {
      const cloned = mesh.material.clone();
      if ("emissive" in cloned) {
        (cloned as THREE.MeshStandardMaterial).emissive = new THREE.Color(
          kind === "hostile" ? 0xc44536 : 0x000000,
        );
        (cloned as THREE.MeshStandardMaterial).emissiveIntensity = 0;
        materials.push(cloned as THREE.MeshStandardMaterial);
      }
      mesh.material = cloned;
    }
  });
  group.add(model);

  const bar = new THREE.Mesh(barGeo, barMat);
  bar.position.y = 2.05;
  bar.visible = kind === "hostile";
  group.add(bar);

  const mixer = new THREE.AnimationMixer(model);
  const idle = source.idle ? mixer.clipAction(source.idle) : null;
  const walkClip = source.walk ?? source.run;
  const walk = walkClip ? mixer.clipAction(walkClip) : null;
  const run = source.run ? mixer.clipAction(source.run) : null;
  idle?.play();

  const baseCloth = materials[0] ?? (kind === "hostile" ? clothHostile : clothCivil).clone();
  const cloth = new Proxy(baseCloth, {
    set(target, prop, value) {
      if (prop === "emissiveIntensity") {
        for (const mat of materials) {
          mat.emissiveIntensity = value;
        }
      }
      return Reflect.set(target, prop, value);
    },
  });

  return {
    group,
    ...blankLimbs(),
    bar,
    cloth,
    mixer,
    idle,
    walk,
    run,
    gait: "idle",
  };
}

export function upgradeActor(actor: ActorVisual, kind: "hostile" | "civil") {
  if (hostileRoster.length === 0 && civilRoster.length === 0 && !actorTemplate) return;
  const next = makeRigged(kind);
  actor.group.clear();
  for (const child of [...next.group.children]) actor.group.add(child);
  actor.bar = next.bar;
  actor.cloth = next.cloth;
  actor.mixer = next.mixer;
  actor.idle = next.idle;
  actor.walk = next.walk;
  actor.run = next.run;
  if (actor.gait === "run") {
    actor.idle?.stop();
    actor.run?.reset().play();
  } else if (actor.gait === "walk") {
    actor.idle?.stop();
    actor.walk?.reset().play();
  }
  actor.legs = next.legs;
  actor.arms = next.arms;
}
