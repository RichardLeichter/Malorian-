//! Port fiel da lógica pura de `src/ui-menus.ts` e da parte geométrica /
//! de névoa de `src/game/open-world.ts` (sem worldgen, sem desenho).
//!
//! Convenções (as mesmas dos outros kernels):
//! - números são `f64` (o `number` do TS) e coordenadas de chunk `i64`;
//! - strings do TS viram códigos numéricos onde o chamador monta arrays:
//!   feedback (`FEEDBACK_*`), dono de território (código qualquer, só a
//!   igualdade importa) e cor de território (`0xRRGGBB`, sem alfa);
//! - `WORLD_W/H/OX/OY` e `CAPITAL` são mutáveis no TS (tamanho do mundo e
//!   fundação trocam), então entram como parâmetro ([`WorldDims`] e o
//!   `capital` de [`FogInputs`]) em vez de constantes congeladas. Os
//!   defaults abaixo são os valores de carga do módulo TS (Médio legado);
//! - `Math.max`/`Math.min` do JS propagam `NaN`; `f64::max`/`min` do Rust
//!   ignoram `NaN`. Onde o TS usa `Math.*`, este port usa `js_max`/`js_min`
//!   para o resultado bater inclusive com entrada `NaN`.
//!
//! Fora de escopo (dependem de worldgen/dados, não são lógica pura daqui):
//! `generatedChunkPlan`, `GENERATED_TILE`, `generatedBiomeNameAt`.

// ------------------------------------------------------------------ util

/// `Math.max(a, b)` do JS: `NaN` propaga; `max(-0, +0) = +0`.
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == b {
        if a == 0.0 {
            0.0 // +0 vence -0
        } else {
            a
        }
    } else if a > b {
        a
    } else {
        b
    }
}

/// `Math.min(a, b)` do JS: `NaN` propaga; `min(-0, +0) = -0`.
fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == b {
        if a == 0.0 {
            -0.0 // -0 vence +0
        } else {
            a
        }
    } else if a < b {
        a
    } else {
        b
    }
}

// ------------------------------------------------------- popover (ui-menus)

/// Margem/respiro padrão dos popovers ancorados no TS (defaults 8/8).
pub const DEFAULT_POPOVER_MARGIN: f64 = 8.0;
pub const DEFAULT_POPOVER_GAP: f64 = 8.0;

/// Retângulo do botão âncora (`getBoundingClientRect` no TS).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct PopoverAnchor {
    pub left: f64,
    pub right: f64,
    pub top: f64,
    pub bottom: f64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct PopoverSize {
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct PopoverViewport {
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct PopoverPosition {
    pub left: f64,
    pub top: f64,
}

/// Recuos da safe-area (notch/home indicator), lidos das vars do theme.css.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct SafeInsets {
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub left: f64,
}

/// `NO_INSETS` do TS (default quando não há safe-area).
pub const NO_INSETS: SafeInsets = SafeInsets {
    top: 0.0,
    right: 0.0,
    bottom: 0.0,
    left: 0.0,
};

/// Largura útil do popover: a preferida, sem passar da viewport − margens
/// − safe-area lateral, e nunca negativa. Port de `popoverWidth`.
/// (Defaults do TS: `margin = 8`, `insets = NO_INSETS`.)
pub fn popover_width(
    preferred: f64,
    viewport_width: f64,
    margin: f64,
    insets: SafeInsets,
) -> f64 {
    js_max(
        0.0,
        js_min(
            preferred,
            viewport_width - margin * 2.0 - insets.left - insets.right,
        ),
    )
}

/// Posição (fixed) de um popover ancorado, nunca cortado. Port de
/// `clampPopoverPosition`:
/// - horizontal: alinhado à direita do botão (right do popover = right do
///   botão) e depois clampado para a faixa útil (margem + safe-area);
/// - vertical: abre abaixo do botão; se não couber abaixo e couber acima,
///   vira para cima; por fim clampado para a faixa útil.
/// Se o popover for maior que a viewport menos as margens, encosta na
/// margem (quem chama capa largura/altura e rola por dentro).
/// (Defaults do TS: `margin = 8`, `gap = 8`, `insets = NO_INSETS`.)
pub fn clamp_popover_position(
    anchor: PopoverAnchor,
    size: PopoverSize,
    viewport: PopoverViewport,
    margin: f64,
    gap: f64,
    insets: SafeInsets,
) -> PopoverPosition {
    // bordas úteis: margem + safe-area de cada lado (notch em paisagem,
    // home indicator embaixo) — o popover nunca nasce embaixo deles
    let min_left = margin + insets.left;
    let min_top = margin + insets.top;
    let max_left = js_max(
        min_left,
        viewport.width - size.width - margin - insets.right,
    );
    let left = js_min(js_max(anchor.right - size.width, min_left), max_left);

    let below = anchor.bottom + gap;
    let above = anchor.top - gap - size.height;
    let fits_below = below + size.height <= viewport.height - margin - insets.bottom;
    let fits_above = above >= min_top;
    let preferred_top = if fits_below || !fits_above {
        below
    } else {
        above
    };
    let max_top = js_max(
        min_top,
        viewport.height - size.height - margin - insets.bottom,
    );
    let top = js_min(js_max(preferred_top, min_top), max_top);

    PopoverPosition { left, top }
}

// ------------------------------------------------------ feedback (ui-menus)

/// Códigos de `FeedbackKind` do TS, na ordem da união
/// `"silencioso" | "carta" | "aviso"`:
/// - `0` silencioso: ação rotineira que deu certo (ou tropeço de toque) —
///   nada pipoca, quem chama pulsa um contador/ícone do HUD;
/// - `1` carta: feito importante — vai para a Central de Cartas do sino;
/// - `2` aviso: erro bloqueante ou informação essencial — só este vira a
///   pílula enxuta, uma por vez.
pub const FEEDBACK_SILENCIOSO: u8 = 0;
pub const FEEDBACK_CARTA: u8 = 1;
pub const FEEDBACK_AVISO: u8 = 2;

/// Nome TS do código de feedback (`None` fora de 0..=2).
pub fn feedback_kind_name(code: u8) -> Option<&'static str> {
    match code {
        FEEDBACK_SILENCIOSO => Some("silencioso"),
        FEEDBACK_CARTA => Some("carta"),
        FEEDBACK_AVISO => Some("aviso"),
        _ => None,
    }
}

fn contains_any(t: &str, needles: &[&str]) -> bool {
    needles.iter().any(|n| t.contains(n))
}

fn starts_with_any(t: &str, prefixes: &[&str]) -> bool {
    prefixes.iter().any(|p| t.starts_with(p))
}

/// Alguma ocorrência de `head` seguida de um dos `tails` (prefixo).
fn head_tail(t: &str, head: &str, tails: &[&str]) -> bool {
    let mut from = 0;
    while let Some(rel) = t[from..].find(head) {
        let rest = &t[from + rel + head.len()..];
        if starts_with_any(rest, tails) {
            return true;
        }
        from += rel + head.len();
    }
    false
}

// As quatro regexes de ui-menus.ts, traduzidas sem crate de regex.
// Todas são /i (aqui: texto em minúsculas Unicode, que cobre os acentos
// do português) e ^ é o início do texto já aparado. \d do JS é [0-9].

/// FEEDBACK_ESSENTIAL — só substrings.
fn feedback_essential(t: &str) -> bool {
    contains_any(
        t,
        &[
            "não consegui",
            "não é um save",
            "não existe mais",
            "não abriu",
            "não pôde",
            "save não confirmado",
            "toque nela de novo",
            "seed deste mundo:",
            "diagnóstico",
            "nada foi apagado",
            "nada foi alterado",
        ],
    )
}

/// FEEDBACK_IMPORTANT — substrings + três grupos alternados.
fn feedback_important(t: &str) -> bool {
    contains_any(
        t,
        &[
            "🎉",
            "vitória",
            "derrota",
            "fundada!",
            "lei assinada",
            "objetivo cumprido",
            "relatório completo",
            "surto contido",
            "fogo apagado",
            "enchente contida",
            "tesouro",
            "recuperado da cópia",
            "backup restaurado",
            "acontecendo na praça",
            "ampliação concluída",
        ],
    ) || head_tail(
        t,
        "virou ",
        &["aldeia", "vila", "cidade", "capital", "reino"],
    ) || head_tail(t, "casa central ", &["ampliada", "pronta"])
}

/// FEEDBACK_QUIET_MISS — tropeços rotineiros de toque.
fn feedback_quiet_miss(t: &str) -> bool {
    contains_any(
        t,
        &[
            "já foi pega",
            "já saiu da fila",
            "já saiu do quadro",
            "já foi atendido",
            "o peixe mordeu e escapou",
            "escapou…",
            "já seguiu caminho",
        ],
    )
}

/// FEEDBACK_BLOCKING — a regex longa, alternativa por alternativa.
fn feedback_blocking(t: &str) -> bool {
    // substrings simples
    if contains_any(
        t,
        &[
            "insuficiente",
            "ainda falta",
            "exige antes",
            "inválid",
            "demais", // cobre também "curto demais" e "encostado demais"
            "libera ao virar",
            "dentro da ", // dentro d[oa]␣
            "dentro do ",
            "na margem",
            "isso cairia",
            "há cultura",
            "quartéis cheios",
            "escribas ocupados",
            "a tinta",
            "eles pedem",
            "o bairro ainda",
            "você não tem",
            "manejo preservar",
            "máx.",
            "não há como",
            "sem pontos",
            "sem mercado",
            "sem estrada",
            "sem hospital",
            "sem forja",
            "sem construtores",
            "sem nome",
        ],
    ) {
        return true;
    }
    // alternativas ancoradas em ^ (início do texto aparado);
    // "^nenhuma" já está coberta por "^nenhum"
    if starts_with_any(
        t,
        &[
            "falta ",
            "sem ",
            "designe",
            "espere",
            "precisa",
            "poucos",
            "nenhum",
            "nada seu",
            "aí é",
            "colha ou",
            "dê um nome",
        ],
    ) {
        return true;
    }
    // ^já (está|é|foi|tem|há|saiu|chegou|dominada|ocupados)
    if let Some(rest) = t.strip_prefix("já ") {
        if starts_with_any(
            rest,
            &[
                "está", "é", "foi", "tem", "há", "saiu", "chegou", "dominada",
                "ocupados",
            ],
        ) {
            return true;
        }
    }
    // faltam \d
    if head_tail_digit(t, "faltam ") {
        return true;
    }
    // não (há|dá|pode|tem|está|é|vinga|atravessa|entra|nasce|sustenta|
    //      alcança|sobem?|desce) — "sobe" como prefixo cobre "sobem"
    if head_tail(
        t,
        "não ",
        &[
            "há", "dá", "pode", "tem", "está", "é", "vinga", "atravessa",
            "entra", "nasce", "sustenta", "alcança", "sobe", "desce",
        ],
    ) {
        return true;
    }
    // pede (ao menos|\d|a |o |uma? |mais) — uma?␣ = "um " ou "uma "
    if head_tail(t, "pede ", &["ao menos", "a ", "o ", "um ", "uma ", "mais"])
        || head_tail_digit(t, "pede ")
    {
        return true;
    }
    // coisa de (aldeia|vila|cidade|capital|reino)
    if head_tail(
        t,
        "coisa de ",
        &["aldeia", "vila", "cidade", "capital", "reino"],
    ) {
        return true;
    }
    // só .* pode — o .* do JS não cruza quebra de linha
    // (\n, \r, \u{2028}, \u{2029}) e exige os dois espaços literais
    let mut from = 0;
    while let Some(rel) = t[from..].find("só ") {
        let rest = &t[from + rel + "só ".len()..];
        if let Some(end) = rest.find(" pode") {
            let middle = &rest[..end];
            if !middle.contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
                return true;
            }
        }
        from += rel + "só ".len();
    }
    false
}

/// Alguma ocorrência de `head` seguida de dígito ASCII (`head\d`).
fn head_tail_digit(t: &str, head: &str) -> bool {
    let mut from = 0;
    while let Some(rel) = t[from..].find(head) {
        let rest = &t[from + rel + head.len()..];
        if rest.as_bytes().first().is_some_and(|b| b.is_ascii_digit()) {
            return true;
        }
        from += rel + head.len();
    }
    false
}

/// Classifica o retorno de uma ação. Port de `classifyFeedback`, devolvendo
/// o código numérico (`FEEDBACK_*`) em vez da string. A ordem de prioridade
/// é a do TS: vazio → silencioso; essencial → aviso; importante → carta;
/// tropeço quieto → silencioso; bloqueante → aviso; resto → silencioso.
pub fn classify_feedback(text: &str) -> u8 {
    // trim do JS também apara U+FEFF, que o trim do Rust não apara
    let t = text.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    if t.is_empty() {
        return FEEDBACK_SILENCIOSO;
    }
    let lower = t.to_lowercase();
    if feedback_essential(&lower) {
        FEEDBACK_AVISO
    } else if feedback_important(&lower) {
        FEEDBACK_CARTA
    } else if feedback_quiet_miss(&lower) {
        FEEDBACK_SILENCIOSO
    } else if feedback_blocking(&lower) {
        FEEDBACK_AVISO
    } else {
        FEEDBACK_SILENCIOSO
    }
}

// ------------------------------------------------- chunks (open-world.ts)

/// `OPEN_CHUNK` (= `WORLD_CHUNK` de chunk-world.ts), em unidades do mundo.
pub const OPEN_CHUNK: f64 = 320.0;

/// Dimensões ativas do continente inicial (`WORLD_W/H/OX/OY` do TS, que
/// mudam com o tamanho do mundo escolhido na fundação / no save).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WorldDims {
    pub width: f64,  // WORLD_W
    pub height: f64, // WORLD_H
    pub ox: f64,     // WORLD_OX
    pub oy: f64,     // WORLD_OY
}

/// Valor de carga do módulo TS: Médio legado (save antigo sem tamanho
/// gravado nasce nele). Quem chama com outro tamanho passa as dims dele.
pub const LEGACY_MEDIUM_WORLD_DIMS: WorldDims = WorldDims {
    width: 2700.0,
    height: 1890.0,
    ox: 650.0,
    oy: 455.0,
};

impl Default for WorldDims {
    fn default() -> Self {
        LEGACY_MEDIUM_WORLD_DIMS
    }
}

/// Capital inicial do TS (`CAPITAL` antes de qualquer `applyWorld`).
pub const DEFAULT_CAPITAL: Point = Point { x: 700.0, y: 470.0 };

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct ChunkCoord {
    pub cx: i64,
    pub cy: i64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ChunkRect {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

/// Chunk de um ponto do jogo: `floor((x + ox) / 320)` por eixo.
/// Port de `chunkCoordAt`. (Entrada finita assumida; `NaN` vira 0 no cast,
/// valores fora de `i64` saturam — o TS devolveria o float cru.)
pub fn chunk_coord_at(x: f64, y: f64, world: WorldDims) -> ChunkCoord {
    ChunkCoord {
        cx: ((x + world.ox) / OPEN_CHUNK).floor() as i64,
        cy: ((y + world.oy) / OPEN_CHUNK).floor() as i64,
    }
}

/// Retângulo do chunk em coordenadas do jogo. Port de `chunkRect`.
pub fn chunk_rect(cx: i64, cy: i64, world: WorldDims) -> ChunkRect {
    ChunkRect {
        x0: cx as f64 * OPEN_CHUNK - world.ox,
        y0: cy as f64 * OPEN_CHUNK - world.oy,
        x1: (cx as f64 + 1.0) * OPEN_CHUNK - world.ox,
        y1: (cy as f64 + 1.0) * OPEN_CHUNK - world.oy,
    }
}

/// Centro do chunk em coordenadas do jogo. Port de `chunkCenter`.
pub fn chunk_center(cx: i64, cy: i64, world: WorldDims) -> Point {
    Point {
        x: (cx as f64 + 0.5) * OPEN_CHUNK - world.ox,
        y: (cy as f64 + 0.5) * OPEN_CHUNK - world.oy,
    }
}

/// Colunas da grade do continente inicial: `ceil(WORLD_W / 320)`.
pub fn initial_chunk_cols(world: WorldDims) -> i64 {
    (world.width / OPEN_CHUNK).ceil() as i64
}

/// Linhas da grade do continente inicial: `ceil(WORLD_H / 320)`.
pub fn initial_chunk_rows(world: WorldDims) -> i64 {
    (world.height / OPEN_CHUNK).ceil() as i64
}

/// Chunk gerado = fora da grade do continente inicial (o terreno dele vem
/// do worldgen, não da grade fixa da seed). Port de `isGeneratedChunk`.
pub fn is_generated_chunk(cx: i64, cy: i64, world: WorldDims) -> bool {
    cx < 0 || cy < 0 || cx >= initial_chunk_cols(world) || cy >= initial_chunk_rows(world)
}

/// Ponto fora do retângulo do continente inicial
/// `[-ox, width-ox) × [-oy, height-oy)`. Port de `isGeneratedPoint`
/// (= `outsideInitialContinent` de data.ts); `NaN` devolve `false`, como
/// no JS.
pub fn is_generated_point(x: f64, y: f64, world: WorldDims) -> bool {
    x < -world.ox
        || y < -world.oy
        || x >= world.width - world.ox
        || y >= world.height - world.oy
}

/// Chave `"cx,cy"` do chunk (`chunkKey` de chunk-world.ts).
pub fn chunk_key(cx: i64, cy: i64) -> String {
    format!("{cx},{cy}")
}

/// Inverso de [`chunk_key`]. Port de `parseChunkKey` (worldgen.ts): só
/// `-?dígitos,-?dígitos` (zeros à esquerda valem, `+`/espaço/decimal não)
/// e cada lado precisa ser inteiro seguro do JS (`|v| <= 2^53 - 1`).
pub fn parse_chunk_key(key: &str) -> Option<ChunkCoord> {
    let (a, b) = key.split_once(',')?;
    Some(ChunkCoord {
        cx: parse_safe_int(a)?,
        cy: parse_safe_int(b)?,
    })
}

fn parse_safe_int(s: &str) -> Option<i64> {
    const MAX_SAFE: i64 = (1 << 53) - 1; // Number.MAX_SAFE_INTEGER
    let (negative, digits) = match s.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, s),
    };
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    // zeros à esquerda não contam para o tamanho (Number("000…01") === 1)
    let significant = digits.trim_start_matches('0');
    if significant.len() > 16 {
        return None; // já passa do inteiro seguro
    }
    let magnitude: i64 = if significant.is_empty() {
        0
    } else {
        significant.parse().ok()?
    };
    if magnitude > MAX_SAFE {
        return None;
    }
    Some(if negative { -magnitude } else { magnitude })
}

// ------------------------------------------------------- território

/// Cor de reserva do TS quando o reino dono não está no mapa: `"#4e9b3a"`.
pub const DEFAULT_TERRITORY_COLOR: u32 = 0x004e_9b3a;

/// Uma reivindicação de chunk, já achatada para array: coordenada, código
/// do dono (só igualdade importa; o chamador mapeia id → código) e cor do
/// reino em `0xRRGGBB` (`None` = reino desconhecido → cor de reserva).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TerritoryClaim {
    pub cx: i64,
    pub cy: i64,
    pub owner: i32,
    pub color: Option<u32>,
}

/// Lados onde o vizinho é de outro dono (ou de ninguém): é onde a
/// fronteira é desenhada forte; interior fica só com o véu de cor.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct TerritoryBorder {
    pub n: bool,
    pub s: bool,
    pub e: bool,
    pub w: bool,
}

/// Retângulo de território pronto para pintar. A chave do TS é
/// `chunk_key(cx, cy)` (não alocada aqui).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TerritoryPaint {
    pub cx: i64,
    pub cy: i64,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub owner: i32,
    pub color: u32,
    pub is_player: bool,
    pub border: TerritoryBorder,
}

/// Claims efetivos: no TS `geo.claims` é um `Record` por chave, então
/// coordenada repetida não existe — se o array trouxer duplicata, a
/// última vence (como atribuir no Record). Devolve ordenado por (cx, cy)
/// para busca binária de vizinho.
fn effective_claims(claims: &[TerritoryClaim]) -> Vec<TerritoryClaim> {
    let mut indexed: Vec<(usize, TerritoryClaim)> =
        claims.iter().copied().enumerate().collect();
    indexed.sort_by(|a, b| {
        (a.1.cx, a.1.cy, a.0).cmp(&(b.1.cx, b.1.cy, b.0))
    });
    let mut out: Vec<TerritoryClaim> = Vec::with_capacity(indexed.len());
    for (_, claim) in indexed {
        match out.last_mut() {
            Some(last) if last.cx == claim.cx && last.cy == claim.cy => {
                *last = claim;
            }
            _ => out.push(claim),
        }
    }
    out
}

/// Como [`effective_claims`], mas na ordem de primeira inserção da
/// coordenada (a ordem de iteração do `Record` do TS: reatribuir chave
/// existente mantém a posição e troca o valor).
fn effective_claims_in_order(claims: &[TerritoryClaim]) -> Vec<TerritoryClaim> {
    let mut indexed: Vec<(usize, TerritoryClaim)> =
        claims.iter().copied().enumerate().collect();
    indexed.sort_by(|a, b| (a.1.cx, a.1.cy, a.0).cmp(&(b.1.cx, b.1.cy, b.0)));
    // (primeiro índice da coordenada, claim efetivo = último)
    let mut groups: Vec<(usize, TerritoryClaim)> = Vec::new();
    for (idx, claim) in indexed {
        match groups.last_mut() {
            Some((_, last)) if last.cx == claim.cx && last.cy == claim.cy => {
                *last = claim;
            }
            _ => groups.push((idx, claim)),
        }
    }
    groups.sort_by_key(|(first_idx, _)| *first_idx);
    groups.into_iter().map(|(_, claim)| claim).collect()
}

fn owner_at(effective: &[TerritoryClaim], cx: i64, cy: i64) -> Option<i32> {
    effective
        .binary_search_by(|c| (c.cx, c.cy).cmp(&(cx, cy)))
        .ok()
        .map(|i| effective[i].owner)
}

fn border_from(effective: &[TerritoryClaim], cx: i64, cy: i64, owner: i32) -> TerritoryBorder {
    let differs = |dx: i64, dy: i64| match (cx.checked_add(dx), cy.checked_add(dy)) {
        (Some(nx), Some(ny)) => owner_at(effective, nx, ny) != Some(owner),
        _ => true, // vizinho fora do i64 não tem dono: fronteira
    };
    TerritoryBorder {
        n: differs(0, -1),
        s: differs(0, 1),
        e: differs(1, 0),
        w: differs(-1, 0),
    }
}

/// Fronteira de um chunk reivindicado contra o array de claims
/// (vizinho ausente ou de outro dono = fronteira naquele lado).
/// Para pintar muitos, prefira [`territory_paint`] (lote).
pub fn territory_border(
    claims: &[TerritoryClaim],
    cx: i64,
    cy: i64,
    owner: i32,
) -> TerritoryBorder {
    border_from(&effective_claims(claims), cx, cy, owner)
}

/// Retângulos de território para pintar no mapa principal (e no mapa
/// grande), com culling pela vista: custo é da tela, não do território.
/// Port de `territoryPaint` sobre array de claims:
/// - `view` corta só quem está estritamente fora (encostar na borda da
///   vista mantém o retângulo, como no TS);
/// - saída ordenada por (cy, cx), como o `sort` final do TS;
/// - cor ausente vira [`DEFAULT_TERRITORY_COLOR`]; `is_player` é
///   `owner == player_owner`.
/// (`geo` ausente no TS = array vazio aqui.)
pub fn territory_paint(
    claims: &[TerritoryClaim],
    player_owner: i32,
    view: Option<ChunkRect>,
    world: WorldDims,
) -> Vec<TerritoryPaint> {
    let effective = effective_claims(claims);
    let mut out: Vec<TerritoryPaint> = Vec::new();
    for claim in &effective {
        let rect = chunk_rect(claim.cx, claim.cy, world);
        if let Some(view) = view {
            if rect.x1 < view.x0
                || rect.x0 > view.x1
                || rect.y1 < view.y0
                || rect.y0 > view.y1
            {
                continue;
            }
        }
        out.push(TerritoryPaint {
            cx: claim.cx,
            cy: claim.cy,
            x: rect.x0,
            y: rect.y0,
            w: OPEN_CHUNK,
            h: OPEN_CHUNK,
            owner: claim.owner,
            color: claim.color.unwrap_or(DEFAULT_TERRITORY_COLOR),
            is_player: claim.owner == player_owner,
            border: border_from(&effective, claim.cx, claim.cy, claim.owner),
        });
    }
    out.sort_by(|a, b| (a.cy, a.cx).cmp(&(b.cy, b.cx)));
    out
}

// ------------------------------------------------------------- névoa

/// Raio da névoa ao redor da capital por era da cidade (índice = tier).
pub const FOG_RADIUS_BY_TIER: [f64; 6] = [540.0, 700.0, 880.0, 1100.0, 1360.0, 1660.0];
pub const FOG_ROAD_RADIUS: f64 = 300.0;
pub const FOG_CHUNK_RADIUS: f64 = 310.0;
pub const FOG_BUILDING_RADIUS: f64 = 270.0;
/// Largura da transição (claro -> denso).
pub const FOG_BAND: f64 = 340.0;
/// Passo de amostragem das estradas (literal 170 dentro de `fogSources`).
pub const FOG_ROAD_SAMPLE_STEP: f64 = 170.0;
/// Teto do bônus de território no raio da capital (literal 240 no TS).
pub const FOG_TERRITORY_BONUS_CAP: f64 = 240.0;

/// Raio da névoa da capital: base da era (tier fracionário trunca, fora de
/// 0..=5 satura, `NaN` vira era 0 — o `Math.floor(tier) || 0` do TS) mais
/// bônus de território `min(240, sqrt(chunks) * 22)`. Port de
/// `fogRadiusForTier` (default do TS: `territoryChunks = 0`).
pub fn fog_radius_for_tier(tier: f64, territory_chunks: f64) -> f64 {
    let floored = tier.floor();
    let floored = if floored == 0.0 || floored.is_nan() {
        0.0
    } else {
        floored
    };
    let idx = js_max(0.0, js_min((FOG_RADIUS_BY_TIER.len() - 1) as f64, floored)) as usize;
    let base = FOG_RADIUS_BY_TIER[idx];
    // território grande empurra a névoa um pouco mais (teto honesto:
    // quem manda longe é estrada, não o tamanho do reino no papel)
    base + js_min(
        FOG_TERRITORY_BONUS_CAP,
        js_max(0.0, territory_chunks).sqrt() * 22.0,
    )
}

/// Fonte de "conhecido" que fura a névoa: disco (x, y, r).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct FogSource {
    pub x: f64,
    pub y: f64,
    pub r: f64,
}

/// Campo plantado (retângulo) que fura a névoa no próprio entorno.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct FieldRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// Entradas de [`fog_sources`], já achatadas (o `FogStateLike` do TS):
/// - `capital`: `CAPITAL` vigente (muda na fundação; default
///   [`DEFAULT_CAPITAL`]);
/// - `player_owner`: código do dono jogador (o `"coroa"` default do TS);
/// - `explored_chunks`: chaves de `exploredChunks` já parseadas
///   ([`parse_chunk_key`]; chave inválida o chamador descarta, como o TS);
/// - `claims`: claims da geopolítica (só os do jogador furam a névoa e
///   contam para o bônus de território);
/// - `roads`: só os traços `kind == "estrada"` (quem chama filtra);
/// - `buildings`/`fields`: obras e campos.
pub struct FogInputs<'a> {
    pub tier: f64,
    pub capital: Point,
    pub player_owner: i32,
    pub explored_chunks: &'a [ChunkCoord],
    pub claims: &'a [TerritoryClaim],
    pub roads: &'a [&'a [Point]],
    pub buildings: &'a [Point],
    pub fields: &'a [FieldRect],
}

impl<'a> FogInputs<'a> {
    /// Só capital/jogador, resto vazio e tier 0 (defaults do TS).
    pub fn new(capital: Point, player_owner: i32) -> Self {
        FogInputs {
            tier: 0.0,
            capital,
            player_owner,
            explored_chunks: &[],
            claims: &[],
            roads: &[],
            buildings: &[],
            fields: &[],
        }
    }
}

/// Fontes de "conhecido" que furam a névoa, na ordem do TS: capital,
/// chunks explorados, chunks reivindicados pelo jogador (sem repetir
/// chunk já visto), amostras das estradas, obras, campos. Estrada vira
/// corredor (amostras a cada ~170 ao longo de cada segmento, extremos
/// inclusos — junção de segmentos repete); chunk vira disco no centro
/// dele; obra/campo, disco no próprio lugar. Port de `fogSources`.
pub fn fog_sources(inputs: &FogInputs, world: WorldDims) -> Vec<FogSource> {
    let effective = effective_claims_in_order(inputs.claims);
    let territory = effective
        .iter()
        .filter(|c| c.owner == inputs.player_owner)
        .count();
    let mut out: Vec<FogSource> = vec![FogSource {
        x: inputs.capital.x,
        y: inputs.capital.y,
        r: fog_radius_for_tier(inputs.tier, territory as f64),
    }];
    let mut seen_chunks: Vec<ChunkCoord> = Vec::new();
    let mut add_chunk = |coord: ChunkCoord, out: &mut Vec<FogSource>| {
        if seen_chunks.contains(&coord) {
            return;
        }
        seen_chunks.push(coord);
        let center = chunk_center(coord.cx, coord.cy, world);
        out.push(FogSource {
            x: center.x,
            y: center.y,
            r: FOG_CHUNK_RADIUS,
        });
    };
    for &coord in inputs.explored_chunks {
        add_chunk(coord, &mut out);
    }
    for claim in &effective {
        if claim.owner == inputs.player_owner {
            add_chunk(
                ChunkCoord {
                    cx: claim.cx,
                    cy: claim.cy,
                },
                &mut out,
            );
        }
    }
    for road in inputs.roads {
        for segment in road.windows(2) {
            let (a, b) = (segment[0], segment[1]);
            let steps = js_max(
                1.0,
                ((b.x - a.x).hypot(b.y - a.y) / FOG_ROAD_SAMPLE_STEP).ceil(),
            );
            // steps é inteiro >= 1 (ou NaN/infinito se o traço for inválido:
            // aí o laço do TS também não produziria amostra útil)
            if !steps.is_finite() || steps > i64::MAX as f64 {
                continue;
            }
            let steps = steps as i64;
            for k in 0..=steps {
                let k = k as f64;
                out.push(FogSource {
                    x: a.x + ((b.x - a.x) * k) / steps as f64,
                    y: a.y + ((b.y - a.y) * k) / steps as f64,
                    r: FOG_ROAD_RADIUS,
                });
            }
        }
    }
    for b in inputs.buildings {
        out.push(FogSource {
            x: b.x,
            y: b.y,
            r: FOG_BUILDING_RADIUS,
        });
    }
    for f in inputs.fields {
        out.push(FogSource {
            x: f.x + f.w / 2.0,
            y: f.y + f.h / 2.0,
            r: js_max(
                FOG_BUILDING_RADIUS,
                js_max(f.w, f.h) / 2.0 + 120.0,
            ),
        });
    }
    out
}

fn smooth01(t: f64) -> f64 {
    let c = js_max(0.0, js_min(1.0, t));
    c * c * (3.0 - 2.0 * c)
}

/// Alfa da névoa num ponto: 0 dentro do conhecido, 1 além da faixa de
/// transição (mínimo sobre as fontes; sem fonte, 1). Port de `fogAlphaAt`.
pub fn fog_alpha_at(x: f64, y: f64, sources: &[FogSource]) -> f64 {
    let mut alpha = 1.0;
    for src in sources {
        let d = (x - src.x).hypot(y - src.y);
        let a = smooth01((d - (src.r - FOG_BAND / 2.0)) / FOG_BAND);
        if a < alpha {
            alpha = a;
        }
        if alpha <= 0.0 {
            break;
        }
    }
    alpha
}

/// Chunk vale gerar/desenhar? Só se encosta no conhecido (centro dentro do
/// raio + meia diagonal do chunk). Além da névoa: nem bake, nem geração.
/// Port de `chunkRevealedByFog`.
pub fn chunk_revealed_by_fog(
    cx: i64,
    cy: i64,
    sources: &[FogSource],
    world: WorldDims,
) -> bool {
    let center = chunk_center(cx, cy, world);
    let reach = (OPEN_CHUNK / 2.0) * std::f64::consts::SQRT_2;
    sources
        .iter()
        .any(|src| (center.x - src.x).hypot(center.y - src.y) <= src.r + reach)
}

#[cfg(test)]
mod tests {
    use super::*;

    const WORLD: WorldDims = LEGACY_MEDIUM_WORLD_DIMS; // 2700×1890, ox 650, oy 455
    const PHONE: PopoverViewport = PopoverViewport {
        width: 360.0,
        height: 740.0,
    };

    fn anchor(left: f64, right: f64, top: f64, bottom: f64) -> PopoverAnchor {
        PopoverAnchor {
            left,
            right,
            top,
            bottom,
        }
    }

    fn size(width: f64, height: f64) -> PopoverSize {
        PopoverSize { width, height }
    }

    fn claim(cx: i64, cy: i64, owner: i32) -> TerritoryClaim {
        TerritoryClaim {
            cx,
            cy,
            owner,
            color: None,
        }
    }

    fn approx(a: f64, b: f64) {
        assert!((a - b).abs() < 1e-9, "{a} != {b}");
    }

    // ------------------------------------------ popover (ui-clamp.test.ts)

    #[test]
    fn popover_regressao_ritmo_do_reino() {
        // botão de velocidade termina ~136px antes da borda (ícones à direita)
        let pos = clamp_popover_position(
            anchor(150.0, 224.0, 8.0, 48.0),
            size(300.0, 220.0),
            PHONE,
            8.0,
            8.0,
            NO_INSETS,
        );
        assert!(pos.left >= 8.0);
        assert!(pos.left + 300.0 <= PHONE.width - 8.0);
        assert_eq!(pos.top, 56.0); // abaixo do botão, com respiro
    }

    #[test]
    fn popover_bordas_do_celular() {
        // esquerda: botão colado à esquerda mantém margem
        let pos = clamp_popover_position(
            anchor(8.0, 52.0, 8.0, 52.0),
            size(288.0, 300.0),
            PHONE,
            8.0,
            8.0,
            NO_INSETS,
        );
        assert_eq!(pos.left, 8.0);
        // direita: botão colado à direita alinha sem vazar
        let pos = clamp_popover_position(
            anchor(308.0, 352.0, 8.0, 52.0),
            size(300.0, 220.0),
            PHONE,
            8.0,
            8.0,
            NO_INSETS,
        );
        assert_eq!(pos.left, 52.0);
        assert_eq!(pos.left + 300.0, PHONE.width - 8.0);
        // inferior: menu do mapa (ancorado embaixo) vira para cima
        let pos = clamp_popover_position(
            anchor(308.0, 352.0, 684.0, 728.0),
            size(288.0, 420.0),
            PHONE,
            8.0,
            8.0,
            NO_INSETS,
        );
        assert_eq!(pos.top, 684.0 - 8.0 - 420.0);
        assert!(pos.top >= 8.0);
        assert!(pos.top + 420.0 <= PHONE.height - 8.0);
        // superior: sem espaço acima nem abaixo, clamp na margem do topo
        let pos = clamp_popover_position(
            anchor(308.0, 352.0, 300.0, 344.0),
            size(300.0, 760.0),
            PHONE,
            8.0,
            8.0,
            NO_INSETS,
        );
        assert_eq!(pos.top, 8.0);
    }

    #[test]
    fn popover_maior_que_viewport_encosta_nas_margens() {
        let pos = clamp_popover_position(
            anchor(150.0, 224.0, 8.0, 48.0),
            size(500.0, 900.0),
            PHONE,
            8.0,
            8.0,
            NO_INSETS,
        );
        assert_eq!(pos.left, 8.0);
        assert_eq!(pos.top, 8.0);
    }

    #[test]
    fn popover_margem_e_respiro_customizados() {
        let pos = clamp_popover_position(
            anchor(308.0, 352.0, 8.0, 52.0),
            size(300.0, 220.0),
            PHONE,
            12.0,
            4.0,
            NO_INSETS,
        );
        assert_eq!(pos.left + 300.0, PHONE.width - 12.0);
        assert_eq!(pos.top, 56.0);
    }

    #[test]
    fn popover_prefere_abaixo_quando_cabe_nos_dois() {
        // cabe acima e abaixo: abre abaixo (só vira se não couber abaixo)
        let pos = clamp_popover_position(
            anchor(308.0, 352.0, 300.0, 344.0),
            size(300.0, 200.0),
            PHONE,
            8.0,
            8.0,
            NO_INSETS,
        );
        assert_eq!(pos.top, 352.0);
        // não cabe abaixo nem acima, mas cabe na viewport: clamp embaixo
        let pos = clamp_popover_position(
            anchor(308.0, 352.0, 300.0, 344.0),
            size(300.0, 700.0),
            PHONE,
            8.0,
            8.0,
            NO_INSETS,
        );
        assert_eq!(pos.top, PHONE.height - 700.0 - 8.0);
    }

    #[test]
    fn popover_safe_area_notch_em_paisagem() {
        // ui-menus-contract.test.ts: paisagem 740×360, notch à esquerda
        let phone = PopoverViewport {
            width: 740.0,
            height: 360.0,
        };
        let insets = SafeInsets {
            top: 0.0,
            right: 0.0,
            bottom: 21.0,
            left: 47.0,
        };
        let pos = clamp_popover_position(
            anchor(60.0, 104.0, 8.0, 52.0),
            size(300.0, 200.0),
            phone,
            8.0,
            8.0,
            insets,
        );
        assert!(pos.left >= 47.0 + 8.0);
        assert!(pos.top + 200.0 <= 360.0 - 21.0 - 8.0);
        assert_eq!(
            popover_width(
                460.0,
                360.0,
                8.0,
                SafeInsets {
                    top: 0.0,
                    right: 0.0,
                    bottom: 0.0,
                    left: 47.0
                }
            ),
            360.0 - 16.0 - 47.0
        );
    }

    #[test]
    fn popover_safe_area_direita_topo_e_fundo() {
        // inset à direita empurra o clamp horizontal
        let pos = clamp_popover_position(
            anchor(688.0, 732.0, 8.0, 52.0),
            size(300.0, 200.0),
            PopoverViewport {
                width: 740.0,
                height: 360.0,
            },
            8.0,
            8.0,
            SafeInsets {
                right: 47.0,
                ..NO_INSETS
            },
        );
        assert_eq!(pos.left, 740.0 - 300.0 - 8.0 - 47.0);
        // inset no topo: nem abrindo abaixo nasce sob o notch
        let pos = clamp_popover_position(
            anchor(308.0, 352.0, 0.0, 20.0),
            size(300.0, 200.0),
            PHONE,
            8.0,
            8.0,
            SafeInsets {
                top: 30.0,
                ..NO_INSETS
            },
        );
        assert_eq!(pos.top, 38.0);
        // inset embaixo conta no "cabe abaixo": vira para cima
        let pos = clamp_popover_position(
            anchor(308.0, 352.0, 500.0, 544.0),
            size(300.0, 200.0),
            PHONE,
            8.0,
            8.0,
            SafeInsets {
                bottom: 100.0,
                ..NO_INSETS
            },
        );
        assert_eq!(pos.top, 500.0 - 8.0 - 200.0);
    }

    #[test]
    fn popover_width_capa_na_viewport() {
        assert_eq!(popover_width(460.0, 360.0, 8.0, NO_INSETS), 344.0);
        assert_eq!(popover_width(300.0, 360.0, 8.0, NO_INSETS), 300.0);
        assert_eq!(popover_width(460.0, 1280.0, 8.0, NO_INSETS), 460.0);
        // viewport menor que as margens / preferida negativa: piso 0
        assert_eq!(popover_width(300.0, 10.0, 8.0, NO_INSETS), 0.0);
        assert_eq!(popover_width(-5.0, 360.0, 8.0, NO_INSETS), 0.0);
        // insets dos dois lados descontam
        assert_eq!(
            popover_width(
                800.0,
                740.0,
                8.0,
                SafeInsets {
                    left: 47.0,
                    right: 47.0,
                    ..NO_INSETS
                }
            ),
            740.0 - 16.0 - 94.0
        );
    }

    #[test]
    fn popover_nan_propaga_como_no_js() {
        assert!(popover_width(f64::NAN, 360.0, 8.0, NO_INSETS).is_nan());
        let pos = clamp_popover_position(
            anchor(0.0, f64::NAN, 0.0, f64::NAN),
            size(300.0, 200.0),
            PHONE,
            8.0,
            8.0,
            NO_INSETS,
        );
        assert!(pos.left.is_nan() && pos.top.is_nan());
    }

    // ------------------------------------------- feedback (ui-qol.test.ts)

    #[test]
    fn feedback_rotineiro_some() {
        let quiet = [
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
        for text in quiet {
            assert_eq!(classify_feedback(text), FEEDBACK_SILENCIOSO, "{text}");
        }
    }

    #[test]
    fn feedback_importante_vira_carta() {
        let letters = [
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
        for text in letters {
            assert_eq!(classify_feedback(text), FEEDBACK_CARTA, "{text}");
        }
    }

    #[test]
    fn feedback_bloqueante_mostra_aviso() {
        let warnings = [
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
        for text in warnings {
            assert_eq!(classify_feedback(text), FEEDBACK_AVISO, "{text}");
        }
        assert_eq!(classify_feedback(""), FEEDBACK_SILENCIOSO);
        assert_eq!(classify_feedback("   "), FEEDBACK_SILENCIOSO);
    }

    #[test]
    fn feedback_prioridade_entre_classes() {
        // essencial vence importante; importante vence bloqueante;
        // tropeço quieto vence bloqueante ("já foi" casaria nos dois)
        assert_eq!(
            classify_feedback("🎉 Festa! Mas não consegui salvar."),
            FEEDBACK_AVISO
        );
        assert_eq!(
            classify_feedback("Vitória! Recursos insuficientes para o saque."),
            FEEDBACK_CARTA
        );
        assert_eq!(classify_feedback("Já foi pega."), FEEDBACK_SILENCIOSO);
        assert_eq!(classify_feedback("Já foi entregue."), FEEDBACK_AVISO);
        // caixa alta com acento também casa (regex /i)
        assert_eq!(classify_feedback("VITÓRIA TOTAL"), FEEDBACK_CARTA);
        assert_eq!(classify_feedback("NÃO DÁ PARA CONSTRUIR AÍ"), FEEDBACK_AVISO);
        // espaços nas pontas são aparados antes das âncoras ^
        assert_eq!(classify_feedback("  Sem nome definido.  "), FEEDBACK_AVISO);
    }

    #[test]
    fn feedback_alternativas_das_regexes() {
        let warnings = [
            "Falta madeira para a obra.",
            "Faltam 3 dias para a colheita.",
            "Não sobem sem estrada.",
            "Não alcança o outro lado.",
            "Espere a próxima estação.",
            "Precisa de um celeiro antes.",
            "A obra pede ao menos 2 construtores.",
            "Isso exige antes uma forja.",
            "Arquivo inválido.",
            "Já está ocupado.",
            "Poucos aldeões para isso.",
            "Longe demais da capital.",
            "Isso é coisa de vila.",
            "Libera ao virar cidade.",
            "Só o rei pode assinar leis.",
            "Nenhum recurso no depósito.",
            "Nada seu foi tocado aqui.",
            "Colha ou perca a safra.",
            "Dê um nome ao reino.",
            "Quartéis cheios.",
            "A tinta acabou.",
            "Eles pedem pão.",
            "O bairro ainda está crescendo.",
            "Máx. de casas atingido.",
            "Dentro da muralha já há cultura.",
            "Encostado demais na margem.",
            "Isso cairia no rio.",
        ];
        for text in warnings {
            assert_eq!(classify_feedback(text), FEEDBACK_AVISO, "{text}");
        }
        let letters = [
            "O povoado virou vila!",
            "Casa Central pronta.",
            "Casa Central ampliada.",
            "Tesouro encontrado nas ruínas.",
            "Relatório completo da estação.",
            "Fogo apagado a tempo.",
        ];
        for text in letters {
            assert_eq!(classify_feedback(text), FEEDBACK_CARTA, "{text}");
        }
        // quase-casos que NÃO casam no TS
        let quiet = [
            "Ele pede",              // pede sem complemento
            "Só pode entrar quem tem chave.", // falta o segundo espaço do padrão
            "Faltam muitos dias.",   // faltam sem dígito
            "O sino da Casa Central tocou.", // casa central sem ampliada/pronta
        ];
        for text in quiet {
            assert_eq!(classify_feedback(text), FEEDBACK_SILENCIOSO, "{text}");
        }
        assert_eq!(feedback_kind_name(0), Some("silencioso"));
        assert_eq!(feedback_kind_name(1), Some("carta"));
        assert_eq!(feedback_kind_name(2), Some("aviso"));
        assert_eq!(feedback_kind_name(3), None);
    }

    // ------------------------------------------------------------ chunks

    #[test]
    fn chunk_coord_rect_center() {
        // capital (700, 470) no Médio legado: floor(1350/320)=4, floor(925/320)=2
        assert_eq!(
            chunk_coord_at(700.0, 470.0, WORLD),
            ChunkCoord { cx: 4, cy: 2 }
        );
        assert_eq!(
            chunk_rect(4, 2, WORLD),
            ChunkRect {
                x0: 630.0,
                y0: 185.0,
                x1: 950.0,
                y1: 505.0
            }
        );
        assert_eq!(
            chunk_center(4, 2, WORLD),
            Point { x: 790.0, y: 345.0 }
        );
        // borda oeste/norte do continente é o chunk 0; um passo além, -1
        assert_eq!(chunk_coord_at(-650.0, -455.0, WORLD), ChunkCoord { cx: 0, cy: 0 });
        assert_eq!(
            chunk_coord_at(-651.0, -456.0, WORLD),
            ChunkCoord { cx: -1, cy: -1 }
        );
        // centro cai dentro do próprio chunk, inclusive negativo
        for (cx, cy) in [(0, 0), (-3, 7), (25, -11)] {
            let c = chunk_center(cx, cy, WORLD);
            assert_eq!(chunk_coord_at(c.x, c.y, WORLD), ChunkCoord { cx, cy });
            let r = chunk_rect(cx, cy, WORLD);
            assert_eq!(r.x1 - r.x0, OPEN_CHUNK);
            assert_eq!(r.y1 - r.y0, OPEN_CHUNK);
            approx((r.x0 + r.x1) / 2.0, c.x);
            approx((r.y0 + r.y1) / 2.0, c.y);
        }
    }

    #[test]
    fn chunk_gerado_grade_e_ponto() {
        // Médio legado: ceil(2700/320)=9 colunas, ceil(1890/320)=6 linhas
        assert_eq!(initial_chunk_cols(WORLD), 9);
        assert_eq!(initial_chunk_rows(WORLD), 6);
        assert!(!is_generated_chunk(0, 0, WORLD));
        assert!(!is_generated_chunk(8, 5, WORLD));
        assert!(is_generated_chunk(9, 0, WORLD));
        assert!(is_generated_chunk(0, 6, WORLD));
        assert!(is_generated_chunk(-1, 0, WORLD));
        assert!(is_generated_chunk(0, -1, WORLD));
        // retângulo inicial [-650, 2050) × [-455, 1435)
        assert!(!is_generated_point(-650.0, -455.0, WORLD));
        assert!(!is_generated_point(2049.999, 1434.999, WORLD));
        assert!(is_generated_point(2050.0, 0.0, WORLD));
        assert!(is_generated_point(0.0, 1435.0, WORLD));
        assert!(is_generated_point(-650.001, 0.0, WORLD));
        assert!(!is_generated_point(f64::NAN, f64::NAN, WORLD));
        // outro tamanho (Grande novo) muda a grade
        let grande = WorldDims {
            width: 6200.0,
            height: 4340.0,
            ox: 2400.0,
            oy: 1680.0,
        };
        assert_eq!(initial_chunk_cols(grande), 20);
        assert_eq!(initial_chunk_rows(grande), 14);
        assert!(!is_generated_chunk(19, 13, grande));
        assert!(is_generated_chunk(20, 13, grande));
    }

    #[test]
    fn chunk_key_roundtrip_e_parse() {
        assert_eq!(chunk_key(4, 2), "4,2");
        assert_eq!(chunk_key(-3, -5), "-3,-5");
        assert_eq!(parse_chunk_key("4,2"), Some(ChunkCoord { cx: 4, cy: 2 }));
        assert_eq!(parse_chunk_key("-3,-5"), Some(ChunkCoord { cx: -3, cy: -5 }));
        assert_eq!(parse_chunk_key("007,0"), Some(ChunkCoord { cx: 7, cy: 0 }));
        assert_eq!(parse_chunk_key("-0,0"), Some(ChunkCoord { cx: 0, cy: 0 }));
        assert_eq!(
            parse_chunk_key("00000000000000000001,2"),
            Some(ChunkCoord { cx: 1, cy: 2 })
        );
        // inteiro seguro do JS: 2^53-1 entra, 2^53 não
        assert_eq!(
            parse_chunk_key("9007199254740991,0"),
            Some(ChunkCoord {
                cx: 9007199254740991,
                cy: 0
            })
        );
        for invalid in [
            "",
            "1",
            "1,",
            ",2",
            "1,2,3",
            "+1,2",
            "1, 2",
            " 1,2",
            "1.0,2",
            "a,b",
            "--1,2",
            "-,2",
            "9007199254740992,0",
            "99999999999999999999999,0",
        ] {
            assert_eq!(parse_chunk_key(invalid), None, "{invalid:?}");
        }
    }

    // --------------------------------------------------------- território

    #[test]
    fn territorio_chunk_isolado() {
        let claims = [TerritoryClaim {
            color: Some(0x112233),
            ..claim(2, 1, 7)
        }];
        let paint = territory_paint(&claims, 7, None, WORLD);
        assert_eq!(paint.len(), 1);
        let cell = paint[0];
        assert_eq!((cell.cx, cell.cy), (2, 1));
        assert_eq!(cell.x, 2.0 * 320.0 - 650.0);
        assert_eq!(cell.y, 320.0 - 455.0);
        assert_eq!((cell.w, cell.h), (320.0, 320.0));
        assert_eq!(cell.owner, 7);
        assert_eq!(cell.color, 0x112233);
        assert!(cell.is_player);
        // sem vizinho nenhum: fronteira nos 4 lados
        assert_eq!(
            cell.border,
            TerritoryBorder {
                n: true,
                s: true,
                e: true,
                w: true
            }
        );
        // cor ausente = reserva "#4e9b3a"; dono != jogador
        let paint = territory_paint(&[claim(0, 0, 3)], 7, None, WORLD);
        assert_eq!(paint[0].color, DEFAULT_TERRITORY_COLOR);
        assert!(!paint[0].is_player);
        assert!(territory_paint(&[], 7, None, WORLD).is_empty());
    }

    #[test]
    fn territorio_fronteiras_internas_e_entre_reinos() {
        // bloco 2×2 do jogador + vizinho de outro reino a leste de (1,0)
        let claims = [
            claim(0, 0, 1),
            claim(1, 0, 1),
            claim(0, 1, 1),
            claim(1, 1, 1),
            claim(2, 0, 2),
        ];
        let paint = territory_paint(&claims, 1, None, WORLD);
        let at = |cx, cy| paint.iter().find(|c| c.cx == cx && c.cy == cy).unwrap();
        // interior do bloco não é fronteira; contorno é
        assert_eq!(
            at(0, 0).border,
            TerritoryBorder { n: true, s: false, e: false, w: true }
        );
        assert_eq!(
            at(1, 1).border,
            TerritoryBorder { n: false, s: true, e: true, w: false }
        );
        // entre reinos: fronteira dos dois lados
        assert!(at(1, 0).border.e);
        assert!(at(2, 0).border.w);
        assert!(!at(2, 0).is_player);
        // helper avulso concorda com o lote
        assert_eq!(territory_border(&claims, 0, 0, 1), at(0, 0).border);
        assert_eq!(territory_border(&claims, 2, 0, 2), at(2, 0).border);
    }

    #[test]
    fn territorio_ordenacao_culling_e_duplicata() {
        let claims = [claim(5, 3, 1), claim(1, 3, 1), claim(9, -2, 1), claim(1, 3, 2)];
        let paint = territory_paint(&claims, 1, None, WORLD);
        // duplicata (1,3): última vence, como no Record; ordem (cy, cx)
        let coords: Vec<(i64, i64, i32)> =
            paint.iter().map(|c| (c.cx, c.cy, c.owner)).collect();
        assert_eq!(coords, vec![(9, -2, 1), (1, 3, 2), (5, 3, 1)]);
        // culling: vista que só encosta na borda mantém; fora estrito corta
        let rect = chunk_rect(1, 3, WORLD);
        let touching = ChunkRect {
            x0: rect.x1,
            y0: rect.y1,
            x1: rect.x1 + 100.0,
            y1: rect.y1 + 100.0,
        };
        let paint = territory_paint(&claims, 1, Some(touching), WORLD);
        assert!(paint.iter().any(|c| (c.cx, c.cy) == (1, 3)));
        let away = ChunkRect {
            x0: rect.x1 + 0.001,
            ..touching
        };
        let paint = territory_paint(&claims, 1, Some(away), WORLD);
        assert!(!paint.iter().any(|c| (c.cx, c.cy) == (1, 3)));
        // vista cobrindo tudo = sem vista
        let all = ChunkRect {
            x0: -1e9,
            y0: -1e9,
            x1: 1e9,
            y1: 1e9,
        };
        assert_eq!(
            territory_paint(&claims, 1, Some(all), WORLD).len(),
            territory_paint(&claims, 1, None, WORLD).len()
        );
    }

    // --------------------------------------------------------------- névoa

    #[test]
    fn nevoa_raio_por_era_e_territorio() {
        // open-world-map.test.ts: raio cresce com a era, bônus com teto
        let radii: Vec<f64> = (0..=5).map(|t| fog_radius_for_tier(t as f64, 0.0)).collect();
        assert_eq!(radii, FOG_RADIUS_BY_TIER.to_vec());
        for i in 1..radii.len() {
            assert!(radii[i] > radii[i - 1]);
        }
        assert!(fog_radius_for_tier(2.0, 40.0) > fog_radius_for_tier(2.0, 0.0));
        approx(
            fog_radius_for_tier(2.0, 40.0),
            880.0 + 40.0f64.sqrt() * 22.0,
        );
        assert!(fog_radius_for_tier(2.0, 100000.0) - fog_radius_for_tier(2.0, 0.0) <= 240.0);
        assert_eq!(fog_radius_for_tier(2.0, 100000.0), 880.0 + 240.0);
        // tier fracionário trunca; fora da faixa satura; NaN = era 0
        assert_eq!(fog_radius_for_tier(2.9, 0.0), 880.0);
        assert_eq!(fog_radius_for_tier(-3.0, 0.0), 540.0);
        assert_eq!(fog_radius_for_tier(99.0, 0.0), 1660.0);
        assert_eq!(fog_radius_for_tier(f64::NAN, 0.0), 540.0);
        assert_eq!(fog_radius_for_tier(f64::INFINITY, 0.0), 1660.0);
        // território negativo não encolhe; NaN propaga como no JS
        assert_eq!(fog_radius_for_tier(0.0, -10.0), 540.0);
        assert!(fog_radius_for_tier(0.0, f64::NAN).is_nan());
    }

    #[test]
    fn nevoa_fontes_capital_chunks_e_dedup() {
        let explored = [
            ChunkCoord { cx: 1, cy: 1 },
            ChunkCoord { cx: 1, cy: 1 }, // repetido: uma fonte só
            ChunkCoord { cx: 2, cy: 0 },
        ];
        let claims = [
            claim(1, 1, 1), // já explorado: não repete
            claim(3, 0, 1),
            claim(4, 0, 2), // outro reino: não fura a névoa do jogador
        ];
        let inputs = FogInputs {
            tier: 0.0,
            explored_chunks: &explored,
            claims: &claims,
            ..FogInputs::new(DEFAULT_CAPITAL, 1)
        };
        let sources = fog_sources(&inputs, WORLD);
        assert_eq!(sources.len(), 1 + 3);
        // capital primeiro, raio com bônus dos 2 chunks do jogador
        assert_eq!((sources[0].x, sources[0].y), (700.0, 470.0));
        approx(sources[0].r, 540.0 + 2.0f64.sqrt() * 22.0);
        // depois os centros dos chunks, na ordem explorado → reivindicado
        let centers: Vec<Point> = [(1, 1), (2, 0), (3, 0)]
            .iter()
            .map(|&(cx, cy)| chunk_center(cx, cy, WORLD))
            .collect();
        for (src, center) in sources[1..].iter().zip(centers) {
            assert_eq!((src.x, src.y, src.r), (center.x, center.y, FOG_CHUNK_RADIUS));
        }
        // sem nada: só a capital, raio da era
        let inputs = FogInputs {
            tier: 5.0,
            ..FogInputs::new(DEFAULT_CAPITAL, 1)
        };
        let sources = fog_sources(&inputs, WORLD);
        assert_eq!(sources.len(), 1);
        assert_eq!(sources[0].r, 1660.0);
    }

    #[test]
    fn nevoa_fontes_estrada_obras_e_campos() {
        let road_a = [Point { x: 0.0, y: 0.0 }, Point { x: 340.0, y: 0.0 }];
        let road_b = [
            Point { x: 0.0, y: 100.0 },
            Point { x: 170.0, y: 100.0 },
            Point { x: 170.0, y: 270.0 },
        ];
        let road_point = [Point { x: 9.0, y: 9.0 }]; // sem segmento: nada
        let roads: [&[Point]; 3] = [&road_a, &road_b, &road_point];
        let buildings = [Point { x: 50.0, y: 60.0 }];
        let fields = [
            FieldRect { x: 0.0, y: 0.0, w: 100.0, h: 40.0 },
            FieldRect { x: 0.0, y: 0.0, w: 800.0, h: 100.0 },
        ];
        let inputs = FogInputs {
            roads: &roads,
            buildings: &buildings,
            fields: &fields,
            ..FogInputs::new(DEFAULT_CAPITAL, 1)
        };
        let sources = fog_sources(&inputs, WORLD);
        // capital + estrada A (340/170=2 passos → 3 amostras)
        // + estrada B (2 segmentos de 170 → 2+2, junção repete)
        // + 1 obra + 2 campos
        assert_eq!(sources.len(), 1 + 3 + 4 + 1 + 2);
        let road_xs: Vec<f64> = sources[1..4].iter().map(|s| s.x).collect();
        assert_eq!(road_xs, vec![0.0, 170.0, 340.0]);
        assert!(sources[1..8].iter().all(|s| s.r == FOG_ROAD_RADIUS));
        assert_eq!(
            sources[8],
            FogSource { x: 50.0, y: 60.0, r: FOG_BUILDING_RADIUS }
        );
        // campo pequeno: piso de obra; campo grande: meia-maior-dimensão+120
        assert_eq!(
            sources[9],
            FogSource { x: 50.0, y: 20.0, r: FOG_BUILDING_RADIUS }
        );
        assert_eq!(
            sources[10],
            FogSource { x: 400.0, y: 50.0, r: 520.0 }
        );
        // segmento curto ainda gera os dois extremos (steps mínimo 1)
        let short = [Point { x: 0.0, y: 0.0 }, Point { x: 10.0, y: 0.0 }];
        let roads: [&[Point]; 1] = [&short];
        let inputs = FogInputs {
            roads: &roads,
            ..FogInputs::new(DEFAULT_CAPITAL, 1)
        };
        assert_eq!(fog_sources(&inputs, WORLD).len(), 1 + 2);
    }

    #[test]
    fn nevoa_alfa_transicao_suave() {
        let sources = [FogSource { x: 0.0, y: 0.0, r: 540.0 }];
        assert_eq!(fog_alpha_at(0.0, 0.0, &sources), 0.0);
        // até r − banda/2 é claro; em r, meio; de r + banda/2 em diante, denso
        assert_eq!(fog_alpha_at(370.0, 0.0, &sources), 0.0);
        approx(fog_alpha_at(455.0, 0.0, &sources), 0.15625); // smooth(0.25)
        approx(fog_alpha_at(540.0, 0.0, &sources), 0.5);
        assert_eq!(fog_alpha_at(710.0, 0.0, &sources), 1.0);
        assert_eq!(fog_alpha_at(5000.0, 0.0, &sources), 1.0);
        // sem fonte: névoa total; vale o mínimo entre fontes
        assert_eq!(fog_alpha_at(0.0, 0.0, &[]), 1.0);
        let two = [
            FogSource { x: 0.0, y: 0.0, r: 540.0 },
            FogSource { x: 1000.0, y: 0.0, r: 300.0 },
        ];
        assert_eq!(fog_alpha_at(1000.0, 0.0, &two), 0.0);
        // monotônica ao afastar da fonte
        let mut prev = 0.0;
        for d in (0..=900).step_by(50) {
            let a = fog_alpha_at(d as f64, 0.0, &sources);
            assert!(a >= prev, "alfa caiu em {d}");
            prev = a;
        }
    }

    #[test]
    fn nevoa_chunk_revelado() {
        let center = chunk_center(0, 0, WORLD);
        let reach = 160.0 * std::f64::consts::SQRT_2;
        // centro exatamente a r + meia diagonal: encosta, revela
        let touching = [FogSource {
            x: center.x + reach,
            y: center.y,
            r: 0.0,
        }];
        assert!(chunk_revealed_by_fog(0, 0, &touching, WORLD));
        let beyond = [FogSource {
            x: center.x + reach + 1.0,
            y: center.y,
            r: 0.0,
        }];
        assert!(!chunk_revealed_by_fog(0, 0, &beyond, WORLD));
        assert!(!chunk_revealed_by_fog(0, 0, &[], WORLD));
        // capital era 0 não revela chunk longe; estrada até lá revela
        let inputs = FogInputs::new(DEFAULT_CAPITAL, 1);
        let before = fog_sources(&inputs, WORLD);
        assert!(!chunk_revealed_by_fog(30, 2, &before, WORLD));
        assert!(fog_alpha_at(30.0 * 320.0, 470.0, &before) > 0.9);
        let road = [
            Point { x: 700.0, y: 470.0 },
            Point { x: 30.0 * 320.0, y: 470.0 },
        ];
        let roads: [&[Point]; 1] = [&road];
        let inputs = FogInputs {
            roads: &roads,
            ..FogInputs::new(DEFAULT_CAPITAL, 1)
        };
        let after = fog_sources(&inputs, WORLD);
        assert!(chunk_revealed_by_fog(30, 2, &after, WORLD));
    }
}
