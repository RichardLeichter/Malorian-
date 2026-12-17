import { wasmNumericBatch } from "./game/wasm-core";
// Padrão único de menus flutuantes do Maloria (rodada UI/menus).
//
// Todo popover ancorado num botão (Ritmo do reino, menu do mapa/camadas,
// Despensa da coroa…) posiciona por aqui: posição FIXED calculada a partir
// do retângulo real do botão (getBoundingClientRect) e do tamanho real do
// popover, com clamp nas 4 bordas da viewport. Nada de `absolute right-0`
// dentro de contêiner deslocado — foi assim que o "Ritmo do reino" vazava
// para a esquerda no celular: o botão não encosta na borda direita do HUD
// (depois dele vêm recursos, sino e início), então ancorar 300px à direita
// dele jogava a coluna esquerda para fora da tela.
//
// Regras do padrão (componente AnchoredPopover no App.tsx):
// - um menu flutuante por vez: abrir um fecha os outros (closeFloating);
// - fecha com toque fora (backdrop), Esc, X e ao escolher uma opção;
// - gavetas (Reino/Terra/Mundo/Mais) e Cartas fecham os popovers;
// - rolagem interna contida (overscroll-behavior) e safe-area respeitada
//   pela margem mínima; z-index segue a escala documentada no theme.css.
//
// REGRA DO X (print do Richard, gaveta Reino sem fechar visível): o botão
// de fechar NUNCA mora dentro da área rolável nem no fim de uma fileira
// rolável — era assim que ele sumia (abas do governo: X depois das 9 abas
// numa nav overflow-x-auto; Construir/seleção/popovers: cabeçalho dentro
// do overflow-y-auto, rolava para fora). Todo menu/gaveta/diálogo tem o
// X ≥44px fixo no topo, irmão da área que rola (cabeçalho shrink-0 ou
// absolute sobre o cartão), altura máxima com rolagem interna e saída
// por toque fora/Esc/X/escolher. Contrato em tests/ui-menus-contract.

export interface PopoverAnchor {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface PopoverSize {
  width: number;
  height: number;
}

export interface PopoverViewport {
  width: number;
  height: number;
}

export interface PopoverPosition {
  left: number;
  top: number;
}

/** Recuos da safe-area (notch/home indicator), lidos das vars do theme.css. */
export interface SafeInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const NO_INSETS: SafeInsets = { top: 0, right: 0, bottom: 0, left: 0 };

/** Largura útil do popover: a preferida, sem passar da viewport − margens − safe-area lateral. */
export function popoverWidth(
  preferred: number,
  viewportWidth: number,
  margin = 8,
  insets: SafeInsets = NO_INSETS,
): number {
  const rust = wasmNumericBatch(4, [
    preferred, 0, 0, 0, 0, viewportWidth, 0, 0, margin, 8,
    insets.top, insets.right, insets.bottom, insets.left,
  ], 3);
  if (rust) return rust[0]!;
  return Math.max(0, Math.min(preferred, viewportWidth - margin * 2 - insets.left - insets.right));
}

/**
 * Posição (fixed) de um popover ancorado, nunca cortado:
 * - horizontal: alinhado à direita do botão (right do popover = right do
 *   botão) e depois clampado para [margin, viewport − largura − margin];
 * - vertical: abre abaixo do botão; se não couber abaixo e couber acima,
 *   vira para cima (menu do mapa, ancorado embaixo); por fim clampado
 *   para [margin, viewport − altura − margin].
 * Se o popover for maior que a viewport menos as margens, encosta na
 * margem (quem chama capa largura/altura e rola por dentro).
 */
export function clampPopoverPosition(
  anchor: PopoverAnchor,
  size: PopoverSize,
  viewport: PopoverViewport,
  margin = 8,
  gap = 8,
  insets: SafeInsets = NO_INSETS,
): PopoverPosition {
  const rust = wasmNumericBatch(4, [
    size.width, anchor.left, anchor.right, anchor.top, anchor.bottom,
    viewport.width, viewport.height, size.height, margin, gap,
    insets.top, insets.right, insets.bottom, insets.left,
  ], 3);
  if (rust) return { left: rust[1]!, top: rust[2]! };
  // bordas úteis: margem + safe-area de cada lado (notch em paisagem,
  // home indicator embaixo) — o popover nunca nasce embaixo deles
  const minLeft = margin + insets.left;
  const minTop = margin + insets.top;
  const maxLeft = Math.max(minLeft, viewport.width - size.width - margin - insets.right);
  const left = Math.min(Math.max(anchor.right - size.width, minLeft), maxLeft);

  const below = anchor.bottom + gap;
  const above = anchor.top - gap - size.height;
  const fitsBelow = below + size.height <= viewport.height - margin - insets.bottom;
  const fitsAbove = above >= minTop;
  const preferredTop = fitsBelow || !fitsAbove ? below : above;
  const maxTop = Math.max(minTop, viewport.height - size.height - margin - insets.bottom);
  const top = Math.min(Math.max(preferredTop, minTop), maxTop);

  return { left, top };
}

// ------------------------------------------------------------------
// Feedback sem popup inferior (rodada QoL): o retorno de TODA ação do
// jogador passa por aqui antes de virar qualquer coisa na tela.
// - "silencioso": ação rotineira que deu certo (construir, vender,
//   designar ofício, salvar, grade, som…). Nada pipoca: quem chama
//   pulsa um contador/ícone do HUD e o estado já mudou na tela.
// - "carta": feito importante (festa, vitória, aldeia fundada, lei
//   assinada, objetivo cumprido, backup restaurado…). Vai para a
//   Central de Cartas do sino, sem interromper o mapa.
// - "aviso": erro bloqueante ou informação essencial que só existe
//   nesta frase (save não confirmado, arquivo inválido, seed sem
//   área de transferência, confirmar demolição). Só este vira a
//   pílula enxuta — e uma por vez, nunca empilhada.
// As mensagens nascem no engine (retorno de doAction) e nos chamadores
// do App; a classificação é só da UI, sem tocar no engine.
export type FeedbackKind = "silencioso" | "carta" | "aviso";

const FEEDBACK_ESSENTIAL =
  /não consegui|não é um save|não existe mais|não abriu|não pôde|save não confirmado|toque nela de novo|seed deste mundo:|diagnóstico|nada foi apagado|nada foi alterado/i;
const FEEDBACK_IMPORTANT =
  /🎉|vitória|derrota|fundada!|lei assinada|objetivo cumprido|relatório completo|surto contido|fogo apagado|enchente contida|tesouro|recuperado da cópia|backup restaurado|acontecendo na praça|virou (aldeia|vila|cidade|capital|reino)|casa central (ampliada|pronta)|ampliação concluída/i;
// tropeços rotineiros de toque: a tela já mostra o resultado, sem pílula
const FEEDBACK_QUIET_MISS =
  /já foi pega|já saiu da fila|já saiu do quadro|já foi atendido|o peixe mordeu e escapou|escapou…|já seguiu caminho/i;
const FEEDBACK_BLOCKING =
  /insuficiente|ainda falta|^falta |faltam \d|não (há|dá|pode|tem|está|é|vinga|atravessa|entra|nasce|sustenta|alcança|sobem?|desce)|^sem |^designe|^espere|^precisa|pede (ao menos|\d|a |o |uma? |mais)|exige antes|inválid|^já (está|é|foi|tem|há|saiu|chegou|dominada|ocupados)|^poucos|demais|curto demais|coisa de (aldeia|vila|cidade|capital|reino)|libera ao virar|só .* pode|^nenhum|^nenhuma|^nada seu|^aí é|encostado demais|dentro d[oa] |na margem|isso cairia|há cultura|^colha ou|^dê um nome|quartéis cheios|escribas ocupados|a tinta|eles pedem|o bairro ainda|você não tem|manejo preservar|máx\.|não há como|sem pontos|sem mercado|sem estrada|sem hospital|sem forja|sem construtores|sem nome/i;

export function classifyFeedback(text: string): FeedbackKind {
  const t = text.trim();
  if (!t) return "silencioso";
  if (FEEDBACK_ESSENTIAL.test(t)) return "aviso";
  if (FEEDBACK_IMPORTANT.test(t)) return "carta";
  if (FEEDBACK_QUIET_MISS.test(t)) return "silencioso";
  if (FEEDBACK_BLOCKING.test(t)) return "aviso";
  return "silencioso";
}
