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

describe("boot: nunca tela marrom vazia", () => {
  const index = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const renderer = readFileSync(
    new URL("../src/rewrite/renderer.ts", import.meta.url), "utf8",
  );
  const tsconfig = readFileSync(
    new URL("../tsconfig.json", import.meta.url), "utf8",
  );

  it("carregamento em HTML puro antes do JS, com watchdog de erro", () => {
    expect(index).toContain('id="boot-loading"');
    expect(index).toContain("Carregando o reino");
    expect(index).toContain("boot-retry");
    expect(index.indexOf("boot-loading"))
      .toBeLessThan(index.indexOf('src="./src/main.ts"'));
  });

  it("primeiro frame forçado e amanhecer visível de imediato", () => {
    expect(renderer).toContain("backgroundAlpha: 1");
    expect(renderer).toContain("dawn.container.visible = true");
    expect(renderer).toContain("app.render()");
    expect(renderer).toContain("app.ticker.start()");
  });

  it("build imune a arquivos legados ainda no repositório", () => {
    // push-files não deleta: src/App.tsx e src/game/* antigos podem
    // existir no GitHub/Vercel. O tsc do build só inclui a reescrita.
    expect(tsconfig).toContain('"src/rewrite/**/*"');
    expect(tsconfig).not.toContain('"src/**/*"');
    expect(tsconfig).not.toContain('"tests/**/*"');
  });
});
