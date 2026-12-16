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

/** Largura útil do popover: a preferida, sem passar da viewport − margens. */
export function popoverWidth(preferred: number, viewportWidth: number, margin = 8): number {
  return Math.max(0, Math.min(preferred, viewportWidth - margin * 2));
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
): PopoverPosition {
  const maxLeft = Math.max(margin, viewport.width - size.width - margin);
  const left = Math.min(Math.max(anchor.right - size.width, margin), maxLeft);

  const below = anchor.bottom + gap;
  const above = anchor.top - gap - size.height;
  const fitsBelow = below + size.height <= viewport.height - margin;
  const fitsAbove = above >= margin;
  const preferredTop = fitsBelow || !fitsAbove ? below : above;
  const maxTop = Math.max(margin, viewport.height - size.height - margin);
  const top = Math.min(Math.max(preferredTop, margin), maxTop);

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
