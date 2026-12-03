type AudioCtor = typeof AudioContext;

export class GameAudio {
  ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfx: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private beds: AudioNode[] = [];
  private cafeGain: GainNode | null = null;
  private cafeTimer: number | null = null;
  private cafeStep = 0;
  muted = false;

  unlock() {
    const w = window as Window & { webkitAudioContext?: AudioCtor };
    const AC = window.AudioContext || w.webkitAudioContext;
    if (!AC) return;
    if (!this.ctx) {
      try {
        this.ctx = new AC({ latencyHint: "interactive" });
      } catch {
        this.ctx = new AC();
      }
      this.master = this.ctx.createGain();
      this.sfx = this.ctx.createGain();
      this.sfx.connect(this.master);
      this.master.connect(this.ctx.destination);
      this.master.gain.value = 0.85;
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.startBeds();
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  resumeIfNeeded() {
    if (this.ctx && this.ctx.state === "suspended") void this.ctx.resume();
  }

  setMuted(next: boolean) {
    this.muted = next;
    if (!this.master || !this.ctx) return;
    this.master.gain.setTargetAtTime(next ? 0 : 0.85, this.ctx.currentTime, 0.03);
  }

  destroy() {
    for (const node of this.beds) {
      const stoppable = node as AudioScheduledSourceNode;
      if (typeof stoppable.stop === "function") {
        try {
          stoppable.stop();
        } catch {
          /* already stopped */
        }
      }
    }
    if (this.cafeTimer !== null) {
      window.clearInterval(this.cafeTimer);
      this.cafeTimer = null;
    }
    this.beds = [];
    void this.ctx?.close();
    this.ctx = null;
  }

  door() {
    this.blip(660, 0.08, 0.06);
    this.blip(880, 0.12, 0.05);
  }

  setCafeVolume(level: number) {
    if (!this.ctx || !this.cafeGain) return;
    const clamped = Math.max(0, Math.min(1, level));
    this.cafeGain.gain.setTargetAtTime(clamped * 0.14, this.ctx.currentTime, 0.25);
  }

  gun(id: string, distant = false) {
    const scale = distant ? 0.35 : 1;
    if (id === "rafale") this.burst(150 + Math.random() * 30, 0.07, "square", 0.16 * scale, 1700);
    else if (id === "brise") this.burst(80, 0.2, "sawtooth", 0.3 * scale, 780);
    else if (id === "bazooka") this.burst(62, 0.32, "sawtooth", 0.35 * scale, 520);
    else this.burst(190 + Math.random() * 24, 0.1, "triangle", 0.2 * scale, 2100);
  }

  explosion() {
    this.burst(42, 0.55, "sawtooth", 0.48, 380);
    this.burst(75, 0.38, "square", 0.28, 720);
  }

  hit() {
    this.blip(920, 0.045, 0.07);
  }

  down() {
    this.burst(64, 0.18, "sine", 0.16, 360);
  }

  hurt() {
    this.burst(48, 0.16, "sawtooth", 0.14, 280);
  }

  empty() {
    this.blip(160, 0.04, 0.05);
  }

  pickup() {
    this.blip(520, 0.07, 0.06);
    this.blip(760, 0.09, 0.05);
  }

  crash(intensity = 1) {
    const vol = Math.min(0.42, 0.14 + intensity * 0.24);
    this.burst(55, 0.18, "sawtooth", vol, 260);
    this.burst(110, 0.12, "square", vol * 0.6, 540);
  }

  serveDrink() {
    this.blip(680, 0.05, 0.05);
    this.blip(940, 0.08, 0.04);
  }

  wave() {
    this.blip(311, 0.14, 0.06);
  }

  step() {
    if (!this.ctx || !this.sfx || !this.noise) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1100 + Math.random() * 350, t);
    filter.Q.value = 1.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.014, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.024);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.sfx);
    src.start(t);
    src.stop(t + 0.03);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      g.disconnect();
    };
  }

  reload() {
    this.blip(220, 0.05, 0.04);
  }

  private startBeds() {
    if (!this.ctx || !this.sfx || !this.noise || !this.master) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const hip = this.ctx.createBiquadFilter();
    hip.type = "highpass";
    hip.frequency.value = 900;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.01, t + 0.6);
    src.connect(hip);
    hip.connect(g);
    g.connect(this.sfx);
    src.start();
    this.beds.push(src);

    const drone = this.ctx.createOscillator();
    drone.type = "sine";
    drone.frequency.value = 52;
    const fifth = this.ctx.createOscillator();
    fifth.type = "triangle";
    fifth.frequency.value = 78;
    const dg = this.ctx.createGain();
    dg.gain.setValueAtTime(0.0001, t);
    dg.gain.exponentialRampToValueAtTime(0.018, t + 1.2);
    drone.connect(dg);
    fifth.connect(dg);
    dg.connect(this.master);
    drone.start();
    fifth.start();
    this.beds.push(drone, fifth);

    // Musique d'ambiance lounge/café (accords doux Fmaj7 -> Em7 -> Dm7 -> Cmaj7)
    this.cafeGain = this.ctx.createGain();
    this.cafeGain.gain.value = 0;
    this.cafeGain.connect(this.master);

    const chords = [
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [164.81, 196.0, 246.94, 293.66], // Em7
      [146.83, 174.61, 220.0, 261.63], // Dm7
      [130.81, 164.81, 196.0, 246.94], // Cmaj7
    ];
    const playBar = () => {
      if (!this.ctx || !this.cafeGain) return;
      const now = this.ctx.currentTime;
      const chord = chords[this.cafeStep % chords.length];
      this.cafeStep++;
      for (const freq of chord) {
        const osc = this.ctx.createOscillator();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, now);
        const lpf = this.ctx.createBiquadFilter();
        lpf.type = "lowpass";
        lpf.frequency.value = 720;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.18, now + 0.18);
        g.gain.exponentialRampToValueAtTime(0.002, now + 1.5);
        osc.connect(lpf);
        lpf.connect(g);
        g.connect(this.cafeGain);
        osc.start(now);
        osc.stop(now + 1.55);
      }
    };
    playBar();
    this.cafeTimer = window.setInterval(playBar, 1600);
  }

  private blip(freq: number, dur: number, gain: number) {
    if (!this.ctx || !this.sfx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.value = freq * (0.97 + Math.random() * 0.06);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g);
    g.connect(this.sfx);
    osc.start(t);
    osc.stop(t + dur + 0.02);
    osc.onended = () => {
      osc.disconnect();
      g.disconnect();
    };
  }

  private burst(freq: number, dur: number, type: OscillatorType, gain: number, filterFreq: number) {
    if (!this.ctx || !this.sfx || !this.noise) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(filterFreq, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(180, filterFreq * 0.35), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.sfx);
    src.start(t);
    src.stop(t + dur + 0.02);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      g.disconnect();
    };

    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(36, freq * 0.45), t + dur);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(gain * 0.55, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.75);
    osc.connect(og);
    og.connect(this.sfx);
    osc.start(t);
    osc.stop(t + dur);
    osc.onended = () => {
      osc.disconnect();
      og.disconnect();
    };
  }

  speakNpc(text: string, npcId: number, opts?: { isBarman?: boolean; isDeskOfficer?: boolean; isPolice?: boolean }) {
    if (this.muted || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const clean = text.replace(/[«»]/g, "").trim();
    if (!clean) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = "fr-FR";
    const voices = synth.getVoices();
    const frVoices = voices.filter((v) => v.lang.toLowerCase().startsWith("fr"));
    if (frVoices.length > 0) {
      utter.voice = frVoices[npcId % frVoices.length];
    }
    if (opts?.isBarman) {
      utter.pitch = 0.92;
      utter.rate = 1.03;
    } else if (opts?.isDeskOfficer || opts?.isPolice) {
      utter.pitch = 0.84;
      utter.rate = 0.98;
    } else {
      utter.pitch = 0.88 + (npcId % 5) * 0.08;
      utter.rate = 1.0 + (npcId % 3) * 0.04;
    }
    utter.volume = 0.95;
    synth.speak(utter);
  }

  stopSpeech() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }
}
