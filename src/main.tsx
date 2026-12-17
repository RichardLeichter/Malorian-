import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme.css";
import { initWasmCore } from "./game/wasm-core";
import { bootRewrite } from "./rewrite/main";

// Reescrita Rust+PixiJS é o jogo padrão. O jogo antigo continua
// acessível em ?legacy=1 durante a transição (bugs aceitos pelo Richard).
const legacy = new URLSearchParams(location.search).has("legacy");
const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("elemento #root não encontrado");

if (!legacy) {
  void bootRewrite(rootEl);
} else {
  void initWasmCore();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 5_000, retry: 1 } },
  });
  createRoot(rootEl).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </StrictMode>,
  );
}
