import { useEffect, useRef, useState, type ReactNode } from "react";
import { Crosshair, Heart, Pause, RotateCcw, Users, Volume2, VolumeX, Gauge, Compass } from "lucide-react";
import { BLOCKS, WORLD, RACETRACK_PATH, AIRPORT, CAFE, POLICE_STATION } from "@/game/layout";
import { INITIAL_HUD, type HudSnapshot } from "@/game/types";

type Game = {
  start: () => void;
  pause: () => void;
  resume: () => void;
  tryLock: () => void;
  toggleMute: () => void;
  setFire: (held: boolean) => void;
  setPedal: (which: "gas" | "brake", held: boolean) => void;
  setTouchMove: (x: number, y: number) => void;
  addLook: (dx: number, dy: number) => void;
  requestReload: () => void;
  cycleWeapon: () => void;
  toggleVehicle: () => void;
  selectDialogue: (choiceId: string) => void;
  sendChat: (text: string) => void;
  closeDialogue: () => void;
  toggleRemote: () => void;
  setTvChannel: (ch: number) => void;
  nextTvChannel: () => void;
  destroy: () => void;
  audio: { resumeIfNeeded: () => void };
};

export function PortCendre() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mapRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const stick = useRef({ id: -1, x: 0, y: 0 });
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [fail, setFail] = useState("");

  useEffect(() => {
    let game: Game | null = null;
    let cancel = false;
    void import("@/game/PortGame")
      .then(({ PortGame }) => {
        if (cancel || !canvasRef.current) return;
        game = new PortGame(canvasRef.current, { onHud: setHud });
        gameRef.current = game;
      })
      .catch((error: unknown) => {
        if (!cancel) setFail(error instanceof Error ? error.message : "WebGL indisponible");
      });
    const onVis = () => {
      if (!document.hidden) gameRef.current?.audio.resumeIfNeeded();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancel = true;
      document.removeEventListener("visibilitychange", onVis);
      game?.destroy();
      gameRef.current = null;
    };
  }, []);

  useEffect(() => {
    const canvas = mapRef.current;
    if (!canvas || hud.mode === "menu") return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const size = canvas.width;
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = "#16101c";
    ctx.fillRect(0, 0, size, size);

    const project = (x: number, z: number) =>
      [((x + WORLD) / (WORLD * 2)) * size, ((z + WORLD) / (WORLD * 2)) * size] as const;

    // Tracé de la Piste de Course (Racetrack)
    ctx.strokeStyle = "#4a5568";
    ctx.lineWidth = 5;
    ctx.beginPath();
    for (let i = 0; i < RACETRACK_PATH.length; i++) {
      const [rx, ry] = project(RACETRACK_PATH[i].x, RACETRACK_PATH[i].z);
      if (i === 0) ctx.moveTo(rx, ry);
      else ctx.lineTo(rx, ry);
    }
    ctx.closePath();
    ctx.stroke();

    // Piste d'aviation (Airport Runway)
    const [rwX1, rwY1] = project(AIRPORT.x - AIRPORT.width / 2, -AIRPORT.length / 2);
    const [rwX2, rwY2] = project(AIRPORT.x + AIRPORT.width / 2, AIRPORT.length / 2);
    ctx.fillStyle = "#2d3748";
    ctx.fillRect(rwX1, rwY1, rwX2 - rwX1, rwY2 - rwY1);
    ctx.strokeStyle = "#ecc94b";
    ctx.lineWidth = 1;
    ctx.strokeRect(rwX1, rwY1, rwX2 - rwX1, rwY2 - rwY1);

    // Bâtiments GTA 6 (Skyscrapers, Hotels, Villas)
    ctx.fillStyle = "#2c343e";
    for (const block of BLOCKS) {
      const [x, y] = project(block.x - block.hw, block.z - block.hd);
      const [x2, y2] = project(block.x + block.hw, block.z + block.hd);
      ctx.fillRect(x, y, Math.max(2, x2 - x), Math.max(2, y2 - y));
    }

    // Café Vice City & Commissariat sur la carte
    const [cfX1, cfY1] = project(CAFE.x - CAFE.hw, CAFE.z - CAFE.hd);
    const [cfX2, cfY2] = project(CAFE.x + CAFE.hw, CAFE.z + CAFE.hd);
    ctx.fillStyle = "#b7791f";
    ctx.fillRect(cfX1, cfY1, Math.max(4, cfX2 - cfX1), Math.max(4, cfY2 - cfY1));

    const [pdX1, pdY1] = project(POLICE_STATION.x - POLICE_STATION.hw, POLICE_STATION.z - POLICE_STATION.hd);
    const [pdX2, pdY2] = project(POLICE_STATION.x + POLICE_STATION.hw, POLICE_STATION.z + POLICE_STATION.hd);
    ctx.fillStyle = "#1e3a8a";
    ctx.fillRect(pdX1, pdY1, Math.max(4, pdX2 - pdX1), Math.max(4, pdY2 - pdY1));

    // Blips (avions, voitures, bots, café, commissariat, medkits)
    for (const blip of hud.blips) {
      const [x, y] = project(blip.x, blip.z);
      if (blip.k === "plane") {
        ctx.fillStyle = "#f6e05e"; // Jaune avion
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();
      } else if (blip.k === "car") {
        ctx.fillStyle = "#48bb78"; // Vert supercar
        ctx.fillRect(x - 2, y - 2, 4, 4);
      } else if (blip.k === "cafe") {
        ctx.fillStyle = "#f6ad55"; // Orange Café
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();
      } else if (blip.k === "police") {
        ctx.fillStyle = "#3b82f6"; // Bleu Commissariat
        ctx.beginPath();
        ctx.arc(x, y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      } else if (blip.k === "house") {
        ctx.fillStyle = "#22d3ee"; // Cyan Villa & Piscine
        ctx.beginPath();
        ctx.arc(x, y, 3.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1;
        ctx.stroke();
      } else if (blip.k === "c") {
        ctx.fillStyle = "#38bdf8"; // Bleu clair pour voir les 3 bots sur la map
        ctx.beginPath();
        ctx.arc(x, y, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        ctx.fillStyle = blip.k === "h" ? "#e53e3e" : blip.k === "m" ? "#00f0ff" : "#e2e8f0";
        ctx.fillRect(x - 2, y - 2, 4, 4);
      }
    }

    // Joueur (Curseur flèche)
    const [px, py] = project(hud.px, hud.pz);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-hud.pyaw);
    ctx.fillStyle = "#ff007f";
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(4, 5);
    ctx.lineTo(0, 2.4);
    ctx.lineTo(-4, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }, [hud]);

  const compact = hud.coarse || !hud.locked;
  const showTouch = hud.mode === "play" && compact;
  const low = hud.health <= 30;

  function enter() {
    const game = gameRef.current;
    if (!game) return;
    game.start();
    game.tryLock();
  }

  return (
    <div className="fixed inset-0 touch-none overflow-hidden bg-bg text-fg select-none" onContextMenu={(event) => event.preventDefault()}>
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <div className="vignette pointer-events-none absolute inset-0" />
      <div className="damage-veil pointer-events-none absolute inset-0" style={{ opacity: hud.damage * 0.7 }} />

      {hud.mode === "play" && !hud.riding && <Cross />}

      {hud.mode !== "menu" && (
        <div
          className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 px-4 pb-2"
          style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))" }}
        >
          <div className="min-w-0">
            <p className="font-display text-xs tracking-widest text-primary">VAGUE {String(hud.wave).padStart(2, "0")}</p>
            <div className="flex items-baseline gap-3">
              <p className="font-display text-3xl leading-none">{hud.score}</p>
              <p className="font-display text-xl leading-none text-emerald-400">{hud.money} $</p>
              {hud.wanted > 0 && (
                <p className="animate-pulse font-display text-lg leading-none tracking-widest text-amber-400">
                  {"★".repeat(hud.wanted)}
                  <span className="text-muted/40">{"★".repeat(5 - hud.wanted)}</span>
                </p>
              )}
            </div>
            {hud.riding && (
              <p className="mt-1 font-display text-2xl leading-none">
                {hud.kmh}
                <span className="ml-1 text-xs text-muted">km/h</span>
              </p>
            )}
            <p className="mt-1 flex items-center gap-3 text-xs text-muted">
              <span className="inline-flex items-center gap-1">
                <Crosshair className="size-3.5" aria-hidden="true" />
                {hud.hostiles}
              </span>
              <span className="inline-flex items-center gap-1">
                <Users className="size-3.5" aria-hidden="true" />
                {hud.civils}
              </span>
            </p>
            {compact && (
              <div className="mt-2 w-36">
                <div className="mb-1 flex items-center justify-between text-xs tracking-widest text-muted uppercase">
                  <span className="inline-flex items-center gap-1">
                    <Heart className="size-3.5 text-primary" aria-hidden="true" />
                    Santé
                  </span>
                  <span className="font-display text-fg">{Math.ceil(hud.health)}</span>
                </div>
                <div className="h-2 bg-border">
                  <div className={low ? "h-full bg-danger" : "h-full bg-primary"} style={{ width: `${Math.max(0, hud.health)}%` }} />
                </div>
                {hud.mode === "play" && !hud.riding && (
                  <p className="mt-2 font-display text-xs tracking-widest text-primary uppercase">
                    {hud.weapon} {hud.mag}/{hud.reserve}
                  </p>
                )}
              </div>
            )}
          </div>
          <div className="flex items-start gap-2">
            <canvas
              ref={mapRef}
              width={160}
              height={160}
              className={compact ? "h-16 w-16 border border-border bg-bg" : "h-24 w-24 border border-border bg-bg"}
              aria-hidden="true"
            />
            <div className="pointer-events-auto flex flex-col gap-2">
              <IconButton label={hud.muted ? "Activer le son" : "Couper le son"} onClick={() => gameRef.current?.toggleMute()}>
                {hud.muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
              </IconButton>
              {hud.mode === "play" && (
                <IconButton label="Pause" onClick={() => gameRef.current?.pause()}>
                  <Pause className="size-5" />
                </IconButton>
              )}
            </div>
          </div>
        </div>
      )}

      {hud.message && hud.mode !== "menu" && (
        <p className="pointer-events-none absolute top-40 left-1/2 w-72 -translate-x-1/2 text-center font-display text-base tracking-widest text-primary uppercase drop-shadow-md">
          {hud.message}
        </p>
      )}

      {/* Compteur Vitesse & Altimètre & Chrono Circuit (GTA 6 Style) */}
      {hud.mode === "play" && hud.riding && (
        <div className="pointer-events-none absolute top-24 left-1/2 -translate-x-1/2 flex flex-col items-center">
          <div className="flex items-baseline gap-3">
            <span className="font-display text-5xl leading-none tracking-wide text-fg drop-shadow-lg">
              {hud.kmh}
            </span>
            <span className="font-display text-sm tracking-widest text-primary uppercase">km/h</span>
            {hud.vehicle === "plane" && (
              <span className="ml-4 font-display text-2xl text-cyan-400">
                ALT {hud.altitude}<span className="text-xs text-muted">m</span>
              </span>
            )}
          </div>
          {hud.lapTime > 0 && (
            <div className="mt-2 flex items-center gap-4 rounded-full border border-primary/40 bg-bg/80 px-4 py-1 text-xs tracking-wider">
              <span className="text-primary font-bold">TOUR {hud.lapNumber}</span>
              <span className="text-fg">{hud.lapTime.toFixed(1)}s</span>
              {hud.bestLap > 0 && <span className="text-muted">RECORD: {hud.bestLap.toFixed(1)}s</span>}
            </div>
          )}
        </div>
      )}

      {/* Invite d'action véhicule ([F] PILOTER L'AVION / [F] CONDUIRE LA SUPERCAR) */}
      {hud.mode === "play" && hud.vehiclePrompt && (
        <div className="pointer-events-none absolute bottom-32 left-1/2 -translate-x-1/2 animate-bounce rounded border border-primary bg-bg/90 px-4 py-2 text-center shadow-lg shadow-primary/20">
          <p className="font-display text-sm tracking-widest text-primary uppercase font-bold">
            {hud.vehiclePrompt}
          </p>
        </div>
      )}

      {hud.mode !== "menu" && !compact && (
        <div className="pointer-events-none absolute bottom-4 left-4 w-64">
          <div className="mb-2 flex items-center justify-between text-xs tracking-widest text-muted uppercase">
            <span className="inline-flex items-center gap-1">
              <Heart className="size-3.5 text-primary" aria-hidden="true" />
              Santé
            </span>
            <span className="font-display text-fg">{Math.ceil(hud.health)}</span>
          </div>
          <div className="h-2 bg-border">
            <div className={low ? "h-full bg-danger" : "h-full bg-primary"} style={{ width: `${Math.max(0, hud.health)}%` }} />
          </div>
        </div>
      )}

      {hud.mode === "play" && !hud.riding && !compact && (
        <div className="pointer-events-none absolute right-4 bottom-4 w-48 text-right">
          <p className="font-display text-xs tracking-widest text-primary uppercase">
            {hud.weaponOut ? hud.weapon : `${hud.weapon} (EN POCHE)`}
          </p>
          <p className="font-display text-4xl leading-none">
            {hud.mag}
            <span className="text-lg text-muted">/{hud.reserve}</span>
          </p>
          <p className="mt-1 text-[11px] tracking-wider text-muted uppercase">
            {hud.weaponOut ? "H · Rengainer" : "H · Sortir l'arme"}
          </p>
          {hud.reloading > 0 && (
            <div className="mt-2 ml-auto h-1 w-full bg-border">
              <div className="h-full bg-primary" style={{ width: `${hud.reloading * 100}%` }} />
            </div>
          )}
        </div>
      )}

      {hud.mode === "play" && !hud.dialogue && (hud.nearTv || hud.holdingRemote) && (
        <div
          className="absolute bottom-24 left-5 z-20 flex flex-col gap-1.5 border border-cyan-500/40 bg-bg/90 p-3 shadow-xl backdrop-blur-md"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-4">
            <span className="font-display text-xs tracking-wider text-cyan-400 uppercase">
              📺 Télévision · {hud.tvChannelName}
            </span>
            <button
              type="button"
              onClick={() => gameRef.current?.toggleRemote()}
              className="border border-border px-2 py-0.5 text-[10px] text-muted hover:text-fg"
            >
              {hud.holdingRemote ? "Poser (T)" : "Prendre (T)"}
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => gameRef.current?.nextTvChannel()}
              className="border border-amber-500/60 bg-amber-500/20 px-2.5 py-1 text-xs font-bold text-amber-300 hover:bg-amber-500/35"
            >
              Changer (C)
            </button>
            <button
              type="button"
              onClick={() => gameRef.current?.setTvChannel(1)}
              className={`border px-2.5 py-1 text-xs transition ${
                hud.tvChannel === 1
                  ? "border-emerald-400 bg-emerald-500/25 text-emerald-300 font-bold"
                  : "border-border bg-bg/70 text-fg hover:border-emerald-400"
              }`}
            >
              🦁 Doc Animalier (Libre de droit)
            </button>
            <button
              type="button"
              onClick={() => gameRef.current?.setTvChannel(2)}
              className={`border px-2 py-1 text-xs ${
                hud.tvChannel === 2 ? "border-cyan-400 bg-cyan-500/25 text-cyan-300" : "border-border bg-bg/70 text-fg"
              }`}
            >
              Vice News
            </button>
            <button
              type="button"
              onClick={() => gameRef.current?.setTvChannel(3)}
              className={`border px-2 py-1 text-xs ${
                hud.tvChannel === 3 ? "border-rose-400 bg-rose-500/25 text-rose-300" : "border-border bg-bg/70 text-fg"
              }`}
            >
              Grand Prix
            </button>
            <button
              type="button"
              onClick={() => gameRef.current?.setTvChannel(0)}
              className="border border-border bg-bg/70 px-2 py-1 text-xs text-muted hover:text-fg"
            >
              Veille
            </button>
          </div>
        </div>
      )}

      {hud.mode === "play" && hud.dialogue && (
        <div
          className="absolute inset-x-0 bottom-20 z-30 mx-auto max-w-lg border border-amber-500/40 bg-bg/92 p-4 shadow-2xl backdrop-blur-md"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="mb-1 flex items-center justify-between">
            <div>
              <p className="font-display text-sm tracking-widest text-amber-400 uppercase">{hud.dialogue.speaker}</p>
              <p className="text-[11px] tracking-wider text-muted uppercase">{hud.dialogue.role}</p>
            </div>
            <div className="flex items-center gap-2">
              {hud.dialogue.loading && (
                <span className="text-[10px] text-amber-400 animate-pulse">IA...</span>
              )}
              <button
                type="button"
                onClick={() => gameRef.current?.closeDialogue()}
                className="border border-border px-2 py-0.5 text-xs text-muted hover:text-fg"
              >
                Échap · Fermer
              </button>
            </div>
          </div>
          <p className="my-3 border-l-2 border-amber-400 pl-3 text-sm text-fg">
            {hud.dialogue.loading ? (
              <span className="animate-pulse text-amber-300">
                🔊 {hud.dialogue.speaker} réfléchit...
              </span>
            ) : (
              <>🔊 « {hud.dialogue.text} »</>
            )}
          </p>
          {hud.dialogue.hasInput && (
            <form
              className="mb-2 flex gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                const input = (e.currentTarget.elements.namedItem("chat") as HTMLInputElement);
                const text = input.value.trim();
                if (text) {
                  gameRef.current?.sendChat(text);
                  input.value = "";
                }
              }}
            >
              <input
                name="chat"
                type="text"
                autoComplete="off"
                placeholder="Écrire un message..."
                disabled={!!hud.dialogue.loading}
                className="flex-1 border border-border bg-bg/70 px-3 py-1.5 text-xs text-fg placeholder-muted outline-none focus:border-amber-400 disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!!hud.dialogue.loading}
                className="border border-amber-500/50 bg-amber-500/20 px-3 py-1.5 text-xs font-bold text-amber-400 hover:bg-amber-500/30 disabled:opacity-50"
              >
                Envoyer
              </button>
            </form>
          )}
          <div className="flex flex-col gap-1.5">
            {hud.dialogue.choices.map((c, idx) => (
              <button
                key={c.id}
                type="button"
                onClick={() => gameRef.current?.selectDialogue(c.id)}
                disabled={!!hud.dialogue?.loading}
                className="flex items-center gap-2 border border-border bg-bg/70 px-3 py-1.5 text-left text-xs text-fg transition hover:border-amber-400 hover:bg-amber-500/15 disabled:opacity-50"
              >
                <span className="font-display text-amber-400">[{idx + 1}]</span>
                <span>{c.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {showTouch && (
        <div
          className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 px-4"
          style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}
        >
          <div
            className="relative h-36 w-36 shrink-0 rounded-full border border-border bg-bg/80"
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              stick.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
            }}
            onPointerMove={(event) => {
              if (event.pointerId !== stick.current.id) return;
              const max = 52;
              let dx = event.clientX - stick.current.x;
              let dy = event.clientY - stick.current.y;
              const len = Math.hypot(dx, dy) || 1;
              const clipped = Math.min(max, len);
              dx = (dx / len) * clipped;
              dy = (dy / len) * clipped;
              setKnob({ x: dx, y: dy });
              gameRef.current?.setTouchMove(dx / max, -dy / max);
            }}
            onPointerUp={(event) => {
              if (event.pointerId !== stick.current.id) return;
              stick.current.id = -1;
              setKnob({ x: 0, y: 0 });
              gameRef.current?.setTouchMove(0, 0);
            }}
            onPointerCancel={() => {
              stick.current.id = -1;
              setKnob({ x: 0, y: 0 });
              gameRef.current?.setTouchMove(0, 0);
            }}
          >
            <span
              className="absolute top-1/2 left-1/2 h-14 w-14 rounded-full bg-primary"
              style={{ transform: `translate(calc(-50% + ${knob.x}px), calc(-50% + ${knob.y}px))` }}
            />
          </div>
          <div className="flex flex-col items-end gap-2">
            {hud.riding ? (
              <>
                <HoldButton label="Gaz" onHold={(held) => gameRef.current?.setPedal("gas", held)} />
                <HoldButton label="Frein" onHold={(held) => gameRef.current?.setPedal("brake", held)} />
                <TouchButton label="Sortir" onClick={() => gameRef.current?.toggleVehicle()} />
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="flex h-16 w-16 items-center justify-center rounded-full bg-primary font-display text-xs tracking-widest text-bg uppercase"
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    gameRef.current?.setFire(true);
                  }}
                  onPointerUp={() => gameRef.current?.setFire(false)}
                  onPointerCancel={() => gameRef.current?.setFire(false)}
                >
                  Tir
                </button>
                <TouchButton label="Charger" onClick={() => gameRef.current?.requestReload()} />
                <TouchButton label="Arme" onClick={() => gameRef.current?.cycleWeapon()} />
                <TouchButton label={hud.nearPlane ? "Avion" : hud.nearCar ? "Auto" : "Action"} onClick={() => gameRef.current?.toggleVehicle()} />
              </>
            )}
          </div>
        </div>
      )}

      {hud.mode === "menu" && (
        <div className="absolute inset-0 flex items-end p-4 sm:items-center sm:p-10">
          <aside className="w-full max-w-lg border border-border bg-bg/95 p-6 sm:p-8 backdrop-blur-md">
            <p className="font-display text-xs tracking-widest text-primary">VICE CITY · GTA 6 EDITION</p>
            <h1 className="mt-2 font-display text-5xl leading-none tracking-wide sm:text-6xl text-fg">PORT-CENDRE</h1>
            <p className="mt-4 max-w-md text-base leading-relaxed text-muted">
              Circuit Grand Prix avec vibreurs & supercars Ferrari, Piste d'aviation avec avions de voltige pilotables, Gratte-ciels néon et villas bord de mer. Conduis, vole, pilote !
            </p>
            <ul className="mt-5 space-y-2 text-sm text-fg">
              <li>🏎️ <span className="text-primary font-semibold">Supercars :</span> W/S accélérer/freiner, A/D braquer, Espace pour drifter !</li>
              <li>✈️ <span className="text-primary font-semibold">Avion :</span> W gaz sur piste, Espace pour cabrer & décoller, A/D roulis en l'air.</li>
              <li>🔄 <span className="text-primary font-semibold">Touche F :</span> Entrer ou sortir de la supercar ou de l'avion (parachute en altitude !).</li>
            </ul>
            {hud.bestLap > 0 && <p className="mt-3 font-display text-sm tracking-widest text-primary">RECORD DU TOUR {hud.bestLap}s</p>}
            {fail && <p className="mt-3 text-sm text-danger">{fail}</p>}
            {hud.ready ? (
              <button type="button" className="mt-6 bg-primary px-6 py-3 font-display text-sm tracking-widest text-bg uppercase font-bold hover:brightness-110 transition" onClick={enter}>
                Lancer le moteur
              </button>
            ) : (
              <p className="mt-6 font-display text-sm tracking-widest text-muted">Chargement de la ville, des bolides et des avions…</p>
            )}
          </aside>
        </div>
      )}

      {(hud.mode === "pause" || hud.mode === "dead") && (
        <div
          className={`absolute inset-0 flex items-center justify-center p-4 ${
            hud.arrested ? "bg-gradient-to-br from-blue-950/75 via-bg/70 to-red-950/75" : "bg-bg/70"
          }`}
        >
          <div className="w-full max-w-sm border border-border bg-bg/95 p-6 backdrop-blur-md">
            <p className="font-display text-xs tracking-widest text-primary">
              {hud.arrested ? "POLICE DE VICE CITY" : hud.mode === "dead" ? "QUAI PERDU" : "EN PAUSE"}
            </p>
            <h2 className="mt-2 font-display text-4xl tracking-wide">
              {hud.arrested ? "ARRÊTÉ !" : hud.mode === "dead" ? "À terre" : "Pause"}
            </h2>
            {hud.arrested && (
              <p className="mt-2 text-sm text-blue-300">Un policier t'a attrapé et menotté. Ne te fais pas arrêter !</p>
            )}
            <p className="mt-3 text-sm text-muted">
              Score {hud.score} · record {hud.best} · vague {hud.wave}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              {hud.mode === "pause" && (
                <button type="button" className="bg-primary px-5 py-3 font-display text-sm tracking-widest text-bg uppercase" onClick={() => gameRef.current?.resume()}>
                  Reprendre
                </button>
              )}
              <button type="button" className="border border-border px-5 py-3 font-display text-sm tracking-widest text-fg uppercase" onClick={enter}>
                <RotateCcw className="mr-2 inline size-4" aria-hidden="true" />
                Recommencer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Cross() {
  const arm = "absolute bg-fg";
  return (
    <div className="pointer-events-none absolute top-1/2 left-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2" aria-hidden="true">
      <span className={`${arm} top-0 left-1/2 h-2 w-px -translate-x-1/2`} />
      <span className={`${arm} bottom-0 left-1/2 h-2 w-px -translate-x-1/2`} />
      <span className={`${arm} top-1/2 left-0 h-px w-2 -translate-y-1/2`} />
      <span className={`${arm} top-1/2 right-0 h-px w-2 -translate-y-1/2`} />
      <span className="absolute top-1/2 left-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 bg-primary" />
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} className="flex h-11 w-11 items-center justify-center border border-border bg-bg text-fg" onClick={onClick}>
      {children}
    </button>
  );
}

function TouchButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="flex h-14 min-w-14 items-center justify-center border border-border bg-bg px-2 font-display text-xs tracking-wide text-fg uppercase"
      onPointerDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

function HoldButton({ label, onHold }: { label: string; onHold: (held: boolean) => void }) {
  return (
    <button
      type="button"
      className="flex h-16 w-16 items-center justify-center rounded-full bg-primary font-display text-xs tracking-widest text-bg uppercase"
      onPointerDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        onHold(true);
      }}
      onPointerUp={() => onHold(false)}
      onPointerCancel={() => onHold(false)}
    >
      {label}
    </button>
  );
}
