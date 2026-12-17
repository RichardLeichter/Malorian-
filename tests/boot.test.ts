import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Regressão da tela marrom vazia (2026-12-17): #root sem altura colapsava
// o canvas absoluto do Pixi para 0px e só sobrava o fundo marrom do body.
describe("boot: root com altura cheia", () => {
  const index = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const renderer = readFileSync(
    new URL("../src/rewrite/renderer.ts", import.meta.url), "utf8",
  );
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");

  it("index.html dá altura 100dvh ao #root antes de qualquer JS", () => {
    expect(index).toMatch(/#root\s*\{[^}]*height:\s*100dvh/);
  });

  it("renderer força altura cheia no root ao assumir a tela", () => {
    expect(renderer).toContain('root.style.height = "100dvh"');
  });

  it("sem caminho legacy nem React antigo no boot", () => {
    expect(main).not.toContain("legacy");
    expect(main).not.toContain("react");
    expect(main).toContain("bootRewrite");
  });
});
