import * as THREE from "three";
import { makeActor, setActorRoster, setActorTemplate, upgradeActor, type ActorVisual } from "@/game/actors";
import { applyCityModels, loadModels, fitPlane, fitVehicle, enhanceCarMaterials } from "@/game/models";
import { GameAudio } from "@/game/audio";
import type { DialogueState, HudSnapshot } from "@/game/types";
import { chatWithNpc, getGreeting, getAmbientChatter, clearNpcMemory } from "@/game/groq";
import { WEAPONS, createGuns } from "@/game/weapons";
import { buildCity, losClear, nearestBox, raySphere, resolveCircle, type Box3, type Medkit, type NavNode } from "@/game/world";
import { RACETRACK_CHECKPOINTS, AIRPORT, CAFE, CAFE_SEATS, POLICE_STATION, HOUSE, WORLD } from "@/game/layout";

type Mode = HudSnapshot["mode"];

type BotCar = {
  mesh: THREE.Group;
  name: string;
  x: number;
  z: number;
  yaw: number;
  speed: number;
  vx: number;
  vz: number;
  angVel: number;
  mass: number;
  maxSpeed: number;
  tiltPitch: number;
  tiltRoll: number;
  wpIdx: number;
  driver: Npc | null;
  spawnX: number;
  spawnZ: number;
  spawnYaw: number;
  spawnWp: number;
};

const BOT_ROAD_LOOP = [
  { x: 0, z: 50 },
  { x: 0, z: -54 },
  { x: 42, z: -54 },
  { x: 42, z: 50 },
];

const CAFE_LINES = [
  "Un espresso bien chaud avant d'aller rouler !",
  "T'as testé la Ferrari sur le circuit Grand Prix ?",
  "La musique du Café Vice met trop bien !",
  "Je finis mon café et je vais faire un tour en voiture.",
  "Le coucher de soleil sur la plage est incroyable aujourd'hui.",
];

type Npc = ActorVisual & {
  id: number;
  name: string;
  isBarman?: boolean;
  isDeskOfficer?: boolean;
  isPolice?: boolean;
  kind: "hostile" | "civil";
  x: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  state: "patrol" | "pause" | "talk" | "chase" | "attack" | "flee" | "toCar" | "drive" | "cafe" | "toCafe" | "dead";
  node: number;
  prev: number;
  see: number;
  cd: number;
  phase: number;
  deadT: number;
  flash: number;
  car: BotCar | null;
  talkPartner?: Npc | null;
  aiT: number;
  robbedCd: number;
};

const STEP = 1 / 60;
const SPAWN = { x: 0, z: 36 };

function clamp(v: number, a: number, b: number) {
  return Math.max(a, Math.min(b, v));
}

function approach(cur: number, goal: number, delta: number) {
  if (cur < goal) return Math.min(goal, cur + delta);
  return Math.max(goal, cur - delta);
}

function wrapPi(v: number) {
  let n = v;
  while (n > Math.PI) n -= Math.PI * 2;
  while (n < -Math.PI) n += Math.PI * 2;
  return n;
}

function norm3(x: number, y: number, z: number) {
  const l = Math.hypot(x, y, z) || 1;
  return { x: x / l, y: y / l, z: z / l };
}

function aimBasis(yaw: number, pitch: number) {
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const fx = -Math.sin(yaw) * cp;
  const fy = sp;
  const fz = -Math.cos(yaw) * cp;
  const right = norm3(-fz, 0, fx);
  const ux = right.y * fz - right.z * fy;
  const uy = right.z * fx - right.x * fz;
  const uz = right.x * fy - right.y * fx;
  return { fx, fy, fz, rx: right.x, ry: right.y, rz: right.z, ux, uy, uz };
}

type Probe = {
  getYaw: () => number;
  getSpeed: () => number;
  getPos: () => { x: number; z: number };
  setKeys: (codes: string[]) => void;
  setRide: (on: boolean) => void;
};

declare global {
  interface Window {
    __controlsTest?: Probe;
  }
}

export class PortGame {
  readonly audio = new GameAudio();
  private readonly canvas: HTMLCanvasElement;
  private readonly onHud: (hud: HudSnapshot) => void;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly botCars: BotCar[] = [];
  private readonly viewScene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly viewCamera: THREE.PerspectiveCamera;
  private readonly euler = new THREE.Euler(0, 0, 0, "YXZ");
  private readonly frustum = new THREE.Frustum();
  private readonly projScreenMatrix = new THREE.Matrix4();
  private readonly cullSphere = new THREE.Sphere();
  private tvDrawAcc = 0;
  private waterFrame = 0;
  private readonly colliders: Box3[];
  private readonly los: Box3[];
  private readonly nav: NavNode[];
  private readonly medkits: Medkit[];
  private readonly rain: THREE.BufferAttribute;
  private readonly cafeDoor: THREE.Group;
  private readonly cafeDoorCollider: Box3;
  private readonly policeDoor: THREE.Group;
  private readonly policeDoorCollider: Box3;
  private readonly waterMeshes: THREE.Mesh[];
  private readonly tvScreenMesh: THREE.Mesh;
  private readonly tableRemoteMesh: THREE.Group;
  private readonly viewRemote: THREE.Group;
  private readonly tvVideo: HTMLVideoElement;
  private readonly tvVideoTex: THREE.VideoTexture;
  private readonly tvCanvas: HTMLCanvasElement;
  private readonly tvCtx: CanvasRenderingContext2D;
  private readonly tvCanvasTex: THREE.CanvasTexture;
  private holdingRemote = false;
  private remotePressT = 0;
  private tvChannel = 0;
  private cafeDoorOpen = false;
  private cafeDoorAngle = 0;
  private policeDoorOpen = false;
  private policeDoorAngle = 0;
  private cafeChatT = 2.5;
  private readonly guns: THREE.Group[];
  private readonly flashes: THREE.Mesh[];
  private readonly gunRoot: THREE.Group;
  private readonly muzzleLight: THREE.PointLight;
  private readonly ac = new AbortController();
  private readonly ro: ResizeObserver;
  private readonly npcs: Npc[] = [];
  private readonly liveKeys = new Set<string>();
  private probe: Probe;

  private raf = 0;
  private last = 0;
  private acc = 0;
  private hudAcc = 0;
  private emitSoon = false;
  private attr = 0.4;
  private clock = 0;
  private mode: Mode = "menu";
  private x = SPAWN.x;
  private z = SPAWN.z;
  private vx = 0;
  private vz = 0;
  private yaw = 0;
  private pitch = 0;
  private bob = 0;
  private stepT = 0.2;
  private health = 100;
  private money = 50;
  private wanted = 0;
  private arrested = false;
  private arrestT = 0;
  private playerY = 0;
  private playerVy = 0;
  private parachuteOpen = false;
  private weaponOut = false;
  private readonly carDriver: THREE.Group;
  private readonly parachuteGroup: THREE.Group;
  private seated = false;
  private dialogue: DialogueState | null = null;
  private weaponWarnT = 0;
  private score = 0;
  private best = 0;
  private wave = 1;
  private weaponIndex = 0;
  private mags = WEAPONS.map((w) => w.mag);
  private reserves = WEAPONS.map((w) => w.reserve);
  private reloading = 0;
  private reloadDur = 1;
  private cooldown = 0;
  private bloom = 0;
  private visualRecoil = 0;
  private shake = 0;
  private shakeT = 0;
  private muzzle = 0;
  private invuln = 0;
  private damageFlash = 0;
  private hitMarker = 0;
  private message = "";
  private msgT = 0;
  private cleared = false;
  private between = 0;
  private civilSpawned = 0;
  private nextId = 1;
  private mouseFire = false;
  private touchFire = false;
  private tapFire = false;
  private heldWas = false;
  private touchX = 0;
  private touchY = 0;
  private pedalGas = false;
  private pedalBrake = false;
  private forcedKeys: Set<string> | null = null;
  private locked = false;
  private dragging = false;
  private dragX = 0;
  private dragY = 0;
  private dragMoved = 0;
  private lookDx = 0;
  private lookDy = 0;
  private swayX = 0;
  private swayY = 0;
  private dead = false;
  private readonly coarse: boolean;
  private riding = false;
  private vehicleMode: "none" | "car" | "plane" = "car";
  private carX = -44;
  private carZ = 32;
  private carYaw = 0;
  private carSpeed = 0;
  private carVx = 0;
  private carVz = 0;
  private carAngVel = 0;
  private carBodyPitch = 0;
  private carBodyRoll = 0;
  private carSpin = 0;
  private personalCarX = -44;
  private personalCarZ = 32;
  private personalCarYaw = 0;
  private activeBotCar: BotCar | null = null;
  private readonly car: THREE.Group;
  private readonly carWheels: THREE.Mesh[] = [];

  // Boisson servie en main propre par le barman
  private drinkType: "none" | "espresso" | "cocktail" = "none";
  private drinkTimer = 0;
  private handOffTimer = 0;
  private barmanServeT = 0;
  private readonly drinkRoot: THREE.Group;
  private readonly viewEspresso: THREE.Group;
  private readonly viewCocktail: THREE.Group;
  private readonly handOffCup: THREE.Group;

  // Avion Pilotable GTA 6 (Aircraft simulation)
  private planeX = AIRPORT.planeSpawn.x;
  private planeY = 0;
  private planeZ = AIRPORT.planeSpawn.z;
  private planeYaw = 0;
  private planePitch = 0;
  private planeRoll = 0;
  private planeSpeed = 0;
  private planeVy = 0;
  private propellerSpin = 0;
  private readonly plane: THREE.Group;
  private propellerMesh: THREE.Object3D | null = null;

  // Chrono et Checkpoints Circuit de course
  private lapTime = 0;
  private bestLapTime = 0;
  private lapNumber = 1;
  private nextCp = 0;
  private vehiclePrompt = "";

  constructor(canvas: HTMLCanvasElement, hooks: { onHud: (hud: HudSnapshot) => void }) {
    this.canvas = canvas;
    this.onHud = hooks.onHud;
    this.coarse = window.matchMedia("(pointer: coarse)").matches;
    try {
      this.best = Number(localStorage.getItem("port-cendre-best") || 0) || 0;
    } catch {
      this.best = 0;
    }

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.autoClear = false;
    this.renderer.setClearColor(0x28162e, 1);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));

    this.camera = new THREE.PerspectiveCamera(78, 1, 0.08, 165);
    this.viewCamera = new THREE.PerspectiveCamera(70, 1, 0.05, 8);
    this.viewScene.add(this.viewCamera);
    const viewKey = new THREE.DirectionalLight(0xfff2df, 2.4);
    viewKey.position.set(0.6, 1.4, 1);
    this.viewScene.add(viewKey);
    this.viewScene.add(new THREE.AmbientLight(0x9eb0c2, 0.55));
    const guns = createGuns();
    this.gunRoot = guns.root;
    this.guns = guns.guns;
    this.flashes = guns.flashes;
    this.viewCamera.add(this.gunRoot);
    this.muzzleLight = new THREE.PointLight(0xffe2b0, 0, 3, 2);
    this.gunRoot.add(this.muzzleLight);

    // Boissons 3D en main (espresso & cocktail)
    this.drinkRoot = new THREE.Group();
    this.viewEspresso = this.buildEspressoMesh();
    this.viewEspresso.visible = false;
    this.viewCocktail = this.buildCocktailMesh();
    this.viewCocktail.visible = false;
    this.drinkRoot.add(this.viewEspresso, this.viewCocktail);
    this.viewCamera.add(this.drinkRoot);

    this.handOffCup = this.buildEspressoMesh();
    this.handOffCup.scale.setScalar(1.35);
    this.handOffCup.visible = false;
    this.scene.add(this.handOffCup);

    const city = buildCity(this.scene, this.renderer);
    this.colliders = city.colliders;
    this.los = city.los;
    this.nav = city.nav;
    this.medkits = city.medkits;
    this.rain = city.rain;
    this.cafeDoor = city.cafeDoor;
    this.cafeDoorCollider = city.cafeDoorCollider;
    this.policeDoor = city.policeDoor;
    this.policeDoorCollider = city.policeDoorCollider;
    this.waterMeshes = city.waterMeshes;
    this.tvScreenMesh = city.tvScreenMesh;
    this.tableRemoteMesh = city.tableRemoteMesh;

    // Télécommande 3D en main + Vidéo Documentaire Animalier libre de droit
    this.viewRemote = this.buildRemoteMesh();
    this.viewRemote.visible = false;
    this.drinkRoot.add(this.viewRemote);

    this.tvVideo = document.createElement("video");
    this.tvVideo.src = "./videos/wildlife.mp4";
    this.tvVideo.loop = true;
    this.tvVideo.playsInline = true;
    this.tvVideo.preload = "auto";
    this.tvVideoTex = new THREE.VideoTexture(this.tvVideo);
    this.tvVideoTex.colorSpace = THREE.SRGBColorSpace;

    this.tvCanvas = document.createElement("canvas");
    this.tvCanvas.width = 512;
    this.tvCanvas.height = 288;
    this.tvCtx = this.tvCanvas.getContext("2d")!;
    this.tvCanvasTex = new THREE.CanvasTexture(this.tvCanvas);
    this.tvCanvasTex.colorSpace = THREE.SRGBColorSpace;
    (this.tvScreenMesh.material as THREE.MeshBasicMaterial).map = this.tvCanvasTex;
    this.drawTvCanvas(0);

    this.carDriver = this.buildDriverMesh();
    this.carDriver.visible = false;
    this.car = this.buildCar();
    this.car.add(this.carDriver);
    this.scene.add(this.car);
    this.placeCar();

    this.parachuteGroup = this.buildParachuteMesh();
    this.parachuteGroup.visible = false;
    this.scene.add(this.parachuteGroup);

    this.plane = this.buildPlane();
    this.scene.add(this.plane);
    this.placePlane();

    void loadModels()
      .then((kit) => {
        if (this.dead) return;
        applyCityModels(this.scene, kit);
        const sports = kit.cars["ferrari"] ?? kit.cars["SportsCar2"] ?? kit.cars["SportsCar"];
        if (sports) this.mountDriveCar(sports);
        const flyable = kit.planes["SmallPlane"] ?? kit.planes["PrivatePlane"];
        if (flyable) this.mountPlane(flyable);

        if ((kit.hostiles && kit.hostiles.length > 0) || (kit.civils && kit.civils.length > 0)) {
          setActorRoster({ hostiles: kit.hostiles, civils: kit.civils });
          for (const npc of this.npcs) upgradeActor(npc, npc.kind);
        } else if (kit.actor) {
          setActorTemplate(kit.actor, kit.clips);
          for (const npc of this.npcs) upgradeActor(npc, npc.kind);
        }

        // 6 voitures 3D dans les rues (pilotées par bots ou volables par le joueur)
        if (this.botCars.length === 0) {
          const specs = [
            { name: "Taxi", label: "Taxi Vice", x: 0, z: 18, yaw: 0, wpIdx: 1, mass: 1.15, maxSpeed: 42 },
            { name: "SUV", label: "SUV Blindé", x: 42, z: -18, yaw: Math.PI, wpIdx: 3, mass: 1.65, maxSpeed: 38 },
            { name: "NormalCar1", label: "Berline", x: 20, z: -54, yaw: -Math.PI / 2, wpIdx: 2, mass: 1.0, maxSpeed: 46 },
            { name: "NormalCar2", label: "Coupé Urbain", x: -24, z: 50, yaw: Math.PI / 2, wpIdx: 0, mass: 0.95, maxSpeed: 48 },
            { name: "SportsCar", label: "Sport GT", x: 42, z: 22, yaw: 0, wpIdx: 0, mass: 0.9, maxSpeed: 58 },
            { name: "SportsCar2", label: "Turbo V8", x: 0, z: -32, yaw: Math.PI, wpIdx: 0, mass: 0.92, maxSpeed: 60 },
          ];
          for (const spec of specs) {
            const src = kit.cars[spec.name] ?? kit.cars["SportsCar2"] ?? kit.cars["ferrari"];
            if (!src) continue;
            const model = src.clone(true);
            fitVehicle(model, 4.3);
            enhanceCarMaterials(model);
            const wrap = new THREE.Group();
            wrap.add(model);
            wrap.position.set(spec.x, 0, spec.z);
            wrap.rotation.y = spec.yaw;
            this.scene.add(wrap);
            this.botCars.push({
              mesh: wrap,
              name: spec.label,
              x: spec.x,
              z: spec.z,
              yaw: spec.yaw,
              speed: 0,
              vx: 0,
              vz: 0,
              angVel: 0,
              mass: spec.mass,
              maxSpeed: spec.maxSpeed,
              tiltPitch: 0,
              tiltRoll: 0,
              wpIdx: spec.wpIdx,
              driver: null,
              spawnX: spec.x,
              spawnZ: spec.z,
              spawnYaw: spec.yaw,
              spawnWp: spec.wpIdx,
            });
          }
        }
        // Précompilation de tous les shaders WebGL pour éviter tout gel/freeze en tournant la caméra
        this.renderer.compile(this.scene, this.camera);
      })
      .catch((err) => console.warn("modèles 3D", err));

    const signal = this.ac.signal;
    window.addEventListener("keydown", this.onKeyDown, { signal });
    window.addEventListener("keyup", this.onKeyUp, { signal });
    window.addEventListener("blur", this.onBlur, { signal });
    document.addEventListener("pointerlockchange", this.onLock, { signal });
    window.addEventListener("mousemove", this.onMouseMove, { signal });
    window.addEventListener("mousedown", this.onMouseDown, { signal });
    window.addEventListener("mouseup", this.onMouseUp, { signal });
    canvas.addEventListener("pointerdown", this.onPointerDown, { signal });
    canvas.addEventListener("pointermove", this.onPointerMove, { signal });
    window.addEventListener("pointerup", this.onPointerUp, { signal });
    canvas.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();

    this.probe = {
      getYaw: () => this.yaw,
      getSpeed: () => Math.hypot(this.vx, this.vz),
      getPos: () => ({ x: this.x, z: this.z }),
      setKeys: (codes) => {
        this.forcedKeys = codes.length ? new Set(codes) : null;
      },
      setRide: (on) => this.forceRide(on),
    };
    window.__controlsTest = this.probe;

    this.pushHud();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy() {
    if (this.dead) return;
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.ac.abort();
    this.ro.disconnect();
    if (window.__controlsTest === this.probe) delete window.__controlsTest;
    this.audio.destroy();
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    const collect = (obj: THREE.Object3D) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry && !mesh.geometry.userData.shared) geos.add(mesh.geometry);
      const material = mesh.material;
      const list = Array.isArray(material) ? material : material ? [material] : [];
      for (const mat of list) {
        if (!mat.userData.shared) mats.add(mat);
      }
    };
    this.scene.traverse(collect);
    this.viewScene.traverse(collect);
    for (const geo of geos) geo.dispose();
    for (const mat of mats) {
      const standard = mat as THREE.MeshStandardMaterial;
      if (standard.map && standard.map !== standard.emissiveMap) standard.map.dispose();
      standard.emissiveMap?.dispose();
      mat.dispose();
    }
    this.renderer.dispose();
  }

  start() {
    this.audio.unlock();
    this.resetSim();
    this.mode = "play";
    this.message = "GTA 6 VICE CITY : W accélérer, A/D tourner, Espace drift, F sortir.";
    this.msgT = 3.2;
    this.pushHud();
  }

  pause() {
    if (this.mode !== "play") return;
    this.mode = "pause";
    this.mouseFire = false;
    this.touchFire = false;
    this.pedalGas = false;
    this.pedalBrake = false;
    this.emitSoon = true;
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.pushHud();
  }

  resume() {
    if (this.mode !== "pause") return;
    this.mode = "play";
    this.tryLock();
    this.pushHud();
  }

  tryLock() {
    if (this.usesHandset()) return;
    const lock = this.canvas.requestPointerLock.bind(this.canvas) as (opts?: { unadjustedMovement?: boolean }) => void | Promise<void>;
    try {
      const pending = lock({ unadjustedMovement: true });
      if (pending && typeof (pending as Promise<void>).then === "function") {
        void (pending as Promise<void>).catch(() => {
          try {
            this.canvas.requestPointerLock();
          } catch {
            /* iframe or mobile */
          }
        });
      }
    } catch {
      try {
        this.canvas.requestPointerLock();
      } catch {
        /* no pointer lock */
      }
    }
  }

  toggleMute() {
    this.audio.unlock();
    this.audio.setMuted(!this.audio.muted);
    this.pushHud();
  }

  setFire(held: boolean) {
    this.touchFire = held;
  }

  setPedal(which: "gas" | "brake", held: boolean) {
    if (which === "gas") this.pedalGas = held;
    else this.pedalBrake = held;
  }

  setTouchMove(x: number, y: number) {
    this.touchX = x;
    this.touchY = y;
  }

  addLook(dx: number, dy: number) {
    const sens = this.usesHandset() ? 0.0052 : 0.00215;
    this.yaw -= dx * sens;
    this.pitch = clamp(this.pitch - dy * sens, -1.35, 1.35);
    this.lookDx += dx;
    this.lookDy += dy;
  }

  requestReload() {
    if (this.mode === "play") this.startReload();
  }

  cycleWeapon() {
    if (this.mode !== "play" || this.riding) return;
    this.switchTo((this.weaponIndex + 1) % WEAPONS.length);
  }

  private nearestBotCar(maxDist = 5.0): BotCar | null {
    let best: BotCar | null = null;
    let bestD = maxDist;
    for (const c of this.botCars) {
      const d = Math.hypot(this.x - c.x, this.z - c.z);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  toggleVehicle() {
    if (this.mode !== "play") return;
    if (this.vehicleMode === "car") {
      this.exitCar();
    } else if (this.vehicleMode === "plane") {
      this.exitPlane();
    } else {
      const pCarX = this.activeBotCar ? this.personalCarX : this.carX;
      const pCarZ = this.activeBotCar ? this.personalCarZ : this.carZ;
      const distCar = Math.hypot(this.x - pCarX, this.z - pCarZ);
      const distPlane = Math.hypot(this.x - this.planeX, this.z - this.planeZ);
      const nearBot = this.nearestBotCar(5.0);
      const distBot = nearBot ? Math.hypot(this.x - nearBot.x, this.z - nearBot.z) : 999;

      if (distPlane < 5.8 && distPlane < distCar && distPlane < distBot && this.planeY < 2.5) {
        this.enterPlane();
      } else if (nearBot && distBot <= distCar) {
        this.enterBotCar(nearBot);
      } else if (distCar < 5.0) {
        this.enterCar(false);
      } else {
        this.message = "Trop loin d'un véhicule (Voiture ou Avion)";
        this.msgT = 1.3;
        this.emitSoon = true;
      }
    }
  }

  private forceRide(on: boolean) {
    if (this.mode !== "play") this.start();
    if (on) {
      this.vehicleMode = "car";
      this.riding = true;
      this.x = this.carX;
      this.z = this.carZ;
      this.yaw = this.carYaw;
      this.vx = 0;
      this.vz = 0;
    } else if (this.vehicleMode === "car") {
      this.exitCar();
    } else if (this.vehicleMode === "plane") {
      this.exitPlane();
    }
  }

  private enterCar(force: boolean) {
    const dist = Math.hypot(this.x - this.carX, this.z - this.carZ);
    if (!force && dist > 5.0) {
      this.message = "Trop loin de la supercar";
      this.msgT = 1.1;
      this.emitSoon = true;
      return;
    }
    this.activeBotCar = null;
    this.car.add(this.carDriver);
    this.vehicleMode = "car";
    this.riding = true;
    this.carSpeed = 0;
    this.carVx = 0;
    this.carVz = 0;
    this.carAngVel = 0;
    this.carBodyPitch = 0;
    this.carBodyRoll = 0;
    this.x = this.carX;
    this.z = this.carZ;
    this.yaw = this.carYaw;
    this.vx = 0;
    this.vz = 0;
    this.pitch = 0;
    this.message = "Supercar : W gaz, A/D tourner, Espace drift, F descendre";
    this.msgT = 2.2;
    this.emitSoon = true;
  }

  private enterBotCar(botCar: BotCar) {
    // Sauvegarder la position de la supercar personnelle
    if (!this.activeBotCar) {
      this.personalCarX = this.carX;
      this.personalCarZ = this.carZ;
      this.personalCarYaw = this.carYaw;
    }
    if (botCar.driver) {
      const victim = botCar.driver;
      botCar.driver = null;
      victim.car = null;
      const exitPos = resolveCircle(botCar.x - Math.cos(botCar.yaw) * 2.3, botCar.z + Math.sin(botCar.yaw) * 2.3, 0.4, this.colliders);
      victim.x = exitPos.x;
      victim.z = exitPos.z;
      victim.group.position.set(victim.x, 0, victim.z);
      victim.group.visible = true;
      victim.state = "flee";
      victim.see = 5.0;
      this.wanted = Math.min(5, this.wanted + 1);
      this.spawnPolice(1);
      this.audio.crash(0.4);
      this.message = `Voiture volée (${botCar.name}) ! +1 ★ Police alertée !`;
      this.msgT = 2.6;
    } else {
      this.audio.pickup();
      this.message = `${botCar.name} : W gaz, A/D tourner, Espace drift, F descendre`;
      this.msgT = 2.2;
    }
    this.activeBotCar = botCar;
    botCar.mesh.add(this.carDriver);
    this.vehicleMode = "car";
    this.riding = true;
    this.carX = botCar.x;
    this.carZ = botCar.z;
    this.carYaw = botCar.yaw;
    this.carSpeed = botCar.speed;
    this.carVx = botCar.vx;
    this.carVz = botCar.vz;
    this.carAngVel = 0;
    this.carBodyPitch = 0;
    this.carBodyRoll = 0;
    this.x = this.carX;
    this.z = this.carZ;
    this.yaw = this.carYaw;
    this.vx = 0;
    this.vz = 0;
    this.pitch = 0;
    this.emitSoon = true;
  }

  private exitCar() {
    const rx = Math.cos(this.carYaw);
    const rz = -Math.sin(this.carYaw);
    this.vehicleMode = "none";
    this.riding = false;
    this.carSpeed = 0;
    this.carVx = 0;
    this.carVz = 0;
    this.carAngVel = 0;
    this.carBodyPitch = 0;
    this.carBodyRoll = 0;
    this.x = clamp(this.carX + rx * 2.8, -WORLD + 4, WORLD - 4);
    this.z = clamp(this.carZ + rz * 2.8, -WORLD + 4, WORLD - 4);
    this.yaw = this.carYaw;
    this.pitch = 0;
    this.vx = 0;
    this.vz = 0;
    if (this.activeBotCar) {
      this.activeBotCar.x = this.carX;
      this.activeBotCar.z = this.carZ;
      this.activeBotCar.yaw = this.carYaw;
      this.activeBotCar.speed = 0;
      this.activeBotCar.vx = 0;
      this.activeBotCar.vz = 0;
      this.activeBotCar.angVel = 0;
      this.activeBotCar.tiltPitch = 0;
      this.activeBotCar.tiltRoll = 0;
      this.activeBotCar.mesh.rotation.set(0, this.carYaw, 0);
      this.car.add(this.carDriver);
      this.carDriver.visible = false;
      this.activeBotCar = null;
      this.carX = this.personalCarX;
      this.carZ = this.personalCarZ;
      this.carYaw = this.personalCarYaw;
    } else {
      this.placeCar();
    }
    this.message = "À pied. F près d'une voiture ou de l'avion.";
    this.msgT = 1.8;
    this.emitSoon = true;
  }

  private enterPlane() {
    this.vehicleMode = "plane";
    this.riding = true;
    this.planeSpeed = 0;
    this.x = this.planeX;
    this.z = this.planeZ;
    this.yaw = this.planeYaw;
    this.vx = 0;
    this.vz = 0;
    this.pitch = this.planePitch;
    this.message = "Avion : W gaz, Espace cabrer/décoller, A/D roulis, F sortir";
    this.msgT = 2.8;
    this.emitSoon = true;
  }

  private exitPlane() {
    const airborne = this.planeY > 2.0;
    this.vehicleMode = "none";
    this.riding = false;
    if (airborne) {
      this.playerY = this.planeY;
      this.playerVy = -2;
      this.parachuteOpen = false;
      this.message = "CHUTE LIBRE ! Appuie sur ESPACE pour ouvrir le parachute !";
      this.msgT = 3.5;
      this.x = clamp(this.planeX, -WORLD + 4, WORLD - 4);
      this.z = clamp(this.planeZ, -WORLD + 4, WORLD - 4);
    } else {
      const rx = Math.cos(this.planeYaw);
      const rz = -Math.sin(this.planeYaw);
      this.x = clamp(this.planeX + rx * 3.5, -WORLD + 4, WORLD - 4);
      this.z = clamp(this.planeZ + rz * 3.5, -WORLD + 4, WORLD - 4);
      this.message = "À pied. F pour remonter dans l'avion ou une supercar.";
      this.msgT = 1.8;
    }
    this.yaw = this.planeYaw;
    this.pitch = 0;
    this.vx = 0;
    this.vz = 0;
    this.emitSoon = true;
    this.placePlane();
  }

  private buildCar() {
    const group = new THREE.Group();
    const paint = new THREE.MeshStandardMaterial({ color: 0xcc1122, metalness: 0.72, roughness: 0.22 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x14181e, metalness: 0.4, roughness: 0.45 });
    const glass = new THREE.MeshStandardMaterial({
      color: 0x112233,
      metalness: 0.85,
      roughness: 0.05,
      transparent: true,
      opacity: 0.85,
    });
    const lamp = new THREE.MeshStandardMaterial({ color: 0xfff1d2, emissive: 0xffe2a8, emissiveIntensity: 1.5, roughness: 0.3 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.46, 4.25), paint);
    body.position.y = 0.58;
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.16, 4.05), dark);
    skirt.position.y = 0.32;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.42, 1.7), glass);
    cabin.position.set(0, 0.98, -0.25);
    const nose = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.1, 0.28), lamp);
    nose.position.set(0, 0.62, -2.05);
    group.add(body, skirt, cabin, nose);
    const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.24, 12);
    wheelGeo.rotateZ(Math.PI / 2);
    const rubber = new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.92 });
    for (const [x, z] of [
      [-0.92, 1.35],
      [0.92, 1.35],
      [-0.92, -1.35],
      [0.92, -1.35],
    ] as const) {
      const wheel = new THREE.Mesh(wheelGeo, rubber);
      wheel.position.set(x, 0.32, z);
      group.add(wheel);
      this.carWheels.push(wheel);
    }
    return group;
  }

  private buildEspressoMesh(): THREE.Group {
    const g = new THREE.Group();
    const ceramic = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.25, metalness: 0.05 });
    const coffee = new THREE.MeshStandardMaterial({ color: 0x2b1608, roughness: 0.15 });
    const crema = new THREE.MeshStandardMaterial({ color: 0xa46b38, roughness: 0.4 });
    const saucer = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.048, 0.012, 16), ceramic);
    saucer.position.y = -0.042;
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.03, 0.075, 16), ceramic);
    const liquid = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.008, 16), coffee);
    liquid.position.y = 0.028;
    const foam = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.005, 16), crema);
    foam.position.y = 0.031;
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.02, 0.006, 8, 12, Math.PI), ceramic);
    handle.rotation.z = -Math.PI / 2;
    handle.position.set(0.04, 0.002, 0);
    g.add(saucer, cup, liquid, foam, handle);
    g.position.set(0.24, -0.22, -0.42);
    return g;
  }

  private buildCocktailMesh(): THREE.Group {
    const g = new THREE.Group();
    const glassMat = new THREE.MeshStandardMaterial({ color: 0xdff6ff, transparent: true, opacity: 0.55, roughness: 0.08, metalness: 0.2 });
    const drinkMat = new THREE.MeshStandardMaterial({ color: 0xff4b8b, emissive: 0x661030, emissiveIntensity: 0.4, roughness: 0.2 });
    const stemMat = new THREE.MeshStandardMaterial({ color: 0xeaf8ff, roughness: 0.1 });
    const strawMat = new THREE.MeshStandardMaterial({ color: 0x00e5ff, roughness: 0.3 });
    const limeMat = new THREE.MeshStandardMaterial({ color: 0x55dd33, roughness: 0.5 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.038, 0.006, 14), stemMat);
    base.position.y = -0.065;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.06, 10), stemMat);
    stem.position.y = -0.035;
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.015, 0.075, 16), glassMat);
    bowl.position.y = 0.025;
    const liquid = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.014, 0.052, 16), drinkMat);
    liquid.position.y = 0.018;
    const straw = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.09, 8), strawMat);
    straw.position.set(0.015, 0.048, 0);
    straw.rotation.z = -0.25;
    const lime = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.006, 10), limeMat);
    lime.position.set(-0.042, 0.058, 0);
    lime.rotation.z = 0.6;
    g.add(base, stem, bowl, liquid, straw, lime);
    g.position.set(0.24, -0.21, -0.42);
    return g;
  }

  private buildRemoteMesh(): THREE.Group {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.42, metalness: 0.25 });
    const btnMat = new THREE.MeshStandardMaterial({ color: 0x3f3f46, roughness: 0.5 });
    const powerMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 0.9 });
    const irMat = new THREE.MeshStandardMaterial({ color: 0xff2a55, emissive: 0xff0033, emissiveIntensity: 0.2 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.022, 0.19), bodyMat);
    const power = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.008, 10), powerMat);
    power.position.set(-0.015, 0.013, -0.07);
    const dpad = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.006, 14), btnMat);
    dpad.position.set(0, 0.013, -0.02);
    const chUp = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.006, 0.018), new THREE.MeshStandardMaterial({ color: 0x22c55e }));
    chUp.position.set(0.016, 0.013, 0.025);
    const chDn = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.006, 0.018), new THREE.MeshStandardMaterial({ color: 0x38bdf8 }));
    chDn.position.set(-0.016, 0.013, 0.025);
    const irLed = new THREE.Mesh(new THREE.SphereGeometry(0.007, 8, 6), irMat);
    irLed.position.set(0, 0, -0.098);
    irLed.name = "irLed";

    g.add(body, power, dpad, chUp, chDn, irLed);
    g.position.set(0.24, -0.2, -0.38);
    g.rotation.set(0.25, -0.15, 0.05);
    return g;
  }

  private getTvChannelName(ch: number): string {
    if (ch === 1) return "Documentaire Animalier (Libre de droit)";
    if (ch === 2) return "Vice City News 24/7";
    if (ch === 3) return "Grand Prix Motorsport";
    return "Veille";
  }

  toggleRemote() {
    if (this.mode !== "play" || this.riding) return;
    this.holdingRemote = !this.holdingRemote;
    if (this.holdingRemote) {
      this.weaponOut = false;
      this.drinkTimer = 0;
      this.drinkType = "none";
      this.tableRemoteMesh.visible = false;
      this.message = "Télécommande en main · Clic gauche ou C pour changer de chaîne";
    } else {
      this.tableRemoteMesh.visible = true;
      this.message = "Télécommande posée sur la table";
    }
    this.msgT = 2.0;
    this.audio.pickup();
    this.emitSoon = true;
  }

  setTvChannel(ch: number) {
    const next = ((ch % 4) + 4) % 4;
    this.tvChannel = next;
    this.holdingRemote = true;
    this.weaponOut = false;
    this.drinkTimer = 0;
    this.drinkType = "none";
    this.tableRemoteMesh.visible = false;
    this.remotePressT = 0.28;
    this.audio.serveDrink();

    const mat = this.tvScreenMesh.material as THREE.MeshBasicMaterial;
    if (next === 1) {
      mat.map = this.tvVideoTex;
      mat.needsUpdate = true;
      this.tvVideo.muted = this.audio.muted;
      this.tvVideo.currentTime = 0;
      void this.tvVideo.play().catch(() => {});
    } else {
      this.tvVideo.pause();
      mat.map = this.tvCanvasTex;
      mat.needsUpdate = true;
      this.drawTvCanvas(next);
    }
    this.message = `📺 Chaîne ${next || "OFF"} : ${this.getTvChannelName(next)}`;
    this.msgT = 2.6;
    this.emitSoon = true;
  }

  nextTvChannel() {
    this.setTvChannel(this.tvChannel + 1);
  }

  private drawTvCanvas(ch: number) {
    const ctx = this.tvCtx;
    const w = this.tvCanvas.width;
    const h = this.tvCanvas.height;
    const t = this.clock;
    if (ch === 0) {
      ctx.fillStyle = "#090d16";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#334155";
      ctx.font = "bold 24px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("VICE TV · VEILLE", w / 2, h / 2 - 8);
      ctx.fillStyle = "#64748b";
      ctx.font = "15px sans-serif";
      ctx.fillText("Cliquez sur Changer pour regarder", w / 2, h / 2 + 24);
    } else if (ch === 2) {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, "#1e1b4b");
      grad.addColorStop(1, "#be185d");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#0ea5e9";
      ctx.fillRect(18, 18, 175, 30);
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 16px sans-serif";
      ctx.textAlign = "left";
      ctx.fillText("VICE CITY NEWS 24/7", 26, 39);
      ctx.font = "bold 24px sans-serif";
      ctx.fillText("Soleil tropical 29°C · Plage calme", 26, 128);
      ctx.fillStyle = "#fde047";
      ctx.font = "17px sans-serif";
      ctx.fillText("Alerte trafic : Supercars sur le circuit Grand Prix", 26, 168);
      ctx.fillStyle = "#dc2626";
      ctx.fillRect(0, h - 40, w, 40);
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 15px sans-serif";
      const offset = (t * 90) % (w + 420);
      ctx.fillText("FLASH INFO · Café Vice ouvert · Police en patrouille · Villa bord de mer", w - offset, h - 15);
    } else if (ch === 3) {
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#f59e0b";
      ctx.font = "bold 26px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("🏎️ GRAND PRIX PORT-CENDRE", w / 2, 70);
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 4;
      ctx.strokeRect(40, 100, w - 80, 110);
      const carX = 60 + ((t * 140) % (w - 140));
      ctx.fillStyle = "#ef4444";
      ctx.fillRect(carX, 145, 42, 18);
      ctx.fillStyle = "#e2e8f0";
      ctx.font = "16px sans-serif";
      ctx.fillText("FERRARI SUPERCAR · CHRONO EN DIRECT", w / 2, 248);
    }
    this.tvCanvasTex.needsUpdate = true;
  }

  private placeCar() {
    const target = this.activeBotCar ? this.activeBotCar.mesh : this.car;
    target.position.set(this.carX, 0, this.carZ);
    target.rotation.order = "YXZ";
    target.rotation.set(this.carBodyPitch, this.carYaw, this.carBodyRoll);
    if (!this.activeBotCar) {
      for (const wheel of this.carWheels) {
        if (!wheel.userData.spin) wheel.rotation.x = this.carSpin;
      }
    }
  }

  private mountDriveCar(template: THREE.Object3D) {
    this.car.clear();
    this.carWheels.length = 0;
    const model = template.clone(true);
    const measured = new THREE.Box3().setFromObject(template);
    const size = measured.getSize(new THREE.Vector3());
    const scale = 4.3 / Math.max(size.z, size.x, 0.01);
    model.scale.setScalar(scale);
    model.rotation.y = 0;
    model.position.y = -measured.min.y * scale;
    this.car.add(model);
    model.traverse((obj) => {
      if (!obj.name.toLowerCase().includes("wheel")) return;
      obj.userData.spin = true;
      this.carWheels.push(obj as THREE.Mesh);
    });

    // Projecteur de phares avant (1 SpotLight optimisé pour éviter la surcharge shader)
    const headL = new THREE.SpotLight(0xfff5e0, 28, 45, Math.PI / 3.4, 0.45, 1.2);
    headL.position.set(0, 0.72, -2.1);
    headL.target.position.set(0, 0.2, -25);
    this.car.add(headL, headL.target);

    // Feux arrière rouges néon (émissifs sans PointLight)
    const tailMat = new THREE.MeshBasicMaterial({ color: 0xff2211 });
    const tailL = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.1, 0.06), tailMat);
    tailL.position.set(-0.65, 0.7, 2.12);
    const tailR = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.1, 0.06), tailMat);
    tailR.position.set(0.65, 0.7, 2.12);
    this.car.add(tailL, tailR);
    this.car.add(this.carDriver);

    this.placeCar();
  }

  private buildDriverMesh() {
    const g = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial({ color: 0xd8a888, roughness: 0.7 });
    const shirt = new THREE.MeshStandardMaterial({ color: 0xff007f, roughness: 0.6 });
    const hair = new THREE.MeshStandardMaterial({ color: 0x1a1a1f, roughness: 0.8 });
    const glasses = new THREE.MeshStandardMaterial({ color: 0x0a0a0c, metalness: 0.9, roughness: 0.1 });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.48, 0.26), shirt);
    torso.position.set(0, 0.72, 0);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), skin);
    head.position.set(0, 1.12, 0);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.165, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), hair);
    cap.position.set(0, 1.14, 0);
    const shades = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.06, 0.08), glasses);
    shades.position.set(0, 1.13, -0.14);
    g.add(torso, head, cap, shades);
    g.position.set(-0.34, 0.05, 0.05);
    return g;
  }

  private buildParachuteMesh() {
    const g = new THREE.Group();
    // Corps du joueur en chute libre / sous voile
    const skin = new THREE.MeshStandardMaterial({ color: 0xd8a888, roughness: 0.7 });
    const suit = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.65 });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.65, 0.26), suit);
    torso.position.y = 1.05;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), skin);
    head.position.y = 1.56;
    const legL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.7, 0.18), suit);
    legL.position.set(-0.13, 0.42, 0);
    const legR = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.7, 0.18), suit);
    legR.position.set(0.13, 0.42, 0);
    g.add(torso, head, legL, legR);

    // Vraie voile de parachute 3D + suspentes
    const canopy = new THREE.Group();
    canopy.name = "canopy";
    const domeMat = new THREE.MeshStandardMaterial({ color: 0xff007f, side: THREE.DoubleSide, roughness: 0.55 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0x00f0ff, side: THREE.DoubleSide, roughness: 0.55 });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(2.6, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.45), domeMat);
    dome.scale.set(1.25, 0.7, 0.9);
    dome.position.y = 3.2;
    const stripe = new THREE.Mesh(new THREE.SphereGeometry(2.62, 16, 8, 0, Math.PI * 0.6, 0, Math.PI * 0.45), stripeMat);
    stripe.scale.set(1.25, 0.7, 0.9);
    stripe.position.y = 3.2;
    canopy.add(dome, stripe);

    const cordMat = new THREE.LineBasicMaterial({ color: 0xe2e8f0 });
    for (const [cx, cz] of [
      [-2.4, -1.0],
      [2.4, -1.0],
      [-2.4, 1.0],
      [2.4, 1.0],
    ]) {
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 1.35, 0),
        new THREE.Vector3(cx, 3.6, cz),
      ]);
      canopy.add(new THREE.Line(geo, cordMat));
    }
    g.add(canopy);
    return g;
  }

  private buildPlane(): THREE.Group {
    const group = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x00d4ff, metalness: 0.6, roughness: 0.25 });
    const wingMat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.4, roughness: 0.3 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x141820, metalness: 0.8, roughness: 0.2 });
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x112233, metalness: 0.9, roughness: 0.1, transparent: true, opacity: 0.85 });

    // Fuselage
    const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.35, 6.2, 12), bodyMat);
    fuselage.rotation.x = Math.PI / 2;
    fuselage.position.y = 1.1;
    group.add(fuselage);

    // Ailes (envergure 7.5m)
    const wings = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.08, 1.4), wingMat);
    wings.position.set(0, 1.15, 0.2);
    group.add(wings);

    // Dérive verticale & empennage horizontal
    const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.3, 1.1), bodyMat);
    tailFin.position.set(0, 1.75, 2.7);
    const elevators = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.06, 0.8), wingMat);
    elevators.position.set(0, 1.25, 2.8);
    group.add(tailFin, elevators);

    // Verrière cockpit
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.48, 12, 10), canopyMat);
    canopy.scale.set(1, 1.2, 1.8);
    canopy.position.set(0, 1.5, -0.4);
    group.add(canopy);

    // Hélice avant (Propeller)
    const propGroup = new THREE.Group();
    propGroup.position.set(0, 1.1, -3.15);
    const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.45, 12), darkMat);
    spinner.rotation.x = -Math.PI / 2;
    const blade1 = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.5, 0.04), darkMat);
    const blade2 = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.12, 0.04), darkMat);
    propGroup.add(spinner, blade1, blade2);
    group.add(propGroup);
    this.propellerMesh = propGroup;

    // Feux d'ailes (émissifs sans PointLight)
    const redLight = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), new THREE.MeshBasicMaterial({ color: 0xff0044 }));
    redLight.position.set(-3.75, 1.15, 0.2);
    const greenLight = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), new THREE.MeshBasicMaterial({ color: 0x00ff66 }));
    greenLight.position.set(3.75, 1.15, 0.2);
    group.add(redLight, greenLight);

    return group;
  }

  private placePlane() {
    this.plane.position.set(this.planeX, this.planeY, this.planeZ);
    this.plane.rotation.order = "YXZ";
    this.plane.rotation.y = this.planeYaw;
    this.plane.rotation.x = this.planePitch;
    this.plane.rotation.z = this.planeRoll;
  }

  private mountPlane(template: THREE.Object3D) {
    this.plane.clear();
    const model = template.clone(true);
    fitPlane(model, 7.8);
    model.rotation.y = Math.PI;
    this.plane.add(model);

    this.propellerMesh = null;
    model.traverse((obj) => {
      const name = obj.name.toLowerCase();
      if (name.includes("propeller") || name.includes("rotor") || name.includes("prop")) {
        this.propellerMesh = obj;
      }
    });
    if (!this.propellerMesh) {
      const disc = new THREE.Mesh(
        new THREE.RingGeometry(0.1, 1.0, 16),
        new THREE.MeshBasicMaterial({ color: 0xcccccc, transparent: true, opacity: 0.35, side: THREE.DoubleSide }),
      );
      disc.position.set(0, 1.1, -2.5);
      this.plane.add(disc);
      this.propellerMesh = disc;
    }

    const leftWing = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), new THREE.MeshBasicMaterial({ color: 0xff0033 }));
    leftWing.position.set(-3.8, 1.0, 0);
    const rightWing = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), new THREE.MeshBasicMaterial({ color: 0x00ff55 }));
    rightWing.position.set(3.8, 1.0, 0);
    this.plane.add(leftWing, rightWing);

    this.placePlane();
  }

  private simFlight(dt: number, down: (code: string) => boolean) {
    let throttle = (down("KeyW") || down("ArrowUp") ? 1 : 0) - (down("KeyS") || down("ArrowDown") ? 1 : 0);
    if (!this.forcedKeys) {
      if (Math.abs(this.touchY) > 0.1) throttle = this.touchY;
      if (this.pedalGas) throttle = 1;
      if (this.pedalBrake) throttle = -1;
    }

    let steer = 0;
    if (down("KeyA") || down("ArrowLeft")) steer += 1;
    if (down("KeyD") || down("ArrowRight")) steer -= 1;
    if (!this.forcedKeys && Math.abs(this.touchX) > 0.1) steer = -this.touchX;

    const airborne = this.planeY > 0.15;

    if (throttle > 0.05) {
      this.planeSpeed = approach(this.planeSpeed, 56, 18 * dt); // ~200 km/h
    } else if (throttle < -0.05) {
      this.planeSpeed = approach(this.planeSpeed, 0, 15 * dt);
    } else {
      this.planeSpeed = approach(this.planeSpeed, airborne ? 24 : 0, (airborne ? 3 : 8) * dt);
    }

    if (!airborne) {
      this.planePitch = 0;
      this.planeRoll = 0;
      this.planeYaw += steer * 1.6 * clamp(this.planeSpeed / 8, 0.2, 1) * dt;

      if (this.planeSpeed > 12 && (down("Space") || down("KeyS") || this.pedalGas)) {
        this.planeVy = 5.2;
        this.planePitch = 0.18;
      }
    } else {
      this.planeRoll = approach(this.planeRoll, -steer * 0.72, 4.5 * dt);
      this.planeYaw += Math.sin(this.planeRoll) * 1.9 * dt;

      let pitchCmd = 0;
      if (down("Space") || down("KeyS")) pitchCmd += 1;
      if (down("KeyW")) pitchCmd -= 1;
      this.planePitch = approach(this.planePitch, pitchCmd * 0.55, 3.2 * dt);

      const targetVy = Math.sin(this.planePitch) * this.planeSpeed;
      const lift = Math.min(14, (this.planeSpeed / 22) * 9.8);
      this.planeVy = approach(this.planeVy, targetVy + (lift - 9.8) * 0.6, 8 * dt);
    }

    const cosPitch = Math.cos(this.planePitch);
    const fx = -Math.sin(this.planeYaw) * cosPitch;
    const fy = Math.sin(this.planePitch);
    const fz = -Math.cos(this.planeYaw) * cosPitch;

    this.planeX += fx * this.planeSpeed * dt;
    this.planeZ += fz * this.planeSpeed * dt;
    if (airborne || this.planeVy > 0) {
      this.planeY += this.planeVy * dt;
    }

    if (this.planeY <= 0.05) {
      this.planeY = 0;
      this.planeVy = 0;
      this.planePitch = 0;
      this.planeRoll = 0;
    }

    if (this.planeY > 120) {
      this.planeY = 120;
      this.planeVy = 0;
    }

    this.planeX = clamp(this.planeX, -WORLD + 4, WORLD - 4);
    this.planeZ = clamp(this.planeZ, -WORLD + 4, WORLD - 4);

    this.x = this.planeX;
    this.z = this.planeZ;
    this.yaw = this.planeYaw;
    this.pitch = this.planePitch;
    this.vx = fx * this.planeSpeed;
    this.vz = fz * this.planeSpeed;

    this.propellerSpin += (this.planeSpeed + 15) * dt * 32;
    if (this.propellerMesh) {
      this.propellerMesh.rotation.z = this.propellerSpin;
    }

    this.placePlane();
  }

  private simDrive(dt: number, down: (code: string) => boolean) {
    let throttle = (down("KeyW") || down("ArrowUp") ? 1 : 0) - (down("KeyS") || down("ArrowDown") ? 1 : 0);
    let steer = 0;
    if (down("KeyA") || down("ArrowLeft")) steer += 1;
    if (down("KeyD") || down("ArrowRight")) steer -= 1;
    const drift = down("Space");

    if (!this.forcedKeys) {
      throttle = clamp(throttle + this.touchY, -1, 1);
      steer = clamp(steer - this.touchX, -1, 1);
      if (this.pedalGas) throttle = Math.max(throttle, 1);
      if (this.pedalBrake) throttle = Math.min(throttle, -1);
    }
    const drive = clamp(throttle, -1, 1);
    const maxFwd = this.activeBotCar ? this.activeBotCar.maxSpeed : 64;
    const myMass = this.activeBotCar ? this.activeBotCar.mass : 1.1;

    // Bases avant (fx, fz) et latérale droite (rx, rz)
    const fx = -Math.sin(this.carYaw);
    const fz = -Math.cos(this.carYaw);
    const rx = Math.cos(this.carYaw);
    const rz = -Math.sin(this.carYaw);

    let vFwd = this.carVx * fx + this.carVz * fz;
    let vLat = this.carVx * rx + this.carVz * rz;
    const prevFwd = vFwd;

    // Accélération moteur / freinage / frein moteur
    if (drive > 0.05) vFwd = approach(vFwd, maxFwd, (this.activeBotCar ? 24 : 32) * dt);
    else if (drive < -0.05) vFwd = approach(vFwd, -15, 26 * dt);
    else vFwd = approach(vFwd, 0, 7.5 * dt);

    // Direction réaliste (proportionnelle à la vitesse + dérapage au frein à main)
    const speedFactor = clamp(Math.abs(vFwd) / 11, 0, 1);
    const reverse = vFwd >= -0.5 ? 1 : -1;
    const steerMultiplier = drift ? 3.4 : 2.3;
    const targetAng = steer * steerMultiplier * speedFactor * reverse;
    this.carAngVel = approach(this.carAngVel, targetAng, 14 * dt);
    this.carYaw += this.carAngVel * dt;

    // Adhérence latérale des pneus (glisse en drift, accroche sinon)
    const grip = drift ? 2.1 : 9.5;
    vLat *= Math.exp(-grip * dt);
    if (drift) vFwd *= 1 - 0.55 * dt;

    // Reconstruction du vecteur vitesse monde
    const nfx = -Math.sin(this.carYaw);
    const nfz = -Math.cos(this.carYaw);
    const nrx = Math.cos(this.carYaw);
    const nrz = -Math.sin(this.carYaw);
    this.carVx = nfx * vFwd + nrx * vLat;
    this.carVz = nfz * vFwd + nrz * vLat;
    this.carSpeed = vFwd;

    // Suspension physique (tangage à l'accélération/freinage & roulis en virage)
    const accelFwd = (vFwd - prevFwd) / Math.max(dt, 0.001);
    const targetPitch = clamp(-accelFwd * 0.0022, -0.065, 0.065);
    const targetRoll = clamp(steer * speedFactor * (drift ? 0.095 : 0.055) + vLat * 0.004, -0.1, 0.1);
    this.carBodyPitch = approach(this.carBodyPitch, targetPitch, 0.45 * dt);
    this.carBodyRoll = approach(this.carBodyRoll, targetRoll, 0.55 * dt);

    // Intégration position + collisions bâtiments (glissement + rebond)
    const nextX = this.carX + this.carVx * dt;
    const nextZ = this.carZ + this.carVz * dt;
    const solved = resolveCircle(nextX, nextZ, 1.35, this.colliders);
    const pushX = solved.x - nextX;
    const pushZ = solved.z - nextZ;
    const pushLen = Math.hypot(pushX, pushZ);
    if (pushLen > 0.015) {
      const nx = pushX / pushLen;
      const nz = pushZ / pushLen;
      const vn = this.carVx * nx + this.carVz * nz;
      if (vn < 0) {
        const impact = -vn;
        this.carVx -= 1.38 * vn * nx;
        this.carVz -= 1.38 * vn * nz;
        this.carVx *= 0.85;
        this.carVz *= 0.85;
        if (impact > 7) {
          this.audio.crash(clamp(impact / 28, 0.2, 1));
          this.shake = Math.max(this.shake, clamp(impact * 0.018, 0.08, 0.45));
          this.shakeT = 0.22;
        }
      }
    }
    this.carX = clamp(solved.x, -WORLD + 4, WORLD - 4);
    this.carZ = clamp(solved.z, -WORLD + 4, WORLD - 4);

    // Collisions physiques voiture-contre-voiture (quantité de mouvement)
    for (const other of this.botCars) {
      if (other === this.activeBotCar) continue;
      const dx = this.carX - other.x;
      const dz = this.carZ - other.z;
      const dist = Math.hypot(dx, dz);
      const minDist = 3.1;
      if (dist > 0.001 && dist < minDist) {
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = minDist - dist;
        const totalMass = myMass + other.mass;
        this.carX += nx * overlap * (other.mass / totalMass);
        this.carZ += nz * overlap * (other.mass / totalMass);
        other.x -= nx * overlap * (myMass / totalMass);
        other.z -= nz * overlap * (myMass / totalMass);

        const rvx = this.carVx - other.vx;
        const rvz = this.carVz - other.vz;
        const relVn = rvx * nx + rvz * nz;
        if (relVn < 0) {
          const restitution = 0.58;
          const j = (-(1 + restitution) * relVn) / (1 / myMass + 1 / other.mass);
          this.carVx += (j / myMass) * nx;
          this.carVz += (j / myMass) * nz;
          other.vx -= (j / other.mass) * nx;
          other.vz -= (j / other.mass) * nz;
          other.angVel += ((nx * rvz - nz * rvx) * 0.08);
          this.carAngVel -= ((nx * rvz - nz * rvx) * 0.04);
          other.tiltRoll = clamp(other.tiltRoll + 0.08, -0.12, 0.12);
          const hitSpeed = -relVn;
          if (hitSpeed > 4.5) {
            this.audio.crash(clamp(hitSpeed / 24, 0.2, 1));
            this.shake = Math.max(this.shake, clamp(hitSpeed * 0.02, 0.08, 0.5));
            this.shakeT = 0.24;
          }
        }
        other.mesh.position.set(other.x, 0, other.z);
      }
    }

    // Collision contre la supercar personnelle si le joueur conduit une voiture volée
    if (this.activeBotCar) {
      const dx = this.carX - this.personalCarX;
      const dz = this.carZ - this.personalCarZ;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.001 && dist < 3.1) {
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = 3.1 - dist;
        this.carX += nx * overlap * 0.5;
        this.carZ += nz * overlap * 0.5;
        this.personalCarX -= nx * overlap * 0.5;
        this.personalCarZ -= nz * overlap * 0.5;
        this.car.position.set(this.personalCarX, 0, this.personalCarZ);
        const vn = this.carVx * nx + this.carVz * nz;
        if (vn < 0) {
          this.carVx -= 1.4 * vn * nx;
          this.carVz -= 1.4 * vn * nz;
          if (-vn > 5) {
            this.audio.crash(clamp(-vn / 24, 0.2, 1));
            this.shake = Math.max(this.shake, 0.2);
            this.shakeT = 0.2;
          }
        }
      }
      this.activeBotCar.x = this.carX;
      this.activeBotCar.z = this.carZ;
      this.activeBotCar.yaw = this.carYaw;
      this.activeBotCar.vx = this.carVx;
      this.activeBotCar.vz = this.carVz;
      this.activeBotCar.speed = this.carSpeed;
    }

    this.x = this.carX;
    this.z = this.carZ;
    this.yaw = this.carYaw;
    this.pitch = approach(this.pitch, 0, dt * 5);
    this.vx = this.carVx;
    this.vz = this.carVz;
    this.carSpin += this.carSpeed * dt * 2.2;
    if (!this.activeBotCar) {
      for (const wheel of this.carWheels) {
        if (wheel.userData.spin) wheel.rotateX(this.carSpeed * dt * 2.2);
      }
    }
    this.placeCar();

    const kmh = Math.hypot(this.carVx, this.carVz) * 3.6;
    if (kmh > 20) {
      for (const npc of this.npcs) {
        if (npc.state === "dead" || npc.state === "drive" || npc.flash > 0.2) continue;
        if (Math.hypot(npc.x - this.carX, npc.z - this.carZ) < 2.2) {
          const dmg = kmh >= 200 ? npc.hp + 100 : 35;
          this.damageNpc(npc, dmg, true);
        }
      }
    }
  }

  private resetSim() {
    for (const npc of this.npcs) this.scene.remove(npc.group);
    this.npcs.length = 0;
    this.wanted = 0;
    this.arrested = false;
    this.arrestT = 0;
    this.playerY = 0;
    this.playerVy = 0;
    this.parachuteOpen = false;
    this.carDriver.visible = false;
    this.parachuteGroup.visible = false;
    this.activeBotCar = null;
    this.car.add(this.carDriver);
    this.carVx = 0;
    this.carVz = 0;
    this.carAngVel = 0;
    this.carBodyPitch = 0;
    this.carBodyRoll = 0;
    this.personalCarX = -44;
    this.personalCarZ = 32;
    this.personalCarYaw = 0;
    this.drinkType = "none";
    this.drinkTimer = 0;
    this.handOffTimer = 0;
    this.barmanServeT = 0;
    this.handOffCup.visible = false;
    this.viewEspresso.visible = false;
    this.viewCocktail.visible = false;
    for (const car of this.botCars) {
      car.driver = null;
      car.speed = 0;
      car.vx = 0;
      car.vz = 0;
      car.angVel = 0;
      car.tiltPitch = 0;
      car.tiltRoll = 0;
      car.x = car.spawnX;
      car.z = car.spawnZ;
      car.yaw = car.spawnYaw;
      car.wpIdx = car.spawnWp;
      car.mesh.position.set(car.x, 0, car.z);
      car.mesh.rotation.set(0, car.yaw, 0);
    }
    this.civilSpawned = 0;
    this.x = -44;
    this.z = 32;
    this.vx = 0;
    this.vz = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.health = 100;
    this.score = 0;
    this.wave = 1;
    this.weaponIndex = 0;
    this.mags = WEAPONS.map((w) => w.mag);
    this.reserves = WEAPONS.map((w) => w.reserve);
    this.reloading = 0;
    this.cooldown = 0;
    this.bloom = 0;
    this.visualRecoil = 0;
    this.shake = 0;
    this.muzzle = 0;
    this.invuln = 1.6;
    this.damageFlash = 0;
    this.hitMarker = 0;
    this.cleared = false;
    this.between = 0;
    this.mouseFire = false;
    this.touchFire = false;
    this.tapFire = false;

    // Voitures & Avions
    this.carX = -44;
    this.carZ = 32;
    this.carYaw = 0;
    this.carSpeed = 0;
    this.carSpin = 0;

    this.planeX = AIRPORT.planeSpawn.x;
    this.planeY = 0;
    this.planeZ = AIRPORT.planeSpawn.z;
    this.planeYaw = 0;
    this.planePitch = 0;
    this.planeRoll = 0;
    this.planeSpeed = 0;
    this.planeVy = 0;

    this.vehicleMode = "car";
    this.riding = true;
    this.x = this.carX;
    this.z = this.carZ;
    this.yaw = this.carYaw;
    this.lapTime = 0;
    this.nextCp = 0;

    this.placeCar();
    this.placePlane();

    for (const kit of this.medkits) {
      kit.ready = true;
      kit.timer = 0;
      kit.mesh.visible = true;
    }
    this.spawnWave();
  }

  private spawnWave() {
    // 3 bots non hostiles en 3D détaillée + 1 Barman au Café + 1 Officier au Commissariat
    while (this.alive("civil") < 3) this.spawnOne("civil");
    if (!this.npcs.some((n) => n.isBarman)) this.spawnBarman();
    if (!this.npcs.some((n) => n.isDeskOfficer)) this.spawnDeskOfficer();
  }

  private spawnDeskOfficer() {
    const visual = makeActor("hostile");
    visual.bar.visible = false;
    const officer: Npc = {
      ...visual,
      id: this.nextId++,
      name: "Officier Vance",
      isDeskOfficer: true,
      kind: "civil",
      x: POLICE_STATION.officerX,
      z: POLICE_STATION.officerZ,
      yaw: Math.PI,
      hp: 150,
      maxHp: 150,
      state: "cafe",
      node: 0,
      prev: 0,
      see: 0,
      cd: 0,
      phase: 0,
      deadT: 0,
      flash: 0,
      car: null,
      aiT: 9999,
      robbedCd: 0,
    };
    officer.group.position.set(officer.x, 0, officer.z);
    officer.group.rotation.y = officer.yaw + Math.PI;
    this.scene.add(officer.group);
    this.npcs.push(officer);
  }

  private spawnPolice(count: number) {
    const activePolice = this.npcs.filter((n) => n.isPolice && n.state !== "dead").length;
    const toSpawn = Math.min(count, Math.max(0, 6 - activePolice));
    for (let i = 0; i < toSpawn; i++) {
      const visual = makeActor("hostile");
      const angle = Math.random() * Math.PI * 2;
      const sx = clamp(this.x + Math.cos(angle) * (20 + Math.random() * 10), -WORLD + 6, WORLD - 6);
      const sz = clamp(this.z + Math.sin(angle) * (20 + Math.random() * 10), -WORLD + 6, WORLD - 6);
      const cop: Npc = {
        ...visual,
        id: this.nextId++,
        name: "Policier",
        isPolice: true,
        kind: "hostile",
        x: sx,
        z: sz,
        yaw: 0,
        hp: 90,
        maxHp: 90,
        state: "chase",
        node: this.randomNode(8),
        prev: 0,
        see: 12,
        cd: 0.7 + Math.random() * 0.5,
        phase: Math.random() * 6,
        deadT: 0,
        flash: 0,
        car: null,
        aiT: 0,
        robbedCd: 0,
      };
      cop.group.position.set(cop.x, 0, cop.z);
      this.scene.add(cop.group);
      this.npcs.push(cop);
    }
  }

  private spawnBarman() {
    const visual = makeActor("civil");
    const barman: Npc = {
      ...visual,
      id: this.nextId++,
      name: "Barman Rico",
      isBarman: true,
      kind: "civil",
      x: CAFE.barmanX,
      z: CAFE.barmanZ,
      yaw: Math.PI,
      hp: 100,
      maxHp: 100,
      state: "cafe",
      node: 0,
      prev: 0,
      see: 0,
      cd: 0,
      phase: 0,
      deadT: 0,
      flash: 0,
      car: null,
      aiT: 9999,
      robbedCd: 0,
    };
    barman.group.position.set(barman.x, 0, barman.z);
    barman.group.rotation.y = barman.yaw + Math.PI;
    this.scene.add(barman.group);
    this.npcs.push(barman);
  }

  private spawnOne(kind: "hostile" | "civil") {
    const idx = this.nextId - 1;
    const names = ["Léa", "Marco", "Sam"];
    const node = this.randomNode(kind === "hostile" ? 16 : 10);
    const visual = makeActor(kind);
    const startInCafe = kind === "civil";
    const startX = startInCafe ? CAFE.x + ((idx % 3) - 1) * 2.1 : (this.nav[node]?.x ?? 8);
    const startZ = startInCafe ? CAFE.z + (idx % 2 === 0 ? -0.4 : 1.1) : (this.nav[node]?.z ?? -8);
    const npc: Npc = {
      ...visual,
      id: this.nextId++,
      name: names[idx % names.length],
      kind,
      x: startX,
      z: startZ,
      yaw: Math.random() * Math.PI * 2,
      hp: kind === "hostile" ? 100 : 55,
      maxHp: kind === "hostile" ? 100 : 55,
      state: startInCafe ? "cafe" : "patrol",
      node,
      prev: node,
      see: 0,
      cd: 0.5 + Math.random() * 0.8,
      phase: Math.random() * 6,
      deadT: 0,
      flash: 0,
      car: null,
      aiT: startInCafe ? 5 + (idx % 3) * 5 : 4 + Math.random() * 6,
      robbedCd: 0,
    };
    npc.group.position.set(npc.x, 0, npc.z);
    this.scene.add(npc.group);
    this.npcs.push(npc);
    if (kind === "civil") this.civilSpawned += 1;
  }

  private randomNode(minDist: number) {
    let pick = (Math.random() * this.nav.length) | 0;
    for (let k = 0; k < 24; k++) {
      const i = (Math.random() * this.nav.length) | 0;
      const node = this.nav[i];
      if (!node) break;
      if (Math.hypot(node.x - this.x, node.z - this.z) >= minDist) return i;
      pick = i;
    }
    return pick;
  }

  private alive(kind?: Npc["kind"]) {
    let n = 0;
    for (const npc of this.npcs) {
      if (npc.state === "dead") continue;
      if (!kind || npc.kind === kind) n += 1;
    }
    return n;
  }

  private frame = (now: number) => {
    if (this.dead) return;
    let dt = (now - this.last) / 1000;
    this.last = now;
    if (dt > 0.05) dt = 0.05;
    if (dt < 0) dt = 0;
    this.acc += dt;
    let steps = 0;
    while (this.acc >= STEP && steps < 5) {
      this.simulate(STEP);
      this.acc -= STEP;
      steps += 1;
    }
    this.renderFrame(dt);
    this.raf = requestAnimationFrame(this.frame);
  };

  private simulate(dt: number) {
    this.visualRecoil *= Math.exp(-dt * 9);
    this.shake *= Math.exp(-dt * 8);
    this.muzzle = Math.max(0, this.muzzle - dt);
    this.hitMarker = Math.max(0, this.hitMarker - dt * 3.4);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 1.4);
    this.bloom = Math.max(0, this.bloom - dt * 1.5);
    if (this.msgT > 0) {
      this.msgT -= dt;
      if (this.msgT <= 0) this.message = "";
    }
    if (this.mode === "play") this.simPlay(dt);
    this.hudAcc += dt;
    if (this.emitSoon || this.hudAcc >= 0.12) {
      this.hudAcc = 0;
      this.emitSoon = false;
      this.pushHud();
    }
  }

  private simPlay(dt: number) {
    this.invuln = Math.max(0, this.invuln - dt);
    const down = (code: string) => (this.forcedKeys ? this.forcedKeys.has(code) : this.liveKeys.has(code));
    if (this.vehicleMode === "plane") {
      this.simFlight(dt, down);
    } else if (this.vehicleMode === "car") {
      this.simDrive(dt, down);
    } else {
      let forward = (down("KeyW") || down("ArrowUp") ? 1 : 0) - (down("KeyS") || down("ArrowDown") ? 1 : 0);
      let strafe = (down("KeyD") || down("ArrowRight") ? 1 : 0) - (down("KeyA") || down("ArrowLeft") ? 1 : 0);
      if (!this.forcedKeys) {
        forward = clamp(forward + this.touchY, -1, 1);
        strafe = clamp(strafe + this.touchX, -1, 1);
      }
      const sprint =
        !this.forcedKeys &&
        (down("ShiftLeft") || down("ShiftRight") || Math.hypot(this.touchX, this.touchY) > 0.9);
      const fx = -Math.sin(this.yaw);
      const fz = -Math.cos(this.yaw);
      const rx = Math.cos(this.yaw);
      const rz = -Math.sin(this.yaw);
      let wx = fx * forward + rx * strafe;
      let wz = fz * forward + rz * strafe;
      const wish = Math.hypot(wx, wz);
      if (wish > 1e-4) {
        wx /= wish;
        wz /= wish;
      }
      if (this.playerY > 0) {
        if (!this.parachuteOpen && down("Space")) {
          this.parachuteOpen = true;
          this.audio.door();
          this.message = "Parachute ouvert ! Dirige avec W/A/S/D";
          this.msgT = 2.0;
          this.emitSoon = true;
        }
        if (this.parachuteOpen) {
          this.playerVy = approach(this.playerVy, -4.2, 18 * dt);
          const glideTop = 10.5;
          this.vx = approach(this.vx, (wx * (wish > 0 ? 1 : 0.45) + fx * 0.55) * glideTop, 10 * dt);
          this.vz = approach(this.vz, (wz * (wish > 0 ? 1 : 0.45) + fz * 0.55) * glideTop, 10 * dt);
        } else {
          this.playerVy = Math.max(-28, this.playerVy - 16 * dt);
          this.vx = approach(this.vx, wx * 5, 6 * dt);
          this.vz = approach(this.vz, wz * 5, 6 * dt);
        }
        this.x = clamp(this.x + this.vx * dt, -WORLD + 3, WORLD - 3);
        this.z = clamp(this.z + this.vz * dt, -WORLD + 3, WORLD - 3);
        this.playerY += this.playerVy * dt;
        if (this.playerY <= 0) {
          this.playerY = 0;
          const fatal = !this.parachuteOpen && this.playerVy < -10;
          this.parachuteOpen = false;
          this.playerVy = 0;
          if (fatal) {
            this.hurt(999);
            this.message = "CHUTE MORTELLE — Parachute non ouvert !";
            this.msgT = 4;
          } else {
            this.message = "Atterrissage réussi en parachute !";
            this.msgT = 2;
          }
          this.emitSoon = true;
        }
      } else if (this.seated) {
        this.vx = 0;
        this.vz = 0;
        if (Math.abs(forward) > 0.2 || Math.abs(strafe) > 0.2) {
          this.seated = false;
          this.emitSoon = true;
        }
      } else {
        const top = wish > 1e-4 ? (sprint ? 7.8 : 4.6) : 0;
        const accel = top > 0 ? 25 : 18;
        this.vx = approach(this.vx, wx * top, accel * dt);
        this.vz = approach(this.vz, wz * top, accel * dt);
        this.x += this.vx * dt;
        this.z += this.vz * dt;
        const solved = resolveCircle(this.x, this.z, 0.42, this.colliders);
        this.x = clamp(solved.x, -WORLD + 3, WORLD - 3);
        this.z = clamp(solved.z, -WORLD + 3, WORLD - 3);
        const speed = Math.hypot(this.vx, this.vz);
        if (speed > 1.4) {
          this.bob += dt * speed * 2.15;
          this.stepT -= dt;
          if (this.stepT <= 0) {
            this.stepT = sprint ? 0.32 : 0.46;
            this.audio.step();
          }
        }
      }
    }

    // Gestion du circuit de course et chronométrage
    if (this.vehicleMode !== "none") {
      const cp = RACETRACK_CHECKPOINTS[this.nextCp];
      if (cp) {
        const dist = Math.hypot(this.x - cp.x, this.z - cp.z);
        if (dist < cp.r + 4) {
          this.nextCp = (this.nextCp + 1) % RACETRACK_CHECKPOINTS.length;
          if (this.nextCp === 0) {
            if (this.lapTime > 6) {
              if (this.bestLapTime === 0 || this.lapTime < this.bestLapTime) {
                this.bestLapTime = this.lapTime;
                this.message = `RECORD DU CIRCUIT ! ${this.lapTime.toFixed(1)}s`;
              } else {
                this.message = `TOUR ${this.lapNumber} BOUCLÉ : ${this.lapTime.toFixed(1)}s`;
              }
              this.lapNumber++;
              this.lapTime = 0;
              this.msgT = 3.2;
              this.audio.hit();
            }
          } else {
            this.message = `CHECKPOINT ${this.nextCp}/${RACETRACK_CHECKPOINTS.length}`;
            this.msgT = 1.0;
          }
        }
      }
      this.lapTime += dt;
    }

    const held = this.mouseFire || this.touchFire;
    const edge = this.tapFire || (held && !this.heldWas);
    this.heldWas = held;
    this.tapFire = false;
    const weapon = WEAPONS[this.weaponIndex];
    if (!this.riding) {
      if (this.reloading > 0) {
        this.reloading -= dt;
        if (this.reloading <= 0) {
          const need = weapon.mag - this.mags[this.weaponIndex];
          const take = Math.min(need, this.reserves[this.weaponIndex]);
          this.mags[this.weaponIndex] += take;
          this.reserves[this.weaponIndex] -= take;
          this.reloading = 0;
        }
      } else if (weapon.auto ? held || edge : edge) {
        this.tryFire(edge);
      }
    }
    this.cooldown = Math.max(0, this.cooldown - dt);

    for (const kit of this.medkits) {
      if (!kit.ready) {
        kit.timer -= dt;
        if (kit.timer <= 0) {
          kit.ready = true;
          kit.mesh.visible = true;
        }
        continue;
      }
      if (this.health < 100 && Math.hypot(kit.x - this.x, kit.z - this.z) < 1.35) {
        this.health = Math.min(100, this.health + 40);
        kit.ready = false;
        kit.timer = 18;
        kit.mesh.visible = false;
        this.audio.pickup();
        this.message = "Trousse +40";
        this.msgT = 1.3;
        this.emitSoon = true;
      }
    }

    // Porte du Café, musique d'ambiance & conversations des bots
    const botNearDoor = this.npcs.some(
      (n) => n.state !== "dead" && n.state !== "drive" && Math.hypot(n.x - CAFE.doorX, n.z - CAFE.doorZ) < 2.6,
    );
    const targetDoorAngle = this.cafeDoorOpen || botNearDoor ? Math.PI * 0.48 : 0;
    this.cafeDoorAngle = approach(this.cafeDoorAngle, targetDoorAngle, dt * 4.2);
    this.cafeDoor.rotation.y = this.cafeDoorAngle;
    if (this.cafeDoorAngle > 0.55) {
      this.cafeDoorCollider.minX = 9999;
      this.cafeDoorCollider.maxX = 9999;
    } else {
      this.cafeDoorCollider.minX = CAFE.doorX - CAFE.doorWidth / 2;
      this.cafeDoorCollider.maxX = CAFE.doorX + CAFE.doorWidth / 2;
    }

    // Porte du Commissariat
    const targetPdAngle = this.policeDoorOpen ? Math.PI * 0.48 : 0;
    this.policeDoorAngle = approach(this.policeDoorAngle, targetPdAngle, dt * 4.2);
    this.policeDoor.rotation.y = this.policeDoorAngle;
    if (this.policeDoorAngle > 0.55) {
      this.policeDoorCollider.minX = 9999;
      this.policeDoorCollider.maxX = 9999;
    } else {
      this.policeDoorCollider.minX = POLICE_STATION.doorX - POLICE_STATION.doorWidth / 2;
      this.policeDoorCollider.maxX = POLICE_STATION.doorX + POLICE_STATION.doorWidth / 2;
    }

    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const ex = this.explosions[i];
      ex.t += dt;
      const k = ex.t / 0.45;
      ex.mesh.scale.setScalar(0.5 + k * 7.5);
      (ex.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.85 * (1 - k));
      if (ex.t >= 0.45) {
        this.scene.remove(ex.mesh);
        ex.mesh.geometry.dispose();
        (ex.mesh.material as THREE.Material).dispose();
        this.explosions.splice(i, 1);
      }
    }

    const inCafe =
      Math.abs(this.x - CAFE.x) <= CAFE.hw && Math.abs(this.z - CAFE.z) <= CAFE.hd && this.vehicleMode === "none";
    const distCafe = Math.hypot(this.x - CAFE.x, this.z - CAFE.z);
    const cafeVol = inCafe ? 1 : distCafe < 14 ? Math.max(0, 1 - distCafe / 14) * 0.45 : 0;
    this.audio.setCafeVolume(cafeVol);

    if (inCafe || distCafe < 9) {
      this.cafeChatT -= dt;
      if (this.cafeChatT <= 0) {
        this.cafeChatT = 5.5 + Math.random() * 4;
        const cafeBots = this.npcs.filter((n) => n.state === "cafe");
        if (cafeBots.length > 0 && this.msgT <= 0.2) {
          const speaker = cafeBots[(Math.random() * cafeBots.length) | 0];
          // Use AI for ambient chatter, fallback to static lines
          void getAmbientChatter(speaker.name).then((aiLine) => {
            const line = aiLine || CAFE_LINES[(Math.random() * CAFE_LINES.length) | 0];
            this.message = `${speaker.name} : « ${line} »`;
            this.msgT = 3.6;
            this.emitSoon = true;
          });
        }
      }
    }

    // Animation remise en main propre de la boisson par le Barman Rico
    if (this.barmanServeT > 0) this.barmanServeT = Math.max(0, this.barmanServeT - dt);
    if (this.handOffTimer > 0) {
      this.handOffTimer = Math.max(0, this.handOffTimer - dt);
      const t = 1 - this.handOffTimer / 0.75;
      const sx = CAFE.barmanX;
      const sy = 1.25;
      const sz = CAFE.barmanZ + 0.55;
      const ex = this.x - Math.sin(this.yaw) * 0.45 + Math.cos(this.yaw) * 0.2;
      const ey = (this.seated ? 1.02 : 1.38);
      const ez = this.z - Math.cos(this.yaw) * 0.45 - Math.sin(this.yaw) * 0.2;
      const arc = Math.sin(t * Math.PI) * 0.22;
      this.handOffCup.visible = true;
      this.handOffCup.position.set(sx + (ex - sx) * t, sy + (ey - sy) * t + arc, sz + (ez - sz) * t);
      this.handOffCup.rotation.y += dt * 4;
      if (this.handOffTimer <= 0) {
        this.handOffCup.visible = false;
      }
    }
    if (this.drinkTimer > 0) {
      if (this.weaponOut || this.riding) {
        this.drinkTimer = 0;
        this.drinkType = "none";
      } else {
        this.drinkTimer = Math.max(0, this.drinkTimer - dt);
        if (this.drinkTimer <= 0) this.drinkType = "none";
      }
    }

    if (this.remotePressT > 0) this.remotePressT = Math.max(0, this.remotePressT - dt);
    const distHouse = Math.hypot(this.x - HOUSE.x, this.z - HOUSE.z);
    if (distHouse < 26) {
      if (this.tvChannel === 2 || this.tvChannel === 3) {
        this.tvDrawAcc += dt;
        if (this.tvDrawAcc >= 0.1) {
          this.tvDrawAcc = 0;
          this.drawTvCanvas(this.tvChannel);
        }
      }
      if (this.tvChannel === 1) {
        this.tvVideo.muted = this.audio.muted;
        if (this.tvVideo.paused) void this.tvVideo.play().catch(() => {});
      }
    } else if (this.tvChannel === 1 && !this.tvVideo.paused) {
      this.tvVideo.pause();
    }

    // Eau réaliste optimisée (vagues GPU/UV sans recalcul coûteux des normales chaque frame)
    this.waterFrame = (this.waterFrame + 1) & 1;
    for (const water of this.waterMeshes) {
      const amp = (water.userData.waterAmp as number) ?? 0.08;
      const isPool = amp < 0.1;
      if (isPool && distHouse > 44) continue;
      if (!isPool && this.z > 25) continue;
      const mat = water.material as THREE.MeshStandardMaterial;
      if (mat.map) {
        mat.map.offset.x = (this.clock * 0.03) % 1;
        mat.map.offset.y = (this.clock * 0.02) % 1;
      }
      if (this.waterFrame === 0) {
        const pos = water.geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
        if (pos) {
          for (let i = 0; i < pos.count; i++) {
            const vx = pos.getX(i);
            const vy = pos.getY(i);
            const wave = Math.sin(vx * 0.28 + this.clock * 2.1) * amp + Math.cos(vy * 0.35 + this.clock * 1.7) * (amp * 0.7);
            pos.setZ(i, wave);
          }
          pos.needsUpdate = true;
        }
      }
    }

    this.tickBotCarsPhysics(dt);

    for (const npc of this.npcs) this.tickNpc(npc, dt);
    this.separate();
    for (const npc of this.npcs) {
      if (npc.state === "dead") {
        if (npc.car) {
          npc.car.driver = null;
          npc.car = null;
          npc.group.visible = true;
        }
        const k = Math.min(1, npc.deadT / 0.45);
        npc.group.position.set(npc.x, -0.22 * k, npc.z);
        npc.group.rotation.order = "YXZ";
        npc.group.rotation.y = npc.yaw + Math.PI;
        npc.group.rotation.x = k * 1.2;
        npc.bar.visible = false;
        continue;
      }
      if (npc.state === "drive") {
        npc.group.visible = false;
        continue;
      }
      npc.group.visible = true;
      const placed = resolveCircle(npc.x, npc.z, 0.36, this.colliders);
      npc.x = placed.x;
      npc.z = placed.z;
      npc.group.position.set(npc.x, 0, npc.z);
      npc.group.rotation.order = "YXZ";
      npc.group.rotation.y = npc.yaw + Math.PI;
      npc.group.rotation.x = 0;
      if (npc.kind === "hostile") npc.bar.scale.x = clamp(npc.hp / npc.maxHp, 0.05, 1);
      const running = npc.state === "chase" || npc.state === "flee";
      const walking = npc.state === "patrol" || npc.state === "toCar" || npc.state === "toCafe";
      const moving = running || walking;
      if (npc.mixer) {
        const npcDist = Math.hypot(npc.x - this.x, npc.z - this.z);
        if (npcDist < 58 && npc.group.visible) {
          const gait = running && npc.run ? "run" : walking && npc.walk ? "walk" : "idle";
          if (npc.gait !== gait) {
            const prev = npc.gait === "run" ? npc.run : npc.gait === "walk" ? npc.walk : npc.idle;
            const next = gait === "run" ? npc.run : gait === "walk" ? npc.walk : npc.idle;
            prev?.fadeOut(0.14);
            next?.reset().fadeIn(0.14).play();
            npc.gait = gait;
          }
          npc.mixer.update(dt);
        }
      } else {
        const swing = Math.sin(npc.phase) * (moving ? 0.75 : 0.12);
        npc.legs[0].rotation.x = swing;
        npc.legs[1].rotation.x = -swing;
        npc.arms[0].rotation.x = -swing * 0.55;
        npc.arms[1].rotation.x = swing * 0.45;
      }
      npc.cloth.emissiveIntensity = npc.flash;
      npc.flash = Math.max(0, npc.flash - dt * 3.2);
    }
    this.checkWave(dt);
  }

  private tryFire(edge: boolean) {
    if (this.dialogue) return;
    if (this.holdingRemote && !this.weaponOut) {
      if (edge) this.nextTvChannel();
      return;
    }
    if (!this.weaponOut) {
      if (edge) {
        this.message = "Arme dans la poche · Appuie sur H pour sortir";
        this.msgT = 1.6;
        this.emitSoon = true;
      }
      return;
    }
    const index = this.weaponIndex;
    const weapon = WEAPONS[index];
    if (this.cooldown > 0) return;
    if (this.mags[index] <= 0) {
      if (edge) {
        this.audio.empty();
        if (this.reserves[index] > 0) this.startReload();
      }
      return;
    }
    this.cooldown = 60 / weapon.rpm;
    this.mags[index] -= 1;
    this.bloom = Math.min(1, this.bloom + (weapon.auto ? 0.16 : 0.28));
    this.pitch = clamp(this.pitch + weapon.recoil * 0.55, -1.35, 1.35);
    this.yaw += (Math.random() - 0.5) * weapon.recoil * 0.45;
    this.visualRecoil = Math.min(0.14, this.visualRecoil + weapon.recoil);
    this.shake = Math.min(0.045, this.shake + weapon.recoil * 0.7);
    this.muzzle = 0.045;
    this.audio.gun(weapon.id);
    this.alert(34);

    const basis = aimBasis(this.yaw, this.pitch);
    const spread = weapon.spread * (1 + this.bloom * (weapon.auto ? 1.6 : 0.4));
    for (let p = 0; p < weapon.pellets; p++) {
      const su = (Math.random() - 0.5) * spread * 2;
      const sv = (Math.random() - 0.5) * spread * 2;
      const dir = norm3(basis.fx + basis.rx * su + basis.ux * sv, basis.fy + basis.ry * su + basis.uy * sv, basis.fz + basis.rz * su + basis.uz * sv);
      this.castShot(this.x + dir.x * 0.35, 1.6 + dir.y * 0.35, this.z + dir.z * 0.35, dir.x, dir.y, dir.z, null, true, weapon.damage);
    }
    if (this.mags[index] === 0 && this.reserves[index] > 0) this.startReload();
  }

  private castShot(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    ignore: number | null,
    byPlayer: boolean,
    damage: number,
  ) {
    const range = 75;
    let wallT = nearestBox(ox, oy, oz, dx, dy, dz, this.colliders, range);
    if (dy < -1e-4) {
      const groundT = (0 - oy) / dy;
      if (groundT > 0.02 && groundT < range && (wallT === null || groundT < wallT)) wallT = groundT;
    }
    const npcHit = this.rayNpcs(ox, oy, oz, dx, dy, dz, wallT ?? range, ignore);
    const hitNpc = npcHit && (wallT === null || npcHit.t < wallT) ? npcHit : null;
    const endT = hitNpc ? hitNpc.t : (wallT ?? 18);
    this.spawnTracer(ox, oy, oz, ox + dx * endT, oy + dy * endT, oz + dz * endT, byPlayer ? 0xf0d2a0 : 0xff6a4a);
    if (hitNpc) {
      const dealt = damage * (byPlayer && hitNpc.head ? 1.75 : 1);
      this.damageNpc(hitNpc.npc, dealt, byPlayer);
    }
  }

  private rayNpcs(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxT: number,
    ignore: number | null,
  ) {
    let best: { npc: Npc; t: number; head: boolean } | null = null;
    for (const npc of this.npcs) {
      if (npc.state === "dead" || npc.id === ignore) continue;
      const head = raySphere(ox, oy, oz, dx, dy, dz, npc.x, 1.66, npc.z, 0.2);
      const body = raySphere(ox, oy, oz, dx, dy, dz, npc.x, 1.15, npc.z, 0.46);
      let t: number | null = null;
      let isHead = false;
      if (head !== null && head < maxT) {
        t = head;
        isHead = true;
      }
      if (body !== null && body < maxT && (t === null || body < t)) {
        t = body;
        isHead = false;
      }
      if (t !== null && (!best || t < best.t)) best = { npc, t, head: isHead };
    }
    return best;
  }

  private damageNpc(npc: Npc, amount: number, byPlayer: boolean) {
    if (npc.state === "dead") return;
    npc.hp -= amount;
    npc.flash = 1;
    if (npc.kind === "hostile") {
      npc.see = 3;
      if (npc.state !== "attack") npc.state = "chase";
    } else {
      npc.see = 4;
      npc.state = "flee";
    }
    if (npc.hp > 0) {
      if (byPlayer) {
        this.hitMarker = 1;
        this.audio.hit();
        this.emitSoon = true;
      }
      return;
    }
    npc.hp = 0;
    npc.state = "dead";
    npc.deadT = 0;
    this.audio.down();
    if (byPlayer) {
      if (npc.kind === "hostile") {
        this.score += 100;
        this.message = npc.isPolice ? "Policier neutralisé !" : "Hostile à terre";
        const cap = WEAPONS[this.weaponIndex].reserve;
        this.reserves[this.weaponIndex] = Math.min(cap, this.reserves[this.weaponIndex] + (this.weaponIndex === 2 ? 2 : 10));
      } else {
        this.score = Math.max(0, this.score - 250);
        this.message = "Civil abattu — Police en route !";
      }
      if (!npc.isDeskOfficer) {
        this.wanted = Math.min(5, this.wanted + 1);
        this.spawnPolice(2);
      }
      this.msgT = 1.8;
      this.noteBest();
      this.hitMarker = 1;
      this.emitSoon = true;
    }
  }

  private alert(radius: number) {
    for (const npc of this.npcs) {
      if (npc.state === "dead") continue;
      const dist = Math.hypot(npc.x - this.x, npc.z - this.z);
      if (dist > radius) continue;
      if (npc.kind === "hostile") {
        npc.see = 3;
        if (npc.state === "patrol") npc.state = "chase";
      } else {
        npc.see = 3.5;
        npc.state = "flee";
      }
    }
  }

  private tickBotCarsPhysics(dt: number) {
    // Collisions voiture-contre-voiture entre toutes les voitures des rues
    for (let i = 0; i < this.botCars.length; i++) {
      const a = this.botCars[i];
      if (a === this.activeBotCar) continue;
      for (let j = i + 1; j < this.botCars.length; j++) {
        const b = this.botCars[j];
        if (b === this.activeBotCar) continue;
        const dx = a.x - b.x;
        const dz = a.z - b.z;
        const dist = Math.hypot(dx, dz);
        const minDist = 3.1;
        if (dist > 0.001 && dist < minDist) {
          const nx = dx / dist;
          const nz = dz / dist;
          const overlap = minDist - dist;
          const totalM = a.mass + b.mass;
          a.x += nx * overlap * (b.mass / totalM);
          a.z += nz * overlap * (b.mass / totalM);
          b.x -= nx * overlap * (a.mass / totalM);
          b.z -= nz * overlap * (a.mass / totalM);
          const rvx = a.vx - b.vx;
          const rvz = a.vz - b.vz;
          const relVn = rvx * nx + rvz * nz;
          if (relVn < 0) {
            const jImp = (-1.5 * relVn) / (1 / a.mass + 1 / b.mass);
            a.vx += (jImp / a.mass) * nx;
            a.vz += (jImp / a.mass) * nz;
            b.vx -= (jImp / b.mass) * nx;
            b.vz -= (jImp / b.mass) * nz;
          }
        }
      }
    }

    // Intégration physique de chaque voiture des rues (friction, rotation, murs, suspension)
    for (const car of this.botCars) {
      if (car === this.activeBotCar) continue;
      const fx = -Math.sin(car.yaw);
      const fz = -Math.cos(car.yaw);
      const rx = Math.cos(car.yaw);
      const rz = -Math.sin(car.yaw);
      let vFwd = car.vx * fx + car.vz * fz;
      let vLat = car.vx * rx + car.vz * rz;

      // Frottements si aucun bot ne conduit (ou frein à main léger)
      if (!car.driver) {
        vFwd *= Math.exp(-2.4 * dt);
      }
      vLat *= Math.exp(-7.5 * dt);

      car.vx = fx * vFwd + rx * vLat;
      car.vz = fz * vFwd + rz * vLat;
      car.speed = vFwd;
      car.yaw += car.angVel * dt;
      car.angVel *= Math.exp(-5.0 * dt);

      const nx = car.x + car.vx * dt;
      const nz = car.z + car.vz * dt;
      const solved = resolveCircle(nx, nz, 1.55, this.colliders);
      const px = solved.x - nx;
      const pz = solved.z - nz;
      const pLen = Math.hypot(px, pz);
      if (pLen > 0.015) {
        const wnx = px / pLen;
        const wnz = pz / pLen;
        const vn = car.vx * wnx + car.vz * wnz;
        if (vn < 0) {
          car.vx -= 1.35 * vn * wnx;
          car.vz -= 1.35 * vn * wnz;
          car.vx *= 0.8;
          car.vz *= 0.8;
        }
      }
      car.x = clamp(solved.x, -WORLD + 4, WORLD - 4);
      car.z = clamp(solved.z, -WORLD + 4, WORLD - 4);
      car.tiltPitch = approach(car.tiltPitch, 0, 0.4 * dt);
      car.tiltRoll = approach(car.tiltRoll, clamp(vLat * 0.008, -0.09, 0.09), 0.5 * dt);
      car.mesh.position.set(car.x, 0, car.z);
      car.mesh.rotation.order = "YXZ";
      car.mesh.rotation.set(car.tiltPitch, car.yaw, car.tiltRoll);

      // Si une voiture sans joueur fonce sur un piéton suite à un choc
      if (Math.hypot(car.vx, car.vz) > 7) {
        for (const npc of this.npcs) {
          if (npc.state === "dead" || npc.state === "drive" || npc.flash > 0.2) continue;
          if (Math.hypot(npc.x - car.x, npc.z - car.z) < 2.1) {
            this.damageNpc(npc, 35, false);
          }
        }
      }
    }
  }

  private tickNpc(npc: Npc, dt: number) {
    if (npc.state === "dead") {
      npc.deadT += dt;
      return;
    }
    const dx = this.x - npc.x;
    const dz = this.z - npc.z;
    const dist = Math.hypot(dx, dz) || 0.0001;
    const fx = -Math.sin(npc.yaw);
    const fz = -Math.cos(npc.yaw);
    const dot = (dx / dist) * fx + (dz / dist) * fz;
    const see = dist < 32 && dot > 0.34 && losClear(npc.x, npc.z, this.x, this.z, this.los);
    if (npc.robbedCd > 0) npc.robbedCd = Math.max(0, npc.robbedCd - dt);
    if (npc.isBarman) {
      const serveForward = this.barmanServeT > 0 ? Math.sin((this.barmanServeT / 0.9) * Math.PI) * 0.35 : 0;
      npc.x = CAFE.barmanX;
      npc.z = CAFE.barmanZ + serveForward;
      npc.state = "cafe";
      if (this.barmanServeT > 0) npc.phase += dt * 10;
      this.faceToward(npc, this.x, this.z, dt, 4);
      return;
    }
    if (npc.isDeskOfficer) {
      npc.x = POLICE_STATION.officerX;
      npc.z = POLICE_STATION.officerZ;
      npc.state = "cafe";
      this.faceToward(npc, this.x, this.z, dt, 3);
      return;
    }
    // Si le joueur est en train de discuter avec ce PNJ, il s'arrête et le regarde
    if (this.dialogue?.npcId === npc.id && npc.state !== "drive") {
      this.faceToward(npc, this.x, this.z, dt, 6);
      return;
    }
    if (npc.kind === "hostile") {
      if (npc.isPolice && this.wanted > 0 && this.mode === "play" && this.playerY < 1.5) {
        if ((this.vehicleMode === "none" || Math.abs(this.carSpeed) < 3) && dist < 1.45) {
          this.arrestPlayer();
          return;
        }
      }
      if (see) {
        npc.see = 2.6;
        npc.state = dist < 15 ? "attack" : "chase";
      } else if (npc.see > 0) {
        npc.see -= dt;
        if (npc.see <= 0) npc.state = "patrol";
      }
      if (npc.state === "attack") {
        this.faceToward(npc, this.x, this.z, dt, 6);
        const rx = Math.cos(npc.yaw);
        const rz = -Math.sin(npc.yaw);
        npc.x += rx * Math.sin(npc.phase * 0.7) * 1.5 * dt;
        npc.z += rz * Math.sin(npc.phase * 0.7) * 1.5 * dt;
        npc.phase += dt;
        if (dist > 18) npc.state = "chase";
        if (dist < 4.5) {
          npc.x -= fx * 2.4 * dt;
          npc.z -= fz * 2.4 * dt;
        }
        this.enemyShoot(npc, dt, dist);
      } else if (npc.state === "chase") {
        if (see) this.steer(npc, this.x, this.z, dt, 3.55);
        else this.steerGraph(npc, this.x, this.z, dt, 3.3);
        npc.phase += dt * 8;
      } else {
        this.steerPatrol(npc, dt, 1.65);
      }
    } else if (npc.state === "cafe") {
      npc.aiT -= dt;
      this.faceToward(npc, CAFE.x, CAFE.z + 2.4, dt, 2.5);
      if (npc.aiT <= 0) {
        npc.state = "patrol";
        npc.aiT = 6 + Math.random() * 6;
      }
    } else if (npc.state === "toCafe") {
      npc.aiT -= dt;
      const inZone = Math.abs(npc.x - CAFE.x) < CAFE.hw - 1 && Math.abs(npc.z - CAFE.z) < CAFE.hd - 1;
      if (inZone) {
        npc.state = "cafe";
        npc.aiT = 10 + Math.random() * 10;
      } else if (npc.aiT <= 0) {
        npc.state = "patrol";
        npc.aiT = 5 + Math.random() * 5;
      } else {
        const doorDist = Math.hypot(CAFE.doorX - npc.x, CAFE.doorZ - 1.8 - npc.z);
        npc.phase += dt * 7;
        if (doorDist < 2.2) {
          this.steer(npc, CAFE.x + (Math.random() - 0.5) * 3, CAFE.z, dt, 1.8);
        } else if (doorDist > 18) {
          this.steerGraph(npc, CAFE.doorX, CAFE.doorZ - 2.0, dt, 2.0);
        } else {
          this.steer(npc, CAFE.doorX, CAFE.doorZ - 2.0, dt, 2.0);
        }
      }
    } else if (npc.state === "drive" && npc.car) {
      const car = npc.car;
      npc.aiT -= dt;
      const wp = BOT_ROAD_LOOP[car.wpIdx];
      const wdx = wp.x - car.x;
      const wdz = wp.z - car.z;
      const wdist = Math.hypot(wdx, wdz);
      if (wdist < 5.0) {
        car.wpIdx = (car.wpIdx + 1) % BOT_ROAD_LOOP.length;
      } else {
        const desired = Math.atan2(-wdx, -wdz);
        const diff = wrapPi(desired - car.yaw);
        const turnRate = 2.6 * dt;
        if (Math.abs(diff) <= turnRate) car.yaw = desired;
        else car.yaw += Math.sign(diff) * turnRate;
      }
      const pDist = Math.hypot(this.x - car.x, this.z - car.z);
      const targetSpeed = pDist < 6.5 ? 0 : 13.0;
      const fx = -Math.sin(car.yaw);
      const fz = -Math.cos(car.yaw);
      const curFwd = car.vx * fx + car.vz * fz;
      const nextFwd = approach(curFwd, targetSpeed, (targetSpeed === 0 ? 18 : 11) * dt);
      const dv = nextFwd - curFwd;
      car.vx += fx * dv;
      car.vz += fz * dv;
      car.speed = nextFwd;
      npc.x = car.x;
      npc.z = car.z;
      npc.yaw = car.yaw;
      if (npc.aiT <= 0) {
        car.speed = 0;
        car.vx = 0;
        car.vz = 0;
        car.driver = null;
        npc.car = null;
        const exitPos = resolveCircle(car.x + Math.cos(car.yaw) * 2.3, car.z - Math.sin(car.yaw) * 2.3, 0.4, this.colliders);
        npc.x = exitPos.x;
        npc.z = exitPos.z;
        npc.group.visible = true;
        npc.state = "toCafe";
        npc.aiT = 28;
      }
    } else if (npc.state === "toCar" && npc.car) {
      const car = npc.car;
      npc.aiT -= dt;
      if ((car.driver && car.driver !== npc) || npc.aiT <= 0) {
        npc.car = null;
        npc.state = "patrol";
        npc.aiT = 5 + Math.random() * 5;
      } else {
        const cdist = Math.hypot(car.x - npc.x, car.z - npc.z);
        npc.phase += dt * 7;
        if (cdist < 2.6) {
          car.driver = npc;
          npc.state = "drive";
          npc.group.visible = false;
          npc.aiT = 10 + Math.random() * 10;
        } else if (cdist > 18) {
          this.steerGraph(npc, car.x, car.z, dt, 2.3);
        } else {
          this.steer(npc, car.x, car.z, dt, 2.3);
        }
      }
    } else if (npc.state === "pause") {
      npc.aiT -= dt;
      if (dist < 4.5) this.faceToward(npc, this.x, this.z, dt, 2.2);
      if (this.weaponOut && see && dist < 8.5) {
        npc.see = 3.2;
        npc.state = "flee";
      } else if (npc.aiT <= 0) {
        npc.state = "patrol";
        npc.aiT = 8 + Math.random() * 10;
      }
    } else if (npc.state === "talk") {
      npc.aiT -= dt;
      const partner = npc.talkPartner;
      if (partner && partner.state !== "dead") {
        this.faceToward(npc, partner.x, partner.z, dt, 4.0);
      }
      if (this.weaponOut && see && dist < 8.5) {
        npc.talkPartner = null;
        npc.see = 3.2;
        npc.state = "flee";
      } else if (npc.aiT <= 0 || !partner || partner.state === "dead") {
        npc.talkPartner = null;
        npc.state = "patrol";
        npc.aiT = 10 + Math.random() * 10;
      }
    } else if (npc.see > 0 || (this.weaponOut && see && dist < 8.5)) {
      npc.see = npc.see > 0 ? npc.see - dt : 2.8;
      npc.state = "flee";
      this.steer(npc, npc.x - (dx / dist) * 10, npc.z - (dz / dist) * 10, dt, 3.8);
      npc.phase += dt * 9;
    } else {
      npc.state = "patrol";
      this.steerPatrol(npc, dt, 1.45);
      npc.aiT -= dt;
      // Pause naturelle ou discussion spontanée avec un autre passant
      if (npc.aiT <= 0) {
        const peer = this.npcs.find(
          (o) =>
            o.id !== npc.id &&
            o.kind === "civil" &&
            !o.isBarman &&
            !o.isDeskOfficer &&
            o.state === "patrol" &&
            Math.hypot(o.x - npc.x, o.z - npc.z) < 2.5,
        );
        if (peer) {
          const dur = 4.0 + Math.random() * 3.0;
          npc.state = "talk";
          npc.talkPartner = peer;
          npc.aiT = dur;
          peer.state = "talk";
          peer.talkPartner = npc;
          peer.aiT = dur;
          return;
        }
        if (Math.random() < 0.28) {
          npc.state = "pause";
          npc.aiT = 2.0 + Math.random() * 2.5;
          return;
        }
      }
      if (npc.aiT <= 0 && this.botCars.length > 0) {
        const free = this.botCars.filter((c) => !c.driver);
        if (free.length > 0) {
          let best = free[0];
          let bestD = Math.hypot(best.x - npc.x, best.z - npc.z);
          for (const c of free) {
            const d = Math.hypot(c.x - npc.x, c.z - npc.z);
            if (d < bestD) {
              bestD = d;
              best = c;
            }
          }
          npc.car = best;
          npc.state = "toCar";
          npc.aiT = 18;
        } else {
          npc.aiT = 4;
        }
      }
    }
  }

  private enemyShoot(npc: Npc, dt: number, dist: number) {
    npc.cd -= dt;
    if (npc.cd > 0 || dist > 24) return;
    if (!losClear(npc.x, npc.z, this.x, this.z, this.los)) return;
    npc.cd = 0.95 + Math.random() * 0.55;
    const ox = npc.x;
    const oy = 1.45;
    const oz = npc.z;
    let dx = this.x - ox;
    let dy = 1.25 - oy;
    let dz = this.z - oz;
    dx += (Math.random() - 0.5) * 0.55;
    dy += (Math.random() - 0.5) * 0.28;
    dz += (Math.random() - 0.5) * 0.55;
    const dir = norm3(dx, dy, dz);
    const wallT = nearestBox(ox, oy, oz, dir.x, dir.y, dir.z, this.colliders, 40);
    const playerT = raySphere(ox, oy, oz, dir.x, dir.y, dir.z, this.x, 1.2, this.z, 0.48);
    const npcHit = this.rayNpcs(ox, oy, oz, dir.x, dir.y, dir.z, wallT ?? 40, npc.id);
    let end = wallT ?? 16;
    if (playerT !== null && playerT < end && (!npcHit || playerT < npcHit.t)) {
      if (this.invuln <= 0) this.hurt(7 + this.wave * 0.35);
      end = playerT;
    } else if (npcHit && npcHit.t < end) {
      this.damageNpc(npcHit.npc, 18, false);
      end = npcHit.t;
    }
    this.spawnTracer(ox, oy, oz, ox + dir.x * end, oy + dir.y * end, oz + dir.z * end, 0xff6a4a);
    this.audio.gun("vesper", true);
  }

  private arrestPlayer() {
    if (this.mode !== "play") return;
    this.arrested = true;
    this.arrestT = 0;
    this.mode = "dead";
    this.vehicleMode = "none";
    this.riding = false;
    this.mouseFire = false;
    this.touchFire = false;
    this.dialogue = null;
    this.message = "MENOTTÉ & ARRÊTÉ PAR LA POLICE !";
    this.msgT = 6;
    this.audio.hurt();
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.emitSoon = true;
  }

  private hurt(amount: number) {
    if (this.mode !== "play" || this.invuln > 0) return;
    this.health -= amount;
    this.invuln = 0.32;
    this.damageFlash = 1;
    this.shake = Math.min(0.055, this.shake + 0.028);
    this.audio.hurt();
    this.emitSoon = true;
    if (this.health > 0) return;
    this.health = 0;
    this.mode = "dead";
    this.mouseFire = false;
    this.touchFire = false;
    this.message = "À terre";
    this.msgT = 6;
    this.noteBest();
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  private faceToward(npc: Npc, tx: number, tz: number, dt: number, rate: number) {
    const desired = Math.atan2(-(tx - npc.x), -(tz - npc.z));
    const diff = wrapPi(desired - npc.yaw);
    const step = rate * dt;
    if (Math.abs(diff) <= step) npc.yaw = desired;
    else npc.yaw += Math.sign(diff) * step;
  }

  private steer(npc: Npc, tx: number, tz: number, dt: number, speed: number) {
    const dx = tx - npc.x;
    const dz = tz - npc.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.7) return true;
    const desired = Math.atan2(-dx, -dz);
    const diff = wrapPi(desired - npc.yaw);
    const step = 4.4 * dt;
    if (Math.abs(diff) <= step) npc.yaw = desired;
    else npc.yaw += Math.sign(diff) * step;
    const align = Math.max(0.22, Math.cos(diff));
    npc.x += -Math.sin(npc.yaw) * speed * align * dt;
    npc.z += -Math.cos(npc.yaw) * speed * align * dt;
    return false;
  }

  private steerGraph(npc: Npc, tx: number, tz: number, dt: number, speed: number) {
    const node = this.nav[npc.node];
    if (!node) return;
    if (!this.steer(npc, node.x, node.z, dt, speed)) return;
    let best = -1;
    let bestD = (node.x - tx) ** 2 + (node.z - tz) ** 2;
    for (const link of node.links) {
      const next = this.nav[link];
      if (!next) continue;
      const d = (next.x - tx) ** 2 + (next.z - tz) ** 2;
      if (d < bestD - 1) {
        bestD = d;
        best = link;
      }
    }
    if (best >= 0) {
      npc.prev = npc.node;
      npc.node = best;
    }
  }

  private steerPatrol(npc: Npc, dt: number, speed: number) {
    const node = this.nav[npc.node];
    if (!node) return;
    npc.phase += dt * 7;
    if (!this.steer(npc, node.x, node.z, dt, speed)) return;
    if (node.links.length === 0) return;
    let next = node.links[(Math.random() * node.links.length) | 0];
    if (node.links.length > 1 && next === npc.prev) {
      next = node.links[(node.links.indexOf(next) + 1) % node.links.length];
    }
    npc.prev = npc.node;
    npc.node = next;
  }

  private separate() {
    const living = this.npcs.filter((npc) => npc.state !== "dead" && npc.state !== "drive");
    for (let i = 0; i < living.length; i++) {
      const a = living[i];
      let pdx = a.x - this.x;
      let pdz = a.z - this.z;
      let pd = Math.hypot(pdx, pdz);
      if (pd < 0.9) {
        if (pd < 0.001) {
          pdx = 1;
          pdz = 0;
          pd = 1;
        }
        a.x += (pdx / pd) * (0.9 - pd);
        a.z += (pdz / pd) * (0.9 - pd);
      }
      for (let j = i + 1; j < living.length; j++) {
        const b = living[j];
        let dx = a.x - b.x;
        let dz = a.z - b.z;
        let d = Math.hypot(dx, dz);
        if (d >= 0.82) continue;
        if (d < 0.001) {
          dx = 0.02;
          dz = 0;
          d = 0.02;
        }
        const push = (0.82 - d) / 2 / d;
        a.x += dx * push;
        a.z += dz * push;
        b.x -= dx * push;
        b.z -= dz * push;
      }
    }
  }

  private checkWave(_dt: number) {
    // Pas de vagues de bots
    return;
  }

  private reap() {
    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const npc = this.npcs[i];
      if (npc.kind === "hostile" && npc.state === "dead") {
        this.scene.remove(npc.group);
        npc.cloth.dispose();
        this.npcs.splice(i, 1);
      }
    }
  }

  private startReload() {
    const weapon = WEAPONS[this.weaponIndex];
    if (this.reloading > 0) return;
    if (this.mags[this.weaponIndex] >= weapon.mag) return;
    if (this.reserves[this.weaponIndex] <= 0) return;
    this.reloading = weapon.reload;
    this.reloadDur = weapon.reload;
    this.audio.reload();
  }

  private switchTo(index: number) {
    if (index === this.weaponIndex) return;
    this.weaponIndex = index;
    this.reloading = 0;
    this.cooldown = 0.18;
    this.emitSoon = true;
  }

  private noteBest() {
    if (this.score <= this.best) return;
    this.best = this.score;
    try {
      localStorage.setItem("port-cendre-best", String(this.best));
    } catch {
      /* ignore quota / private mode */
    }
  }

  private explosions: { mesh: THREE.Mesh; t: number }[] = [];

  private spawnExplosion(x: number, y: number, z: number) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xff6b1a,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 12), mat);
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    this.explosions.push({ mesh, t: 0 });
  }

  private tracerPool: { line: THREE.Line; life: number }[] = [];
  private tracerI = 0;

  private spawnTracer(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number) {
    if (this.tracerPool.length < 18) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      this.scene.add(line);
      this.tracerPool.push({ line, life: 0 });
    }
    const slot = this.tracerPool[this.tracerI];
    this.tracerI = (this.tracerI + 1) % this.tracerPool.length;
    const pos = slot.line.geometry.getAttribute("position") as THREE.BufferAttribute;
    pos.setXYZ(0, x0, y0, z0);
    pos.setXYZ(1, x1, y1, z1);
    pos.needsUpdate = true;
    slot.line.visible = true;
    slot.life = 0.07;
    (slot.line.material as THREE.LineBasicMaterial).color.setHex(color);
    (slot.line.material as THREE.LineBasicMaterial).opacity = 0.9;
  }

  private renderFrame(dt: number) {
    this.clock += dt;
    this.shakeT += dt;
    for (const slot of this.tracerPool) {
      if (slot.life <= 0) continue;
      slot.life -= dt;
      const mat = slot.line.material as THREE.LineBasicMaterial;
      mat.opacity = Math.max(0, slot.life / 0.07);
      slot.line.visible = slot.life > 0;
    }
    const drops = this.rain.array as Float32Array;
    const px = this.mode === "menu" ? 0 : this.x;
    const pz = this.mode === "menu" ? 0 : this.z;
    for (let i = 0; i < drops.length; i += 3) {
      drops[i + 1] -= dt * (16 + (i % 7));
      if (drops[i + 1] < 0 || Math.abs(drops[i] - px) > 26 || Math.abs(drops[i + 2] - pz) > 26) {
        drops[i] = px + (Math.random() - 0.5) * 42;
        drops[i + 1] = 8 + Math.random() * 10;
        drops[i + 2] = pz + (Math.random() - 0.5) * 42;
      }
    }
    this.rain.needsUpdate = true;

    for (const kit of this.medkits) {
      if (!kit.mesh.visible) continue;
      kit.mesh.rotation.y += dt * 1.4;
      kit.mesh.position.y = 0.72 + Math.sin(this.clock * 2.2 + kit.x) * 0.06;
    }

    this.carDriver.visible = this.vehicleMode === "car" && this.mode !== "menu";
    this.parachuteGroup.visible = this.playerY > 0.2 && this.vehicleMode === "none" && this.mode === "play";
    if (this.parachuteGroup.visible) {
      this.parachuteGroup.position.set(this.x, this.playerY, this.z);
      this.parachuteGroup.rotation.y = this.yaw;
      const canopy = this.parachuteGroup.getObjectByName("canopy");
      if (canopy) canopy.visible = this.parachuteOpen;
    }

    if (this.mode === "menu") {
      this.attr += dt * 0.08;
      this.camera.position.set(Math.sin(this.attr) * 24, 8.5 + Math.sin(this.attr * 0.6) * 1.4, Math.cos(this.attr) * 18 + 8);
      this.camera.lookAt(0, 2.2, -8);
    } else if (this.mode === "dead" && this.arrested) {
      this.arrestT += dt;
      const ang = this.yaw + this.arrestT * 0.9;
      this.camera.position.set(this.x + Math.sin(ang) * 4.2, 2.4, this.z + Math.cos(ang) * 4.2);
      this.camera.lookAt(this.x, 1.1, this.z);
    } else if (this.playerY > 0.2 && this.vehicleMode === "none") {
      const fx = -Math.sin(this.yaw);
      const fz = -Math.cos(this.yaw);
      this.camera.position.set(this.x - fx * 5.8, this.playerY + 2.6, this.z - fz * 5.8);
      this.camera.lookAt(this.x, this.playerY + 1.4, this.z);
    } else if (this.vehicleMode === "plane") {
      const cosPitch = Math.cos(this.planePitch);
      const fx = -Math.sin(this.planeYaw) * cosPitch;
      const fy = Math.sin(this.planePitch);
      const fz = -Math.cos(this.planeYaw) * cosPitch;
      const desiredX = this.planeX - fx * 11.5;
      const desiredY = this.planeY + 3.8 - fy * 3.2;
      const desiredZ = this.planeZ - fz * 11.5;
      const k = Math.min(1, dt * 6.5);
      this.camera.position.x += (desiredX - this.camera.position.x) * k;
      this.camera.position.y += (desiredY - this.camera.position.y) * k;
      this.camera.position.z += (desiredZ - this.camera.position.z) * k;
      this.camera.lookAt(this.planeX + fx * 4, this.planeY + 1.2, this.planeZ + fz * 4);
      const targetFov = 72 + Math.min(22, this.planeSpeed * 0.35);
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov = approach(this.camera.fov, targetFov, dt * 20);
        this.camera.updateProjectionMatrix();
      }
    } else if (this.vehicleMode === "car") {
      const fx = -Math.sin(this.carYaw);
      const fz = -Math.cos(this.carYaw);
      const desiredX = this.carX - fx * 8.6;
      const desiredY = 3.2;
      const desiredZ = this.carZ - fz * 8.6;
      const k = Math.min(1, dt * 5.5);
      this.camera.position.x += (desiredX - this.camera.position.x) * k;
      this.camera.position.y += (desiredY - this.camera.position.y) * k;
      this.camera.position.z += (desiredZ - this.camera.position.z) * k;
      this.camera.lookAt(this.carX + fx * 3.2, 1.05, this.carZ + fz * 3.2);
      const targetFov = Math.abs(this.carSpeed) > 10 ? 80 : 70;
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov = approach(this.camera.fov, targetFov, dt * 20);
        this.camera.updateProjectionMatrix();
      }
    } else {
      const speed = Math.hypot(this.vx, this.vz);
      const bob = Math.sin(this.bob) * Math.min(1, speed / 4) * 0.018;
      const sx = Math.sin(this.shakeT * 42) * this.shake;
      const sy = Math.cos(this.shakeT * 37) * this.shake;
      const eyeH = this.seated ? 1.12 : 1.64;
      this.camera.position.set(this.x + sx, eyeH + bob + sy, this.z);
      const kick = this.mode === "dead" ? -0.45 : 0;
      this.euler.set(this.pitch + this.visualRecoil + kick, this.yaw, sx * 0.4, "YXZ");
      this.camera.quaternion.setFromEuler(this.euler);
      const targetFov = speed > 6.4 ? 84 : 78;
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov = approach(this.camera.fov, targetFov, dt * 28);
        this.camera.updateProjectionMatrix();
      }
    }

    const weapon = this.weaponIndex;
    const showGun = this.mode !== "menu" && !this.riding && this.weaponOut;
    const showDrink = this.mode !== "menu" && !this.riding && !this.weaponOut && this.drinkTimer > 0 && this.handOffTimer <= 0;
    const showRemote = this.mode !== "menu" && !this.riding && !this.weaponOut && !showDrink && this.holdingRemote;
    for (let i = 0; i < this.guns.length; i++) this.guns[i].visible = i === weapon && showGun;
    for (let i = 0; i < this.flashes.length; i++) {
      this.flashes[i].visible = i === weapon && this.muzzle > 0 && this.mode === "play" && !this.riding && this.weaponOut;
    }
    this.viewEspresso.visible = showDrink && this.drinkType === "espresso";
    this.viewCocktail.visible = showDrink && this.drinkType === "cocktail";
    this.viewRemote.visible = showRemote;
    if (showDrink) {
      const sip = Math.max(0, Math.sin(this.clock * 2.2)) * 0.08;
      this.drinkRoot.position.set(this.swayX * 0.03 - sip * 0.6, this.swayY * 0.02 + sip * 1.1, sip * 0.9);
      this.drinkRoot.rotation.set(sip * 1.8, this.swayX * 0.15, sip * 0.8);
    } else if (showRemote) {
      const press = this.remotePressT > 0 ? Math.sin((this.remotePressT / 0.28) * Math.PI) : 0;
      this.drinkRoot.position.set(this.swayX * 0.03, this.swayY * 0.02 - press * 0.015, -press * 0.035);
      this.drinkRoot.rotation.set(-press * 0.22, this.swayX * 0.12, 0);
      const ir = this.viewRemote.getObjectByName("irLed") as THREE.Mesh | undefined;
      if (ir) (ir.material as THREE.MeshStandardMaterial).emissiveIntensity = press > 0.1 ? 3.5 : 0.2;
    }

    // Réaction des bots si le joueur sort son arme à proximité
    if (this.weaponWarnT > 0) this.weaponWarnT -= dt;
    if (this.mode === "play" && !this.riding && this.weaponOut && this.weaponWarnT <= 0 && !this.dialogue) {
      const scared = this.npcs.find(
        (n) => n.state !== "dead" && n.state !== "drive" && Math.hypot(n.x - this.x, n.z - this.z) < 6.5,
      );
      if (scared) {
        this.weaponWarnT = 6.5;
        this.message = `${scared.name} : « Hé ! Calme-toi, rengaine ton arme ! »`;
        this.msgT = 3.2;
        this.emitSoon = true;
      }
    }
    this.swayX += (clamp(this.lookDx * 0.012, -1, 1) - this.swayX) * Math.min(1, dt * 10);
    this.swayY += (clamp(this.lookDy * 0.012, -1, 1) - this.swayY) * Math.min(1, dt * 10);
    this.lookDx = 0;
    this.lookDy = 0;
    const walk = Math.sin(this.bob);
    const reloadDip = this.reloading > 0 ? Math.sin((1 - this.reloading / this.reloadDur) * Math.PI) * 0.35 : 0;
    this.gunRoot.position.set(this.swayX * 0.045 + walk * 0.008, this.swayY * 0.03 + Math.abs(walk) * -0.012, 0);
    this.gunRoot.rotation.set(this.visualRecoil * 1.5 + reloadDip, this.swayX * 0.2, this.swayX * -0.12);
    const flash = this.flashes[weapon];
    const gun = this.guns[weapon];
    this.muzzleLight.position.set(gun.position.x + flash.position.x, gun.position.y + flash.position.y, gun.position.z + flash.position.z);
    this.muzzleLight.intensity = this.muzzle > 0 && this.mode === "play" ? 3.5 : 0;

    // Culling par champ de vision (Frustum) + distance : on n'affiche que ce que le joueur voit vraiment
    this.camera.updateMatrixWorld();
    this.projScreenMatrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreenMatrix);

    for (const obj of this.scene.children) {
      const c = obj.userData.cull as { x: number; z: number; radius: number; maxDist: number } | undefined;
      if (!c) continue;
      const d = Math.hypot(c.x - this.x, c.z - this.z);
      if (d > c.maxDist) {
        obj.visible = false;
      } else if (d < c.radius + 7) {
        obj.visible = true;
      } else {
        this.cullSphere.center.set(c.x, 4, c.z);
        this.cullSphere.radius = c.radius;
        obj.visible = this.frustum.intersectsSphere(this.cullSphere);
      }
    }

    for (const bCar of this.botCars) {
      const d = Math.hypot(bCar.x - this.x, bCar.z - this.z);
      if (d > 95) bCar.mesh.visible = false;
      else if (d < 10) bCar.mesh.visible = true;
      else {
        this.cullSphere.center.set(bCar.x, 1, bCar.z);
        this.cullSphere.radius = 3.2;
        bCar.mesh.visible = this.frustum.intersectsSphere(this.cullSphere);
      }
    }

    for (const npc of this.npcs) {
      if (npc.state === "drive") {
        npc.group.visible = false;
        continue;
      }
      const d = Math.hypot(npc.x - this.x, npc.z - this.z);
      if (d > 75) {
        npc.group.visible = false;
      } else if (d < 8) {
        npc.group.visible = true;
      } else {
        this.cullSphere.center.set(npc.x, 1, npc.z);
        this.cullSphere.radius = 1.4;
        npc.group.visible = this.frustum.intersectsSphere(this.cullSphere);
      }
      if (npc.state !== "dead" && npc.kind === "hostile" && npc.group.visible) {
        npc.group.updateMatrixWorld();
        npc.bar.lookAt(this.camera.position);
      }
    }

    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (this.mode !== "menu" && !this.riding && (this.weaponOut || showDrink || showRemote)) {
      this.renderer.clearDepth();
      this.renderer.render(this.viewScene, this.viewCamera);
    }
  }

  private pushHud() {
    const weapon = WEAPONS[this.weaponIndex];
    const blips: HudSnapshot["blips"] = [];
    let hostiles = 0;
    let civils = 0;
    for (const npc of this.npcs) {
      if (npc.state === "dead") continue;
      if (npc.kind === "hostile") hostiles += 1;
      else civils += 1;
      blips.push({ x: npc.x, z: npc.z, k: npc.kind === "hostile" ? "h" : "c" });
    }
    for (const kit of this.medkits) {
      if (kit.ready) blips.push({ x: kit.x, z: kit.z, k: "m" });
    }

    const pCarX = this.activeBotCar ? this.personalCarX : this.carX;
    const pCarZ = this.activeBotCar ? this.personalCarZ : this.carZ;
    const distCar = Math.hypot(this.x - pCarX, this.z - pCarZ);
    const distPlane = Math.hypot(this.x - this.planeX, this.z - this.planeZ);
    const distDoor = Math.hypot(this.x - CAFE.doorX, this.z - CAFE.doorZ);
    const distPdDoor = Math.hypot(this.x - POLICE_STATION.doorX, this.z - POLICE_STATION.doorZ);
    const nearBotCar = this.vehicleMode === "none" ? this.nearestBotCar(5.0) : null;
    const nearCar = this.vehicleMode === "none" && (distCar < 5.0 || nearBotCar !== null);
    const nearPlane = this.vehicleMode === "none" && distPlane < 5.8 && this.planeY < 2.5;
    const nearDoor = this.vehicleMode === "none" && distDoor < 3.4;
    const nearPdDoor = this.vehicleMode === "none" && distPdDoor < 3.4;
    const nearBot =
      this.vehicleMode === "none"
        ? this.npcs.find((n) => n.state !== "dead" && n.state !== "drive" && Math.hypot(n.x - this.x, n.z - this.z) < 3.0)
        : undefined;
    const nearSeat =
      this.vehicleMode === "none" && !this.seated
        ? CAFE_SEATS.find((s) => Math.hypot(s.x - this.x, s.z - this.z) < 1.8)
        : undefined;
    const nearSofa = this.vehicleMode === "none" && !this.seated && Math.hypot(HOUSE.sofaX - this.x, HOUSE.sofaZ - this.z) < 2.6;
    const nearTv = this.vehicleMode === "none" && Math.hypot(HOUSE.tvX - this.x, HOUSE.tvZ - this.z) < 7.5;

    let vehiclePrompt = "";
    if (this.playerY > 0.5 && !this.parachuteOpen) vehiclePrompt = "ESPACE · OUVRIR LE PARACHUTE !";
    else if (this.playerY > 0.5 && this.parachuteOpen) vehiclePrompt = "PARACHUTE OUVERT · W/A/S/D POUR DIRIGER";
    else if (this.seated && nearTv) vehiclePrompt = "E · SE LEVER · C / CLIC · CHANGER CHAÎNE TV";
    else if (this.seated) vehiclePrompt = "E · SE LEVER";
    else if (this.vehicleMode === "car") vehiclePrompt = this.activeBotCar ? `F · DESCENDRE (${this.activeBotCar.name.toUpperCase()})` : "F · DESCENDRE DE LA SUPERCAR";
    else if (this.vehicleMode === "plane") vehiclePrompt = this.planeY > 2.0 ? "F · SAUTER EN CHUTE LIBRE" : "F · DESCENDRE DE L'AVION";
    else if (nearDoor) vehiclePrompt = this.cafeDoorOpen ? "E · FERMER LA PORTE DU CAFÉ" : "E · OUVRIR LA PORTE DU CAFÉ";
    else if (nearPdDoor) vehiclePrompt = this.policeDoorOpen ? "E · FERMER LE COMMISSARIAT" : "E · OUVRIR LE COMMISSARIAT";
    else if (nearBot) {
      vehiclePrompt = nearBot.isBarman
        ? "E · PARLER AU BARMAN RICO"
        : nearBot.isDeskOfficer
          ? "E · PORTER PLAINTE / COMMISSARIAT"
          : `E · DIALOGUER AVEC ${nearBot.name.toUpperCase()}`;
    }
    else if (nearSofa) vehiclePrompt = "E · S'ASSEOIR & PRENDRE LA TÉLÉCOMMANDE";
    else if (nearSeat) vehiclePrompt = "E · S'ASSEOIR SUR LA CHAISE";
    else if (nearTv) vehiclePrompt = "T · TÉLÉCOMMANDE · C · CHANGER CHAÎNE TV";
    else if (nearPlane) vehiclePrompt = "F · PILOTER L'AVION";
    else if (nearBotCar) vehiclePrompt = nearBotCar.driver ? `F · VOLER ${nearBotCar.name.toUpperCase()}` : `F · CONDUIRE ${nearBotCar.name.toUpperCase()}`;
    else if (nearCar) vehiclePrompt = "F · CONDUIRE LA SUPERCAR";

    const currentSpeed = this.vehicleMode === "plane" ? this.planeSpeed : this.vehicleMode === "car" ? this.carSpeed : 0;
    const kmh = Math.round(Math.abs(currentSpeed) * 3.6);

    // Blips sur le radar pour véhicules, Café, Commissariat & Villa
    blips.push({ x: CAFE.x, z: CAFE.z, k: "cafe" });
    blips.push({ x: POLICE_STATION.x, z: POLICE_STATION.z, k: "police" });
    blips.push({ x: HOUSE.x, z: HOUSE.z, k: "house" });
    if (this.vehicleMode !== "plane") {
      blips.push({ x: this.planeX, z: this.planeZ, k: "plane" });
    }
    if (this.vehicleMode !== "car" || this.activeBotCar) {
      blips.push({ x: pCarX, z: pCarZ, k: "car" });
    }
    for (const bCar of this.botCars) {
      if (bCar === this.activeBotCar) continue;
      blips.push({ x: bCar.x, z: bCar.z, k: "car" });
    }

    this.onHud({
      ready: true,
      mode: this.mode,
      health: this.health,
      money: this.money,
      wanted: this.wanted,
      arrested: this.arrested,
      falling: this.playerY > 0.5,
      parachuteOpen: this.parachuteOpen,
      weaponOut: this.weaponOut,
      seated: this.seated,
      holdingRemote: this.holdingRemote,
      nearTv,
      tvChannel: this.tvChannel,
      tvChannelName: this.getTvChannelName(this.tvChannel),
      dialogue: this.dialogue,
      mag: this.mags[this.weaponIndex],
      magSize: weapon.mag,
      reserve: this.reserves[this.weaponIndex],
      weapon: weapon.name,
      weaponIndex: this.weaponIndex,
      score: this.score,
      best: this.best,
      wave: this.wave,
      hostiles,
      civils,
      hit: this.hitMarker,
      damage: this.damageFlash,
      message: this.message,
      reloading: this.reloading > 0 ? 1 - this.reloading / this.reloadDur : 0,
      spread: Math.min(1, weapon.spread * 8 + this.bloom * 0.5),
      px: this.x,
      pz: this.z,
      pyaw: this.yaw,
      blips,
      muted: this.audio.muted,
      locked: this.locked,
      coarse: this.usesHandset(),
      riding: this.vehicleMode !== "none" && this.mode === "play",
      vehicle: this.vehicleMode,
      kmh,
      altitude: Math.round(this.planeY),
      nearCar,
      nearPlane,
      vehiclePrompt,
      lapTime: Number(this.lapTime.toFixed(1)),
      bestLap: Number(this.bestLapTime.toFixed(1)),
      lapNumber: this.lapNumber,
      onTrack: this.vehicleMode !== "none",
    });
  }

  private resize() {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width < 2 || height < 2) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.viewCamera.aspect = width / height;
    this.viewCamera.updateProjectionMatrix();
  }

  private onKeyDown = (event: KeyboardEvent) => {
    this.liveKeys.add(event.code);
    if (event.code.startsWith("Arrow") || event.code === "Space") event.preventDefault();
    if (this.mode === "pause" && event.code === "Escape") {
      this.resume();
      return;
    }
    if (this.mode !== "play") return;
    if (event.repeat) return;
    if (this.dialogue) {
      if (event.code === "Escape" || event.code === "KeyE") {
        this.closeDialogue();
        return;
      }
      const num = event.code.startsWith("Digit") ? Number(event.code.slice(5)) : 0;
      if (num >= 1 && num <= this.dialogue.choices.length) {
        this.selectDialogue(this.dialogue.choices[num - 1].id);
      }
      return;
    }
    if (event.code === "KeyH" && !this.riding) {
      this.weaponOut = !this.weaponOut;
      if (this.weaponOut) this.holdingRemote = false;
      this.message = this.weaponOut ? "Arme sortie (H pour rengainer)" : "Arme rengainée dans la poche";
      this.msgT = 1.8;
      this.emitSoon = true;
    }
    if (event.code === "KeyT" && !this.riding && Math.hypot(HOUSE.tvX - this.x, HOUSE.tvZ - this.z) < 8.5) {
      this.toggleRemote();
    }
    if (event.code === "KeyC" && !this.riding && (this.holdingRemote || Math.hypot(HOUSE.tvX - this.x, HOUSE.tvZ - this.z) < 8.5)) {
      this.nextTvChannel();
    }
    if (event.code === "KeyR" && !this.riding && this.weaponOut) this.startReload();
    if (event.code === "Digit1" && !this.riding) { this.switchTo(0); this.weaponOut = true; }
    if (event.code === "Digit2" && !this.riding) { this.switchTo(1); this.weaponOut = true; }
    if (event.code === "Digit3" && !this.riding) { this.switchTo(2); this.weaponOut = true; }
    if (event.code === "KeyF") { this.seated = false; this.toggleVehicle(); }
    if (event.code === "KeyE" && !this.riding) this.interactWorld();
    if (event.code === "Escape" && !this.locked) this.pause();
    if (event.code === "KeyM") this.toggleMute();
  };

  private interactWorld() {
    if (this.seated) {
      this.seated = false;
      this.emitSoon = true;
      return;
    }
    const distDoor = Math.hypot(this.x - CAFE.doorX, this.z - CAFE.doorZ);
    if (distDoor < 3.4) {
      this.cafeDoorOpen = !this.cafeDoorOpen;
      this.audio.door();
      this.message = this.cafeDoorOpen ? "Porte du Café ouverte" : "Porte du Café fermée";
      this.msgT = 1.6;
      this.emitSoon = true;
      return;
    }
    const distPdDoor = Math.hypot(this.x - POLICE_STATION.doorX, this.z - POLICE_STATION.doorZ);
    if (distPdDoor < 3.4) {
      this.policeDoorOpen = !this.policeDoorOpen;
      this.audio.door();
      this.message = this.policeDoorOpen ? "Porte du Commissariat ouverte" : "Porte du Commissariat fermée";
      this.msgT = 1.6;
      this.emitSoon = true;
      return;
    }
    const nearBot = this.npcs.find(
      (n) => n.state !== "dead" && n.state !== "drive" && Math.hypot(n.x - this.x, n.z - this.z) < 3.0,
    );
    if (nearBot) {
      this.openDialogue(nearBot);
      return;
    }
    const nearSeat = CAFE_SEATS.find((s) => Math.hypot(s.x - this.x, s.z - this.z) < 1.8);
    if (nearSeat) {
      this.seated = true;
      this.x = nearSeat.x;
      this.z = nearSeat.z;
      this.yaw = nearSeat.yaw;
      this.vx = 0;
      this.vz = 0;
      this.message = "Assis au Café Vice · E ou ZQSD pour se lever";
      this.msgT = 2.4;
      this.emitSoon = true;
      return;
    }
    if (Math.hypot(HOUSE.sofaX - this.x, HOUSE.sofaZ - this.z) < 2.6) {
      this.seated = true;
      this.x = HOUSE.sofaX;
      this.z = HOUSE.sofaZ;
      this.yaw = HOUSE.sofaYaw;
      this.vx = 0;
      this.vz = 0;
      this.weaponOut = false;
      this.holdingRemote = true;
      this.tableRemoteMesh.visible = false;
      this.message = "Assis dans le salon · Télécommande en main · Clic ou C pour changer de chaîne";
      this.msgT = 3.0;
      this.emitSoon = true;
    }
  }

  private buildChoicesForNpc(npc: Npc, suggestions: string[]) {
    const aiChoices = suggestions.map((label, idx) => ({ id: `ai_${idx}`, label }));
    if (npc.isDeskOfficer) {
      return [
        ...aiChoices,
        { id: "complaint", label: "Porter plainte (vol ou agression en ville)" },
        { id: "fine", label: "Payer l'amende pour effacer les étoiles (30 $)" },
        { id: "bye", label: "Rien à signaler, bonne journée." },
      ];
    }
    if (npc.isBarman) {
      return [
        ...aiChoices,
        { id: "espresso", label: "Un espresso bien serré (5 $)" },
        { id: "cocktail", label: "Un cocktail Vice City (12 $)" },
        { id: "bye", label: "À plus tard, Rico." },
      ];
    }
    return [
      ...aiChoices,
      { id: "rob", label: "Donne-moi ton argent ! (Voler)" },
      { id: "bye", label: "À plus tard !" },
    ];
  }

  private openDialogue(npc: Npc) {
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();

    const ctx = this.getDialogueContext(npc);
    const speaker = npc.isDeskOfficer ? "Officier Vance" : npc.isBarman ? "Barman Rico" : npc.name;
    const role = npc.isDeskOfficer
      ? "Commissariat Vice PD"
      : npc.isBarman
        ? "Barman · Café Vice"
        : "Habitant de Vice City";

    this.dialogue = {
      npcId: npc.id,
      speaker,
      role,
      text: "...",
      loading: true,
      hasInput: true,
      choices: this.buildChoicesForNpc(npc, []),
    };
    this.emitSoon = true;

    void getGreeting(
      {
        id: npc.id,
        name: speaker,
        role,
        isBarman: npc.isBarman,
        isDeskOfficer: npc.isDeskOfficer,
        isPolice: npc.isPolice,
        kind: npc.kind,
      },
      ctx,
    ).then((turn) => {
      if (this.dialogue?.npcId === npc.id) {
        this.dialogue = {
          ...this.dialogue,
          text: turn.reply,
          choices: this.buildChoicesForNpc(npc, turn.suggestions),
          loading: false,
        };
        this.audio.speakNpc(turn.reply, npc.id, {
          isBarman: npc.isBarman,
          isDeskOfficer: npc.isDeskOfficer,
          isPolice: npc.isPolice,
        });
        this.emitSoon = true;
      }
    });
  }

  /** Build context object for Groq AI */
  private getDialogueContext(_npc: Npc) {
    const px = this.x, pz = this.z;
    const inCafe = px > CAFE.x - 8 && px < CAFE.x + 8 && pz > CAFE.z - 8 && pz < CAFE.z + 8;
    const inPolice = px > POLICE_STATION.x - 8 && px < POLICE_STATION.x + 8 && pz > POLICE_STATION.z - 8 && pz < POLICE_STATION.z + 8;
    return {
      playerHasWeapon: this.weaponOut,
      playerWanted: this.wanted,
      playerMoney: this.money,
      playerHealth: this.health,
      timeOfDay: "journée",
      location: inCafe ? "Café Vice" : inPolice ? "Commissariat de Police" : "Dans la rue, Vice City",
    };
  }

  /** Handle free-text chat input or dynamic AI reply from player */
  sendChat(text: string) {
    if (!this.dialogue) return;
    const npc = this.npcs.find((n) => n.id === this.dialogue?.npcId);
    if (!npc) { this.closeDialogue(); return; }

    const ctx = this.getDialogueContext(npc);
    const npcInfo = {
      id: npc.id,
      name: npc.isDeskOfficer ? "Officier Vance" : npc.isBarman ? "Barman Rico" : npc.name,
      role: npc.isBarman ? "Barman · Café Vice" : npc.isDeskOfficer ? "Commissariat Vice PD" : "Habitant de Vice City",
      isBarman: npc.isBarman,
      isDeskOfficer: npc.isDeskOfficer,
      isPolice: npc.isPolice,
      kind: npc.kind,
    };

    this.dialogue = { ...this.dialogue, loading: true };
    this.emitSoon = true;

    void chatWithNpc(npcInfo, text, ctx).then((turn) => {
      if (this.dialogue?.npcId === npc.id) {
        this.dialogue = {
          ...this.dialogue,
          text: turn.reply,
          choices: this.buildChoicesForNpc(npc, turn.suggestions),
          loading: false,
        };
        this.audio.speakNpc(turn.reply, npc.id, {
          isBarman: npc.isBarman,
          isDeskOfficer: npc.isDeskOfficer,
          isPolice: npc.isPolice,
        });
        this.emitSoon = true;
      }
    });
  }

  selectDialogue(choiceId: string) {
    if (!this.dialogue) return;
    const npc = this.npcs.find((n) => n.id === this.dialogue?.npcId);
    if (choiceId === "bye") {
      this.closeDialogue();
      return;
    }
    if (!npc) {
      this.closeDialogue();
      return;
    }
    if (choiceId.startsWith("ai_")) {
      const picked = this.dialogue.choices.find((c) => c.id === choiceId);
      if (picked) this.sendChat(picked.label);
      return;
    }
    if (npc.isDeskOfficer) {
      if (choiceId === "complaint") {
        this.money += 20;
        this.audio.pickup();
        this.dialogue = {
          ...this.dialogue,
          text: "Plainte enregistrée ! Merci pour votre vigilance, voici 20 $ de prime citoyenne.",
        };
      } else if (choiceId === "fine") {
        if (this.wanted === 0) {
          this.dialogue = { ...this.dialogue, text: "Vous n'avez aucune étoile de recherche." };
        } else if (this.money < 30) {
          this.dialogue = { ...this.dialogue, text: "Il vous faut 30 $ pour régler l'amende !" };
        } else {
          this.money -= 30;
          this.wanted = 0;
          for (const n of this.npcs) {
            if (n.isPolice && n.state !== "dead") {
              n.state = "patrol";
              n.see = 0;
            }
          }
          this.audio.pickup();
          this.dialogue = { ...this.dialogue, text: "Amende payée. Vos étoiles de recherche sont effacées." };
        }
      }
    } else if (npc.isBarman) {
      if (choiceId === "espresso") {
        if (this.money < 5) {
          this.dialogue = { ...this.dialogue, text: "Désolé chef, il te faut 5 $ pour un espresso !" };
        } else {
          this.money -= 5;
          this.health = Math.min(100, this.health + 25);
          this.weaponOut = false;
          this.drinkType = "espresso";
          this.drinkTimer = 5.5;
          this.handOffTimer = 0.75;
          this.barmanServeT = 0.9;
          this.audio.serveDrink();
          this.message = "Barman Rico vous tend un espresso bien chaud en main propre ! (+25 Santé, -5 $)";
          this.msgT = 3.2;
          this.closeDialogue();
          return;
        }
      } else if (choiceId === "cocktail") {
        if (this.money < 12) {
          this.dialogue = { ...this.dialogue, text: "Le cocktail Vice City coûte 12 $, tu n'as pas assez !" };
        } else {
          this.money -= 12;
          this.health = Math.min(100, this.health + 50);
          this.weaponOut = false;
          this.drinkType = "cocktail";
          this.drinkTimer = 6.5;
          this.handOffTimer = 0.75;
          this.barmanServeT = 0.9;
          this.audio.serveDrink();
          this.message = "Barman Rico vous sert un cocktail Vice City en main propre ! (+50 Santé, -12 $)";
          this.msgT = 3.2;
          this.closeDialogue();
          return;
        }
      }
    } else {
      if (choiceId === "stay") {
        npc.state = "cafe";
        npc.aiT = 12;
        // AI response via sendChat
        this.sendChat("Ne fais rien, reste calme ici !");
        return;
      } else if (choiceId === "rob") {
        if (npc.robbedCd > 0) {
          this.sendChat("Donne-moi ton argent !");
          return;
        } else {
          const stolen = 15 + Math.floor(Math.random() * 21);
          this.money += stolen;
          npc.robbedCd = 45;
          npc.see = 3.5;
          npc.state = "flee";
          this.wanted = Math.min(5, this.wanted + 1);
          this.spawnPolice(2);
          this.audio.pickup();
          this.message = `Vol de ${stolen} $ ! La police est alertée !`;
          this.msgT = 2.6;
          this.closeDialogue();
          return;
        }
      }
    }
    this.emitSoon = true;
  }

  closeDialogue() {
    this.dialogue = null;
    this.audio.stopSpeech();
    this.emitSoon = true;
    this.tryLock();
  }

  private onKeyUp = (event: KeyboardEvent) => {
    this.liveKeys.delete(event.code);
  };

  private onBlur = () => {
    this.liveKeys.clear();
    this.mouseFire = false;
    this.pedalGas = false;
    this.pedalBrake = false;
  };

  private onLock = () => {
    const locked = document.pointerLockElement === this.canvas;
    const was = this.locked;
    this.locked = locked;
    if (was && !locked && this.mode === "play" && !this.usesHandset() && !this.dialogue) this.pause();
    this.emitSoon = true;
  };

  private usesHandset() {
    return this.coarse || window.matchMedia("(max-width: 900px)").matches;
  }

  private onMouseMove = (event: MouseEvent) => {
    if (document.pointerLockElement !== this.canvas || this.mode !== "play") return;
    this.addLook(event.movementX, event.movementY);
  };

  private onMouseDown = (event: MouseEvent) => {
    if (event.button !== 0 || this.mode !== "play" || !this.locked) return;
    this.mouseFire = true;
  };

  private onMouseUp = (event: MouseEvent) => {
    if (event.button !== 0) return;
    this.mouseFire = false;
  };

  private onPointerDown = (event: PointerEvent) => {
    if (this.mode !== "play" || this.locked) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    this.dragging = true;
    this.dragX = event.clientX;
    this.dragY = event.clientY;
    this.dragMoved = 0;
    this.canvas.setPointerCapture?.(event.pointerId);
  };

  private onPointerMove = (event: PointerEvent) => {
    if (!this.dragging || this.locked || this.mode !== "play") return;
    const dx = event.clientX - this.dragX;
    const dy = event.clientY - this.dragY;
    this.dragX = event.clientX;
    this.dragY = event.clientY;
    this.dragMoved += Math.abs(dx) + Math.abs(dy);
    this.addLook(dx, dy);
  };

  private onPointerUp = () => {
    if (this.dragging && this.mode === "play" && !this.locked && this.dragMoved < 8) this.tapFire = true;
    this.dragging = false;
  };
}

