// ⚠️ ESTILO ORIGINAL RESTAURADO (2026-12-16): Richard rejeitou o
// pixel e a identidade vetorial saturada; a direção definitiva é o
// estilo do pacote original (maloria-original/.../client/src):
// blocos quadrados estilo Minecraft (helper box() abaixo), paleta
// terrosa dessaturada, tinta suave rgba(74,52,32,0.55). Os VALORES
// de PARCHMENT/VECTOR/SEASON_WATERCOLOR abaixo voltaram aos
// originais (SEASON_PALETTES/INK do render.ts original); os nomes
// de export ficam por compatibilidade. Helpers vetoriais antigos
// (roundCanopy, creamWall, capsule...) permanecem só para não
// quebrar chamadores — item NOVO deve ser desenhado com
// originalBox()/fillRect quadrado e cores desta paleta, não com
// forma redonda chapada saturada nem contorno forte uniforme.
//
// Identidade visual VETORIAL LIMPA do Maloria (mundo; aprovada por
// Richard nas referências mockup de mapa + folha de sprites em
// maloria-design/): forma simples e definida desenhada em código,
// cor chapada saturada com UMA sombra, contorno marrom uniforme.
// Verde vivo, rio turquesa, telha terracota, ardósia azul da igreja,
// parede creme, montanha azul-cinza com neve branca, copa redonda.
//
// Nada de aquarela cara: sem grão de papel, sem véus translúcidos
// empilhados, sem hachura, sem telha individual com clip. Cada
// helper abaixo pinta no máximo base + 1 sombra + contorno, então a
// identidade AJUDA a performance (menos fills/strokes/clips/hash por
// sprite e por chunk) em vez de travar. Interface e botões NÃO usam
// este módulo.
//
// Este arquivo é o contrato de estilo: paleta, cores de
// bioma/cultura/telhado (espelhadas em data.ts e conferidas por
// tests/parchment-style.test.ts), helpers vetoriais de desenho em
// canvas e a matemática de continuidade das animações do mundo —
// em especial a correnteza do rio, cuja fase é função contínua do
// tempo e da posição ao longo do rio (sem reset por chunk/quadro,
// sem salto: a marca nasce e morre com alpha zero nas pontas).
// Sem assets: terreno/entidades assam nos chunks/sprites de sempre
// (governador/cache/LOD intactos); a correnteza é uma camada leve
// de traços brancos sobre a água já assada, com teto por LOD.
export const PARCHMENT = {
  paper: "#f7e8c3",
  paperLight: "#fff6dc",
  paperDark: "#e8cf96",
  ink: "#4a3420",
  inkSoft: "rgba(74,52,32,0.55)",
  inkFaint: "rgba(74,52,32,0.28)",
  inkLine: "rgba(43,30,18,0.4)",
  wallCream: "#f0e2c2",
  wallShade: "#e6d2a8",
  stone: "#9a8a76",
  stoneLight: "#b8a888",
  stoneDark: "#7d7260",
  timber: "#7d5a36",
  timberDark: "#54391f",
  terracotta: "#a85b3a",
  terracottaDark: "#7d4028",
  terracottaLight: "#c47a4a",
  straw: "#e0c06a",
  slate: "#5d6a8a",
  slateDark: "#4a5d9a",
  copperRoof: "#1fa8a0",
  moss: "#4c9436",
  mossDark: "#35702c",
  mossLight: "#7ab84a",
  turquoise: "#4da3b8",
  turquoiseLight: "#79c2cf",
  turquoiseDeep: "#2f7f9c",
  foam: "#ffffff",
  road: "#c2a878",
  roadEdge: "#a87e52",
  soil: "#8a5f36",
  gold: "#e8b84a",
} as const;

// Tokens da identidade vetorial: UM contorno (marrom, largura numa
// faixa estreita qualquer que seja o chamador) e UMA sombra por
// forma. Quem desenha fora dos helpers usa estes valores.
export const VECTOR = {
  outline: "rgba(43,30,18,0.4)",
  outlineWidth: 1.2,
  outlineMin: 1,
  outlineMax: 1.4,
  grass: "#9cc45e",
  grassDark: "#6fa843",
  pine: "#26543a",
  mountain: "#a89c88",
  mountainShade: "#9a8f7c",
  snow: "#f2f0e4",
} as const;

export type SeasonWatercolor = {
  base: string; meadow: string; meadow2: string; dry: string;
  forest: string; desert: string; tree: string; tree2: string;
  pine: string; soil: string; plaza: string; overlay: string;
};

// Paleta de estações vetorial: mesmos papéis de sempre
// (base/prado/seco/mata/deserto/copa/pinheiro/solo/praça), cores
// chapadas e saturadas da referência — grama verde viva na
// primavera/verão, copa laranja no outono, verde apagado e neve
// no inverno. (O nome SEASON_WATERCOLOR fica por compatibilidade
// de import; a pintura não é mais aquarela.)
export const SEASON_WATERCOLOR: SeasonWatercolor[] = [
  // vale aconchegante: verde vivo, terra quente, cor de desenho animado
  { base: "#9cc45e", meadow: "#84b84e", meadow2: "#6fa843", dry: "#d8c078", forest: "#4f7f3e", desert: "#eccf92",
    tree: "#35702c", tree2: "#4c9436", pine: "#26543a", soil: "#8a5f36", plaza: "#c2a878", overlay: "rgba(150,220,120,0.05)" },
  { base: "#a8c25e", meadow: "#8fb84e", meadow2: "#7aa843", dry: "#e6c87e", forest: "#56823e", desert: "#f2d89c",
    tree: "#3c7a2c", tree2: "#589c36", pine: "#2c5c3a", soil: "#94683a", plaza: "#c6ac7e", overlay: "rgba(255,190,70,0.08)" },
  { base: "#c2a55e", meadow: "#b08f4a", meadow2: "#9c7c3e", dry: "#e8c87e", forest: "#7f7038", desert: "#f0d296",
    tree: "#c05e1e", tree2: "#d47e26", pine: "#44663e", soil: "#86603c", plaza: "#c0a276", overlay: "rgba(220,130,50,0.07)" },
  { base: "#b4bda0", meadow: "#9cab84", meadow2: "#879873", dry: "#dcc8a2", forest: "#6b7f60", desert: "#e8d6ae",
    tree: "#637d5a", tree2: "#7c9470", pine: "#35584c", soil: "#7d6c50", plaza: "#b2a488", overlay: "rgba(170,200,230,0.12)" },
];

// Cores de bioma do mapa pintado (data.ts espelha estes valores;
// o raster do terreno nasce daqui, então mudar aqui muda o mundo).
export const BIOME_PARCHMENT_COLORS: Record<string, string> = {
  oceano: "#4f8f9a",
  praia: "#ecd9ac",
  rio: "#63b3b8",
  lago: "#6fb6b4",
  delta: "#9dbb6e",
  pradaria: "#a9bf72",
  floresta: "#6d9455",
  "floresta-antiga": "#527a48",
  taiga: "#5f8570",
  selva: "#5c8f57",
  savana: "#d9be7d",
  deserto: "#ecd3a0",
  pantano: "#8ba06e",
  colinas: "#97b96a",
  montanha: "#b3a58c",
  "picos-gelados": "#f0ead8",
  tundra: "#bcc0a4",
};

// Culturas: verde jovem vivo → cor madura de retalho de campo.
export const CROP_PARCHMENT_COLORS: Record<string, { young: string; ripe: string }> = {
  trigo: { young: "#86a85a", ripe: "#d3a24a" },
  cevada: { young: "#93ad5e", ripe: "#c7ad5c" },
  milho: { young: "#6d9c52", ripe: "#dfb84a" },
  legumes: { young: "#5f8f4e", ripe: "#86a04e" },
  vinhedo: { young: "#6d8452", ripe: "#7d5468" },
  ervas: { young: "#7cab7c", ripe: "#aec48c" },
  pastagem: { young: "#93b06a", ripe: "#bcb06e" },
  arroz: { young: "#8ab86e", ripe: "#e2d18c" },
  batata: { young: "#779a5c", ripe: "#ac8a5e" },
  mandioca: { young: "#6d945e", ripe: "#948052" },
  sorgo: { young: "#93a85c", ripe: "#c47e44" },
  algodao: { young: "#7c9c5e", ripe: "#f0e6d0" },
  cana: { young: "#7cab5c", ripe: "#b4c06e" },
  cafe: { young: "#4e7d4c", ripe: "#a84a3e" },
  olival: { young: "#869a74", ripe: "#67784a" },
  girassol: { young: "#7c9c56", ripe: "#eec24e" },
  tamaras: { young: "#6d9c64", ripe: "#d18a44" },
};

export type RoofStyle = "terracota" | "palha" | "ardosia" | "pedra" | "cobre";

// Telhado de cada construção do catálogo (44): terracota manda,
// palha nas obras rurais, ardósia azul/pedra nas de pedra e cobre
// turquesa nas de água. data.ts espelha `roof`; o estilo diz como
// o render risca as fileiras por cima. A cor assada sai saturada
// por flatColor() no roofSlope, sem dessincronizar data.ts.
export const BUILDING_ROOF_PARCHMENT: Record<string, { roof: string; style: RoofStyle }> = {
  casa: { roof: "#b45f3c", style: "terracota" },
  poco: { roof: "#66707c", style: "ardosia" },
  "barril-chuva": { roof: "#7d9a9e", style: "cobre" },
  "cisterna-chuva": { roof: "#5f8a8c", style: "cobre" },
  patio: { roof: "#a07c4e", style: "palha" },
  lenhadora: { roof: "#8a6844", style: "palha" },
  pedreira: { roof: "#8d8474", style: "pedra" },
  serraria: { roof: "#a07c4e", style: "palha" },
  taverna: { roof: "#a85638", style: "terracota" },
  celeiro: { roof: "#b08a4e", style: "palha" },
  armazem: { roof: "#96754e", style: "palha" },
  mercado: { roof: "#c08a3e", style: "terracota" },
  quartel: { roof: "#8a5a44", style: "terracota" },
  templo: { roof: "#bfa04e", style: "terracota" },
  oficina: { roof: "#66707c", style: "ardosia" },
  canais: { roof: "#4f8a94", style: "cobre" },
  aqueduto: { roof: "#5f8a94", style: "cobre" },
  muralha: { roof: "#8d8474", style: "pedra" },
  estufa: { roof: "#8fb3a0", style: "cobre" },
  hospital: { roof: "#e3d7bd", style: "terracota" },
  moinho: { roof: "#b45f3c", style: "terracota" },
  biblioteca: { roof: "#5d6a8a", style: "ardosia" },
  porto: { roof: "#4f7d8a", style: "cobre" },
  curral: { roof: "#a07c4e", style: "palha" },
  queijaria: { roof: "#d3ae54", style: "palha" },
  torre: { roof: "#b45f3c", style: "terracota" },
  forja: { roof: "#6b4a3a", style: "ardosia" },
  ferraria: { roof: "#565660", style: "ardosia" },
  padaria: { roof: "#c48a4e", style: "terracota" },
  cervejaria: { roof: "#a87c3e", style: "terracota" },
  tecelagem: { roof: "#7d5a72", style: "terracota" },
  farol: { roof: "#b0503f", style: "terracota" },
  espantalho: { roof: "#d9ba6a", style: "palha" },
  composteira: { roof: "#7d9a5c", style: "palha" },
  colmeia: { roof: "#e0b04e", style: "palha" },
  "caixa-entregas": { roof: "#b06a42", style: "terracota" },
  "fazenda-galpao": { roof: "#a85638", style: "terracota" },
  joalheria: { roof: "#7d5a72", style: "ardosia" },
  estabulo: { roof: "#8a6844", style: "palha" },
  fundicao: { roof: "#4f4038", style: "ardosia" },
  "centro-treinamento": { roof: "#8a5a44", style: "terracota" },
  "praca-fonte": { roof: "#5f8a94", style: "cobre" },
  escola: { roof: "#5d6a8a", style: "ardosia" },
  "portao-muralha": { roof: "#6e6258", style: "pedra" },
  "posto-fronteira": { roof: "#8a6844", style: "palha" },
  "casa-moeda": { roof: "#b08d4a", style: "cobre" },
};

export const roofStyleOf = (buildingType: string): RoofStyle =>
  BUILDING_ROOF_PARCHMENT[buildingType]?.style ?? "terracota";
// ------------------------------------------------ resolução de bake
// CONTRATO DE NITIDEZ (Canvas + Pixi). Causa do print borrado: o
// terreno assava a ~1,15px por unidade de mundo a partir de um
// raster de 2px por célula de 10 unidades (64px esticados para
// 320+), com smoothing "high" — cada célula virava gradiente
// lavado e a água, listras verticais blocadas. Entidades assavam
// a 2x mesmo com scale de tela >2 (DPR do celular até ~2,6), ou
// seja, textura menor que o pixel final, esticada pelo GPU/Canvas.
// Regra nova: bake >= pixels finais na tela, com teto de memória.
// Frente Pixi: consuma spriteResolutionForZoom(scale, w, h) (ou
// Renderer.bakeScaleFor, que já delega para cá) e
// chunkBakeScale(lod, bucket); NÃO rebaixe estes pisos.
export const BAKE_SCALE = {
  /** piso de entidade: nunca assar abaixo de 3x a unidade de mundo */
  entityMin: 3,
  /** teto de entidade no zoom máximo de construção */
  entityMax: 7,
  /** maior lado de uma textura de entidade (memória/LRU) */
  entityMaxPx: 1024,
  /** chunk de terreno/overlay por LOD (0 longe, 1 médio, 2 perto) */
  chunkByLod: [1.05, 1.8, 2.45] as readonly number[],
  /** acréscimo por faixa de zoom próximo (bucket 0..3) */
  chunkBucketStep: 0.55,
  /** teto do chunk: 320 un. -> ~1312px, só nos visíveis no zoom máx;
   *  piso LOD1 1.8 >= scale*res (~1.6) do zoom padrão no celular */
  chunkMax: 4.1,
} as const;

/** Resolução de sprite de entidade para o scale de tela vigente:
 *  acompanha scale×DPR típico (celular ~1,5) sem esticar textura
 *  pequena; teto por maior lado para obra grande não explodir. */
export function spriteResolutionForZoom(
  scale: number, w: number, h: number, qualityK = 1,
): number {
  // qualityK (governador adaptativo, 0.55..1): bake menor nos
  // degraus baixos — descer o bake é o primeiro alívio, sem
  // tocar na geometria. Quantizado em 0,5: a chave de cache não muda
  // a cada micro-ajuste do governador (sem rebake em cascata).
  const q = Math.max(0.5, Math.min(1, qualityK));
  const base = scale <= 0.9 ? 3 : scale <= 1.6 ? 4
    : scale <= 2.6 ? 5 : scale <= 4 ? 6 : BAKE_SCALE.entityMax;
  const want = Math.round(base * (0.62 + 0.38 * q) * 2) / 2;
  const floor = q >= 0.95 ? BAKE_SCALE.entityMin : 2;
  const cap = Math.floor(BAKE_SCALE.entityMaxPx / Math.max(1, w, h));
  return Math.max(floor, Math.min(want, Math.max(floor, cap)));
}

/** Resolução do chunk assado (terreno/overlay) por LOD + zoom. */
export function chunkBakeScale(
  lod: number, bucket: number, qualityK = 1,
): number {
  const q = Math.max(0.5, Math.min(1, qualityK));
  const base = BAKE_SCALE.chunkByLod[lod] ?? BAKE_SCALE.chunkByLod[1]!;
  const full = Math.min(BAKE_SCALE.chunkMax,
    base + Math.max(0, bucket) * BAKE_SCALE.chunkBucketStep);
  // nos degraus baixos o chunk assa menor (o cache antigo continua
  // servindo; só chunk novo nasce mais barato): LOD1 ~1,55 em vez de 1,8
  // (-26% de pixels/textura) e continua acima dos px de tela do
  // zoom padrão do celular (scale 0,63 x backing 2,0 = 1,26).
  return Math.round(full * (0.58 + 0.42 * q) * 20) / 20;
}

// -------------------------------------------- pintura do terreno
// Cores CHAPADAS do terreno/água (camada do render): grama verde
// viva, rio/mar turquesa, areia quente, montanha azul-cinza.
// BIOME_PARCHMENT_COLORS continua espelhando data.ts (contrato
// testado); quem pinta o chunk usa ESTA tabela em faixas planas
// (posterizadas, sem grão nem véu), então o mundo ganha a cor da
// referência sem dessincronizar regra/minimapa.
// Terreno/água nos valores ORIGINAIS: biomas terrosos de data.ts
// (mesmos de BIOME_PARCHMENT_COLORS) e rio do drawRiver original
// (raso #79c2cf, meio #4da3b8, canal #2f7f9c, areia #ecd9a4).
export const TERRAIN_PAINT: Record<string, string> = {
  oceano: "#4f8f9a", praia: "#ecd9ac", rio: "#63b3b8", lago: "#6fb6b4",
  delta: "#9dbb6e", pradaria: "#a9bf72", floresta: "#6d9455",
  "floresta-antiga": "#527a48", taiga: "#5f8570", selva: "#5c8f57",
  savana: "#d9be7d", deserto: "#ecd3a0", pantano: "#8ba06e",
  colinas: "#97b96a", montanha: "#b3a58c", "picos-gelados": "#f0ead8",
  tundra: "#bcc0a4",
};
export const WATER_PAINT = {
  deep: "#2f7f9c", mid: "#4da3b8", shallow: "#79c2cf",
  foam: "#beebf0", sand: "#ecd9a4", wetSand: "#c4a86e",
  ink: "rgba(47,127,156,0.55)",
} as const;

/** Satura/aprofunda um hex mantendo o matiz (cor chapada viva). */
export function saturateHex(hex: string, amount = 0.35, darken = 0.06): string {
  const [r, g, b] = hexRgb(hex);
  const gray = 0.299 * r + 0.587 * g + 0.114 * b;
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(
    (gray + (v - gray) * (1 + amount)) * (1 - darken))));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}

/** Saturação HSL-ish 0..1 de um hex (auditoria/teste de paleta). */
export function hexSaturation(hex: string): number {
  const [r, g, b] = hexRgb(hex).map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  return max === 0 ? 0 : (max - min) / max;
}

// --------------------------------- auditoria de sprites (folhas)
// FOLHA DE SPRITES: cada item das referências em maloria-design/
// tem aqui os traços que o desenho procedural DEVE entregar
// (silhueta, telhado/material, cor, detalhe reconhecível). O teste
// tests/sprite-redesign.test.ts confere o catálogo inteiro contra
// data.ts (44 construções, 15 minérios) e as listas de profissões/
// animais/natureza/transporte; item sem traço = regressão.
export const BUILDING_SPRITE_AUDIT: Record<string, readonly string[]> = {
  casa: ["enxaimel", "telha-terracota-individual", "chamine-pedra", "porta-arco", "janela-cruzeta", "floreira", "lenha"],
  poco: ["aro-pedra", "telhadinho-ardosia", "roldana", "balde", "corda"],
  "barril-chuva": ["barril-tabuas", "aros-ferro", "calha-cobre", "agua-turquesa"],
  "cisterna-chuva": ["tanque-pedra", "tampa-cobre", "calha", "nivel-agua"],
  patio: ["cerca", "chao-terra-batida", "feno", "cocho"],
  lenhadora: ["pilha-toras", "toco-machado", "telha-palha"],
  pedreira: ["rocha-facetada", "blocos-cortados", "guindaste-madeira"],
  serraria: ["serra-circular", "tabuas-empilhadas", "toras"],
  taverna: ["enxaimel", "letreiro-caneca", "barris", "mesa-fora", "lamparina"],
  celeiro: ["portao-duplo", "feno", "telha-palha", "silo"],
  armazem: ["portao-carga", "sacos", "caixas", "roldana"],
  mercado: ["toldo-listrado", "banca-frutas", "caixotes", "balanca"],
  quartel: ["muralha-pedra", "estandarte", "alvo-treino", "lancas"],
  templo: ["torre-pedra", "pinaculo-azul-ardosia", "sino", "vitral-arco", "cruz-dourada"],
  oficina: ["bancada", "engrenagem", "ferramentas", "telha-ardosia"],
  canais: ["canal-turquesa", "comporta", "margem-pedra"],
  aqueduto: ["arcos-pedra", "calha-agua", "pilares"],
  muralha: ["pedra-fiadas", "ameias", "torre", "estandarte"],
  estufa: ["vidro-cobre", "plantas-dentro", "estrutura-ferro"],
  hospital: ["parede-clara", "cruz-vermelha", "janelas-acesas"],
  moinho: ["roda-agua", "telha-terracota", "sacos-farinha", "canal"],
  biblioteca: ["telha-ardosia-azul", "janela-arco", "livros", "torre-relogio"],
  porto: ["pier-tabuas", "barco-vela", "guindaste", "barris", "farolzinho"],
  curral: ["cerca-dupla", "cocho", "feno", "portao"],
  queijaria: ["telha-palha", "queijos-redondos", "prateleira"],
  torre: ["pedra-fiadas", "telhado-conico-terracota", "bandeira", "janela-flecha"],
  forja: ["fornalha-fogo", "bigorna", "chamine", "carvao"],
  ferraria: ["fornalha", "bigorna", "ferraduras", "martelo", "telha-ardosia"],
  padaria: ["forno", "paes", "chamine", "toldo"],
  cervejaria: ["barris", "tanque-cobre", "canecas", "chamine"],
  tecelagem: ["tear", "tecidos-coloridos", "fios"],
  farol: ["torre-listrada", "lampada", "feixe-luz", "rochas"],
  espantalho: ["chapeu-palha", "camisa-xadrez", "corvo", "palha"],
  composteira: ["caixa-tabuas", "folhas", "minhocas-terra"],
  colmeia: ["caixas-amarelas", "abelhas", "flores"],
  "caixa-entregas": ["caixa-madeira", "cartas", "selo"],
  "fazenda-galpao": ["telha-terracota", "portao-duplo", "feno", "carroca"],
  joalheria: ["vitrine-gemas", "telha-ardosia-roxa", "letreiro-gema"],
  estabulo: ["baias", "feno", "ferradura", "cerca"],
  fundicao: ["forno-alto", "chamine-fumaca", "lingotes", "escoria"],
  "centro-treinamento": ["alvos", "bonecos-palha", "racks-espadas", "estandartes"],
  "praca-fonte": ["fonte-pedra", "jatos-agua", "bancos", "lamparinas", "calcamento"],
  escola: ["telha-ardosia-azul", "quadro", "sino", "janelas"],
  "portao-muralha": ["duas-torres", "portao-arco", "grade-ferro", "estandartes"],
  "posto-fronteira": ["torre-vigia", "cancela", "estandarte", "balanca-pedagio"],
  "casa-moeda": ["telha-dourada", "moeda-gigante", "forno-cunhagem", "cofre"],
};
export const NPC_SPRITE_AUDIT: Record<string, readonly string[]> = {
  agricultor: ["chapeu-palha", "enxada", "camisa-clara", "cesta"],
  lenhador: ["machado-ombro", "camisa-xadrez-vermelha", "barba"],
  mineiro: ["picareta-ombro", "capacete-lamparina", "bolsa-minerio"],
  construtor: ["martelo", "avental", "tabua-ombro"],
  ferreiro: ["martelo", "avental-couro", "ferradura"],
  escriba: ["tunica-azul", "pergaminho", "pena"],
  sacerdote: ["tunica-creme", "cajado", "simbolo-sol"],
  comerciante: ["colete", "bolsa-moedas", "carroca-mao"],
  soldado: ["lanca", "escudo-redondo", "cota-malha", "elmo"],
  morador: ["tunica", "cinto", "bolsa"],
  crianca: ["lenco-vermelho", "bola", "menor-escala"],
  vaqueiro: ["chapeu-largo", "laco", "botas"],
  pescador: ["vara-pesca", "chapeu", "cesta-peixes"],
};
export const ANIMAL_SPRITE_AUDIT: Record<string, readonly string[]> = {
  vacas: ["manchas", "chifres", "focinho-rosa", "ubere"],
  ovelhas: ["la-enrolada", "cara-escura"],
  cabras: ["chifres-curvos", "barba"],
  porcos: ["focinho-disco", "rabo-enrolado", "rosa"],
  galinhas: ["crista-vermelha", "bico", "penas-cauda"],
  cavalos: ["crina", "cauda-longa", "cascos"],
  cervos: ["galhada", "manchas-claras"],
  cachorros: ["orelha-caida", "manchas", "rabo-alto"],
  pato: ["cabeca-verde", "bico-amarelo", "colar-branco"],
  lobo: ["pelagem-cinzenta", "focinho-longo", "cauda-espessa"],
};
export const ORE_SPRITE_AUDIT: Record<string, readonly string[]> = {
  carvao: ["nuggets-pretos-foscos", "rocha-marrom"],
  cobre: ["nuggets-laranja", "patina-turquesa"],
  estanho: ["cristais-prata-claros"],
  ferro: ["rocha-ferrugem", "veios-laranja"],
  chumbo: ["cubos-cinza-azulados"],
  zinco: ["cristais-cinza-claros"],
  niquel: ["cristais-esverdeados"],
  prata: ["cristais-brilhantes"],
  ouro: ["nuggets-dourados", "veio-ouro"],
  platina: ["cristais-brancos"],
  ametista: ["cristais-violeta-pontudos"],
  topazio: ["cristais-dourados-pontudos"],
  rubi: ["cristais-vermelhos"],
  esmeralda: ["cristais-verdes", "musgo-montanha"],
  diamante: ["cristais-azul-claros", "boca-caverna"],
};
export const NATURE_SPRITE_AUDIT: Record<string, readonly string[]> = {
  arvore: ["copa-redonda-chapada", "sombra-unica", "contorno-uniforme", "tronco", "frutas-flores"],
  pinheiro: ["camadas-agulha", "tronco", "neve-inverno"],
  arbusto: ["copa-redonda-chapada", "frutinhas", "sombra-unica"],
  rocha: ["duas-faces-chapadas", "contorno-uniforme", "musgo"],
  montanha: ["faces-azul-cinza", "neve-branca-cume", "contorno-uniforme", "pinheiros-sope"],
  rio: ["turquesa-chapado", "margem-areia", "correnteza-branca-curva", "espuma"],
  mar: ["turquesa-profundo", "espuma-costa", "reflexo"],
  caminho: ["terra-batida", "sulcos-carroca", "pedrinhas", "borda-tinta"],
  campo: ["sulcos", "fileiras-cultura", "cerca"],
  ponte: ["tabuas", "guarda-corpo", "pilares-pedra", "arco"],
  carroca: ["rodas-raiadas", "caixa-tabuas", "carga-sacos", "cavalo"],
  cerca: ["postes-chapeu", "travessas", "cantos-escorados", "portao-duplo-entreaberto"],
  muralha: ["paliçada-estacas-pontudas", "torres-pedra-telhado-terracota",
    "portao-sul-duas-torres", "portao-norte", "estandarte-verde", "folhas-x-entreabertas"],
  "casa-central": ["telha-terracota-individual", "enxaimel", "chamine-pedra",
    "bandeira-verde-arvore-dourada", "canteiros-floridos", "lenha-barril"],
};


// ------------------------------------------------------------- cores
export function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16) || 0,
    parseInt(h.slice(2, 4), 16) || 0,
    parseInt(h.slice(4, 6), 16) || 0,
  ];
}

export function mixHex(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexRgb(a);
  const [r2, g2, b2] = hexRgb(b);
  const k = Math.max(0, Math.min(1, t));
  const c = (u: number, v: number) => Math.round(u + (v - u) * k);
  return `rgb(${c(r1, r2)},${c(g1, g2)},${c(b1, b2)})`;
}

/**
 * Bloco estilo Minecraft do render.ts ORIGINAL (restaurado):
 * face da frente, topo mais claro e lado na sombra — é o tijolo
 * visual de NPC, árvore, bicho e obra quadrados. Item novo do
 * mundo deve nascer daqui (e de fillRect quadrado), não de forma
 * redonda/cápsula. `depth` é a altura da face do topo.
 */
export function originalBox(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number,
  color: string, depth = 3,
): void {
  ctx.fillStyle = mixHex(color, "#ffffff", 0.22); // topo
  ctx.fillRect(x, y - depth, w, depth);
  ctx.fillStyle = color; // frente
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = mixHex(color, "#1e1408", 0.26); // lado na sombra
  ctx.fillRect(x + w - Math.max(2, w * 0.2), y, Math.max(2, w * 0.2), h);
  ctx.strokeStyle = "rgba(43,30,18,0.4)";
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y - depth + 0.5, w - 1, h + depth - 1);
}

export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

// --------------------------------------- cor chapada + 1 sombra
// O coração da identidade vetorial: qualquer cor que o desenho
// procedural já escolhia (pelagem, roupa, telhado de data.ts,
// cultura) sai daqui saturada e chapada, e a sombra dela é UMA
// cor derivada — sem véu translúcido, sem grão, sem segunda luz.
// Resultado em cache por cor: o bake repete as mesmas cores
// milhares de vezes e não paga conversão HSL por sprite.
type Rgb = [number, number, number];
function parseColor(color: string): Rgb | null {
  if (color.startsWith("#") && color.length >= 7) return hexRgb(color);
  const m = /rgba?\(\s*(\d+)\D+(\d+)\D+(\d+)/.exec(color);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0))
    : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, sat, l];
}
function hslCss(h: number, sat: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * sat;
  const x = c * (1 - Math.abs(((h * 6) % 2) - 1));
  const m = l - c / 2;
  const seg = Math.floor(h * 6) % 6;
  const rgb: Rgb = seg === 0 ? [c, x, 0] : seg === 1 ? [x, c, 0]
    : seg === 2 ? [0, c, x] : seg === 3 ? [0, x, c]
    : seg === 4 ? [x, 0, c] : [c, 0, x];
  const v = (n: number) => Math.max(0, Math.min(255, Math.round((n + m) * 255)));
  return `rgb(${v(rgb[0])},${v(rgb[1])},${v(rgb[2])})`;
}
const flatCache = new Map<string, string>();
function flatCached(key: string, make: () => string): string {
  const hit = flatCache.get(key);
  if (hit) return hit;
  const out = make();
  if (flatCache.size > 512) flatCache.clear();
  flatCache.set(key, out);
  return out;
}
/** Cor chapada saturada da referência (cinza continua cinza). */
export function flatColor(color: string): string {
  return flatCached(`f:${color}`, () => {
    const rgb = parseColor(color);
    if (!rgb) return color;
    const [h, sat, l] = rgbToHsl(rgb);
    const s2 = sat < 0.08 ? sat : Math.min(0.92, sat * 1.28 + 0.05);
    return hslCss(h, s2, Math.max(0.07, Math.min(0.94, l)));
  });
}
/** A ÚNICA sombra da forma: mesma cor, mais funda e saturada. */
export function flatShade(color: string, k = 0.24): string {
  return flatCached(`s:${color}:${k.toFixed(2)}`, () => {
    const rgb = parseColor(color);
    if (!rgb) return color;
    const [h, sat, l] = rgbToHsl(rgb);
    const s2 = sat < 0.08 ? sat : Math.min(0.94, sat * 1.3 + 0.06);
    return hslCss(h, s2, Math.max(0.05, l * (1 - k)));
  });
}
/** Realce chapado (copa no topo, neve, espuma): sobe a luz só. */
export function flatTint(color: string, k = 0.28): string {
  return flatCached(`t:${color}:${k.toFixed(2)}`, () => {
    const rgb = parseColor(color);
    if (!rgb) return color;
    const [h, sat, l] = rgbToHsl(rgb);
    const s2 = sat < 0.08 ? sat : Math.min(0.92, sat * 1.2 + 0.04);
    return hslCss(h, s2, Math.min(0.95, l + (0.95 - l) * k));
  });
}

// Hash determinístico barato 0..1 (textura de papel, variação de
// copa/pedra): mesmo ponto = mesmo valor em qualquer chunk/quadro,
// então não há costura nem cintilação entre bakes vizinhos.
export function paperHash(x: number, y: number, seed = 0): number {
  let h = Math.imul(Math.round(x * 8) + seed * 101, 374761393)
    ^ Math.imul(Math.round(y * 8) - seed * 57, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ------------------------------------------- continuidade de animação
// Envelope de ciclo: 0 nas pontas, 1 no meio. Toda animação que
// reinicia por módulo (fumaça, argola de água, gota) multiplica o
// alpha por isto — o reinício acontece invisível, sem teleporte.
export const cycleEnvelope = (phase: number): number => {
  const p = phase - Math.floor(phase);
  return Math.sin(Math.PI * p);
};

export const modPositive = (v: number, m: number): number =>
  m <= 0 ? 0 : ((v % m) + m) % m;

// Fase da correnteza: posição (em unidades de mundo ao longo do rio)
// da marca `index` no tempo `time`. Função contínua de time e do
// índice: ds/dt = speed > 0 (rio abaixo, na direção do caminho
// nascente→foz); o único "salto" é o wrap foz→nascente, onde o
// envelope de alpha é zero dos dois lados — nada pisca nem costura,
// e chunk nenhum entra na conta (a fase é do rio inteiro).
export function currentMark(
  index: number, spacing: number, totalLength: number,
  time: number, speed: number,
): { s: number; alpha: number } {
  if (totalLength <= 0 || spacing <= 0) return { s: 0, alpha: 0 };
  const s = modPositive(index * spacing + time * speed, totalLength);
  const edge = Math.min(1, Math.min(s, totalLength - s) / (spacing * 1.6));
  return { s, alpha: Math.pow(Math.max(0, edge), 0.7) };
}

export const currentMarkCount = (spacing: number, totalLength: number): number =>
  spacing <= 0 ? 0 : Math.max(1, Math.ceil(totalLength / spacing));

// ------------------------------------------------- helpers de desenho
type Ctx = CanvasRenderingContext2D;

// (Legado) Grão como função das coordenadas do MUNDO: mantido só
// como matemática determinística; a pintura vetorial não usa. A
// mancha de
// aquarela é ruído suave interpolado — amostrar o mesmo ponto a
// partir de qualquer chunk dá o mesmo desenho, sem emenda, sem
// repetição óbvia e sem corte na borda. Só entra no bake.
export interface PaperSpeckle { x: number; y: number; v: number; fiber: boolean }

export function paperSpeckles(
  x0: number, y0: number, x1: number, y1: number, lod: number,
): PaperSpeckle[] {
  const cell = lod === 0 ? 17 : lod === 1 ? 13 : 10;
  const out: PaperSpeckle[] = [];
  const cx0 = Math.floor(x0 / cell), cx1 = Math.floor(x1 / cell);
  const cy0 = Math.floor(y0 / cell), cy1 = Math.floor(y1 / cell);
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const v = paperHash(cx * cell, cy * cell, 7);
      if (v > 0.78) continue; // respiro: nem toda célula tem grão
      const x = cx * cell + paperHash(cx, cy, 17) * cell;
      const y = cy * cell + paperHash(cy, cx, 19) * cell;
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      out.push({ x, y, v, fiber: v > 0.55 });
    }
  }
  return out;
}

// Mancha larga de aquarela: ruído de valor bilinear (suave) sobre
// rede do mundo — contínua em qualquer fronteira de chunk.
export function paperWashValue(x: number, y: number): number {
  const cell = 190;
  const gx = Math.floor(x / cell), gy = Math.floor(y / cell);
  const fx = x / cell - gx, fy = y / cell - gy;
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const sx = smooth(fx), sy = smooth(fy);
  const a = paperHash(gx * cell, gy * cell, 11);
  const b = paperHash((gx + 1) * cell, gy * cell, 11);
  const c = paperHash(gx * cell, (gy + 1) * cell, 11);
  const d = paperHash((gx + 1) * cell, (gy + 1) * cell, 11);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

// Textura de papel REMOVIDA na identidade vetorial: terreno
// chapado não tem grão. A função fica (assinatura estável p/ o
// render) mas não pinta nada — era o item mais caro do bake de
// chunk (gradientes + ~800 grãos por chunk de 320 un.).
// paperSpeckles/paperWashValue seguem exportados só como
// matemática determinística testada; nenhum desenho os usa.
export function paperTexture(
  _ctx: Ctx, _x0: number, _y0: number, _x1: number, _y1: number,
  _lod: number,
): void {
  // chapado de propósito: nada aqui
}

// Fase de clima (rajada, banco de névoa, areia): posição contínua no
// tempo com fade nas pontas do wrap — entra e sai sem piscar.
export function weatherPhase(
  time: number, speed: number, span: number, offset: number, fade = 90,
): { pos: number; alpha: number } {
  if (span <= 0) return { pos: 0, alpha: 0 };
  const pos = modPositive(offset + time * speed, span);
  const edge = Math.min(pos, span - pos);
  return { pos, alpha: Math.max(0, Math.min(1, edge / Math.max(1, fade))) };
}

// Mancha de solo chapada: UMA elipse plana translúcida (antes:
// 3 véus desencontrados). Nome antigo mantido p/ os chamadores.
export function watercolorWash(
  ctx: Ctx, x: number, y: number, rx: number, ry: number,
  color: string, _seed = 0, alpha = 0.5,
): void {
  const rgb = parseColor(flatColor(color));
  ctx.fillStyle = rgb
    ? `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha.toFixed(3)})` : color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

// Hachura (legado, sem chamador no desenho vetorial): linhas
// paralelas dentro do clip atual, com teto de quantidade.
export function inkHatch(
  ctx: Ctx, x: number, y: number, w: number, h: number,
  angle: number, gap: number, color: string, width = 1.1,
): void {
  if (gap <= 0) return;
  const diag = Math.hypot(w, h);
  // teto de linhas: hachura é legado (montanha/rocha não usam
  // mais); se algum chamador voltar, nunca vira custo aberto
  gap = Math.max(gap, diag / 14);
  const dx = Math.cos(angle), dy = Math.sin(angle);
  const nx = -dy, ny = dx;
  const cx = x + w / 2, cy = y + h / 2;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let d = -diag / 2; d <= diag / 2; d += gap) {
    ctx.moveTo(cx + nx * d - dx * diag / 2, cy + ny * d - dy * diag / 2);
    ctx.lineTo(cx + nx * d + dx * diag / 2, cy + ny * d + dy * diag / 2);
  }
  ctx.stroke();
}

// Copa redonda vetorial (árvore/arbusto da referência): UM
// círculo chapado saturado, UMA sombra em crescente na base, UM
// realce redondo no topo e o contorno marrom uniforme por cima.
// Antes: 9 lóbulos com contorno + 16 arcos de folha + 2 arcos de
// luz/sombra (~38 operações); agora são 4 fills + 1 stroke, e a
// silhueta lê melhor de longe (LOD/cache agradecem).
export function roundCanopy(
  ctx: Ctx, x: number, y: number, r: number,
  base: string, light: string, dark: string, seed = 0,
): void {
  const jx = (paperHash(seed, 3.7, 29) - 0.5) * r * 0.22;
  ctx.fillStyle = flatColor(base);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  // sombra única: crescente na parte de baixo do círculo
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = flatShade(dark, 0.08);
  ctx.beginPath();
  ctx.ellipse(x, y + r * 0.78, r * 1.02, r * 0.52, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // realce redondo no topo (folha clara da folha de sprites)
  ctx.fillStyle = flatTint(light, 0.12);
  ctx.beginPath();
  ctx.arc(x - r * 0.3 + jx, y - r * 0.38, r * 0.42, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = VECTOR.outline;
  ctx.lineWidth = Math.max(VECTOR.outlineMin,
    Math.min(VECTOR.outlineMax, r * 0.09));
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
}

// Água de telhado vetorial (casa/igreja da folha): trapézio
// chapado saturado, UM plano de sombra à direita, fileiras de
// telha como linhas simples agrupadas num path só e cumeeira
// como uma barra arredondada. Antes: cada telha era fill+2
// strokes com clip (100+ operações por telhado); agora ~7.
// Palha = fios verticais agrupados; pedra/ardósia/cobre mudam só
// o espaçamento das juntas.
export function roofSlope(
  ctx: Ctx, cx: number, ridgeY: number, eaveY: number,
  ridgeHalf: number, eaveHalf: number, color: string, style: RoofStyle,
): void {
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(cx - eaveHalf, eaveY);
    ctx.lineTo(cx - ridgeHalf, ridgeY);
    ctx.lineTo(cx + ridgeHalf, ridgeY);
    ctx.lineTo(cx + eaveHalf, eaveY);
    ctx.closePath();
  };
  ctx.fillStyle = flatColor(color);
  path();
  ctx.fill();
  // sombra única: plano direito do telhado
  ctx.fillStyle = flatShade(color, 0.26);
  ctx.beginPath();
  ctx.moveTo(cx + ridgeHalf * 0.25, ridgeY);
  ctx.lineTo(cx + ridgeHalf, ridgeY);
  ctx.lineTo(cx + eaveHalf, eaveY);
  ctx.lineTo(cx + eaveHalf * 0.3, eaveY);
  ctx.closePath();
  ctx.fill();
  // fileiras/juntas num path só (sem clip: as linhas nascem e
  // morrem dentro do trapézio pela interpolação da largura)
  const hgt = Math.max(1, eaveY - ridgeY);
  ctx.strokeStyle = "rgba(74,44,20,0.45)";
  ctx.lineWidth = 1.3;
  ctx.lineCap = "round";
  ctx.beginPath();
  if (style === "palha") {
    for (let fx = -eaveHalf + 3; fx < eaveHalf - 2; fx += 5.5) {
      const t = Math.abs(fx) / Math.max(1, eaveHalf);
      ctx.moveTo(cx + fx * (ridgeHalf / Math.max(1, eaveHalf)) * 0.9,
        ridgeY + hgt * t * 0.55);
      ctx.lineTo(cx + fx, eaveY - 1);
    }
  } else {
    const rows = Math.max(2, Math.min(5, Math.round(hgt / 7)));
    const joint = style === "pedra" ? 15 : style === "ardosia" ? 11 : 9.5;
    for (let i = 1; i < rows; i++) {
      const t = i / rows;
      const yy = ridgeY + hgt * t;
      const half = ridgeHalf + (eaveHalf - ridgeHalf) * t;
      ctx.moveTo(cx - half + 1, yy);
      ctx.lineTo(cx + half - 1, yy);
      const off = (i % 2) * joint * 0.5;
      for (let fx = -half + off + joint; fx < half - 2; fx += joint) {
        ctx.moveTo(cx + fx, yy);
        ctx.lineTo(cx + fx, Math.min(eaveY - 1, yy + hgt / rows));
      }
    }
  }
  ctx.stroke();
  // beiral: faixa de sombra fina + contorno uniforme
  ctx.fillStyle = "rgba(74,44,20,0.28)";
  ctx.fillRect(cx - eaveHalf, eaveY - 3, eaveHalf * 2, 3);
  ctx.strokeStyle = VECTOR.outline;
  ctx.lineWidth = VECTOR.outlineWidth;
  ctx.lineJoin = "round";
  path();
  ctx.stroke();
  // cumeeira: uma barra arredondada (antes: arco por telha)
  if (ridgeHalf > 3) {
    ctx.fillStyle = flatShade(color, 0.18);
    ctx.beginPath();
    ctx.roundRect(cx - ridgeHalf - 1, ridgeY - 3.4,
      ridgeHalf * 2 + 2, 5, 2.5);
    ctx.fill();
    ctx.strokeStyle = VECTOR.outline;
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }
}

// Parede vetorial: creme chapado (parede da folha de sprites),
// UMA faixa de sombra à direita e enxaimel simples agrupado num
// path só — sem grão, sem clip. Pedra (timber=false): fiadas
// horizontais com juntas, também num path só.
export function creamWall(
  ctx: Ctx, x: number, y: number, w: number, h: number,
  fill: string = PARCHMENT.wallCream, timber = true,
): void {
  ctx.fillStyle = flatTint(fill, 0.1);
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 3);
  ctx.fill();
  // sombra única à direita (inset p/ não vazar do canto redondo)
  ctx.fillStyle = flatShade(fill, 0.16);
  ctx.fillRect(x + w * 0.78, y + 2, w * 0.22 - 2, h - 4);
  ctx.lineCap = "round";
  if (timber) {
    ctx.strokeStyle = PARCHMENT.timberDark;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x + 2, y + 1.6); ctx.lineTo(x + w - 2, y + 1.6);
    ctx.moveTo(x + 2, y + h - 1.6); ctx.lineTo(x + w - 2, y + h - 1.6);
    ctx.moveTo(x + 2.4, y); ctx.lineTo(x + 2.4, y + h);
    ctx.moveTo(x + w - 2.4, y); ctx.lineTo(x + w - 2.4, y + h);
    const posts = Math.max(1, Math.round(w / 30));
    for (let i = 1; i < posts; i++) {
      const px = x + (w / posts) * i;
      ctx.moveTo(px, y + 2); ctx.lineTo(px, y + h - 2);
    }
    ctx.moveTo(x + 2, y + h * 0.44); ctx.lineTo(x + w - 2, y + h * 0.44);
    ctx.stroke();
  } else {
    ctx.strokeStyle = "rgba(74,60,44,0.5)";
    ctx.lineWidth = 1.3;
    const rows = Math.max(2, Math.min(4, Math.round(h / 10)));
    ctx.beginPath();
    for (let i = 1; i < rows; i++) {
      const yy = y + (h / rows) * i;
      ctx.moveTo(x + 2, yy); ctx.lineTo(x + w - 2, yy);
      for (let fx = (i % 2) * 9 + 9; fx < w - 4; fx += 18) {
        ctx.moveTo(x + fx, yy - h / rows + 1);
        ctx.lineTo(x + fx, yy - 1);
      }
    }
    ctx.stroke();
  }
  ctx.strokeStyle = VECTOR.outline;
  ctx.lineWidth = VECTOR.outlineWidth;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 3);
  ctx.stroke();
}

// Rocha vetorial: polígono definido com DUAS faces chapadas
// (clara à esquerda, sombra à direita), uma fratura, musgo no
// topo e contorno uniforme — sem hachura nem cascalho miúdo.
export function inkRock(
  ctx: Ctx, x: number, y: number, w: number, h: number,
  base: string = PARCHMENT.stone, seed = 0,
): void {
  const j = (i: number) => (paperHash(seed, i * 11.7, 41) - 0.5) * 0.14;
  const apexX = x + w * (0.02 + j(1));
  const pts: [number, number][] = [
    [x - w / 2, y], [x - w * (0.38 + j(2)), y - h * 0.6],
    [x - w * 0.14, y - h * 0.92], [apexX, y - h],
    [x + w * (0.34 + j(3)), y - h * 0.78], [x + w / 2, y - h * 0.32],
    [x + w * 0.42, y],
  ];
  const path = () => {
    ctx.beginPath();
    pts.forEach(([px, py], i) =>
      (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.closePath();
  };
  // face clara (esquerda) chapada
  ctx.fillStyle = flatTint(base, 0.22);
  path();
  ctx.fill();
  // sombra única (direita), recortada na silhueta
  ctx.save();
  path();
  ctx.clip();
  ctx.fillStyle = flatShade(base, 0.3);
  ctx.beginPath();
  ctx.moveTo(apexX, y - h);
  ctx.lineTo(x + w / 2, y - h * 0.3);
  ctx.lineTo(x + w * 0.44, y);
  ctx.lineTo(x + w * 0.06, y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  // fratura única + musgo chapado no topo
  ctx.strokeStyle = "rgba(74,60,44,0.55)";
  ctx.lineWidth = 1.2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x - w * 0.12, y - h * 0.72);
  ctx.lineTo(x - w * 0.02, y - h * 0.44);
  ctx.lineTo(x - w * 0.1, y - h * 0.2);
  ctx.stroke();
  ctx.fillStyle = flatColor("#4c9436");
  ctx.beginPath();
  ctx.ellipse(x - w * 0.16, y - h * 0.9, w * 0.13, h * 0.08, 0.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = VECTOR.outline;
  ctx.lineWidth = VECTOR.outlineWidth;
  ctx.lineJoin = "round";
  path();
  ctx.stroke();
}

// ------------------------------------------- criaturas
// Gente, bicho e itens na identidade vetorial: silhueta simples
// e definida, cor chapada saturada, UMA sombra diagonal na parte
// de baixo e contorno marrom uniforme — o aldeão/vaca da folha
// de sprites, sem bloco quadrado e sem véu de aquarela. Os
// helpers recebem a forma como caminho; a mesma variante assada
// serve para todo indivíduo igual (teto de texturas intacto) e
// nenhum desenho depende do relógio cru.

// Suaviza um limiar 0..1 (língua do cachorro, faísca da forja,
// salto do peixe): nasce e morre sem pop, em vez de ligar/desligar.
export const smoothStep01 = (v: number): number => {
  const t = Math.max(0, Math.min(1, v));
  return t * t * (3 - 2 * t);
};

// Fase de pose em baldes (bake do Pixi): devolve o centro do balde
// deslocado de meio passo, para quadros vizinhos diferirem o mínimo
// (ex.: 4 baldes de batedor/ladrão viram sin ±0,71 alternando, sem
// o bob saltar de 0 a 1 entre texturas). Contínuo no tempo dentro
// do Canvas; no bake, só o índice do balde entra na chave.
export function poseBucketPhase(
  time: number, rate: number, buckets: number, offset = 0,
): { bucket: number; phase: number } {
  const n = Math.max(1, Math.round(buckets));
  const raw = Math.floor(time * rate + offset);
  const bucket = ((raw % n) + n) % n;
  return { bucket, phase: ((bucket + 0.5) / n) * Math.PI * 2 };
}

// Contorno uniforme da identidade: mesma cor sempre, largura
// numa faixa estreita qualquer que seja o valor pedido.
export function inkOutline(ctx: Ctx, width = 1.7, _alpha = 0.95): void {
  ctx.strokeStyle = VECTOR.outline;
  ctx.lineWidth = Math.max(VECTOR.outlineMin,
    Math.min(VECTOR.outlineMax, width));
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();
}

// Pinta um caminho como forma vetorial: base chapada saturada,
// UMA sombra diagonal recortada na silhueta e contorno uniforme.
// Antes: base + 3 véus + 5 grãos com clip (9 fills); agora 2
// fills + 1 stroke, sem hash — é o helper mais chamado do jogo
// (NPC, animal, item), então é onde a identidade mais economiza.
// `seed`/`light` ficam na assinatura por compatibilidade e não
// pintam nada (uma sombra só, sem variação miúda).
export function washShape(
  ctx: Ctx, path: () => void, color: string,
  opts?: { seed?: number; ink?: number; light?: number; shade?: number;
    cx?: number; cy?: number; r?: number },
): void {
  ctx.fillStyle = flatColor(color);
  path();
  ctx.fill();
  const cx = opts?.cx ?? 0, cy = opts?.cy ?? 0, r = opts?.r ?? 60;
  if (r >= 3.5) {
    ctx.save();
    path();
    ctx.clip();
    ctx.fillStyle = flatShade(color,
      Math.max(0.14, Math.min(0.36, (opts?.shade ?? 0.15) * 1.6)));
    ctx.beginPath();
    ctx.moveTo(cx - r, cy + r * 0.34);
    ctx.lineTo(cx + r, cy - r * 0.08);
    ctx.lineTo(cx + r, cy + r);
    ctx.lineTo(cx - r, cy + r);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  if ((opts?.ink ?? 1.5) > 0) {
    path();
    inkOutline(ctx, opts?.ink ?? 1.5);
  }
}

// Elipse vetorial chapada (corpo, cabeça, focinho, carga).
export function washEllipse(
  ctx: Ctx, x: number, y: number, rx: number, ry: number,
  color: string, rot = 0, seed = 0, ink = 1.4,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  washShape(ctx, () => {
    ctx.beginPath();
    ctx.ellipse(0, 0, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
  }, color, { seed, ink, cx: 0, cy: 0, r: Math.max(rx, ry) });
  ctx.restore();
}

// Mancha arredondada por pontos de controle (tronco, vestido,
// manto, capa): curva suave passando perto dos pontos, sem quina.
export function blobPath(ctx: Ctx, pts: [number, number][]): void {
  if (pts.length < 3) {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    return;
  }
  ctx.beginPath();
  const mid = (a: [number, number], b: [number, number]): [number, number] =>
    [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const start = mid(pts[pts.length - 1]!, pts[0]!);
  ctx.moveTo(start[0], start[1]);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const m = mid(p, pts[(i + 1) % pts.length]!);
    ctx.quadraticCurveTo(p[0], p[1], m[0], m[1]);
  }
  ctx.closePath();
}

export function washBlob(
  ctx: Ctx, pts: [number, number][], color: string,
  seed = 0, ink = 1.5,
): void {
  const cx = pts.reduce((a, p) => a + p[0], 0) / Math.max(1, pts.length);
  const cy = pts.reduce((a, p) => a + p[1], 0) / Math.max(1, pts.length);
  const r = Math.max(8, ...pts.map((p) => Math.hypot(p[0] - cx, p[1] - cy)));
  washShape(ctx, () => blobPath(ctx, pts), color, { seed, ink, cx, cy, r });
}

// Membro/cabo como cápsula: contorno uniforme por baixo e cor
// chapada por cima (2 traços; o fio de luz da aquarela saiu).
export function capsule(
  ctx: Ctx, x1: number, y1: number, x2: number, y2: number,
  width: number, color: string, ink = true,
): void {
  ctx.lineCap = "round";
  if (ink) {
    ctx.strokeStyle = VECTOR.outline;
    ctx.lineWidth = width + 2.2;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.strokeStyle = flatColor(color);
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

// Balão de humor: nuvenzinha creme chapada com contorno uniforme
// e rabicho curvo, no lugar do retângulo branco.
export function paperBubble(
  ctx: Ctx, x: number, y: number, w: number, h: number,
  tailX: number, tailY: number, seed = 0,
): void {
  const pts: [number, number][] = [
    [x - w / 2, y - h * 0.28], [x - w * 0.3, y - h / 2],
    [x + w * 0.18, y - h / 2], [x + w / 2, y - h * 0.24],
    [x + w / 2, y + h * 0.3], [x + w * 0.16, y + h / 2],
    [x - w * 0.34, y + h / 2], [x - w / 2, y + h * 0.26],
  ];
  // rabicho primeiro (fica sob a nuvem)
  ctx.fillStyle = PARCHMENT.paperLight;
  ctx.beginPath();
  ctx.moveTo(x - w * 0.18, y + h * 0.42);
  ctx.quadraticCurveTo(tailX + 2, tailY - 3, tailX, tailY);
  ctx.quadraticCurveTo(tailX + 5, tailY - 5, x + w * 0.08, y + h * 0.46);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(110,82,50,0.6)";
  ctx.lineWidth = 1.2;
  ctx.stroke();
  washBlob(ctx, pts, PARCHMENT.paperLight, seed, 1.3);
}
