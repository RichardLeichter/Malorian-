// Smoke test de boot em happy-dom (sem navegador real no ambiente):
// monta o bundle de produção, confere a tela inicial e a API de saves.
import { Window } from "happy-dom";
import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import { readdirSync } from "node:fs";

const window = new Window({ url: "http://localhost:4173/" });
const { document } = window;

// globals que o bundle espera
for (const key of [
  "window", "document", "navigator", "location", "history",
  "HTMLElement", "HTMLCanvasElement", "Element", "Node", "Event",
  "CustomEvent", "MutationObserver", "getComputedStyle",
  "requestAnimationFrame", "cancelAnimationFrame", "localStorage",
  "sessionStorage", "matchMedia", "ResizeObserver", "Image",
  "Blob", "FileReader", "DOMParser", "XMLSerializer",
]) {
  if (window[key] !== undefined) {
    try { globalThis[key] = window[key]; } catch { /* getter only */ }
  }
}
globalThis.window = window;
globalThis.document = document;
globalThis.self = window;
globalThis.indexedDB = indexedDB;
globalThis.IDBKeyRange = IDBKeyRange;
window.indexedDB = indexedDB;
if (!window.matchMedia) {
  window.matchMedia = () => ({
    matches: false, addEventListener() {}, removeEventListener() {},
  });
  globalThis.matchMedia = window.matchMedia;
}
if (!window.ResizeObserver) {
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.ResizeObserver = window.ResizeObserver;
}
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
window.requestAnimationFrame = globalThis.requestAnimationFrame;

// canvas 2d stub: qualquer método vira no-op, measureText devolve largura
const ctxStub = new Proxy({}, {
  get(_t, prop) {
    if (prop === "measureText") return (text) => ({ width: String(text).length * 7 });
    if (prop === "createRadialGradient" || prop === "createLinearGradient") {
      return () => ({ addColorStop() {} });
    }
    if (prop === "getImageData") return () => ({ data: new Uint8ClampedArray(4) });
    if (prop === "canvas") return null;
    return () => {};
  },
  set() { return true; },
});
window.HTMLCanvasElement.prototype.getContext = function (kind) {
  return kind === "2d" ? ctxStub : null;
};
window.HTMLCanvasElement.prototype.toDataURL = () => "data:image/jpeg;base64,AAAA";
globalThis.ImageData = class {
  constructor(data, w, h) { this.data = data; this.width = w; this.height = h; }
};
window.ImageData = globalThis.ImageData;

document.body.innerHTML = '<div id="root"></div>';

const assets = readdirSync(new URL("../dist/assets", import.meta.url));
const main = assets.find((f) => /^index-.*\.js$/.test(f));
if (!main) throw new Error("bundle principal não encontrado em dist/assets");
const errors = [];
process.on("unhandledRejection", (err) => errors.push(String(err)));

// Importa pelo caminho do arquivo para os imports dinâmicos do bundle
// (PixiJS, worker) resolverem relativos a dist/assets, como no navegador.
await import(new URL(`../dist/assets/${main}`, import.meta.url).href);
await new Promise((r) => setTimeout(r, 3000));

const text = document.body.innerText ?? document.body.textContent ?? "";
console.log("=== TELA INICIAL (texto) ===");
console.log(text.slice(0, 1500));
console.log("=== ERROS ===");
console.log(errors.join("\n") || "(nenhum)");
if (!/Maloria/i.test(text)) {
  console.error("FALHA: tela inicial não montou");
  process.exit(1);
}
if (!/Como Maloria funciona/i.test(text)) {
  console.error("FALHA: card de como Maloria funciona não apareceu na tela inicial");
  process.exit(1);
}
if (/\bManual\b/.test(text)) {
  console.error("FALHA: o Manual deveria ter sido retirado da tela inicial");
  process.exit(1);
}
if (/Valdora|Rei Tomas/.test(text)) {
  console.error("FALHA: Valdora/Rei Tomas não são padrão e não devem aparecer na tela inicial");
  process.exit(1);
}

// fluxo: começar a governar -> criar mundo -> entrar no jogo
const clickByText = async (re) => {
  const btn = [...document.querySelectorAll("button")]
    .find((b) => re.test(b.textContent ?? ""));
  if (!btn) {
    console.log("botões:", [...document.querySelectorAll("button")]
      .map((b) => (b.textContent ?? "").trim()).join(" | "));
    throw new Error(`botão não encontrado: ${re}`);
  }
  btn.click();
  await new Promise((r) => setTimeout(r, 1200));
};
await clickByText(/Começar a governar/);
console.log("=== CRIAR MUNDO ===");
console.log((document.body.innerText ?? "").slice(0, 900));
await clickByText(/Fundar|Criar|Começar|Governar|Nascer/);
await new Promise((r) => setTimeout(r, 4000));
console.log("=== JOGO ===");
console.log((document.body.innerText ?? "").slice(0, 900));
const gameText = document.body.innerText ?? document.body.textContent ?? "";
if (!/Velocidade do tempo|Ritmo do reino/.test(document.body.innerHTML) && !/1x|Pausa/.test(gameText)) {
  console.error("FALHA: controle de velocidade não apareceu no HUD");
  process.exit(1);
}
if (/Valdora|Rei Tomas/.test(gameText)) {
  console.error("FALHA: mundo novo nasceu com nome padrão antigo (Valdora/Rei Tomas)");
  process.exit(1);
}
// tempo igual em todo tamanho: pausa + velocidade atual abrem o
// popover "Ritmo do reino" com todas as opções (sem fileira solta)
const speedBtn = document.querySelector('button[aria-label^="Velocidade do tempo"]');
if (!speedBtn) {
  console.error("FALHA: botão de velocidade (popover Ritmo) não apareceu no HUD");
  process.exit(1);
}
speedBtn.click();
await new Promise((r) => setTimeout(r, 600));
const ritmoText = document.body.innerText ?? "";
if (!/Ritmo do reino/.test(ritmoText) || !/30x/.test(ritmoText) || !/12x/.test(ritmoText)) {
  console.error("FALHA: popover Ritmo do reino sem todas as velocidades");
  process.exit(1);
}
// sem popup inferior a cada ação: nada de toast rotineiro na tela
if (/Progresso salvo\.|Bem-vindo de volta/.test(ritmoText)) {
  console.error("FALHA: toast rotineiro pipocou na tela do jogo");
  process.exit(1);
}
const closeRitmo = document.querySelector('button[aria-label="Fechar o menu de velocidade"]');
if (closeRitmo) { closeRitmo.click(); await new Promise((r) => setTimeout(r, 400)); }
// progressão e minérios alcançáveis pelas abas
await clickByText(/^Reino$/);
const reinoText = document.body.innerText ?? "";
console.log("=== ABA REINO (progressão) ===");
console.log(reinoText.slice(0, 700));
if (!/Acampamento/.test(reinoText) || !/Aldeia/.test(reinoText)) {
  console.error("FALHA: trilha de progressão não apareceu na aba Reino");
  process.exit(1);
}
await clickByText(/^Terra$/);
const terraText = document.body.innerText ?? "";
console.log("=== ABA TERRA (minérios) ===");
console.log(terraText.slice(0, 700));
if (!/Carvão/.test(terraText) || !/Diamante/.test(terraText) || !/Esmeralda/.test(terraText)) {
  console.error("FALHA: estoque dos 15 minérios não apareceu na aba Terra");
  process.exit(1);
}
// fase 2: previsão de 3 dias + rio na HUD, sem popup
const forecastBtn = document.querySelector('button[aria-label^="Previsão de 3 dias"]');
if (!forecastBtn) {
  console.error("FALHA: previsão de 3 dias não apareceu na HUD");
  process.exit(1);
}
if (!/Hoje/.test(gameText) || !/Amanhã/.test(gameText)) {
  console.error("FALHA: previsão sem Hoje/Amanhã na HUD");
  process.exit(1);
}
forecastBtn.click();
await new Promise((r) => setTimeout(r, 600));
const forecastText = document.body.innerText ?? "";
console.log("=== PREVISÃO (3 dias + rio) ===");
console.log(forecastText.slice(0, 700));
if (!/Previsão de 3 dias/.test(forecastText) || !/[Rr]io/.test(forecastText)) {
  console.error("FALHA: detalhe da previsão sem nível do rio");
  process.exit(1);
}
const closeForecast = document.querySelector('button[aria-label="Fechar a previsão"]');
if (closeForecast) { closeForecast.click(); await new Promise((r) => setTimeout(r, 400)); }
// fase 2: configurações com sons do reino, modo foto e resumo da estação
await clickByText(/^Mais$/);
const menuText = document.body.innerText ?? "";
console.log("=== MENU (sons/foto/resumo) ===");
console.log(menuText.slice(0, 900));
if (!/Sons do reino/.test(menuText) || !/Volume dos sons/.test(menuText)
  || !/Modo foto/.test(menuText) || !/Resumo da estação/.test(menuText)) {
  console.error("FALHA: sons do reino/modo foto/resumo não apareceram nas configurações");
  process.exit(1);
}
await clickByText(/Resumo da estação/);
const summaryText = document.body.innerText ?? "";
if (!/Continuar governando/.test(summaryText)) {
  console.error("FALHA: cartão do resumo da estação não abriu");
  process.exit(1);
}
await clickByText(/Continuar governando/);
await clickByText(/Modo foto/);
const photoText = document.body.innerText ?? "";
if (!/Capturar PNG/.test(photoText) || !/Sair da foto/.test(photoText)) {
  console.error("FALHA: modo foto sem capturar/sair");
  process.exit(1);
}
await clickByText(/Sair da foto/);
const canvases = document.querySelectorAll("canvas").length;
console.log("canvases:", canvases);
console.log("renderizador salvo:", window.localStorage.getItem("malorian-renderizador"));
console.log("=== ERROS FINAIS ===");
console.log(errors.join("\n") || "(nenhum)");
console.log("SMOKE_OK");
process.exit(0);
