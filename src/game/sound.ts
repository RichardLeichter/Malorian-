// Som ambiente do reino, sintetizado no navegador (sem arquivos):
// vento nas árvores, pássaros de dia, marteladas quando há obra e o sino
// da Casa Central em objetivo cumprido / virada de estação. Ligar/desligar
// fica guardado no aparelho; começa só depois de um toque do jogador.
export class AmbientSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private timers: number[] = [];
  enabled = false;
  private building = false;
  private daytime = true;

  constructor() {
    try {
      this.enabled = localStorage.getItem("reino-som") === "1";
    } catch { this.enabled = false; }
  }

  setScene(building: boolean, daytime: boolean) {
    this.building = building;
    this.daytime = daytime;
  }

  toggle(): boolean {
    this.enabled = !this.enabled;
    try { localStorage.setItem("reino-som", this.enabled ? "1" : "0"); } catch { /* sem storage */ }
    if (this.enabled) this.start();
    else this.stop();
    return this.enabled;
  }

  // chamado num gesto do jogador (entrar no jogo) se já estava ligado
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
    this.master.gain.value = 0.5;
    this.master.connect(ctx.destination);
    this.wind();
    this.scheduleBirds();
    this.scheduleHammer();
  }

  private stop() {
    for (const t of this.timers) window.clearTimeout(t);
    this.timers = [];
    if (this.ctx) void this.ctx.close().catch(() => undefined);
    this.ctx = null;
    this.master = null;
  }

  private later(fn: () => void, ms: number) {
    const id = window.setTimeout(() => {
      this.timers = this.timers.filter((t) => t !== id);
      if (this.enabled && this.ctx) fn();
    }, ms);
    this.timers.push(id);
  }

  private wind() {
    const ctx = this.ctx!;
    const len = ctx.sampleRate * 3;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02; // ruído marrom suave
      data[i] = last * 3.2;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 420;
    const gain = ctx.createGain();
    gain.gain.value = 0.055;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.028;
    lfo.connect(lfoGain);
    lfoGain.connect(gain.gain);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master!);
    src.start();
    lfo.start();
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
    gain.gain.linearRampToValueAtTime(0.035, t + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    osc.connect(gain);
    gain.connect(this.master!);
    osc.start(t);
    osc.stop(t + 0.26);
  }

  private scheduleBirds() {
    this.later(() => {
      if (this.daytime) {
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
    gain.gain.setValueAtTime(0.06, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    osc.connect(gain);
    gain.connect(this.master!);
    osc.start(t);
    osc.stop(t + 0.1);
  }

  private scheduleHammer() {
    this.later(() => {
      if (this.building && this.daytime) {
        const n = 2 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) this.later(() => this.hammerTap(), i * 340);
      }
      this.scheduleHammer();
    }, 3400 + Math.random() * 4200);
  }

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
