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
