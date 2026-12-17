import { defineConfig } from "vite";

// base "./" para funcionar em qualquer host estático sem reescrever caminhos.
export default defineConfig({
  base: "./",
  build: { target: "es2022", chunkSizeWarningLimit: 2500 },
});
