// Clamp dos popovers ancorados (src/ui-menus.ts): o menu flutuante nunca
// pode nascer cortado, em nenhuma borda. O caso que motivou: celular
// 360×740, botão "Ritmo do reino" longe da borda direita do HUD (depois
// dele vêm recursos, sino e início) e popover de 300px ancorado com
// right-0 — a esquerda vazava para fora da tela.
import { describe, expect, it } from "vitest";
import { clampPopoverPosition, popoverWidth } from "../src/ui-menus";

const PHONE = { width: 360, height: 740 };

describe("clampPopoverPosition — celular 360×740", () => {
  it("regressão Ritmo do reino: botão deslocado da direita não corta à esquerda", () => {
    // botão de velocidade termina ~136px antes da borda (ícones à direita)
    const anchor = { left: 150, right: 224, top: 8, bottom: 48 };
    const pos = clampPopoverPosition(anchor, { width: 300, height: 220 }, PHONE);
    expect(pos.left).toBeGreaterThanOrEqual(8);
    expect(pos.left + 300).toBeLessThanOrEqual(PHONE.width - 8);
    expect(pos.top).toBe(56); // abaixo do botão, com respiro
  });

  it("borda esquerda: botão colado à esquerda mantém margem", () => {
    const anchor = { left: 8, right: 52, top: 8, bottom: 52 };
    const pos = clampPopoverPosition(anchor, { width: 288, height: 300 }, PHONE);
    expect(pos.left).toBe(8);
  });

  it("borda direita: botão colado à direita alinha sem vazar", () => {
    const anchor = { left: 308, right: 352, top: 8, bottom: 52 };
    const pos = clampPopoverPosition(anchor, { width: 300, height: 220 }, PHONE);
    expect(pos.left).toBe(52);
    expect(pos.left + 300).toBe(PHONE.width - 8);
  });

  it("borda inferior: menu do mapa (ancorado embaixo) vira para cima", () => {
    const anchor = { left: 308, right: 352, top: 684, bottom: 728 };
    const pos = clampPopoverPosition(anchor, { width: 288, height: 420 }, PHONE);
    expect(pos.top).toBe(684 - 8 - 420);
    expect(pos.top).toBeGreaterThanOrEqual(8);
    expect(pos.top + 420).toBeLessThanOrEqual(PHONE.height - 8);
  });

  it("borda superior: sem espaço acima nem abaixo, clamp na margem do topo", () => {
    const anchor = { left: 308, right: 352, top: 300, bottom: 344 };
    const pos = clampPopoverPosition(anchor, { width: 300, height: 760 }, PHONE);
    expect(pos.top).toBe(8);
  });

  it("popover maior que a viewport encosta nas margens (rola por dentro)", () => {
    const anchor = { left: 150, right: 224, top: 8, bottom: 48 };
    const pos = clampPopoverPosition(anchor, { width: 500, height: 900 }, PHONE);
    expect(pos.left).toBe(8);
    expect(pos.top).toBe(8);
  });

  it("margem e respiro customizados são respeitados", () => {
    const anchor = { left: 308, right: 352, top: 8, bottom: 52 };
    const pos = clampPopoverPosition(anchor, { width: 300, height: 220 }, PHONE, 12, 4);
    expect(pos.left + 300).toBe(PHONE.width - 12);
    expect(pos.top).toBe(56);
  });
});

describe("popoverWidth", () => {
  it("capa a largura preferida na viewport menos margens", () => {
    expect(popoverWidth(460, 360)).toBe(344);
    expect(popoverWidth(300, 360)).toBe(300);
    expect(popoverWidth(460, 1280)).toBe(460);
  });
});
