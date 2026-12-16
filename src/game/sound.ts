// Sons do reino, sintetizados no navegador (sem arquivos de áudio):
// vento nas árvores, pássaros de dia, chuva/neve ambiente conforme o
// clima, marteladas de obra, clangor de forja, sino de carta nova,
// sino da Casa Central e uma música calma dedilhada que muda com a
// estação. Tudo nasce de osciladores e ruído filtrado (WebAudio).
//
// Regras de convivência:
// - padrão DESLIGADO e volume discreto; nada toca antes de um gesto do
//   jogador (toggle nas configurações/mapa ou resumeIfEnabled num toque);
// - liga/desliga, volume e música ficam guardados no aparelho;
// - a cena (obra/forja/clima/estação/dia-noite) só modula o que já soa.
export interface SoundScene {
  building?: boolean;
  forge?: boolean;
  daytime?: boolean;
  weather?: string; // sol | chuva | neve/geada | neblina | vento | calor…
  season?: number; // 0 primavera … 3 inverno
}

const KEY_ON = "reino-som";
const KEY_VOLUME = "maloria-som-volume";
const KEY_MUSIC = "maloria-som-musica";

function loadVolume(): number {
  try {
    const raw = localStorage.getItem(KEY_VOLUME);
    if (raw !== null) {
      const v = Number(raw);
      if (Number.isFinite(v)) return Math.max(0, Math.min(1, v));
    }
  } catch { /* sem storage vale o padrão discreto */ }
  return 0.55;
}
function loadMusic(): boolean {
  try { return localStorage.getItem(KEY_MUSIC) !== "0"; } catch { return true; }
}

// Escalas pentatônicas por estação (Hz): primavera clara, verão aberta,
// outono menor e quente, inverno grave e espaçada.
const SEASON_SCALES: number[][] = [
  [261.63, 293.66, 329.63, 392.0, 440.0, 523.25], // primavera (dó)
  [392.0, 440.0, 493.88, 587.33, 659.25, 783.99], // verão (sol)
  [220.0, 261.63, 329.63, 392.0, 440.0, 523.25], // outono (lá menor)
  [146.83, 174.61, 220.0, 261.63, 293.66, 349.23], // inverno (ré menor)
];
const SEASON_PADS: number[][] = [
  [130.81, 196.0, 261.63],
  [196.0, 293.66, 392.0],
  [110.0, 164.81, 220.0],
  [73.42, 110.0, 146.83],
];

export class AmbientSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private timers: number[] = [];
  enabled = false;
  volume = loadVolume();
  musicOn = loadMusic();
  private scene: Required<SoundScene> = {
    building: false, forge: false, daytime: true, weather: "sol", season: 0,
  };
  // camadas contínuas (ganhos modulados pela cena)
  private windGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private snowGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private musicStep = 0;

  constructor() {
    try {
      this.enabled = localStorage.getItem(KEY_ON) === "1";
    } catch { this.enabled = false; }
  }

  // Compatível com a chamada antiga setScene(building, daytime) e com a
  // nova setScene({ building, forge, daytime, weather, season }).
  setScene(building: boolean | SoundScene, daytime?: boolean) {
    if (typeof building === "object") {
      this.scene = { ...this.scene, ...building };
    } else {
      this.scene.building = building;
      if (daytime !== undefined) this.scene.daytime = daytime;
    }
    this.applyWeather();
  }

  toggle(): boolean {
    this.enabled = !this.enabled;
    try { localStorage.setItem(KEY_ON, this.enabled ? "1" : "0"); } catch { /* sem storage */ }
    if (this.enabled) this.start();
    else this.stop();
    return this.enabled;
  }

  setEnabled(on: boolean): boolean {
    if (on === this.enabled) {
      if (on) this.start();
      return this.enabled;
    }
    return this.toggle();
  }

  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    try { localStorage.setItem(KEY_VOLUME, String(this.volume)); } catch { /* sem storage */ }
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(this.volume * 0.9, this.ctx.currentTime, 0.08);
    }
  }

  setMusic(on: boolean): boolean {
    this.musicOn = on;
    try { localStorage.setItem(KEY_MUSIC, on ? "1" : "0"); } catch { /* sem storage */ }
    if (this.ctx && this.musicGain) {
      this.musicGain.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.4);
    }
    return this.musicOn;
  }
  toggleMusic(): boolean { return this.setMusic(!this.musicOn); }

  // Chamado num gesto do jogador (entrar no jogo / primeiro toque) se o
  // som já estava ligado numa visita anterior. Sem gesto, nada soa.
  resumeIfEnabled() {
    if (this.enabled) this.start();
  }

  private start() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume * 0.9;
    // compressor suave: sino + chuva + música nunca estouram juntos
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -22;
    comp.ratio.value = 6;
    this.master.connect(comp);
    comp.connect(ctx.destination);
    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = this.musicOn ? 1 : 0;
    this.musicGain.connect(this.master);
    this.wind();
    this.rainLayer();
    this.snowLayer();
    this.applyWeather();
    this.scheduleBirds();
    this.scheduleHammer();
    this.scheduleForge();
    this.scheduleMusic();
    this.schedulePad();
  }

  private stop() {
    for (const t of this.timers) window.clearTimeout(t);
    this.timers = [];
    if (this.ctx) void this.ctx.close().catch(() => undefined);
    this.ctx = null;
    this.master = null;
    this.windGain = null;
    this.rainGain = null;
    this.snowGain = null;
    this.musicGain = null;
  }

  private later(fn: () => void, ms: number) {
    const id = window.setTimeout(() => {
      this.timers = this.timers.filter((t) => t !== id);
      if (this.enabled && this.ctx) fn();
    }, ms);
    this.timers.push(id);
  }

  private noiseBuffer(seconds = 3): AudioBuffer {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02; // ruído marrom suave
      data[i] = last * 3.2;
    }
    return buffer;
  }
  private whiteBuffer(seconds = 2): AudioBuffer {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  private wind() {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer(3);
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 420;
    const gain = ctx.createGain();
    gain.gain.value = 0.05;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.024;
    lfo.connect(lfoGain);
    lfoGain.connect(gain.gain);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master!);
    src.start();
    lfo.start();
    this.windGain = gain;
  }

  // Chuva: ruído branco em banda média, com gotas aleatórias por cima.
  private rainLayer() {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.whiteBuffer(2);
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 1100;
    filter.Q.value = 0.45;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master!);
    src.start();
    this.rainGain = gain;
  }

  // Neve/geada: quase silêncio — só um véu agudo e o vento abafado.
  private snowLayer() {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.whiteBuffer(2);
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = 5200;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master!);
    src.start();
    this.snowGain = gain;
  }

  private applyWeather() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const w = this.scene.weather;
    const raining = w === "chuva";
    const snowing = w === "neve" || w === "geada" || this.scene.season === 3 && w === "chuva";
    const windy = w === "vento" || w === "tempestade-areia";
    const foggy = w === "neblina";
    this.rainGain?.gain.setTargetAtTime(raining && !snowing ? 0.045 : 0, t, 1.2);
    this.snowGain?.gain.setTargetAtTime(snowing ? 0.006 : 0, t, 1.2);
    this.windGain?.gain.setTargetAtTime(
      windy ? 0.095 : foggy ? 0.028 : snowing ? 0.034 : 0.05, t, 1.2);
  }

  private chirp() {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    const base = 2400 + Math.random() * 1400;
    osc.frequency.setValueAtTime(base, t);
    osc.frequency.exponentialRampToValueAtTime(base * (1.25 + Math.random() * 0.4), t + 0.09);
    osc.frequency.exponentialRampToValueAtTime(base * 0.9, t + 0.18);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.032, t + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    osc.connect(gain);
    gain.connect(this.master!);
    osc.start(t);
    osc.stop(t + 0.26);
  }

  private scheduleBirds() {
    this.later(() => {
      const calm = this.scene.weather === "sol" || this.scene.weather === "vento";
      if (this.scene.daytime && calm && this.scene.season !== 3) {
        const n = 1 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) this.later(() => this.chirp(), i * 260);
      }
      this.scheduleBirds();
    }, 2600 + Math.random() * 5200);
  }

  private hammerTap() {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(190 + Math.random() * 60, t);
    osc.frequency.exponentialRampToValueAtTime(70, t + 0.07);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.055, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    osc.connect(gain);
    gain.connect(this.master!);
    osc.start(t);
    osc.stop(t + 0.1);
  }

  private scheduleHammer() {
    this.later(() => {
      if (this.scene.building && this.scene.daytime) {
        const n = 2 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) this.later(() => this.hammerTap(), i * 340);
      }
      this.scheduleHammer();
    }, 3400 + Math.random() * 4200);
  }

  // Forja: clangor metálico curto (parciais inarmônicas), espaçado —
  // só quando há ferreiro trabalhando/fila andando (cena forge).
  private forgeClang() {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const base = 1180 + Math.random() * 520;
    for (const [mult, vol] of [[1, 0.028], [2.76, 0.016], [5.4, 0.007]] as [number, number][]) {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = base * mult;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
      osc.connect(gain);
      gain.connect(this.master!);
      osc.start(t);
      osc.stop(t + 0.42);
    }
    // fole/fogo baixinho atrás do clangor
    const src = ctx.createBufferSource();
    src.buffer = this.whiteBuffer(0.4);
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 520;
    filter.Q.value = 0.7;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.012, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master!);
    src.start(t);
  }

  private scheduleForge() {
    this.later(() => {
      if (this.scene.forge && this.scene.daytime) {
        const n = 2 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) this.later(() => this.forgeClang(), i * 620);
      }
      this.scheduleForge();
    }, 5200 + Math.random() * 6000);
  }

  // Música calma dedilhada (alaúde sintetizado): notas esparsas da
  // escala da estação, andando por graus vizinhos; à noite e no
  // inverno, mais espaçada e baixa. Sem melodia grudenta, sem loop.
  private pluck(freq: number, vol: number) {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    for (const [mult, v, decay] of [[1, vol, 1.9], [2, vol * 0.32, 0.9], [3, vol * 0.1, 0.45]] as [number, number, number][]) {
      const osc = ctx.createOscillator();
      osc.type = mult === 1 ? "triangle" : "sine";
      osc.frequency.value = freq * mult;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(v, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      osc.connect(gain);
      gain.connect(this.musicGain!);
      osc.start(t);
      osc.stop(t + decay + 0.05);
    }
  }

  private scheduleMusic() {
    const winter = this.scene.season === 3;
    const gap = (winter ? 3400 : 2300) + Math.random() * (winter ? 3200 : 2400);
    this.later(() => {
      if (this.musicOn) {
        const scale = SEASON_SCALES[this.scene.season] ?? SEASON_SCALES[0]!;
        // passeio por graus vizinhos: sobe/desce devagar, às vezes salta
        const jump = Math.random() < 0.18
          ? (Math.random() < 0.5 ? -2 : 2)
          : Math.random() < 0.72 ? (Math.random() < 0.52 ? 1 : -1) : 0;
        this.musicStep = Math.max(0, Math.min(scale.length - 1, this.musicStep + jump));
        const night = !this.scene.daytime;
        const vol = (winter ? 0.035 : 0.045) * (night ? 0.65 : 1);
        this.pluck(scale[this.musicStep]!, vol);
        // eco de quinta, rarinho, como resposta ao longe
        if (Math.random() < 0.22) {
          const echo = scale[Math.min(scale.length - 1, this.musicStep + 2)]!;
          this.later(() => this.pluck(echo, vol * 0.5), 720);
        }
      }
      this.scheduleMusic();
    }, gap);
  }

  // Tapete harmônico da estação: acorde grave que respira a cada ~14s.
  private schedulePad() {
    this.later(() => {
      if (this.musicOn && this.ctx && this.musicGain) {
        const ctx = this.ctx;
        const t = ctx.currentTime;
        const chord = SEASON_PADS[this.scene.season] ?? SEASON_PADS[0]!;
        for (const freq of chord) {
          const osc = ctx.createOscillator();
          osc.type = "sine";
          osc.frequency.value = freq;
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0, t);
          gain.gain.linearRampToValueAtTime(0.011, t + 3.2);
          gain.gain.linearRampToValueAtTime(0.0001, t + 11);
          osc.connect(gain);
          gain.connect(this.musicGain);
          osc.start(t);
          osc.stop(t + 11.2);
        }
      }
      this.schedulePad();
    }, 13000 + Math.random() * 5000);
  }

  // Sino de carta nova: duas batidas curtas e claras, sem assustar.
  letterBell() {
    if (!this.enabled || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    const strike = (at: number, freq: number, vol: number) => {
      for (const [mult, v] of [[1, vol], [2.02, vol * 0.4], [2.94, vol * 0.16]] as [number, number][]) {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = freq * mult;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(v, at);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.85);
        osc.connect(gain);
        gain.connect(this.master!);
        osc.start(at);
        osc.stop(at + 0.9);
      }
    };
    const t = ctx.currentTime;
    strike(t, 1318.5, 0.05);
    strike(t + 0.24, 1568, 0.038);
  }

  // Sino grande da Casa Central (objetivo cumprido / virada de estação).
  bell() {
    if (!this.enabled || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    for (const [freq, vol] of [[659, 0.09], [988, 0.045], [1318, 0.02]] as [number, number][]) {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = freq;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(t);
      osc.stop(t + 1.7);
    }
  }
}
