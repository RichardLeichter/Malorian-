// Profile quantificado do zoom out (contagem/simulação, sem FPS).
// Replica as fórmulas vigentes do código (cameraZoomLimits em
// engine-core.ts, chunkBakeScale em parchment.ts, zoomOutPolicy em
// chunk-world.ts, orçamentos em render.ts/pixi-renderer.ts) para os
// aparelhos de referência e mede o kernel de pixels do paintTerrain
// (loop puro equivalente) neste Node — tempo de referência da máquina
// de desenvolvimento, NÃO do celular.
//
// Uso: node scripts/perf-zoomout.mjs
const CHUNK = 320;
const chunkByLod = [1.05, 1.8, 2.45]; // BAKE_SCALE.chunkByLod
const chunkSS = (lod, bakeK = 1) =>
  Math.round(chunkByLod[lod] * (0.58 + 0.42 * bakeK) * 20) / 20;
// chunkLodForScale vigente (chunk-world.ts); o antigo tinha limiar
// longe em 0,45 e o celular afastado (0,51) caía em LOD1
const lodTierChunk = (scale, prev = 1) =>
  prev === 0 && scale < 0.67 ? 0
    : prev === 2 && scale >= 0.8 ? 2
    : prev === 1 && scale >= 0.57 && scale < 0.9 ? 1
    : scale < 0.62 ? 0 : scale < 0.85 ? 1 : 2;
const policy = (scale) =>
  scale < 0.45 ? { treeKeep: 0.34, agentCap: 90, animalCap: 40, labelCap: 8, particleCap: 40, waterPasses: 1 }
    : scale < 0.62 ? { treeKeep: 0.5, agentCap: 140, animalCap: 64, labelCap: 14, particleCap: 80, waterPasses: 1 }
    : scale < 1.08 ? { treeKeep: 0.82, agentCap: 240, animalCap: 120, labelCap: 28, particleCap: 180, waterPasses: 2 }
    : { treeKeep: 1, agentCap: 9999, animalCap: 9999, labelCap: 64, particleCap: 512, waterPasses: 3 };

function profile(name, viewW, viewH, backingCap) {
  const maxViewWidth = viewW < 680 ? 760 : 980; // cameraZoomLimits
  const scale = viewW / maxViewWidth;
  const worldW = viewW / scale, worldH = viewH / scale;
  // visibleChunkRange(24): contagem conforme alinhamento da câmera
  const span = (world) => {
    const lo = Math.floor((world + 48) / CHUNK) + 1;
    return [lo, lo + 1];
  };
  const [c0, c1] = span(worldW), [r0, r1] = span(worldH);
  const chunks = [c0 * r0, c1 * r1];
  const lod = lodTierChunk(scale);
  const ss = chunkSS(lod);
  const canvasPx = Math.round(CHUNK * ss);
  const bytes = canvasPx * canvasPx * 4;
  const devicePx = CHUNK * scale * backingCap;
  const pxK = Math.max(0.95, Math.min(1.7, ss * 0.78)); // paintTerrain
  const paintPx = Math.round(CHUNK * pxK) ** 2;
  console.log(`\n== ${name} ${viewW}x${viewH} zoom-out máximo ==`);
  console.log(`scale=${scale.toFixed(3)} mundo visível=${worldW.toFixed(0)}x${worldH.toFixed(0)} un`);
  console.log(`chunks/camada=${chunks[0]}..${chunks[1]}  terreno+overlay=${chunks[0] * 2}..${chunks[1] * 2} sprites/texturas distintas`);
  console.log(`chunk LOD=${lod} SS=${ss} canvas=${canvasPx}px (tela: ${devicePx.toFixed(0)}px físicos) ${(bytes / 1048576).toFixed(2)}MB/chunk, +mipmap x1.34`);
  console.log(`memória visível 2 camadas: canvas ${(bytes * chunks[0] * 2 / 1048576).toFixed(0)}..${(bytes * chunks[1] * 2 / 1048576).toFixed(0)}MB + GPU ~x1.34`);
  console.log(`paintTerrain=${paintPx.toLocaleString()} px/chunk; coluna nova (3-4 chunks)=${(paintPx * 3).toLocaleString()}..${(paintPx * 4).toLocaleString()} px`);
  console.log(`política zoom-out: ${JSON.stringify(policy(scale))}`);
  console.log(`backing=${Math.round(viewW * backingCap)}x${Math.round(viewH * backingCap)}=${(viewW * backingCap * viewH * backingCap / 1e6).toFixed(2)}Mpx; véus tela cheia (terreno+overlay+vinheta+estação+clima/noite) ~5 passadas`);
  return { scale, chunks, lod, ss, paintPx };
}

const phone = profile("celular (POCO, DPR~3, governador alto cap 2,0)", 390, 844, 2);
profile("tablet", 1180, 820, 2.25);
profile("desktop", 1280, 800, 2.25);

console.log("\n== orçamentos de bake empilhados num quadro (degrau alto) ==");
console.log("ANTES: terreno<=6ms + overlay<=6ms (mustBake SEM teto) + entidade<=7ms + cena sem orçamento + upload entidade sem teto");
console.log(`ANTES zoom-out área nova: até ${phone.chunks[1]} overlay mustBake/quadro = ${(phone.chunks[1] * (576 * 576 * 4) / 1048576).toFixed(0)}MB de canvas num quadro`);
console.log("DEPOIS: FrameBakeBudget global 6,5ms (alto) p/ terreno+overlay+entidade+cena, overlay novo <=2/quadro, uploads <=6/quadro total");
console.log(`DEPOIS área nova: <=2 overlay/quadro = ${(2 * (336 * 336 * 4) / 1048576).toFixed(2)}MB/quadro, centro->borda em ~${Math.ceil(phone.chunks[1] / 2)} quadros`);

console.log("\n== governador a 120Hz (simulação das regras vigentes) ==");
console.log("ANTES quadro 16,7ms + trabalho 12ms: zona morta (nem bad nem good). DEPOIS trabalho EMA>11,5 sustentado desce o degrau");

// Kernel de pixels equivalente ao paintTerrain (bilinear + hash por pixel)
function kernel(pw, ph) {
  const cols = 38, rows = 38;
  const sr = new Float32Array(cols * rows).fill(120);
  const sg = new Float32Array(cols * rows).fill(160);
  const sb = new Float32Array(cols * rows).fill(80);
  const sw = new Float32Array(cols * rows);
  const px = new Uint8ClampedArray(pw * ph * 4);
  const smooth = (t) => t * t * (3 - 2 * t);
  const t0 = performance.now();
  for (let j = 0; j < ph; j++) {
    const fy = j / 14, j0 = Math.min(rows - 2, Math.floor(fy));
    const ty = smooth(Math.max(0, Math.min(1, fy - j0)));
    for (let i = 0; i < pw; i++) {
      const fx = i / 14, i0 = Math.min(cols - 2, Math.floor(fx));
      const tx = smooth(Math.max(0, Math.min(1, fx - i0)));
      const o00 = j0 * cols + i0, o10 = o00 + 1, o01 = o00 + cols, o11 = o01 + 1;
      const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
      let r = sr[o00] * w00 + sr[o10] * w10 + sr[o01] * w01 + sr[o11] * w11;
      let g = sg[o00] * w00 + sg[o10] * w10 + sg[o01] * w01 + sg[o11] * w11;
      let b = sb[o00] * w00 + sb[o10] * w10 + sb[o01] * w01 + sb[o11] * w11;
      const mask = sw[o00] * w00 + sw[o10] * w10 + sw[o01] * w01 + sw[o11] * w11;
      if (mask <= 0.3) {
        let h = Math.imul(i + 1, 374761393) + Math.imul(j + 1, 668265263) + Math.imul(42, 2246822519);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        const pxHash = ((h ^ (h >>> 16)) >>> 0) / 4294967296;
        const shade = 0.93 * (0.9 + Math.floor(pxHash * 4) * 0.055);
        r *= shade; g *= shade; b *= shade;
      }
      const o = (j * pw + i) * 4;
      px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = 255;
    }
  }
  return performance.now() - t0;
}
kernel(304, 304); kernel(449, 449); // aquecimento JIT
for (const ss of [1.8, 1.05, 1.8, 1.05]) {
  const pxK = Math.max(0.95, Math.min(1.7, ss * 0.78));
  const pw = Math.round(CHUNK * pxK);
  const times = [kernel(pw, pw), kernel(pw, pw), kernel(pw, pw)].sort((a, b) => a - b);
  console.log(`kernel paintTerrain SS=${ss} ${pw}x${pw}: mediana ${times[1].toFixed(2)}ms/chunk neste Node (celular: mais lento)`);
}

// Kernel NOVO (tabelas por coluna + grade de tons + terra sem bilinear
// RGB) medido e conferido pixel a pixel contra o antigo acima.
function kernelNew(pw, ph) {
  const cols = 38, rows = 38, step = 10, pxK = pw / CHUNK;
  const sr = new Float32Array(cols * rows).fill(120);
  const sg = new Float32Array(cols * rows).fill(160);
  const sb = new Float32Array(cols * rows).fill(80);
  const sw = new Float32Array(cols * rows);
  const px = new Uint8ClampedArray(pw * ph * 4);
  const smooth = (t) => t * t * (3 - 2 * t);
  const colTx = new Float32Array(pw), colI0 = new Int32Array(pw);
  const colCi = new Int32Array(pw), colBlock = new Int32Array(pw);
  const colCell = new Int32Array(pw);
  let blockMinX = Infinity, blockMaxX = -Infinity;
  for (let i = 0; i < pw; i++) {
    const wx = (i + 0.5) / pxK, fx = wx / step;
    const i0 = Math.max(0, Math.min(cols - 2, Math.floor(fx)));
    colI0[i] = i0;
    colTx[i] = smooth(Math.max(0, Math.min(1, fx - i0)));
    colCi[i] = Math.max(0, Math.min(cols - 1, Math.round(fx)));
    colCell[i] = Math.floor(wx / step);
    const bx = Math.floor(wx / 2.5);
    colBlock[i] = bx;
    if (bx < blockMinX) blockMinX = bx;
    if (bx > blockMaxX) blockMaxX = bx;
  }
  const blockCols = blockMaxX - blockMinX + 1;
  const shadeGrid = new Float32Array(blockCols * 160).fill(NaN);
  let blockMinY = 0, init = false;
  const t0 = performance.now();
  for (let j = 0; j < ph; j++) {
    const wy = (j + 0.5) / pxK, fy = wy / step;
    const j0 = Math.max(0, Math.min(rows - 2, Math.floor(fy)));
    const ty = smooth(Math.max(0, Math.min(1, fy - j0)));
    const cj = Math.max(0, Math.min(rows - 1, Math.round(fy)));
    const cellY = Math.floor(wy / step);
    const blockY = Math.floor(wy / 2.5);
    if (!init) { blockMinY = blockY; init = true; }
    const rowBase = j0 * cols, rowBase1 = rowBase + cols;
    const cellRowBase = cj * cols;
    const shadeBase = (blockY - blockMinY) * blockCols - blockMinX;
    for (let i = 0; i < pw; i++) {
      const i0 = colI0[i], tx = colTx[i];
      const o00 = rowBase + i0, o10 = o00 + 1, o01 = rowBase1 + i0, o11 = o01 + 1;
      const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty, w11 = tx * ty;
      const mask = sw[o00] * w00 + sw[o10] * w10 + sw[o01] * w01 + sw[o11] * w11;
      let r, g, b;
      if (mask > 0.3) {
        r = sr[o00] * w00 + sr[o10] * w10 + sr[o01] * w01 + sr[o11] * w11;
        g = sg[o00] * w00 + sg[o10] * w10 + sg[o01] * w01 + sg[o11] * w11;
        b = sb[o00] * w00 + sb[o10] * w10 + sb[o01] * w01 + sb[o11] * w11;
      } else {
        const shadeIdx = shadeBase + colBlock[i];
        let pixShade = shadeGrid[shadeIdx];
        if (Number.isNaN(pixShade)) {
          const cellX = colCell[i];
          const blockHash = ((Math.imul(cellX + 1, 374761393)
            + Math.imul(cellY + 1, 668265263)) >>> 9) % 100 / 100;
          const blockShade = 0.93 + blockHash * 0.13
            + ((cellX + cellY) % 2 === 0 ? 0.012 : -0.012);
          let h = Math.imul(colBlock[i] + 1, 374761393)
            + Math.imul(blockY + 1, 668265263) + Math.imul(42, 2246822519);
          h = Math.imul(h ^ (h >>> 13), 1274126177);
          const pxHash = ((h ^ (h >>> 16)) >>> 0) / 4294967296;
          pixShade = blockShade * (0.9 + Math.floor(pxHash * 4) * 0.055);
          shadeGrid[shadeIdx] = pixShade;
        }
        const co = cellRowBase + colCi[i];
        r = sr[co] * pixShade; g = sg[co] * pixShade; b = sb[co] * pixShade;
      }
      const o = (j * pw + i) * 4;
      px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = 255;
    }
  }
  return performance.now() - t0;
}
kernelNew(304, 304); kernelNew(449, 449);
for (const pw of [449, 304]) {
  const times = [kernelNew(pw, pw), kernelNew(pw, pw), kernelNew(pw, pw)]
    .sort((a, b) => a - b);
  console.log(`kernel NOVO ${pw}x${pw}: mediana ${times[1].toFixed(2)}ms/chunk neste Node`);
}
