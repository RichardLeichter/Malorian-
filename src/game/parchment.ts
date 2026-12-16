// Identidade visual PERGAMINHO ILUSTRADO do Maloria (frente A: mundo).
//
// Mapa antigo pintado à mão: papel creme, tons terrosos suaves,
// verde-musgo aquarelado, contorno de tinta marrom, telhados de
// terracota/palha/ardósia, rio turquesa com correnteza desenhada,
// montanhas como triângulos sombreados de mapa antigo e campos em
// retalhos. Interface e botões (Modelo B) NÃO usam este módulo.
//
// Este arquivo é o contrato de estilo entre as frentes: paleta,
// cores de bioma/cultura/telhado (espelhadas em data.ts e conferidas
// por tests/parchment-style.test.ts), helpers de desenho em canvas
// (tinta, aquarela, hachura, telha, copa redonda, textura de papel)
// e a matemática de continuidade das animações do mundo — em
// especial a correnteza do rio, cuja fase é função contínua do
// tempo e da posição ao longo do rio (sem reset por chunk/quadro,
// sem salto: a marca nasce e morre com alpha zero nas pontas).
//
// Sem assets, sem custo por quadro novo: textura de papel e hachura
// entram no bake dos chunks; a correnteza é uma camada leve de
// traços sobre a água já assada, com teto por LOD.

export const PARCHMENT = {
  paper: "#f3e6c4",
  paperLight: "#faf0d4",
  paperDark: "#e2d0a4",
  ink: "#38240f",
  inkSoft: "rgba(56,36,15,0.74)",
  inkFaint: "rgba(56,36,15,0.42)",
  inkLine: "rgba(48,30,12,0.92)",
  wallCream: "#f4e7c6",
  wallShade: "#dec493",
  stone: "#9c8a6e",
  stoneLight: "#c8b48e",
  stoneDark: "#6d5c46",
  timber: "#5f3d20",
  timberDark: "#422a12",
  terracotta: "#c25428",
  terracottaDark: "#8f3a1a",
  terracottaLight: "#e08a4e",
  straw: "#c99a42",
  slate: "#54626e",
  slateDark: "#4d5866",
  copperRoof: "#4d8474",
  moss: "#55853c",
  mossDark: "#38662e",
  mossLight: "#84b354",
  turquoise: "#28a7b4",
  turquoiseLight: "#7fd4d2",
  turquoiseDeep: "#166d84",
  foam: "#f4fbf6",
  road: "#e8cf96",
  roadEdge: "#9a743e",
  soil: "#7c552e",
  gold: "#cf9c26",
} as const;

export type SeasonWatercolor = {
  base: string; meadow: string; meadow2: string; dry: string;
  forest: string; desert: string; tree: string; tree2: string;
  pine: string; soil: string; plaza: string; overlay: string;
};

// Paleta de estações aquarelada: mesmos papéis da paleta antiga do
// render (base/prado/seco/mata/deserto/copa/pinheiro/solo/praça),
// tons puxados para o papel — nada de verde neon de desenho animado.
export const SEASON_WATERCOLOR: SeasonWatercolor[] = [
  // Primavera: verde vivo de mapa pintado (referência), sem neon
  { base: "#8fb84e", meadow: "#7cab45", meadow2: "#63963c", dry: "#d9b45e",
    forest: "#47703a", desert: "#eccd8a", tree: "#3d7031", tree2: "#5c9440",
    pine: "#2f5c44", soil: "#84603a", plaza: "#c9a86e", overlay: "rgba(150,200,90,0.05)" },
  // Verão
  { base: "#97b84a", meadow: "#8aa848", meadow2: "#749448", dry: "#e3bd63",
    forest: "#4d7536", desert: "#f0d493", tree: "#41752f", tree2: "#6f9c48",
    pine: "#33644a", soil: "#8a6a3a", plaza: "#cdae74", overlay: "rgba(240,195,90,0.06)" },
  // Outono
  { base: "#b89a52", meadow: "#a88944", meadow2: "#8f7438", dry: "#dfb968",
    forest: "#7d6c34", desert: "#ecc98a", tree: "#a87a42", tree2: "#ba8a4c",
    pine: "#3f6244", soil: "#82603c", plaza: "#c2a26c", overlay: "rgba(215,140,60,0.07)" },
  // Inverno
  { base: "#b3b894", meadow: "#9aa67e", meadow2: "#86946c", dry: "#dbc494",
    forest: "#5f7354", desert: "#e7d8b2", tree: "#5c7452", tree2: "#768c62",
    pine: "#345c50", soil: "#6f5c3e", plaza: "#b3a17c", overlay: "rgba(180,200,220,0.12)" },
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

// Culturas: verde jovem aquarelado → cor madura de retalho de campo.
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
// palha nas obras rurais, ardósia/pedra nas de pedra e cobre
// esverdeado nas de água. data.ts espelha `roof`; o estilo diz
// como o render risca a telha/palha/pedra por cima.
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
  scale: number, w: number, h: number,
): number {
  const want = scale <= 0.9 ? 3 : scale <= 1.6 ? 4
    : scale <= 2.6 ? 5 : scale <= 4 ? 6 : BAKE_SCALE.entityMax;
  const cap = Math.floor(BAKE_SCALE.entityMaxPx / Math.max(1, w, h));
  return Math.max(BAKE_SCALE.entityMin,
    Math.min(want, Math.max(BAKE_SCALE.entityMin, cap)));
}

/** Resolução do chunk assado (terreno/overlay) por LOD + zoom. */
export function chunkBakeScale(lod: number, bucket: number): number {
  const base = BAKE_SCALE.chunkByLod[lod] ?? BAKE_SCALE.chunkByLod[1]!;
  return Math.min(BAKE_SCALE.chunkMax,
    base + Math.max(0, bucket) * BAKE_SCALE.chunkBucketStep);
}

// -------------------------------------------- pintura do terreno
// Cores PINTADAS do terreno/água (camada do render): derivadas das
// referências Pergaminho — grama saturada, rio/mar turquesa vivo,
// areia quente. BIOME_PARCHMENT_COLORS continua espelhando data.ts
// (contrato testado); quem pinta o chunk usa ESTA tabela, então o
// mundo ganha saturação sem dessincronizar a regra/minimapa.
export const TERRAIN_PAINT: Record<string, string> = {
  oceano: "#1d8aa0", praia: "#f0d79c", rio: "#28a7b4", lago: "#35b3ae",
  delta: "#7fb84e", pradaria: "#8fb84e", floresta: "#5d9440",
  "floresta-antiga": "#41753a", taiga: "#4d8264", selva: "#45914a",
  savana: "#d9b45e", deserto: "#eccd8a", pantano: "#74984e",
  colinas: "#7cab45", montanha: "#a8916e", "picos-gelados": "#f4efdd",
  tundra: "#a8b184",
};
export const WATER_PAINT = {
  deep: "#126d8c", mid: "#1d96ac", shallow: "#4fc2c2",
  foam: "#f2fdf6", sand: "#f0d79c", wetSand: "#d9ba7e",
  ink: "rgba(24,74,84,0.55)",
} as const;

/** Satura/aprofunda um hex mantendo o matiz (aquarela viva). */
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
  arvore: ["copa-lobulada-camadas", "luz-sombra", "tronco-raizes", "frutas-flores"],
  pinheiro: ["camadas-agulha", "tronco", "neve-inverno"],
  arbusto: ["copa-lobulada", "frutinhas", "luz-sombra"],
  rocha: ["facetas", "hachura", "musgo"],
  montanha: ["faces-luz-sombra", "neve-cume", "hachura", "colinas-sope"],
  rio: ["turquesa-liso", "margem-areia-tinta", "correnteza-curva", "espuma"],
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

export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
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

// Textura de papel como função das coordenadas do MUNDO (nunca do
// chunk): o grão nasce numa grade ancorada no mundo e a mancha de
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

export function paperTexture(
  ctx: Ctx, x0: number, y0: number, x1: number, y1: number, lod: number,
): void {
  if (x1 <= x0 || y1 <= y0) return;
  // manchas largas: centros na rede do mundo; o chunk vizinho
  // desenha a mesma mancha recortada — a borda não aparece
  const cell = 190;
  for (let gy = Math.floor(y0 / cell) - 1; gy <= Math.floor(y1 / cell) + 1; gy++) {
    for (let gx = Math.floor(x0 / cell) - 1; gx <= Math.floor(x1 / cell) + 1; gx++) {
      const cx = gx * cell + cell / 2, cy = gy * cell + cell / 2;
      const v = paperWashValue(cx, cy);
      if (v < 0.42) continue;
      const grad = ctx.createRadialGradient(cx, cy, 10, cx, cy, cell * 0.95);
      grad.addColorStop(0, `rgba(226,208,164,${(0.05 + v * 0.07).toFixed(3)})`);
      grad.addColorStop(1, "rgba(226,208,164,0)");
      ctx.fillStyle = grad;
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
  }
  for (const sp of paperSpeckles(x0, y0, x1, y1, lod)) {
    if (sp.fiber) {
      ctx.strokeStyle = "rgba(122,92,56,0.07)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y);
      ctx.lineTo(sp.x + 3 + sp.v * 4, sp.y + (sp.v - 0.66) * 5);
      ctx.stroke();
    } else {
      ctx.fillStyle = sp.v < 0.28
        ? "rgba(122,92,56,0.08)" : "rgba(255,248,225,0.09)";
      ctx.fillRect(sp.x, sp.y, 1.6, 1.6);
    }
  }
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

// Mancha de aquarela: camadas translúcidas desencontradas com
// contorno de tinta parcial — o "borrão pintado" do mapa antigo.
export function watercolorWash(
  ctx: Ctx, x: number, y: number, rx: number, ry: number,
  color: string, seed = 0, alpha = 0.5,
): void {
  for (let i = 0; i < 3; i++) {
    const ox = (paperHash(seed, i * 3.1, 17) - 0.5) * rx * 0.36;
    const oy = (paperHash(i * 5.7, seed, 19) - 0.5) * ry * 0.36;
    ctx.fillStyle = withAlpha(color, alpha * (0.55 - i * 0.13));
    ctx.beginPath();
    ctx.ellipse(x + ox, y + oy, rx * (1 - i * 0.14), ry * (1 - i * 0.14),
      (paperHash(seed + i, 1, 23) - 0.5) * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Hachura de tinta dentro do clip atual (sombra de montanha, pedra,
// telha): linhas paralelas finas, espaçamento fixo em mundo.
export function inkHatch(
  ctx: Ctx, x: number, y: number, w: number, h: number,
  angle: number, gap: number, color: string, width = 1.1,
): void {
  if (gap <= 0) return;
  const diag = Math.hypot(w, h);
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

// Copa redonda aquarelada: lóbulos sobrepostos (sombra embaixo,
// luz em cima à esquerda) com contorno de tinta só no arco inferior
// — lê como árvore pintada, não como cubo.
// Copa da folha de natureza: lóbulos em camadas com contorno de
// tinta marrom forte em cada massa, sombra funda embaixo, luz
// quente no topo-esquerda, cachos de folha (arcos curtos) e
// pontinhos de luz — lê como a árvore pintada da referência,
// não como bolha verde lavada. Determinístico por seed.
export function roundCanopy(
  ctx: Ctx, x: number, y: number, r: number,
  base: string, light: string, dark: string, seed = 0,
): void {
  const lobes: [number, number, number, string][] = [
    [-0.62, 0.3, 0.58, dark], [0.62, 0.3, 0.58, dark],
    [0, 0.44, 0.68, dark], [-0.52, -0.12, 0.64, base],
    [0.54, -0.1, 0.62, base], [0, -0.34, 0.74, base],
    [-0.34, -0.52, 0.52, light], [0.3, -0.48, 0.46, base],
    [-0.08, -0.66, 0.44, light],
  ];
  ctx.lineJoin = "round";
  for (const [ox, oy, k, col] of lobes) {
    const jx = (paperHash(seed + ox * 10, oy * 10, 29) - 0.5) * r * 0.14;
    const jy = (paperHash(oy * 10, seed + ox * 10, 31) - 0.5) * r * 0.1;
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(x + ox * r + jx, y + oy * r + jy, r * k, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(46,32,14,0.62)";
    ctx.lineWidth = Math.max(1.3, r * 0.075);
    ctx.stroke();
  }
  // cachos de folha: arcos curtos de tinta-verde + luz pontilhada
  ctx.lineCap = "round";
  for (let i = 0; i < 16; i++) {
    const a = paperHash(seed, i * 7.3, 37) * Math.PI * 2;
    const d = paperHash(i * 3.9, seed, 41) * r * 0.86;
    const px = x + Math.cos(a) * d, py = y - r * 0.14 + Math.sin(a) * d * 0.78;
    const lit = py < y - r * 0.2 && px < x + r * 0.3;
    ctx.strokeStyle = lit ? "rgba(255,244,190,0.5)" : "rgba(24,48,22,0.42)";
    ctx.lineWidth = Math.max(1.1, r * 0.06);
    ctx.beginPath();
    ctx.arc(px, py, r * (0.13 + paperHash(i, seed, 43) * 0.1),
      a + 2.4, a + 4.4);
    ctx.stroke();
  }
  // sombra funda na base da copa + fio de luz no topo
  ctx.strokeStyle = "rgba(30,48,24,0.55)";
  ctx.lineWidth = Math.max(1.6, r * 0.11);
  ctx.beginPath();
  ctx.arc(x, y + r * 0.16, r * 1.02, Math.PI * 0.14, Math.PI * 0.86);
  ctx.stroke();
  ctx.strokeStyle = "rgba(255,246,200,0.65)";
  ctx.lineWidth = Math.max(1.2, r * 0.07);
  ctx.beginPath();
  ctx.arc(x - r * 0.12, y - r * 0.34, r * 0.72, Math.PI * 1.08, Math.PI * 1.62);
  ctx.stroke();
}

// Água de telhado trapezoidal (frente) com fileiras de telha/palha/
// pedra riscadas em tinta e cumeeira — substitui o telhado em
// degraus de bloco em casas e no casco genérico das construções.
// Água de telhado da folha de construções: telhas INDIVIDUAIS
// (fileiras desencontradas, cada telha com tom próprio, arco de
// canal e junta de tinta), cumeeira de telhas redondas, beiral
// com sombra e contorno forte — casa da referência, não trapézio
// pintado. Palha = fios densos; pedra = lajes; ardósia = escamas.
export function roofSlope(
  ctx: Ctx, cx: number, ridgeY: number, eaveY: number,
  ridgeHalf: number, eaveHalf: number, color: string, style: RoofStyle,
): void {
  const pts: [number, number][] = [
    [cx - eaveHalf, eaveY], [cx - ridgeHalf, ridgeY],
    [cx + ridgeHalf, ridgeY], [cx + eaveHalf, eaveY],
  ];
  const path = () => {
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.closePath();
  };
  ctx.fillStyle = mixHex(color, "#3d2412", 0.18);
  path();
  ctx.fill();
  ctx.save();
  path();
  ctx.clip();
  const rows = Math.max(3, Math.round((eaveY - ridgeY) / 5.6));
  const rowH = (eaveY - ridgeY) / rows;
  for (let i = 0; i < rows; i++) {
    const t0 = i / rows, t1 = (i + 1) / rows;
    const y0 = ridgeY + (eaveY - ridgeY) * t0;
    const y1 = ridgeY + (eaveY - ridgeY) * t1;
    const half0 = ridgeHalf + (eaveHalf - ridgeHalf) * t0;
    const half1 = ridgeHalf + (eaveHalf - ridgeHalf) * t1;
    if (style === "palha") {
      ctx.fillStyle = mixHex(color, i % 2 ? "#7a5a26" : "#f2d894", 0.22);
      ctx.beginPath();
      ctx.moveTo(cx - half0, y0); ctx.lineTo(cx + half0, y0);
      ctx.lineTo(cx + half1, y1); ctx.lineTo(cx - half1, y1);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(96,68,26,0.65)";
      ctx.lineWidth = 1.15;
      ctx.lineCap = "round";
      ctx.beginPath();
      for (let fx = -half1 + 2; fx < half1 - 1; fx += 3.4) {
        const j = paperHash(fx * 3, i * 7, 61) * 1.6;
        ctx.moveTo(cx + fx, y0 + 0.6);
        ctx.lineTo(cx + fx + 0.9, y1 + 1.6 + j);
      }
      ctx.stroke();
      continue;
    }
    const tileW = style === "pedra" ? 12.5 : style === "ardosia" ? 8.6 : 7.2;
    const off = (i % 2) * tileW * 0.5;
    for (let fx = -half1 - tileW; fx < half1; fx += tileW) {
      const tx = cx + fx + off;
      const v = paperHash(Math.round(fx * 2), i * 13, 67);
      // cada telha com tom próprio (luz à esquerda, sombra à direita)
      const sideK = Math.max(0, Math.min(1, (fx + half1) / (2 * half1 || 1)));
      ctx.fillStyle = mixHex(color,
        v > 0.72 ? "#ffd9a0" : sideK > 0.68 ? "#4a2a16" : "#fff0d0",
        v > 0.72 ? 0.3 : sideK > 0.68 ? 0.3 : 0.1 + v * 0.14);
      ctx.beginPath();
      ctx.moveTo(tx, y0);
      ctx.lineTo(tx + tileW, y0);
      ctx.lineTo(tx + tileW, y1 - 1.2);
      ctx.arc(tx + tileW / 2, y1 - 1.2, tileW / 2, 0, Math.PI);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(52,30,12,0.72)";
      ctx.lineWidth = 1.15;
      ctx.stroke();
      // fio de luz no canal da telha
      ctx.strokeStyle = "rgba(255,240,205,0.4)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(tx + tileW * 0.3, y0 + 1);
      ctx.lineTo(tx + tileW * 0.3, y1 - 2);
      ctx.stroke();
    }
    void rowH;
  }
  // sombra do beiral
  ctx.fillStyle = "rgba(52,30,12,0.34)";
  ctx.fillRect(cx - eaveHalf, eaveY - 3.4, eaveHalf * 2, 3.4);
  ctx.restore();
  ctx.strokeStyle = PARCHMENT.inkLine;
  ctx.lineWidth = 2.1;
  ctx.lineJoin = "round";
  path();
  ctx.stroke();
  // cumeeira: telhas redondas enfileiradas
  for (let fx = -ridgeHalf; fx <= ridgeHalf; fx += 6.4) {
    ctx.fillStyle = mixHex(color, "#5d3418", 0.28);
    ctx.beginPath();
    ctx.arc(cx + fx, ridgeY - 0.6, 3.6, Math.PI, 0);
    ctx.fill();
    ctx.strokeStyle = "rgba(52,30,12,0.75)";
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }
}

// Parede creme/pedra com enxaimel e contorno de tinta.
// Parede da folha: reboco creme com grão, enxaimel escuro completo
// (postes, travessa, diagonais nos cantos) e contorno de tinta
// forte. Pedra (timber=false): fiadas com juntas desencontradas.
export function creamWall(
  ctx: Ctx, x: number, y: number, w: number, h: number,
  fill: string = PARCHMENT.wallCream, timber = true,
): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 3);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 3);
  ctx.clip();
  ctx.fillStyle = "rgba(255,250,230,0.42)";
  ctx.fillRect(x, y, w * 0.42, h);
  ctx.fillStyle = "rgba(110,78,42,0.22)";
  ctx.fillRect(x + w * 0.76, y, w * 0.24, h);
  // grão do reboco/pedra
  for (let i = 0; i < Math.max(4, w / 7); i++) {
    const gx = x + paperHash(i * 7, y, 71) * w;
    const gy = y + paperHash(x, i * 11, 73) * h;
    ctx.fillStyle = i % 2 ? "rgba(122,92,56,0.16)" : "rgba(255,250,230,0.2)";
    ctx.fillRect(gx, gy, 2.2, 1.6);
  }
  if (!timber) {
    ctx.strokeStyle = "rgba(84,68,48,0.62)";
    ctx.lineWidth = 1.3;
    const rows = Math.max(2, Math.round(h / 8));
    for (let i = 1; i < rows; i++) {
      const yy = y + (h / rows) * i;
      ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x + w, yy); ctx.stroke();
      for (let fx = (i % 2) * 9; fx < w; fx += 18) {
        ctx.beginPath();
        ctx.moveTo(x + fx, yy - h / rows); ctx.lineTo(x + fx, yy);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
  if (timber) {
    ctx.strokeStyle = PARCHMENT.timberDark;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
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
    // diagonais de enxaimel nos cantos inferiores
    const d = Math.min(14, h * 0.42);
    ctx.moveTo(x + 3, y + h - 3); ctx.lineTo(x + 3 + d, y + h - 3 - d);
    ctx.moveTo(x + w - 3, y + h - 3); ctx.lineTo(x + w - 3 - d, y + h - 3 - d);
    ctx.stroke();
  }
  ctx.strokeStyle = PARCHMENT.inkLine;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 3);
  ctx.stroke();
}

// Rocha facetada de mapa antigo: polígono irregular, face clara à
// esquerda, sombra hachurada à direita, contorno de tinta.
// Rocha da folha de natureza/minérios: massa facetada com faces
// luz/sombra bem separadas, fraturas de tinta, hachura, musgo no
// topo e cascalho no pé — nunca um polígono cinza lavado.
export function inkRock(
  ctx: Ctx, x: number, y: number, w: number, h: number,
  base: string = PARCHMENT.stone, seed = 0,
): void {
  const j = (i: number) => (paperHash(seed, i * 11.7, 41) - 0.5) * 0.16;
  const pts: [number, number][] = [
    [x - w / 2, y], [x - w * (0.4 + j(1)), y - h * 0.62],
    [x - w * 0.16, y - h * 0.92], [x + w * 0.06, y - h],
    [x + w * (0.34 + j(2)), y - h * 0.8], [x + w / 2, y - h * 0.34],
    [x + w * 0.42, y],
  ];
  const path = () => {
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.closePath();
  };
  ctx.fillStyle = base;
  path();
  ctx.fill();
  ctx.save();
  path();
  ctx.clip();
  // faces: luz esquerda, meio, sombra direita (degraus de aquarela)
  ctx.fillStyle = "rgba(255,248,225,0.4)";
  ctx.beginPath();
  ctx.moveTo(x - w / 2, y); ctx.lineTo(x - w * 0.16, y - h);
  ctx.lineTo(x - w * 0.02, y); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "rgba(66,50,32,0.34)";
  ctx.beginPath();
  ctx.moveTo(x + w * 0.08, y - h); ctx.lineTo(x + w / 2, y - h * 0.3);
  ctx.lineTo(x + w * 0.42, y); ctx.lineTo(x + w * 0.1, y);
  ctx.closePath(); ctx.fill();
  inkHatch(ctx, x + w * 0.08, y - h, w * 0.42, h, 0.95, 4.6,
    "rgba(56,42,26,0.42)", 1.05);
  // fraturas
  ctx.strokeStyle = "rgba(56,42,26,0.6)";
  ctx.lineWidth = 1.2;
  ctx.lineCap = "round";
  for (let i = 0; i < 3; i++) {
    const fx = x + (paperHash(seed, i * 17, 79) - 0.5) * w * 0.6;
    const fy = y - h * (0.35 + paperHash(i, seed, 83) * 0.45);
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(fx + w * 0.1, fy + h * 0.16);
    ctx.lineTo(fx + w * 0.04, fy + h * 0.3);
    ctx.stroke();
  }
  // musgo no topo
  ctx.fillStyle = "rgba(85,133,60,0.75)";
  for (let i = 0; i < 4; i++) {
    const mx = x - w * 0.24 + i * w * 0.15;
    ctx.beginPath();
    ctx.ellipse(mx, y - h * (0.9 - Math.abs(i - 1.5) * 0.07),
      w * 0.09, h * 0.07, 0.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = PARCHMENT.inkLine;
  ctx.lineWidth = 1.9;
  ctx.lineJoin = "round";
  path();
  ctx.stroke();
  // cascalho no pé
  ctx.fillStyle = mixHex(base, "#4a3826", 0.25);
  for (let i = 0; i < 3; i++) {
    const gx = x + (paperHash(seed + i, 3, 89) - 0.5) * w * 1.05;
    ctx.beginPath();
    ctx.ellipse(gx, y + 1.6, 2.6 + i * 0.7, 1.7, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ------------------------------------------- criaturas (frente B)
// Gente e bicho no mesmo pergaminho: silhueta arredondada de
// aquarela (luz em cima à esquerda, sombra quente embaixo à
// direita, manchas translúcidas desencontradas) com contorno de
// tinta marrom — nada de bloco quadrado. Os helpers recebem a
// forma como caminho e pintam wash + tinta por cima; a variação
// (seed) só desloca manchas dentro da silhueta, então a mesma
// variante assada serve para todo indivíduo igual (teto de
// texturas intacto) e nenhum desenho depende do relógio cru.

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

// Contorno de tinta padrão das criaturas.
export function inkOutline(ctx: Ctx, width = 1.7, alpha = 0.82): void {
  ctx.strokeStyle = `rgba(48,30,12,${alpha.toFixed(3)})`;
  ctx.lineWidth = width;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();
}

// Pinta um caminho já traçado como aquarela: base, luz deslocada,
// sombra quente e grão de papel recortados na silhueta, e por fim
// o contorno de tinta. `path` é chamado de novo para clip/stroke.
export function washShape(
  ctx: Ctx, path: () => void, color: string,
  opts?: { seed?: number; ink?: number; light?: number; shade?: number;
    cx?: number; cy?: number; r?: number },
): void {
  const seed = opts?.seed ?? 0;
  ctx.fillStyle = color;
  path();
  ctx.fill();
  ctx.save();
  path();
  ctx.clip();
  // luz e sombra como véus translúcidos sobre a forma inteira:
  // o clip faz o trabalho; cx/cy/r só posicionam os véus
  const cx = opts?.cx ?? 0, cy = opts?.cy ?? 0, r = opts?.r ?? 60;
  ctx.fillStyle = `rgba(255,244,214,${(opts?.light ?? 0.16).toFixed(3)})`;
  ctx.fillRect(cx - r, cy - r, r * 1.2, r * 2);
  ctx.fillStyle = `rgba(88,58,32,${(opts?.shade ?? 0.15).toFixed(3)})`;
  ctx.fillRect(cx + r * 0.07, cy - r, r * 0.93, r * 2);
  ctx.fillStyle = `rgba(88,58,32,${((opts?.shade ?? 0.15) * 0.7).toFixed(3)})`;
  ctx.fillRect(cx - r, cy + r * 0.1, r * 2, r * 0.9);
  // grão: pontinhos determinísticos pela variante (seed pequeno)
  for (let i = 0; i < 5; i++) {
    const gx = cx - r * 0.45 + paperHash(seed, i * 3.7, 43) * r * 0.9;
    const gy = cy - r * 0.5 + paperHash(i * 5.3, seed, 47) * r;
    ctx.fillStyle = i % 2
      ? "rgba(255,248,225,0.13)" : "rgba(96,68,40,0.10)";
    ctx.beginPath();
    ctx.ellipse(gx, gy, 2.6 + paperHash(seed + i, 1, 53) * 2.4, 1.7,
      paperHash(i, seed, 59) * 1.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  if ((opts?.ink ?? 1.5) > 0) {
    path();
    inkOutline(ctx, opts?.ink ?? 1.5);
  }
}

// Elipse aquarelada com tinta (corpo, cabeça, focinho, carga).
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
  }, color, { seed, ink });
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

// Membro/cabo como cápsula afunilada com tinta por baixo e fio de
// luz por cima — perna, braço, pescoço, rabo e cabo de ferramenta
// saem do retângulo sem custar textura nova.
export function capsule(
  ctx: Ctx, x1: number, y1: number, x2: number, y2: number,
  width: number, color: string, ink = true,
): void {
  ctx.lineCap = "round";
  if (ink) {
    ctx.strokeStyle = "rgba(48,30,12,0.72)";
    ctx.lineWidth = width + 2;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.strokeStyle = "rgba(255,244,214,0.28)";
  ctx.lineWidth = Math.max(0.8, width * 0.34);
  ctx.beginPath();
  ctx.moveTo(x1 - width * 0.16, y1 - width * 0.1);
  ctx.lineTo(x2 - width * 0.16, y2 - width * 0.1);
  ctx.stroke();
}

// Balão de humor em papel: nuvenzinha de pergaminho com tinta e
// rabicho curvo, no lugar do retângulo branco.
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
