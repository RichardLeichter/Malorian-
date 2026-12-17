import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme.css";
import { initWasmCore } from "./game/wasm-core";

// Núcleo Rust/WASM (worldgen/A*/cena/partículas): assíncrono e sem
// bloquear a abertura; fallback TS idêntico cobre até ficar pronto.
void initWasmCore();

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 5_000, retry: 1 } },
});

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("elemento #root não encontrado");

createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
