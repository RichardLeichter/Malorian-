// Criaturas vetoriais: continuidade das
// animações (sem teleporte/pop), tokens de pose/clima da chave de
// bake, teto de texturas de animal intacto e regressão do desenho
// quadrado (helper box removido; gente/bicho sem retângulo).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  blobPath, capsule, paperBubble, poseBucketPhase, smoothStep01,
  washBlob, washEllipse,
} from "../src/game/parchment";
import {
  ANIMAL_KINDS, WORLD_SCALE, agentPoseToken, agentWeatherToken,
  animalBakedPose, animalPalette, animalPose, animalTextureCeiling,
} from "../src/game/render";

describe("continuidade das animações de criatura", () => {
  it("smoothStep01 nasce e morre suave, monotônico", () => {
    expect(smoothStep01(-1)).toBe(0);
    expect(smoothStep01(0)).toBe(0);
    expect(smoothStep01(0.5)).toBeCloseTo(0.5);
    expect(smoothStep01(1)).toBe(1);
    expect(smoothStep01(2)).toBe(1);
    let prev = 0;
    for (let v = 0; v <= 1; v += 0.02) {
      const k = smoothStep01(v);
      expect(k).toBeGreaterThanOrEqual(prev);
      expect(k - prev).toBeLessThan(0.06); // sem salto
      prev = k;
    }
  });

  it("pose em baldes: centro do balde, vizinhos próximos, wrap limpo", () => {
    const phases: number[] = [];
    for (let i = 0; i < 4; i++) {
      const { bucket, phase } = poseBucketPhase(i / 4 + 0.01, 4, 4);
      expect(bucket).toBe(i);
      phases.push(phase);
    }
    // sin dos 4 quadros: ±0,71 alternando — bob não salta de 0 a 1
    const sins = phases.map((ph) => Math.sin(ph));
    for (const v of sins) expect(Math.abs(Math.abs(v) - Math.SQRT1_2)).toBeLessThan(0.01);
    for (let i = 0; i < 4; i++) {
      const a = Math.abs(sins[i]!);
      const b = Math.abs(sins[(i + 1) % 4]!);
      expect(Math.abs(a - b)).toBeLessThan(0.01);
    }
    // tempo negativo e wrap não quebram o balde
    expect(poseBucketPhase(-0.3, 4, 4).bucket).toBeGreaterThanOrEqual(0);
    expect(poseBucketPhase(100.7, 4, 4).bucket).toBeLessThan(4);
  });

  it("pose do animal é contínua no tempo (Canvas suave)", () => {
    for (const kind of ANIMAL_KINDS) {
      let prev = animalPose(0, 7, 0.4, kind);
      for (let t = 0.016; t < 8; t += 0.016) {
        const pose = animalPose(t, 7, 0.4, kind);
        expect(Math.abs(pose.leg - prev.leg)).toBeLessThan(0.12);
        expect(Math.abs(pose.tail - prev.tail)).toBeLessThan(0.16);
        expect(Math.abs(pose.bob - prev.bob)).toBeLessThan(0.12);
        expect(Math.abs(pose.head - prev.head)).toBeLessThan(0.05);
        expect(Math.abs(pose.ear - prev.ear)).toBeLessThan(0.12);
        prev = pose;
      }
    }
  });

  it("quadros assados vizinhos diferem pouco (sem salto de textura)", () => {
    const a = animalBakedPose(0, false);
    const b = animalBakedPose(1, false);
    expect(Math.abs(a.bob - b.bob)).toBeLessThanOrEqual(0.45);
    expect(Math.abs(a.ear - b.ear)).toBeLessThanOrEqual(0.75);
    expect(Math.abs(a.head - b.head)).toBeLessThanOrEqual(0.65);
    expect(a.leg).toBeLessThan(0);
    expect(b.leg).toBeGreaterThan(0);
  });
});

describe("chave de bake do aldeão (pose/clima não vazam)", () => {
  it("dança e treino têm token próprio; resto é neutro", () => {
    expect(agentPoseToken("dançando na festa da praça")).toBe("danca");
    expect(agentPoseToken("treinando com espada de madeira no pátio"))
      .toBe("treino");
    expect(agentPoseToken("patrulhando ao redor da capital")).toBe("-");
    expect(agentPoseToken("")).toBe("-");
  });

  it("guarda-chuva só na chuva e só para quem o abre, no LOD perto", () => {
    for (const role of ["morador", "crianca", "escriba", "comerciante"]) {
      expect(agentWeatherToken(role, "chuva", 2)).toBe("chuva");
    }
    expect(agentWeatherToken("soldado", "chuva", 2)).toBe("-");
    expect(agentWeatherToken("morador", "chuva", 1)).toBe("-");
    expect(agentWeatherToken("morador", "chuva", 0)).toBe("-");
    expect(agentWeatherToken("morador", "nenhum", 2)).toBe("-");
  });

  it("neve pousa em qualquer ofício no perto; longe/médio estáveis", () => {
    expect(agentWeatherToken("soldado", "neve", 2)).toBe("neve");
    expect(agentWeatherToken("agricultor", "nevasca", 2)).toBe("neve");
    expect(agentWeatherToken("soldado", "neve", 1)).toBe("-");
    expect(agentWeatherToken("soldado", "neblina", 2)).toBe("-");
  });
});

describe("tetos e escala intactos", () => {
  it("teto de texturas de animal continua 136", () => {
    expect(animalTextureCeiling()).toBe(136);
  });

  it("WORLD_SCALE não mexeu (humano/pato/lobo/carroça)", () => {
    expect(WORLD_SCALE.humano).toEqual(
      { height: 20, width: 7, crianca: 0.66, velho: 0.94, soldado: 1.05 });
    expect(WORLD_SCALE.pato.scale).toBe(0.48);
    expect(WORLD_SCALE.lobo.scale).toBe(0.55);
    expect(WORLD_SCALE.carroca).toEqual({ length: 27, height: 24 });
  });

  it("pelagens chapadas vivas sem neon", () => {
    const sat = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map(
        (i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      const max = Math.max(r!, g!, b!);
      return max === 0 ? 0 : (max - Math.min(r!, g!, b!)) / max;
    };
    for (const kind of ANIMAL_KINDS) {
      for (let v = 0; v < 4; v++) {
        expect(sat(animalPalette(kind, v).body), `${kind}/${v}`)
          .toBeLessThan(0.8);
      }
    }
  });
});

describe("helpers vetoriais das criaturas", () => {
  const fakeCtx = () => {
    const calls: string[] = [];
    const ctx = {
      calls,
      fillStyle: "", strokeStyle: "", lineWidth: 1,
      lineJoin: "", lineCap: "",
      beginPath: () => calls.push("begin"),
      moveTo: () => calls.push("move"),
      lineTo: () => calls.push("line"),
      quadraticCurveTo: () => calls.push("quad"),
      ellipse: () => calls.push("ellipse"),
      arc: () => calls.push("arc"),
      closePath: () => calls.push("close"),
      fill: () => calls.push("fill"),
      stroke: () => calls.push("stroke"),
      save: () => calls.push("save"),
      restore: () => calls.push("restore"),
      clip: () => calls.push("clip"),
      translate: () => calls.push("translate"),
      rotate: () => calls.push("rotate"),
      fillRect: () => calls.push("fillRect"),
    };
    return ctx;
  };

  it("forma chapada: base + 1 sombra recortada + contorno", () => {
    const ctx = fakeCtx();
    washEllipse(ctx as never, 0, 0, 8, 6, "#a87a52", 0, 2);
    // exatamente 2 fills (base e a sombra única), 1 clip, 1 stroke
    // de contorno e nenhum véu em fillRect/grão
    expect(ctx.calls.filter((c) => c === "fill").length).toBe(2);
    expect(ctx.calls.filter((c) => c === "clip").length).toBe(1);
    expect(ctx.calls.filter((c) => c === "stroke").length).toBe(1);
    expect(ctx.calls).not.toContain("fillRect");
    expect(ctx.calls.slice(-4)).toContain("stroke"); // contorno por cima
  });

  it("blob usa curvas, cápsula usa traço redondo, balão é nuvem", () => {
    const ctx = fakeCtx();
    blobPath(ctx as never, [[0, 0], [10, 0], [10, 10], [0, 10]]);
    expect(ctx.calls.filter((c) => c === "quad").length).toBe(4);
    expect(ctx.calls).not.toContain("line");

    const ctx2 = fakeCtx();
    capsule(ctx2 as never, 0, 0, 10, 6, 5, "#8a6540");
    expect(ctx2.lineCap).toBe("round");
    // contorno + cor chapada (o fio de luz da aquarela saiu)
    expect(ctx2.calls.filter((c) => c === "stroke").length).toBe(2);

    const ctx3 = fakeCtx();
    paperBubble(ctx3 as never, 50, 40, 18, 15, 42, 58, 1);
    expect(ctx3.calls).toContain("quad");
    expect(ctx3.calls).toContain("clip");
  });

  it("washBlob posiciona a sombra no centro da forma (balão longe da origem)", () => {
    const ctx = fakeCtx();
    washBlob(ctx as never,
      [[690, 390], [710, 390], [710, 410], [690, 410]], "#faf0d4", 1);
    expect(ctx.calls).toContain("clip");
    expect(ctx.calls.slice(-4)).toContain("stroke"); // contorno por cima
  });
});

describe("regressão do desenho quadrado", () => {
  const src = readFileSync(
    new URL("../src/game/render.ts", import.meta.url), "utf8");

  it("helper box foi removido do render", () => {
    expect(src).not.toContain("this.box(");
    expect(src).not.toContain("private box(");
  });

  it("gente (aldeão/ferramenta/carga/batedor) sem retângulo", () => {
    const a = src.indexOf("private drawAgent");
    const b = src.indexOf("private drawBuildGrid");
    const people = src.slice(a, b);
    expect(people).not.toContain("fillRect");
    expect(people).not.toContain("strokeRect");
    const c = src.indexOf("private drawScoutFigure");
    const d = src.indexOf("drawMarketFair");
    expect(src.slice(c, d)).not.toContain("fillRect");
  });
});
