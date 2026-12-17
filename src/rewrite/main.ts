// Boot da reescrita Rust+PixiJS.
//
// O integrador liga isto no lugar do App atual, por exemplo em src/main.tsx:
//
//   import { bootRewrite } from "./rewrite/main";
//   void bootRewrite(document.getElementById("root")!);
//
// Fluxo: tela de carregamento -> inicializa o WASM (bridge) -> entrega o
// root limpo e o host {call, loadSave, storeSave} para o renderer
// (startRewrite de ./renderer). Se o WASM não inicializar ou o renderer
// falhar ao abrir, mostra uma tela de erro amigável em pt-BR com botões
// grandes de toque ("Tentar de novo" e "Recarregar a página") em vez de
// tela preta — e bootRewrite NUNCA lança por falha de WASM/renderer.
//
// As telas daqui usam só estilos inline (sem depender do theme.css do jogo
// atual), cabem em tela de celular sem corte lateral e respeitam a
// safe-area. Quem desenha o jogo é o renderer; aqui é só a porta de entrada.

import {
  createRewriteBridge,
  createRewriteHost,
  RewriteBridgeError,
} from "./bridge";
import { startRewrite } from "./renderer";

// Se o renderer devolver uma função de limpeza, guardamos por root para
// chamar antes de um re-boot no mesmo elemento (botão "tentar de novo").
const disposers = new WeakMap<HTMLElement, () => void>();

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  style: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.setAttribute("style", style);
  if (text !== undefined) node.textContent = text;
  return node;
}

const SCREEN_STYLE = [
  "box-sizing:border-box",
  "min-height:100dvh",
  "width:100%",
  "max-width:100vw",
  "overflow-x:hidden",
  "display:flex",
  "flex-direction:column",
  "align-items:center",
  "justify-content:center",
  "gap:16px",
  "padding:calc(24px + env(safe-area-inset-top, 0px)) 20px calc(24px + env(safe-area-inset-bottom, 0px))",
  "background:radial-gradient(ellipse 90% 46% at 50% 16%,rgba(242,143,78,.34),transparent 65%),linear-gradient(180deg,#0d1433,#5c3a5e 46%,#b0554e 62%,#0d1a12 100%)",
  "color:#ffffff",
  "font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif",
  "text-align:center",
].join(";");

const BUTTON_STYLE = [
  "box-sizing:border-box",
  "min-height:52px",
  "min-width:min(280px, 100%)",
  "max-width:100%",
  "padding:14px 22px",
  "border:2px solid rgba(191,240,174,.9)",
  "border-radius:2px",
  "clip-path:polygon(10px 0,calc(100% - 10px) 0,100% 10px,100% calc(100% - 10px),calc(100% - 10px) 100%,10px 100%,0 calc(100% - 10px),0 10px)",
  "background:#43a832",
  "text-transform:uppercase",
  "letter-spacing:.08em",
  "box-shadow:0 6px 18px rgba(0,0,0,.35)",
  "color:#ffffff",
  "font-size:17px",
  "font-weight:700",
  "font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif",
  "cursor:pointer",
  "touch-action:manipulation",
  "-webkit-tap-highlight-color:transparent",
].join(";");

function showLoading(root: HTMLElement): void {
  const screen = el("div", SCREEN_STYLE);
  const card = el("div", [
    "box-sizing:border-box", "width:min(440px,100%)",
    "display:flex", "flex-direction:column", "align-items:center",
    "gap:12px", "padding:clamp(22px,6vw,34px)",
    "border:2px solid rgba(255,217,168,.55)", "border-radius:2px",
    "clip-path:polygon(16px 0,calc(100% - 16px) 0,100% 16px,100% calc(100% - 16px),calc(100% - 16px) 100%,16px 100%,0 calc(100% - 16px),0 16px)",
    "background:rgba(8,10,20,.88)",
    "box-shadow:0 24px 60px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.14)",
  ].join(";"));
  card.append(
    el("div", "font-size:clamp(38px,11vw,56px);font-weight:850;letter-spacing:0.14em;text-transform:uppercase;line-height:1;text-shadow:0 3px 0 rgba(0,0,0,.85),0 10px 28px rgba(0,0,0,.5)", "Maloria"),
    el("div", "width:min(240px,72%);height:4px;background:linear-gradient(90deg,transparent,#f07d1a,#ffd97a,#f07d1a,transparent)", ""),
    el("div", "font-size:16px;font-weight:600;opacity:0.94", "Carregando o reino…"),
  );
  screen.append(card);
  root.replaceChildren(screen);
}

function showError(root: HTMLElement, error: unknown): void {
  const detail =
    error instanceof RewriteBridgeError
      ? `${error.message} (código: ${error.code})`
      : error instanceof Error
        ? error.message
        : String(error);

  const screen = el("div", SCREEN_STYLE);
  const title = el(
    "div",
    "font-size:26px;font-weight:850;letter-spacing:.06em;text-transform:uppercase;max-width:520px",
    "Não consegui abrir o Maloria",
  );
  const message = el(
    "p",
    "font-size:16px;line-height:1.5;max-width:520px;margin:0;opacity:0.92",
    "O núcleo do jogo não carregou neste aparelho. " +
      "Seu save guardado não foi apagado. Tente de novo; " +
      "se continuar, recarregue a página.",
  );

  const retry = el("button", BUTTON_STYLE, "Tentar de novo");
  retry.type = "button";
  retry.addEventListener("click", () => {
    void bootRewrite(root);
  });

  const reload = el(
    "button",
    `${BUTTON_STYLE};background:#1b1f22;border-color:rgba(216,221,226,.7)`,
    "Recarregar a página",
  );
  reload.type = "button";
  reload.addEventListener("click", () => {
    try {
      globalThis.location?.reload();
    } catch {
      void bootRewrite(root);
    }
  });

  const details = el(
    "details",
    "max-width:520px;width:100%;font-size:13px;opacity:0.75;text-align:left;overflow-wrap:anywhere",
  );
  const summary = el("summary", "cursor:pointer;padding:10px 0", "Detalhes técnicos");
  const detailText = el("div", "white-space:pre-wrap", detail);
  details.append(summary, detailText);

  screen.append(title, message, retry, reload, details);
  root.replaceChildren(screen);
}

/**
 * Abre a reescrita dentro de `root`. Resolve quando o renderer assumiu a
 * tela ou quando a tela de erro foi mostrada; não lança por falha de
 * WASM/renderer. Só lança se `root` não for um elemento utilizável.
 */
export async function bootRewrite(root: HTMLElement): Promise<void> {
  if (
    !root
    || typeof root.replaceChildren !== "function"
    || typeof document === "undefined"
  ) {
    throw new TypeError("bootRewrite: elemento raiz inválido.");
  }

  const previousDispose = disposers.get(root);
  if (previousDispose) {
    disposers.delete(root);
    try {
      previousDispose();
    } catch {
      // Limpeza do renderer anterior não pode impedir o novo boot.
    }
  }

  showLoading(root);

  // Ponte nova por boot: retry depois de erro re-inicializa de verdade,
  // sem fila nem estado grudado da tentativa anterior.
  const bridge = createRewriteBridge();
  const host = createRewriteHost(bridge);

  try {
    const ready = await Promise.race([
      bridge.ready(),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 15000)),
    ]);
    if (!ready) {
      throw new RewriteBridgeError(
        "wasm-unavailable",
        "O núcleo do jogo (Rust/WebAssembly) não inicializou neste aparelho/navegador.",
      );
    }
    // Root limpo: a partir daqui a tela é do renderer.
    root.replaceChildren();
    const maybeDispose: unknown = await Promise.race([
      startRewrite(root, host),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("tempo esgotado ao abrir o mapa")), 20000)),
    ]);
    if (typeof maybeDispose === "function") {
      disposers.set(root, maybeDispose as () => void);
    }
  } catch (error) {
    showError(root, error);
  }
}
