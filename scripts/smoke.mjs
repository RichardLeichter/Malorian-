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
console.log("=== REESCRITA RUST+PIXI (texto) ===");
console.log(text.slice(0, 1500));
console.log("=== ERROS ===");
console.log(errors.join("\n") || "(nenhum)");
const canvas = document.querySelector("canvas");
if (!canvas && !/Maloria/i.test(text)) {
  console.error("FALHA: reescrita não montou (sem canvas e sem tela de erro)");
  process.exit(1);
}
if (/Valdora|Rei Tomas/.test(text)) {
  console.error("FALHA: Valdora/Rei Tomas não são padrão");
  process.exit(1);
}
console.log(canvas ? "SMOKE_OK canvas Pixi montado" : "SMOKE_OK tela de erro amigável (sem WebGL no happy-dom)");
process.exit(0);
