// QoL de UI (rodada 2026-12-15): sem popup inferior a cada ação.
// classifyFeedback (src/ui-menus.ts) decide o destino do retorno de
// toda ação: rotineiro some (pulso no HUD), importante vira carta no
// sino, só erro bloqueante/essencial mostra a pílula enxuta.
import { describe, expect, it } from "vitest";
import { classifyFeedback } from "../src/ui-menus";

describe("classifyFeedback — rotineiro some (sem popup)", () => {
  const quiet = [
    "Obra iniciada: Casa de família (pronta em ~6 dias).",
    "Vendeu 3 vacas por 90 ouro na feira.",
    "Entrega feita para Marta: +40 ouro e corações de amizade.",
    "Progresso salvo.",
    "Partida salva nos arquivos da coroa.",
    "Grade de quadrados só ao construir — preferência salva no aparelho.",
    "Som ambiente ligado: vento, pássaros, marteladas e o sino da Casa Central.",
    "Bem-vindo de volta a Maloria, Majestade.",
    "Mundo renomeado para Vale Novo.",
    "Foto do reino salva em PNG.",
    "Seed abc123 copiada: quem criar um mundo com ela nasce no mesmo mundo.",
    "Na fila da forja: 2× Machado de ferro.",
    "Fisgou um peixe grande no Lago Espelho: +12 comida. Restam 4 lançamentos hoje.",
    "Curral pronto vira cercado: vaqueiros capturam animais para dentro dele.",
    "A noite passou sob as tochas: amanheceu no reino.",
    // tropeços de toque: a tela já mostra, sem pílula
    "O peixe mordeu e escapou… lance de novo!",
    "Essa coleta já foi pega por alguém mais rápido.",
    "Esse pedido já saiu do quadro.",
  ];
  for (const text of quiet) {
    it(`silencioso: ${text.slice(0, 48)}…`, () => {
      expect(classifyFeedback(text)).toBe("silencioso");
    });
  }
});

describe("classifyFeedback — importante vira carta no sino", () => {
  const letters = [
    "🎉 Festa da Colheita acontecendo na praça por 6 dias. Esperança dispara!",
    "Vitória em campo aberto contra os saqueadores! +120 ouro de saque.",
    "Derrota contra os saqueadores: 3 soldados perdidos.",
    "Aldeia do Rio fundada! Moradia do reino +40.",
    "Lei assinada: Imposto justo.",
    "Objetivo cumprido: primeira colheita.",
    "🤒 Surto contido com tratamento e quarentena dos bairros. O povo respira.",
    "Backup restaurado em Maloria. O estado anterior virou um novo backup.",
    "Progresso recuperado da cópia deste aparelho: bem-vindo de volta.",
  ];
  for (const text of letters) {
    it(`carta: ${text.slice(0, 48)}…`, () => {
      expect(classifyFeedback(text)).toBe("carta");
    });
  }
});

describe("classifyFeedback — erro bloqueante/essencial mostra aviso enxuto", () => {
  const warnings = [
    "Recursos insuficientes para Mercado (pede 80 ouro, 60 madeira, 40 pedra).",
    "Designe ao menos 1 construtor na aba Reino: obra não sobe sozinha.",
    "Ainda falta para ampliar a Casa Central: 45 aldeões · 1 celeiro.",
    "Sem mercado não há quem compre trigo: vire Aldeia e construa o Mercado primeiro.",
    "Festival pede 50 ouro e 40 comida.",
    "Aí é água: obra só em terra firme, afastada da margem.",
    "Save não confirmado; a cópia de emergência deste aparelho guarda o progresso.",
    "Esse arquivo não é um save válido do reino.",
    "Não consegui exportar esse mundo agora.",
    "Esse mundo não existe mais na lista.",
    "Seed deste mundo: abc123",
    "Manejo Preservar: nenhuma árvore cai. Troque o manejo da mata na aba Reino.",
    "Você não tem vacas para vender — nem no cercado, nem aguardando.",
  ];
  for (const text of warnings) {
    it(`aviso: ${text.slice(0, 48)}…`, () => {
      expect(classifyFeedback(text)).toBe("aviso");
    });
  }
  it("texto vazio não mostra nada", () => {
    expect(classifyFeedback("")).toBe("silencioso");
    expect(classifyFeedback("   ")).toBe("silencioso");
  });
});
