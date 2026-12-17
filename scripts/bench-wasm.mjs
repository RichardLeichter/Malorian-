// Bench do núcleo Rust→WASM vs implementação JS equivalente inline.
//
// Cenários (comparáveis aos baselines medidos no TS atual):
//   - worldgen: 10k chunks em lote (grade 100x100)
//   - A*: grade densa 200x200 com paredes e vãos, canto a canto
//   - scene collect: 20k entidades, viewport+anel, caps/keep por kind,
//     ordenado por y
//   - partículas: 512 x 1000 ticks e 512 x 10000 ticks (SoA, sem mortes)
// Entradas do WASM ficam residentes na memória linear (custo do kernel +
// chamada ABI; o bridge copia SoA de/para typed arrays do JS, custo extra
// pequeno e proporcional ao tamanho — ver wasm-core.ts). O JS escreve nos
// mesmos layouts (linhas f64, índices i32) para a comparação ser do kernel,
// não de alocação de objetos. Mediana de N repetições após warmup.
//
// Uso: npm run bench:wasm   (requer src/game/wasm-bytes.ts: npm run build:wasm)

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(join(root, "src", "game", "wasm-bytes.ts"), "utf8");
const base64 = [...source.matchAll(/"([A-Za-z0-9+/=]{20,})"/g)].map((m) => m[1]).join("");
const bytes = Buffer.from(base64, "base64");
const { instance } = await WebAssembly.instantiate(bytes, {});
const ex = instance.exports;
const mem = () => ex.memory.buffer;

function alloc(bytesNeeded, align = 8) {
  const ptr = ex.maloria_alloc(bytesNeeded, align);
  if (!ptr) throw new Error("maloria_alloc falhou");
  return ptr;
}

function bench(name, reps, fn, setup) {
  if (setup) setup();
  let checksum = fn(); // warmup + checksum
  const times = [];
  for (let r = 0; r < reps; r++) {
    if (setup) setup(); // reset de estado fora do tempo medido
    const start = performance.now();
    checksum = fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  return { name, median, min: times[0], checksum };
}

const rows = [];
function compare(label, reps, wasmFn, jsFn, wasmSetup, jsSetup) {
  const wasm = bench("wasm", reps, wasmFn, wasmSetup);
  const js = bench("js", reps, jsFn, jsSetup);
  rows.push({ label, wasm, js, speedup: js.median / wasm.median });
}

// ---------------------------------------------------------------- worldgen
// Port JS do mesmo algoritmo (hash/noise/fbm/clima/bioma/rio/recursos/
// assentamento), escrevendo linhas f64 de 14 como o kernel.
function mix32(h) {
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15; h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16; return h >>> 0;
}
function mixInt(h, v) {
  const hi = Math.floor(v / 4294967296);
  const lo = v - hi * 4294967296;
  h ^= lo | 0; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13;
  h ^= hi | 0; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return h;
}
function hash01(hash, x, y, salt) {
  let h = (hash ^ Math.imul(salt + 1, 0x9e3779b1)) | 0;
  h = mixInt(h, x); h = mixInt(h, y);
  return mix32(h) / 4294967296;
}
const smooth = (t) => t * t * (3 - 2 * t);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
function valueNoise(hash, x, y, salt) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const u = smooth(x - ix), v = smooth(y - iy);
  const a = hash01(hash, ix, iy, salt), b = hash01(hash, ix + 1, iy, salt);
  const c = hash01(hash, ix, iy + 1, salt), d = hash01(hash, ix + 1, iy + 1, salt);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(hash, x, y, salt, baseFreq, octaves) {
  let sum = 0, amp = 1, total = 0, freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise(hash, x * freq, y * freq, salt + o * 101);
    total += amp; amp *= 0.5; freq *= 2;
  }
  return sum / total;
}
const shape = (v, contrast) => clamp01(0.5 + (v - 0.5) * contrast);
const RESOURCE_BASE = [
  [25, 15, 5, 70], [85, 10, 5, 45], [40, 5, 3, 55], [2, 35, 40, 5],
  [20, 40, 25, 15], [10, 90, 75, 5], [20, 15, 5, 65], [0, 0, 0, 35],
];
function jsWorldgenBatch(hash, coords, out) {
  const count = coords.length / 2;
  for (let i = 0; i < count; i++) {
    const cx = coords[i * 2], cy = coords[i * 2 + 1];
    const centerX = (cx + 0.5) * 320, centerY = (cy + 0.5) * 320;
    const elev = shape(fbm(hash, centerX, centerY, 11, 1 / 1900, 4), 1.45);
    const moisture = shape(fbm(hash, centerX, centerY, 23, 1 / 1500, 3), 1.5);
    const temp = shape(fbm(hash, centerX, centerY, 37, 1 / 2200, 3), 1.5);
    let biome;
    if (elev < 0.39) biome = 7;
    else if (elev < 0.42) biome = 6;
    else if (elev >= 0.74) biome = 5;
    else if (temp < 0.32) biome = 4;
    else if (moisture >= 0.66 && elev < 0.54) biome = 2;
    else if (temp >= 0.64 && moisture < 0.4) biome = 3;
    else if (moisture >= 0.57) biome = 1;
    else biome = 0;
    let river = 0;
    if (biome !== 7 && biome !== 5) {
      outer: for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const v = fbm(hash, centerX + dx * 64, centerY + dy * 64, 53, 1 / 3600, 3);
          if (1 - Math.abs(2 * v - 1) > 0.993) { river = 1; break outer; }
        }
      }
    }
    const o = i * 14;
    out[o] = biome; out[o + 1] = elev; out[o + 2] = moisture; out[o + 3] = temp;
    out[o + 4] = river;
    const base = RESOURCE_BASE[biome];
    for (let r = 0; r < 4; r++) {
      out[o + 5 + r] = Math.min(100, Math.round(base[r] * (0.7 + 0.6 * hash01(hash, cx, cy, 97 + r))));
    }
    if (river) {
      out[o + 8] = Math.min(100, out[o + 8] + 15);
      out[o + 5] = Math.min(100, out[o + 5] + 10);
    }
    out[o + 9] = -1; out[o + 10] = 0; out[o + 11] = -1; out[o + 12] = -1; out[o + 13] = -1;
    if (biome !== 7 && biome !== 5 && Math.hypot(cx, cy) >= 8
      && hash01(hash, cx, cy, 71) < 0.02) {
      const rich = biome === 0 || biome === 1 || biome === 6;
      const typeRoll = hash01(hash, cx, cy, 73);
      const type = rich && typeRoll < 0.15 ? 0 : rich && typeRoll < 0.5 ? 1 : 2;
      const popRoll = hash01(hash, cx, cy, 89);
      out[o + 9] = type;
      out[o + 10] = Math.round(type === 0 ? 800 + popRoll * 2200
        : type === 1 ? 120 + popRoll * 480 : 12 + popRoll * 48);
      out[o + 11] = Math.floor(hash01(hash, cx, cy, 83) * 30);
      out[o + 12] = Math.floor(hash01(hash, cx, cy, 84) * 15);
      out[o + 13] = Math.floor(hash01(hash, cx, cy, 85) * 16);
    }
  }
}

{
  const coords = [];
  for (let cy = -50; cy < 50; cy++) for (let cx = -50; cx < 50; cx++) coords.push(cx, cy);
  const seedHash = 0x1234abcd;
  const coordsPtr = alloc(10000 * 16, 4);
  const outPtr = alloc(10000 * 14 * 8, 8);
  const packed = new Int32Array(mem(), coordsPtr, 40000);
  for (let i = 0; i < 10000; i++) {
    const cx = coords[i * 2], cy = coords[i * 2 + 1];
    packed[i * 4] = cx; packed[i * 4 + 1] = cx < 0 ? -1 : 0;
    packed[i * 4 + 2] = cy; packed[i * 4 + 3] = cy < 0 ? -1 : 0;
  }
  const jsOut = new Float64Array(10000 * 14);
  compare("worldgen 10k chunks", 15,
    () => {
      ex.maloria_worldgen_batch(seedHash, coordsPtr, 10000, outPtr, 8, 0.02);
      const out = new Float64Array(mem(), outPtr, 140000);
      return out[1] + out[70001] + out[139999];
    },
    () => {
      jsWorldgenBatch(seedHash, coords, jsOut);
      return jsOut[1] + jsOut[70001] + jsOut[139999];
    });
}

// --------------------------------------------------------------------- A*
function jsAstar(costs, w, h, sx, sy, gx, gy, cellSize, maxNodes) {
  const total = w * h;
  let minCost = Infinity;
  for (let i = 0; i < total; i++) if (costs[i] > 0 && costs[i] < minCost) minCost = costs[i];
  const heuristic = (x, y) => {
    const dx = Math.abs(x - gx), dy = Math.abs(y - gy);
    return (Math.max(dx, dy) + 0.4142 * Math.min(dx, dy)) * cellSize * minCost;
  };
  const g = new Float64Array(total).fill(Infinity);
  const came = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const heapF = [heuristic(sx, sy)];
  const heapI = [sy * w + sx];
  g[sy * w + sx] = 0;
  const push = (f, idx) => {
    let i = heapF.length;
    heapF.push(f); heapI.push(idx);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= heapF[i]) break;
      [heapF[p], heapF[i]] = [heapF[i], heapF[p]];
      [heapI[p], heapI[i]] = [heapI[i], heapI[p]];
      i = p;
    }
  };
  let expanded = 0, found = false;
  let best = sy * w + sx, bestH = heuristic(sx, sy);
  while (heapF.length > 0 && expanded < maxNodes) {
    const cur = heapI[0];
    const lastF = heapF.pop(), lastI = heapI.pop();
    if (heapF.length > 0) {
      heapF[0] = lastF; heapI[0] = lastI;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let s = i;
        if (l < heapF.length && heapF[l] < heapF[s]) s = l;
        if (r < heapF.length && heapF[r] < heapF[s]) s = r;
        if (s === i) break;
        [heapF[s], heapF[i]] = [heapF[i], heapF[s]];
        [heapI[s], heapI[i]] = [heapI[i], heapI[s]];
        i = s;
      }
    }
    if (closed[cur]) continue;
    closed[cur] = 1;
    expanded++;
    const cx = cur % w, cy = Math.floor(cur / w);
    const hCur = heuristic(cx, cy);
    if (hCur < bestH) { bestH = hCur; best = cur; }
    if (cur === gy * w + gx) { found = true; break; }
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const n = ny * w + nx;
        if (closed[n] || !(costs[n] > 0)) continue;
        if (dx !== 0 && dy !== 0
          && (!(costs[cy * w + nx] > 0) || !(costs[ny * w + cx] > 0))) continue;
        const step = cellSize * (dx !== 0 && dy !== 0 ? 1.4142 : 1) * costs[n];
        const tentative = g[cur] + step;
        if (tentative < g[n]) {
          g[n] = tentative; came[n] = cur;
          push(tentative + heuristic(nx, ny), n);
        }
      }
    }
  }
  const reached = found || Number.isFinite(g[gy * w + gx]);
  const target = reached ? gy * w + gx : best;
  let length = 0;
  for (let cur = target; cur !== sy * w + sx && cur >= 0; cur = came[cur]) length++;
  return length;
}

{
  const w = 200, h = 200;
  const costs = new Float32Array(w * h).fill(1);
  // Paredes verticais com vãos alternados + estrada barata horizontal.
  for (const wx of [40, 80, 120, 160]) {
    const gap = (wx * 37) % h;
    for (let y = 0; y < h; y++) if (Math.abs(y - gap) > 2) costs[y * w + wx] = 0;
  }
  for (let x = 0; x < w; x++) if (costs[100 * w + x] > 0) costs[100 * w + x] = 0.32;
  const costsPtr = alloc(w * h * 4, 4);
  new Float32Array(mem(), costsPtr, w * h).set(costs);
  const outPtr = alloc(w * h * 4, 4);
  const metaPtr = alloc(12, 4);
  compare("A* grade 200x200", 30,
    () => ex.maloria_astar(costsPtr, w, h, 2, 100, 197, 100, 18, 40000, outPtr, w * h, metaPtr),
    () => jsAstar(costs, w, h, 2, 100, 197, 100, 18, 40000));
}

// ------------------------------------------------------------------- scene
function keepRoll(seed, index, kind) {
  let h = (seed ^ 0x9e3779b1) >>> 0;
  h ^= Math.imul(index, 0x85ebca6b);
  h = Math.imul(h, 0xc2b2ae35);
  h ^= Math.imul(kind, 0x27d4eb2f);
  return mix32(h) / 4294967296;
}
function jsSceneCollect(xs, ys, kinds, flags, view, pad, caps, keep, seed) {
  const capped = new Uint32Array(caps.length);
  const selected = [];
  for (let i = 0; i < xs.length; i++) {
    if (flags[i] & 2) continue;
    if (flags[i] & 1) { selected.push(i); continue; }
    const x = xs[i], y = ys[i];
    if (!(x >= view.x0 - pad && x <= view.x1 + pad && y >= view.y0 - pad && y <= view.y1 + pad)) continue;
    const kind = kinds[i];
    if (kind >= caps.length) continue;
    if (keep[kind] < 1 && (keep[kind] <= 0 || keepRoll(seed, i, kind) >= keep[kind])) continue;
    if (capped[kind] >= caps[kind]) continue;
    capped[kind]++;
    selected.push(i);
  }
  selected.sort((a, b) => (ys[a] - ys[b]) || (a - b));
  return selected;
}

{
  const n = 20000;
  const xs = new Float32Array(n), ys = new Float32Array(n);
  const kinds = new Uint8Array(n), flags = new Uint8Array(n);
  let s = 42;
  const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < n; i++) {
    xs[i] = rand() * 4000 - 500;
    ys[i] = rand() * 3000 - 500;
    kinds[i] = i % 6;
  }
  const view = { x0: 0, y0: 0, x1: 1600, y1: 1000 };
  const caps = new Uint32Array([4000, 3000, 2000, 1000, 500, 500]);
  const keep = new Float32Array([1, 0.8, 0.6, 1, 0.5, 0.4]);
  const xPtr = alloc(n * 4, 4), yPtr = alloc(n * 4, 4);
  const kindPtr = alloc(n, 1), flagsPtr = alloc(n, 1);
  const capsPtr = alloc(24, 4), keepPtr = alloc(24, 4);
  new Float32Array(mem(), xPtr, n).set(xs);
  new Float32Array(mem(), yPtr, n).set(ys);
  new Uint8Array(mem(), kindPtr, n).set(kinds);
  new Uint8Array(mem(), flagsPtr, n).set(flags);
  new Uint32Array(mem(), capsPtr, 6).set(caps);
  new Float32Array(mem(), keepPtr, 6).set(keep);
  compare("scene collect 20k entidades", 100,
    () => ex.maloria_scene_collect(
      xPtr, yPtr, kindPtr, flagsPtr, n,
      view.x0, view.y0, view.x1, view.y1, 160, capsPtr, keepPtr, 6, 1234),
    () => jsSceneCollect(xs, ys, kinds, flags, view, 160, caps, keep, 1234).length);
}

// --------------------------------------------------------------- partículas
function jsParticlesUpdate(p, count, dt, time) {
  for (let i = count - 1; i >= 0; i--) {
    p.life[i] -= dt;
    const kind = p.kind[i];
    if (kind === 5) p.vy[i] += 260 * dt;
    else if (kind === 7) p.vy[i] += 130 * dt;
    const sway = kind === 0 ? 0 : Math.sin(time * 2.2 + p.y[i] * 0.05) * 16 * dt;
    p.x[i] += p.vx[i] * dt + sway;
    p.y[i] += p.vy[i] * dt;
    if (p.life[i] <= 0) {
      const last = --count;
      if (i !== last) {
        p.x[i] = p.x[last]; p.y[i] = p.y[last];
        p.vx[i] = p.vx[last]; p.vy[i] = p.vy[last];
        p.life[i] = p.life[last]; p.maxLife[i] = p.maxLife[last];
        p.size[i] = p.size[last]; p.kind[i] = p.kind[last];
        p.color[i] = p.color[last];
      }
    }
  }
  return count;
}

function particleScenario(ticks, reps) {
  const n = 512;
  const initial = {
    x: new Float32Array(n), y: new Float32Array(n),
    vx: new Float32Array(n), vy: new Float32Array(n),
    life: new Float32Array(n).fill(1e9), maxLife: new Float32Array(n).fill(1e9),
    size: new Float32Array(n).fill(2), kind: new Uint8Array(n),
    color: new Uint32Array(n),
  };
  for (let i = 0; i < n; i++) {
    initial.x[i] = i * 3; initial.y[i] = (i % 64) * 5;
    initial.vx[i] = (i % 7) - 3; initial.vy[i] = (i % 5) - 2;
    initial.kind[i] = i % 8; initial.color[i] = i;
  }
  const ptrs = {};
  for (const field of ["x", "y", "vx", "vy", "life", "maxLife", "size", "color"]) {
    ptrs[field] = alloc(n * 4, 4);
  }
  ptrs.kind = alloc(n, 1);
  const jsPool = {};
  const resetWasm = () => {
    for (const field of ["x", "y", "vx", "vy", "life", "maxLife", "size"]) {
      new Float32Array(mem(), ptrs[field], n).set(initial[field]);
    }
    new Uint32Array(mem(), ptrs.color, n).set(initial.color);
    new Uint8Array(mem(), ptrs.kind, n).set(initial.kind);
  };
  const resetJs = () => {
    for (const field of Object.keys(initial)) jsPool[field] = initial[field].slice();
  };
  compare(`partículas 512 x ${ticks} ticks`, reps,
    () => {
      let count = n;
      for (let t = 0; t < ticks; t++) {
        count = ex.maloria_particles_update(
          ptrs.x, ptrs.y, ptrs.vx, ptrs.vy, ptrs.life, ptrs.maxLife,
          ptrs.size, ptrs.kind, ptrs.color, count, n, 1 / 60, t / 60,
          0, 0, 0, 0, 0);
      }
      return count + new Float32Array(mem(), ptrs.x, 1)[0];
    },
    () => {
      let count = n;
      for (let t = 0; t < ticks; t++) count = jsParticlesUpdate(jsPool, count, 1 / 60, t / 60);
      return count + jsPool.x[0];
    }, resetWasm, resetJs);
}
particleScenario(1000, 15);
particleScenario(10000, 5);

// ------------------------------------------------------------------- saída
console.log(`\nMaloria WASM bench — wasm ${bytes.length} bytes, ABI v${ex.maloria_version()}`);
console.log("| cenário | WASM mediano | JS mediano | speedup | checksum wasm/js |");
console.log("|---|---:|---:|---:|---|");
for (const row of rows) {
  const fmt = (v) => `${v.toFixed(3)} ms`;
  const check = (v) => (typeof v === "number" ? v.toFixed(4) : String(v));
  console.log(
    `| ${row.label} | ${fmt(row.wasm.median)} | ${fmt(row.js.median)} | ` +
    `${row.speedup.toFixed(2)}x | ${check(row.wasm.checksum)} / ${check(row.js.checksum)} |`,
  );
}
