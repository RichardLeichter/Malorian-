//! Geopolítica pura do Maloria — port numérico de `src/game/geopolitics.ts`.
//!
//! Território por chunks, reinos vizinhos, moedas com lastro/câmbio, rotas
//! comerciais com pedágio em postos de fronteira e cidades-filhas com
//! imposto. Só a lógica de estado/números: sem strings nem objetos JS.
//!
//! Convenções do port (quem integra mapeia os ids):
//! - ids de reino/moeda/dono são `u32` opacos; `0` é o sentinela inválido
//!   (equivale a `""`/ausente no TS — `claim_chunk` recusa dono `0`).
//!   Ids devem ser únicos por coleção; `add_currency`/`add_kingdom`
//!   substituem um registro existente com o mesmo id, como a atribuição
//!   em `Record` do TS. Buscas por id acham o primeiro registro.
//! - coordenadas de chunk são `(cx, cy)` em `i64`; a chave `"cx,cy"` só
//!   aparece em `parse_chunk_key`.
//! - bioma é um código `i32` opaco (`Option<i32>`, `None` = sem bioma).
//! - dias são `i64`; dinheiro/relação/taxas são `f64`, como o `number`
//!   do TS. `NaN` propaga igual ao JS (ver `clamp_js`/`max_js`).
//! - as funções mutam o `GeoState` recebido (estilo tick de simulação),
//!   como no TS. Aleatoriedade via rng injetado `&mut dyn FnMut() -> f64`
//!   devolvendo `[0, 1)`: o rng é consumido exatamente nas mesmas
//!   situações e na mesma ordem que no TS (rotas/cidades puladas e
//!   expansão sem candidatos não consomem rng).
//! - `relation`: -100 (hostil) .. 100 (aliado). `expansion`: 0..1,
//!   propensão do reino a expandir — quem chama decide a frequência
//!   (ex.: a cada estação, se `rng() < expansion`, chama `expand_kingdom`).
//!
//! Sem dependências, sem `unsafe`, determinístico para uma dada sequência
//! de rng.

#![forbid(unsafe_code)]

use std::collections::{HashMap, HashSet};

/// Moedas cunhadas por unidade de ouro depositada como lastro.
pub const COINS_PER_GOLD: f64 = 10.0;
/// Limites do câmbio (unidades de `to` por 1 de `from`).
pub const EXCHANGE_MIN: f64 = 0.01;
pub const EXCHANGE_MAX: f64 = 100.0;
/// Abaixo disto (inclusive) o reino é hostil demais para abrir rota.
pub const TRADE_MIN_RELATION: f64 = -50.0;
/// Renda por habitante de cidade-filha por tick de imposto.
pub const CITY_INCOME_PER_CAPITA: f64 = 1.0;

// Constantes que no TS são literais inline, nomeadas para a integração.
pub const DEFAULT_TOLL: f64 = 0.05;
pub const MAX_TOLL: f64 = 0.25;
/// Teto do pedágio total de uma rota, fração do volume bruto.
pub const TRADE_TOLL_CAP: f64 = 0.3;
pub const DEFAULT_ROUTE_VOLUME: f64 = 10.0;
pub const DEFAULT_TAX_RATE: f64 = 0.1;
pub const MAX_TAX_RATE: f64 = 0.5;
pub const DEFAULT_CITY_POPULATION: f64 = 50.0;

/// `Math.min(hi, Math.max(lo, v))` do JS: `NaN` propaga (o `f64::max`/
/// `f64::min` do Rust devolveria o outro operando). Pressupõe `lo <= hi`.
fn clamp_js(v: f64, lo: f64, hi: f64) -> f64 {
    if v.is_nan() {
        f64::NAN
    } else if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// `Math.max(a, b)` do JS: `NaN` em qualquer lado propaga.
fn max_js(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a >= b {
        a
    } else {
        b
    }
}

/// `Math.round` do JS (meio para cima, em direção a +∞), ao contrário do
/// `f64::round` do Rust (meio para longe de zero). Só é usado sobre
/// população positiva, onde os dois coincidem; mantido fiel mesmo assim.
fn round_js(v: f64) -> f64 {
    (v + 0.5).floor()
}

// ---------- tipos de estado (sem strings) ----------

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ChunkClaim {
    pub cx: i64,
    pub cy: i64,
    /// Dono do chunk; `0` nunca é gravado por `claim_chunk`.
    pub owner: u32,
    /// Dia da simulação em que o chunk foi reivindicado.
    pub day: i64,
    /// Código de bioma opaco; `None` = sem bioma registrado.
    pub biome: Option<i32>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct KingdomGeo {
    pub id: u32,
    pub capital_cx: i64,
    pub capital_cy: i64,
    /// -100..100 em relação ao jogador/parceiros.
    pub relation: f64,
    /// Tesouro na moeda do próprio reino (`currency_id`).
    pub treasury: f64,
    pub currency_id: u32,
    pub trade_open: bool,
    /// 0..1: propensão a expandir (frequência decidida por quem chama).
    pub expansion: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Currency {
    pub id: u32,
    /// Moedas em circulação.
    pub supply: f64,
    /// Ouro de lastro guardado. Valor da moeda = backing/supply (ouro/moeda).
    pub backing: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DaughterCity {
    pub cx: i64,
    pub cy: i64,
    /// Reino-mãe que recebe o imposto.
    pub parent_id: u32,
    /// 0..0.5: fração da renda da cidade enviada ao reino-mãe.
    pub tax_rate: f64,
    pub population: i64,
    /// Cofre local (o que sobra depois do imposto).
    pub treasury: f64,
    pub founded_day: i64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BorderPost {
    pub cx: i64,
    pub cy: i64,
    pub owner: u32,
    /// 0..0.25: fração do volume da rota cobrada de pedágio.
    pub toll: f64,
    pub level: i64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TradeRoute {
    pub from: u32,
    pub to: u32,
    /// Volume base por tick, denominado na moeda de `from`.
    pub volume: f64,
    pub active: bool,
    pub opened_day: i64,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct GeoState {
    pub claims: Vec<ChunkClaim>,
    pub kingdoms: Vec<KingdomGeo>,
    pub daughter_cities: Vec<DaughterCity>,
    pub border_posts: Vec<BorderPost>,
    pub trade_routes: Vec<TradeRoute>,
    pub currencies: Vec<Currency>,
}

impl GeoState {
    /// Equivale a `emptyGeo()`.
    pub fn new() -> Self {
        GeoState::default()
    }

    fn kingdom_index(&self, id: u32) -> Option<usize> {
        self.kingdoms.iter().position(|k| k.id == id)
    }

    fn currency_index(&self, id: u32) -> Option<usize> {
        self.currencies.iter().position(|c| c.id == id)
    }

    fn claim_index(&self, cx: i64, cy: i64) -> Option<usize> {
        self.claims.iter().position(|c| c.cx == cx && c.cy == cy)
    }
}

// ---------- chaves de chunk ----------

/// Parseia `"cx,cy"` com a mesma gramática do regex TS `/^(-?\d+),(-?\d+)$/`:
/// sinal só `-`, só dígitos ASCII, sem espaços/`+`/decimais; zeros à
/// esquerda e `-0` são aceitos. Diferença: magnitude além de `i64` devolve
/// `None` (no JS viraria um float grande).
pub fn parse_chunk_key(key: &str) -> Option<(i64, i64)> {
    let (a, b) = key.split_once(',')?;
    Some((parse_coord(a)?, parse_coord(b)?))
}

fn parse_coord(s: &str) -> Option<i64> {
    let digits = s.strip_prefix('-').unwrap_or(s);
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    // Gramática já validada; parse só falha por overflow de i64.
    s.parse::<i64>().ok()
}

/// Vizinhos ortogonais (N/S/L/O) de um chunk, na ordem do TS:
/// `(+1,0), (-1,0), (0,+1), (0,-1)`. Satura em `i64::MIN/MAX` em vez de
/// transbordar (coordenadas reais nunca chegam perto disso).
pub fn chunk_neighbors(cx: i64, cy: i64) -> [(i64, i64); 4] {
    [
        (cx.saturating_add(1), cy),
        (cx.saturating_sub(1), cy),
        (cx, cy.saturating_add(1)),
        (cx, cy.saturating_sub(1)),
    ]
}

/// Ordenação determinística de coordenadas: por cx, depois cy (numérico),
/// como o `sortKeys` do TS.
pub fn sort_coords(coords: &mut [(i64, i64)]) {
    coords.sort_unstable();
}

// ---------- estado / cadastro ----------

/// Cadastra (ou substitui) uma moeda, clampando supply/backing a `>= 0`
/// (`NaN` propaga, como `Math.max(0, NaN)`). Devolve o índice no estado.
pub fn add_currency(geo: &mut GeoState, currency: Currency) -> usize {
    let c = Currency {
        supply: max_js(0.0, currency.supply),
        backing: max_js(0.0, currency.backing),
        ..currency
    };
    match geo.currency_index(c.id) {
        Some(i) => {
            geo.currencies[i] = c;
            i
        }
        None => {
            geo.currencies.push(c);
            geo.currencies.len() - 1
        }
    }
}

/// Cadastra (ou substitui) um reino e reivindica a capital para ele (se
/// estiver livre ou já for dele; não rouba capital alheia). Valores são
/// clampados: relation -100..100, treasury `>= 0`, expansion 0..1.
/// Devolve o índice no estado.
pub fn add_kingdom(geo: &mut GeoState, kingdom: KingdomGeo, day: i64) -> usize {
    let k = KingdomGeo {
        relation: clamp_js(kingdom.relation, -100.0, 100.0),
        treasury: max_js(0.0, kingdom.treasury),
        expansion: clamp_js(kingdom.expansion, 0.0, 1.0),
        ..kingdom
    };
    let idx = match geo.kingdom_index(k.id) {
        Some(i) => {
            geo.kingdoms[i] = k;
            i
        }
        None => {
            geo.kingdoms.push(k);
            geo.kingdoms.len() - 1
        }
    };
    claim_chunk(geo, k.capital_cx, k.capital_cy, k.id, day, false, None);
    idx
}

/// Posto de fronteira: exige reino existente e chunk reivindicado pelo
/// dono. `toll` default 0.05, clampado a 0..0.25; `level` default 1,
/// `max(1, floor(level))`. Devolve o índice do posto ou `None` se inválido.
pub fn add_border_post(
    geo: &mut GeoState,
    cx: i64,
    cy: i64,
    owner: u32,
    toll: Option<f64>,
    level: Option<f64>,
) -> Option<usize> {
    if geo.kingdom_index(owner).is_none() {
        return None;
    }
    match geo.claim_index(cx, cy) {
        Some(i) if geo.claims[i].owner == owner => {}
        _ => return None,
    }
    geo.border_posts.push(BorderPost {
        cx,
        cy,
        owner,
        toll: clamp_js(toll.unwrap_or(DEFAULT_TOLL), 0.0, MAX_TOLL),
        // `as i64` satura em Rust; NaN vira 0 e o max(1) corrige (no JS,
        // Math.max(1, Math.floor(NaN)) seria NaN — único desvio, só com
        // level NaN explícito).
        level: (level.unwrap_or(1.0).floor() as i64).max(1),
    });
    Some(geo.border_posts.len() - 1)
}

// ---------- território ----------

/// Reivindica um chunk. Chunk livre ou já do próprio dono: ok (idempotente;
/// mantém o dia original e atualiza o bioma se informado). Chunk de outro
/// dono só muda de mãos com `war == true`; sem guerra devolve `false` e não
/// altera nada. Na tomada por guerra sem bioma informado, o bioma anterior
/// é herdado (fiel ao `opts.biome ?? current?.biome` do TS). Dono `0`
/// (sentinela de vazio) é recusado.
pub fn claim_chunk(
    geo: &mut GeoState,
    cx: i64,
    cy: i64,
    owner: u32,
    day: i64,
    war: bool,
    biome: Option<i32>,
) -> bool {
    if owner == 0 {
        return false;
    }
    match geo.claim_index(cx, cy) {
        Some(i) => {
            let current = geo.claims[i];
            if current.owner != owner && !war {
                return false;
            }
            geo.claims[i] = ChunkClaim {
                cx,
                cy,
                owner,
                day: if current.owner == owner {
                    current.day
                } else {
                    day
                },
                biome: biome.or(current.biome),
            };
        }
        None => geo.claims.push(ChunkClaim {
            cx,
            cy,
            owner,
            day,
            biome,
        }),
    }
    true
}

/// Chunks do dono, em ordem determinística (cx, depois cy).
pub fn territory_of(claims: &[ChunkClaim], owner: u32) -> Vec<(i64, i64)> {
    let mut out: Vec<(i64, i64)> = claims
        .iter()
        .filter(|c| c.owner == owner)
        .map(|c| (c.cx, c.cy))
        .collect();
    sort_coords(&mut out);
    out
}

fn owner_at(claims: &[ChunkClaim], cx: i64, cy: i64) -> Option<u32> {
    claims
        .iter()
        .find(|c| c.cx == cx && c.cy == cy)
        .map(|c| c.owner)
}

/// Chunks de fronteira do dono: chunks dele adjacentes (ortogonal) a chunk
/// de outro dono ou sem dono. Chunk interior (4 vizinhos do próprio dono)
/// fica de fora. Ordem determinística (cx, cy).
pub fn border_chunks(claims: &[ChunkClaim], owner: u32) -> Vec<(i64, i64)> {
    territory_of(claims, owner)
        .into_iter()
        .filter(|&(cx, cy)| {
            chunk_neighbors(cx, cy)
                .iter()
                .any(|&(nx, ny)| owner_at(claims, nx, ny) != Some(owner))
        })
        .collect()
}

/// Expande o reino em 1 chunk: escolhe, via rng injetado, um chunk livre
/// adjacente ao território (candidatos ordenados deterministicamente;
/// índice `min(n-1, floor(clamp(rng(), 0, 0.999999) * n))`). Reino sem
/// território tenta semear a capital (sem consumir rng). Nunca rouba chunk
/// alheio. O chunk novo herda o bioma do primeiro vizinho próprio (em
/// ordem cx,cy) que tiver bioma. Devolve a coordenada reivindicada ou
/// `None` se não há para onde expandir (inclui rng `NaN`, como no TS).
/// A frequência é de quem chama (ver `expansion`); aqui sempre reivindica
/// se houver candidato.
pub fn expand_kingdom(
    geo: &mut GeoState,
    id: u32,
    rng: &mut dyn FnMut() -> f64,
    day: i64,
) -> Option<(i64, i64)> {
    let kingdom = *geo.kingdoms.get(geo.kingdom_index(id)?)?;
    let territory = territory_of(&geo.claims, id);
    if territory.is_empty() {
        let capital = (kingdom.capital_cx, kingdom.capital_cy);
        return if claim_chunk(geo, capital.0, capital.1, id, day, false, None) {
            Some(capital)
        } else {
            None
        };
    }
    let occupied: HashSet<(i64, i64)> = geo.claims.iter().map(|c| (c.cx, c.cy)).collect();
    let mut seen: HashSet<(i64, i64)> = HashSet::new();
    let mut candidates: Vec<(i64, i64)> = Vec::new();
    for &(cx, cy) in &territory {
        for n in chunk_neighbors(cx, cy) {
            if !occupied.contains(&n) && seen.insert(n) {
                candidates.push(n);
            }
        }
    }
    if candidates.is_empty() {
        return None;
    }
    sort_coords(&mut candidates);
    let roll = clamp_js(rng(), 0.0, 0.999999);
    if roll.is_nan() {
        return None;
    }
    let idx = ((roll * candidates.len() as f64).floor() as usize).min(candidates.len() - 1);
    let chosen = candidates[idx];
    // Herda o bioma de um vizinho próprio (primeiro em ordem determinística).
    let mut neighbors = chunk_neighbors(chosen.0, chosen.1);
    sort_coords(&mut neighbors);
    let biome = neighbors.iter().find_map(|&(nx, ny)| {
        geo.claims
            .iter()
            .find(|c| c.cx == nx && c.cy == ny && c.owner == id)
            .and_then(|c| c.biome)
    });
    claim_chunk(geo, chosen.0, chosen.1, id, day, false, biome);
    Some(chosen)
}

/// Tensão de fronteira entre dois donos: número de adjacências ortogonais
/// (arestas compartilhadas) entre chunks de `a` e chunks de `b`. Simétrica;
/// 0 se os territórios não se tocam ou se `a == b`.
pub fn frontier_tension(claims: &[ChunkClaim], a: u32, b: u32) -> u64 {
    if a == b {
        return 0;
    }
    // Índice hash: tensão é O(claims), não O(claims²) — mundo infinito
    // com milhares de claims longe não pode travar o tick semanal.
    let owners: HashMap<(i64, i64), u32> =
        claims.iter().map(|c| ((c.cx, c.cy), c.owner)).collect();
    let mut tension: u64 = 0;
    for c in claims.iter().filter(|c| c.owner == a) {
        for n in chunk_neighbors(c.cx, c.cy) {
            if owners.get(&n) == Some(&b) {
                tension += 1;
            }
        }
    }
    tension
}

// ---------- moeda ----------

/// Valor de 1 moeda em ouro: backing/supply, clampado a 0.0001..100.
/// Sem circulação (`supply <= 0`), vale o par nominal (1/COINS_PER_GOLD);
/// sem lastro, cai ao piso.
pub fn currency_value(supply: f64, backing: f64) -> f64 {
    if supply <= 0.0 {
        return 1.0 / COINS_PER_GOLD;
    }
    clamp_js(backing / supply, 0.0001, 100.0)
}

/// Câmbio: quantas unidades de `to` vale 1 unidade de `from`, derivado do
/// lastro relativo (backing/supply de cada uma), clampado a
/// [EXCHANGE_MIN, EXCHANGE_MAX]. Mesma moeda ou moeda desconhecida: 1.
pub fn exchange_rate(geo: &GeoState, from: u32, to: u32) -> f64 {
    if from == to {
        return 1.0;
    }
    let (a, b) = match (geo.currency_index(from), geo.currency_index(to)) {
        (Some(i), Some(j)) => (geo.currencies[i], geo.currencies[j]),
        _ => return 1.0,
    };
    clamp_js(
        currency_value(a.supply, a.backing) / currency_value(b.supply, b.backing),
        EXCHANGE_MIN,
        EXCHANGE_MAX,
    )
}

/// Cunha moedas com lastro: deposita `gold_in` de ouro e emite
/// `floor(gold_in * COINS_PER_GOLD)` moedas. Moeda diluída (supply alto,
/// lastro baixo) valoriza em direção ao par; moeda forte é puxada ao par.
/// Devolve quantas moedas foram cunhadas (0 se entrada inválida — moeda
/// desconhecida, `gold_in <= 0`/`NaN`, ou cunhagem que arredonda a 0, caso
/// em que nem o lastro é depositado).
pub fn mint_coins(geo: &mut GeoState, currency_id: u32, gold_in: f64) -> f64 {
    let idx = match geo.currency_index(currency_id) {
        Some(i) => i,
        None => return 0.0,
    };
    if !(gold_in > 0.0) {
        return 0.0;
    }
    let minted = (gold_in * COINS_PER_GOLD).floor();
    if minted <= 0.0 {
        return 0.0;
    }
    geo.currencies[idx].backing += gold_in;
    geo.currencies[idx].supply += minted;
    minted
}

// ---------- comércio ----------

/// Abre rota comercial entre dois reinos. Exige: reinos distintos e
/// existentes, ambos com `trade_open` e relation acima do limiar de
/// hostilidade (`> TRADE_MIN_RELATION`; exatamente -50 recusa). Se já
/// existe rota ativa entre o par (qualquer direção), devolve o índice da
/// existente. `volume` default 10, mínimo 1 (`NaN` propaga). Devolve
/// `None` se não pode abrir.
pub fn open_trade_route(
    geo: &mut GeoState,
    from: u32,
    to: u32,
    volume: Option<f64>,
    day: i64,
) -> Option<usize> {
    if from == to {
        return None;
    }
    let a = *geo.kingdoms.get(geo.kingdom_index(from)?)?;
    let b = *geo.kingdoms.get(geo.kingdom_index(to)?)?;
    if !a.trade_open || !b.trade_open {
        return None;
    }
    if a.relation <= TRADE_MIN_RELATION || b.relation <= TRADE_MIN_RELATION {
        return None;
    }
    if let Some(i) = geo.trade_routes.iter().position(|r| {
        r.active && ((r.from == from && r.to == to) || (r.from == to && r.to == from))
    }) {
        return Some(i);
    }
    geo.trade_routes.push(TradeRoute {
        from,
        to,
        volume: max_js(1.0, volume.unwrap_or(DEFAULT_ROUTE_VOLUME)),
        active: true,
        opened_day: day,
    });
    Some(geo.trade_routes.len() - 1)
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct TradeTickResult {
    /// Rotas que efetivamente comerciaram neste tick.
    pub routes_traded: usize,
    /// Lucro creditado por reino (na moeda de cada um), em ordem de
    /// primeiro crédito.
    pub profit_by_kingdom: Vec<(u32, f64)>,
    /// Pedágio creditado por reino dono de posto (na moeda dele), em ordem
    /// de primeiro crédito.
    pub toll_by_kingdom: Vec<(u32, f64)>,
    /// Volume bruto total movimentado (moeda de origem de cada rota).
    pub total_volume: f64,
}

fn credit(bag: &mut Vec<(u32, f64)>, id: u32, amount: f64) {
    match bag.iter_mut().find(|(k, _)| *k == id) {
        Some(entry) => entry.1 += amount,
        None => bag.push((id, amount)),
    }
}

/// Um tick de comércio: cada rota ativa com os dois lados de comércio
/// aberto movimenta `volume * (0.8 + 0.4 * clamp(rng(), 0, 1))`, na ordem
/// das rotas (rota pulada não consome rng). Postos de fronteira dos dois
/// reinos da rota cobram pedágio sobre o bruto (soma das taxas clampada a
/// 30%; a partilha de cada posto é proporcional à sua taxa sobre a soma
/// sem clamp), creditado ao dono do posto convertido da moeda de `from`
/// para a moeda dele. O líquido é dividido meio a meio: `from` recebe na
/// própria moeda, `to` convertido pelo câmbio. Comerciar melhora a
/// relation dos dois (+1 por rota comerciada, clamp -100..100). Rota com
/// algum lado fechado/inexistente não comercia (mas continua existindo).
pub fn trade_tick(geo: &mut GeoState, rng: &mut dyn FnMut() -> f64) -> TradeTickResult {
    let mut result = TradeTickResult::default();

    for route_idx in 0..geo.trade_routes.len() {
        let route = geo.trade_routes[route_idx];
        if !route.active {
            continue;
        }
        let (ai, bi) = match (geo.kingdom_index(route.from), geo.kingdom_index(route.to)) {
            (Some(i), Some(j)) => (i, j),
            _ => continue,
        };
        let (a, b) = (geo.kingdoms[ai], geo.kingdoms[bi]);
        if !a.trade_open || !b.trade_open {
            continue;
        }

        let gross = route.volume * (0.8 + 0.4 * clamp_js(rng(), 0.0, 1.0));
        result.routes_traded += 1;
        result.total_volume += gross;

        // Pedágio: postos dos dois reinos da rota, teto de 30% do bruto.
        let posts: Vec<BorderPost> = geo
            .border_posts
            .iter()
            .copied()
            .filter(|p| p.owner == a.id || p.owner == b.id)
            .collect();
        let rate_sum: f64 = posts.iter().map(|p| p.toll).sum();
        let toll_rate = TRADE_TOLL_CAP.min(rate_sum);
        let toll_total = gross * toll_rate;
        if toll_total > 0.0 && !posts.is_empty() {
            for post in &posts {
                let owner_idx = match geo.kingdom_index(post.owner) {
                    Some(i) => i,
                    None => continue,
                };
                if rate_sum <= 0.0 {
                    continue;
                }
                let owner = geo.kingdoms[owner_idx];
                let share = toll_total
                    * (post.toll / rate_sum)
                    * exchange_rate(geo, a.currency_id, owner.currency_id);
                geo.kingdoms[owner_idx].treasury += share;
                credit(&mut result.toll_by_kingdom, owner.id, share);
            }
        }

        let net = gross - toll_total;
        let profit_a = net / 2.0;
        let profit_b = (net / 2.0) * exchange_rate(geo, a.currency_id, b.currency_id);
        geo.kingdoms[ai].treasury += profit_a;
        geo.kingdoms[bi].treasury += profit_b;
        credit(&mut result.profit_by_kingdom, a.id, profit_a);
        credit(&mut result.profit_by_kingdom, b.id, profit_b);

        geo.kingdoms[ai].relation = clamp_js(geo.kingdoms[ai].relation + 1.0, -100.0, 100.0);
        geo.kingdoms[bi].relation = clamp_js(geo.kingdoms[bi].relation + 1.0, -100.0, 100.0);
    }
    result
}

// ---------- cidades-filhas ----------

/// Funda cidade-filha num chunk do reino-mãe. Exige reino existente, chunk
/// reivindicado por ele e nenhuma outra cidade-filha no mesmo chunk.
/// `tax_rate` default 0.1, clampado a 0..0.5; `population` default 50,
/// `max(0, floor(population))`. Devolve o índice da cidade ou `None`.
pub fn found_daughter_city(
    geo: &mut GeoState,
    cx: i64,
    cy: i64,
    parent_id: u32,
    tax_rate: Option<f64>,
    population: Option<f64>,
    day: i64,
) -> Option<usize> {
    if geo.kingdom_index(parent_id).is_none() {
        return None;
    }
    match geo.claim_index(cx, cy) {
        Some(i) if geo.claims[i].owner == parent_id => {}
        _ => return None,
    }
    if geo.daughter_cities.iter().any(|c| c.cx == cx && c.cy == cy) {
        return None;
    }
    geo.daughter_cities.push(DaughterCity {
        cx,
        cy,
        parent_id,
        tax_rate: clamp_js(tax_rate.unwrap_or(DEFAULT_TAX_RATE), 0.0, MAX_TAX_RATE),
        // `as i64` satura; NaN vira 0 (no JS seria NaN — desvio só com
        // population NaN explícita).
        population: (population.unwrap_or(DEFAULT_CITY_POPULATION).floor() as i64).max(0),
        treasury: 0.0,
        founded_day: day,
    });
    Some(geo.daughter_cities.len() - 1)
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct DaughterTaxResult {
    /// Imposto creditado por reino-mãe (na moeda dele; a cidade usa a
    /// mesma), em ordem de primeiro crédito.
    pub tax_by_parent: Vec<(u32, f64)>,
    pub total_tax: f64,
}

/// Um tick de imposto das cidades-filhas: renda = população *
/// CITY_INCOME_PER_CAPITA (com variação `0.9 + 0.2 * clamp(rng(), 0, 1)`
/// se rng for passado); `tax_rate` da renda vai ao tesouro do reino-mãe, o
/// resto fica no cofre local. População cresce ~1% por tick
/// (`max(1, round(pop * 0.01))`, mínimo +1 se houver moradores). Cidade
/// com mãe inexistente ou população `<= 0` é pulada sem consumir rng.
pub fn daughter_tax_tick(
    geo: &mut GeoState,
    mut rng: Option<&mut dyn FnMut() -> f64>,
) -> DaughterTaxResult {
    let mut result = DaughterTaxResult::default();
    for city_idx in 0..geo.daughter_cities.len() {
        let city = geo.daughter_cities[city_idx];
        let parent_idx = match geo.kingdom_index(city.parent_id) {
            Some(i) => i,
            None => continue,
        };
        if city.population <= 0 {
            continue;
        }
        let factor = match rng.as_deref_mut() {
            Some(r) => 0.9 + 0.2 * clamp_js(r(), 0.0, 1.0),
            None => 1.0,
        };
        let income = city.population as f64 * CITY_INCOME_PER_CAPITA * factor;
        let tax = income * city.tax_rate;
        geo.kingdoms[parent_idx].treasury += tax;
        geo.daughter_cities[city_idx].treasury += income - tax;
        credit(&mut result.tax_by_parent, city.parent_id, tax);
        result.total_tax += tax;
        let growth = (round_js(city.population as f64 * 0.01) as i64).max(1);
        geo.daughter_cities[city_idx].population += growth;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALFA: u32 = 1;
    const BETA: u32 = 2;
    const GAMA: u32 = 3;
    const ALFA_COIN: u32 = 11;
    const BETA_COIN: u32 = 12;

    fn approx(a: f64, b: f64) {
        assert!((a - b).abs() < 1e-9, "{a} != {b}");
    }

    /// RNG de fila: devolve os valores na ordem (repete o último), como o
    /// `queue` dos testes TS. Devolve também quantas vezes foi chamado.
    fn queue(values: Vec<f64>) -> (impl FnMut() -> f64, std::rc::Rc<std::cell::Cell<usize>>) {
        let calls = std::rc::Rc::new(std::cell::Cell::new(0usize));
        let counter = calls.clone();
        let mut i = 0usize;
        let rng = move || {
            counter.set(counter.get() + 1);
            let v = values[i.min(values.len() - 1)];
            i += 1;
            v
        };
        (rng, calls)
    }

    fn kingdom(id: u32, capital: (i64, i64), currency_id: u32) -> KingdomGeo {
        KingdomGeo {
            id,
            capital_cx: capital.0,
            capital_cy: capital.1,
            relation: 0.0,
            treasury: 100.0,
            currency_id,
            trade_open: true,
            expansion: 0.5,
        }
    }

    /// Dois reinos vizinhos com moedas: alfa em 0,0 e beta em 5,0
    /// (mesmo fixture `twoKingdoms` dos testes TS).
    fn two_kingdoms() -> GeoState {
        let mut geo = GeoState::new();
        add_currency(
            &mut geo,
            Currency { id: ALFA_COIN, supply: 1000.0, backing: 100.0 },
        );
        add_currency(
            &mut geo,
            Currency { id: BETA_COIN, supply: 1000.0, backing: 100.0 },
        );
        add_kingdom(&mut geo, kingdom(ALFA, (0, 0), ALFA_COIN), 0);
        add_kingdom(&mut geo, kingdom(BETA, (5, 0), BETA_COIN), 0);
        geo
    }

    fn treasury(geo: &GeoState, id: u32) -> f64 {
        geo.kingdoms.iter().find(|k| k.id == id).unwrap().treasury
    }

    fn relation(geo: &GeoState, id: u32) -> f64 {
        geo.kingdoms.iter().find(|k| k.id == id).unwrap().relation
    }

    fn bag_get(bag: &[(u32, f64)], id: u32) -> Option<f64> {
        bag.iter().find(|(k, _)| *k == id).map(|(_, v)| *v)
    }

    // ---------- chaves ----------

    #[test]
    fn parse_chunk_key_valida_formato() {
        assert_eq!(parse_chunk_key("-3,12"), Some((-3, 12)));
        assert_eq!(parse_chunk_key("0,0"), Some((0, 0)));
        assert_eq!(parse_chunk_key("-0,007"), Some((0, 7))); // zeros à esquerda ok
        assert_eq!(parse_chunk_key("abc"), None);
        assert_eq!(parse_chunk_key("1.5,2"), None);
        assert_eq!(parse_chunk_key(""), None);
        assert_eq!(parse_chunk_key("1"), None);
        assert_eq!(parse_chunk_key("1,"), None);
        assert_eq!(parse_chunk_key(",2"), None);
        assert_eq!(parse_chunk_key("+1,2"), None);
        assert_eq!(parse_chunk_key("1, 2"), None);
        assert_eq!(parse_chunk_key("1,2,3"), None);
        assert_eq!(parse_chunk_key("--1,2"), None);
        assert_eq!(parse_chunk_key("-,2"), None);
        // overflow de i64: None (JS daria float)
        assert_eq!(parse_chunk_key("99999999999999999999,0"), None);
        assert_eq!(
            parse_chunk_key("9223372036854775807,-9223372036854775808"),
            Some((i64::MAX, i64::MIN))
        );
    }

    #[test]
    fn chunk_neighbors_ordem_do_ts_e_saturacao() {
        assert_eq!(
            chunk_neighbors(0, 0),
            [(1, 0), (-1, 0), (0, 1), (0, -1)]
        );
        assert_eq!(
            chunk_neighbors(-3, 12),
            [(-2, 12), (-4, 12), (-3, 13), (-3, 11)]
        );
        // satura em vez de transbordar
        assert_eq!(chunk_neighbors(i64::MAX, i64::MIN)[0], (i64::MAX, i64::MIN));
        assert_eq!(chunk_neighbors(i64::MAX, i64::MIN)[3], (i64::MAX, i64::MIN));
    }

    // ---------- claims e território ----------

    #[test]
    fn claim_idempotente_nao_rouba_sem_guerra() {
        let mut geo = GeoState::new();
        assert!(claim_chunk(&mut geo, 1, 2, ALFA, 10, false, Some(7)));
        assert_eq!(
            geo.claims[0],
            ChunkClaim { cx: 1, cy: 2, owner: ALFA, day: 10, biome: Some(7) }
        );
        // mesmo dono: ok, mantém dia e bioma originais
        assert!(claim_chunk(&mut geo, 1, 2, ALFA, 99, false, None));
        assert_eq!(geo.claims[0].day, 10);
        assert_eq!(geo.claims[0].biome, Some(7));
        // mesmo dono com bioma novo: atualiza bioma, mantém dia
        assert!(claim_chunk(&mut geo, 1, 2, ALFA, 99, false, Some(8)));
        assert_eq!(geo.claims[0].day, 10);
        assert_eq!(geo.claims[0].biome, Some(8));
        // outro dono sem guerra: recusa e não muda nada
        assert!(!claim_chunk(&mut geo, 1, 2, BETA, 20, false, None));
        assert_eq!(geo.claims[0].owner, ALFA);
        // com guerra: toma, dia novo, herda bioma anterior (fiel ao TS)
        assert!(claim_chunk(&mut geo, 1, 2, BETA, 20, true, None));
        assert_eq!(geo.claims[0].owner, BETA);
        assert_eq!(geo.claims[0].day, 20);
        assert_eq!(geo.claims[0].biome, Some(8));
        // com guerra e bioma informado: usa o informado
        assert!(claim_chunk(&mut geo, 1, 2, ALFA, 30, true, Some(3)));
        assert_eq!(geo.claims[0].biome, Some(3));
        // dono sentinela 0 é inválido ("" no TS)
        assert!(!claim_chunk(&mut geo, 0, 0, 0, 1, false, None));
        assert_eq!(geo.claims.len(), 1);
    }

    #[test]
    fn territory_ordena_e_border_exclui_interior() {
        let mut geo = GeoState::new();
        for cx in -1..=1 {
            for cy in -1..=1 {
                claim_chunk(&mut geo, cx, cy, ALFA, 1, false, None);
            }
        }
        claim_chunk(&mut geo, 10, 0, BETA, 1, false, None);
        let terr = territory_of(&geo.claims, ALFA);
        assert_eq!(terr.len(), 9);
        assert_eq!(terr[0], (-1, -1));
        assert_eq!(terr[8], (1, 1));
        let border = border_chunks(&geo.claims, ALFA);
        assert_eq!(border.len(), 8);
        assert!(!border.contains(&(0, 0)));
        // chunk isolado é todo fronteira; dono sem território, nada
        assert_eq!(border_chunks(&geo.claims, BETA), vec![(10, 0)]);
        assert!(border_chunks(&geo.claims, 99).is_empty());
        assert!(territory_of(&geo.claims, 99).is_empty());
    }

    #[test]
    fn add_kingdom_clampa_e_nao_rouba_capital() {
        let mut geo = GeoState::new();
        claim_chunk(&mut geo, 0, 0, GAMA, 1, false, None);
        let mut k = kingdom(ALFA, (0, 0), ALFA_COIN);
        k.relation = 999.0;
        k.expansion = 7.0;
        k.treasury = -5.0;
        let idx = add_kingdom(&mut geo, k, 0);
        assert_eq!(geo.kingdoms[idx].relation, 100.0);
        assert_eq!(geo.kingdoms[idx].expansion, 1.0);
        assert_eq!(geo.kingdoms[idx].treasury, 0.0);
        assert_eq!(geo.claims[0].owner, GAMA); // capital ocupada: não rouba

        // clamps inferiores e capital livre reivindicada no dia dado
        let mut geo2 = GeoState::new();
        let mut k2 = kingdom(ALFA, (2, 2), ALFA_COIN);
        k2.relation = -999.0;
        k2.expansion = -1.0;
        add_kingdom(&mut geo2, k2, 4);
        assert_eq!(geo2.kingdoms[0].relation, -100.0);
        assert_eq!(geo2.kingdoms[0].expansion, 0.0);
        assert_eq!(territory_of(&geo2.claims, ALFA), vec![(2, 2)]);
        assert_eq!(geo2.claims[0].day, 4);

        // recadastrar mesmo id substitui (Record do TS), sem duplicar
        add_kingdom(&mut geo2, kingdom(ALFA, (2, 2), ALFA_COIN), 9);
        assert_eq!(geo2.kingdoms.len(), 1);
        assert_eq!(geo2.claims[0].day, 4); // claim idempotente mantém dia
    }

    #[test]
    fn add_currency_clampa_e_substitui() {
        let mut geo = GeoState::new();
        add_currency(&mut geo, Currency { id: 1, supply: -10.0, backing: -1.0 });
        assert_eq!(geo.currencies[0].supply, 0.0);
        assert_eq!(geo.currencies[0].backing, 0.0);
        add_currency(&mut geo, Currency { id: 1, supply: 5.0, backing: 2.0 });
        assert_eq!(geo.currencies.len(), 1);
        assert_eq!(geo.currencies[0].supply, 5.0);
    }

    // ---------- expansão e tensão ----------

    #[test]
    fn expand_escolhe_candidato_ordenado_pelo_rng() {
        // capital 0,0: candidatos ordenados = (-1,0),(0,-1),(0,1),(1,0)
        let mut geo = two_kingdoms();
        let (mut rng, calls) = queue(vec![0.0]);
        assert_eq!(expand_kingdom(&mut geo, ALFA, &mut rng, 5), Some((-1, 0)));
        assert_eq!(calls.get(), 1);
        let claim = geo.claims.iter().find(|c| (c.cx, c.cy) == (-1, 0)).unwrap();
        assert_eq!((claim.owner, claim.day), (ALFA, 5));

        // rng perto de 1 pega o último; rng >= 1 clampa em 0.999999
        let mut geo2 = two_kingdoms();
        let (mut rng, _) = queue(vec![0.999]);
        assert_eq!(expand_kingdom(&mut geo2, ALFA, &mut rng, 5), Some((1, 0)));
        let mut geo3 = two_kingdoms();
        let (mut rng, _) = queue(vec![42.0]);
        assert_eq!(expand_kingdom(&mut geo3, ALFA, &mut rng, 5), Some((1, 0)));
        // rng negativo clampa em 0
        let mut geo4 = two_kingdoms();
        let (mut rng, _) = queue(vec![-3.0]);
        assert_eq!(expand_kingdom(&mut geo4, ALFA, &mut rng, 5), Some((-1, 0)));
        // rng NaN: nenhum chunk (sorted[NaN] é undefined no TS)
        let mut geo5 = two_kingdoms();
        let (mut rng, _) = queue(vec![f64::NAN]);
        assert_eq!(expand_kingdom(&mut geo5, ALFA, &mut rng, 5), None);
        assert_eq!(territory_of(&geo5.claims, ALFA), vec![(0, 0)]);
    }

    #[test]
    fn expand_nunca_rouba_semeia_capital_e_sem_saida() {
        let mut geo = two_kingdoms();
        for (nx, ny) in chunk_neighbors(0, 0) {
            claim_chunk(&mut geo, nx, ny, BETA, 1, false, None);
        }
        let (mut rng, calls) = queue(vec![0.5]);
        assert_eq!(expand_kingdom(&mut geo, ALFA, &mut rng, 0), None);
        assert_eq!(calls.get(), 0); // sem candidatos não consome rng
        assert_eq!(territory_of(&geo.claims, ALFA), vec![(0, 0)]);

        // reino desconhecido
        let (mut rng, calls) = queue(vec![0.5]);
        assert_eq!(expand_kingdom(&mut geo, 99, &mut rng, 0), None);
        assert_eq!(calls.get(), 0);

        // reino sem território semeia a capital livre (sem rng)
        let mut geo2 = GeoState::new();
        geo2.kingdoms.push(kingdom(9, (3, 3), ALFA_COIN));
        let (mut rng, calls) = queue(vec![0.5]);
        assert_eq!(expand_kingdom(&mut geo2, 9, &mut rng, 7), Some((3, 3)));
        assert_eq!(calls.get(), 0);
        assert_eq!(geo2.claims[0].day, 7);

        // capital ocupada por outro: não rouba
        let mut geo3 = GeoState::new();
        claim_chunk(&mut geo3, 3, 3, ALFA, 1, false, None);
        geo3.kingdoms.push(kingdom(9, (3, 3), ALFA_COIN));
        let (mut rng, _) = queue(vec![0.5]);
        assert_eq!(expand_kingdom(&mut geo3, 9, &mut rng, 0), None);
    }

    #[test]
    fn expand_herda_bioma_do_primeiro_vizinho_proprio() {
        // território (0,0) bioma 1 e (-2,0) bioma 2; candidatos ordenados:
        // (-3,0),(-2,-1),(-2,1),(-1,0),(0,-1),(0,1),(1,0); rng 0.5 -> idx 3
        let mut geo = GeoState::new();
        geo.kingdoms.push(kingdom(ALFA, (0, 0), ALFA_COIN));
        claim_chunk(&mut geo, 0, 0, ALFA, 1, false, Some(1));
        claim_chunk(&mut geo, -2, 0, ALFA, 1, false, Some(2));
        let (mut rng, _) = queue(vec![0.5]);
        assert_eq!(expand_kingdom(&mut geo, ALFA, &mut rng, 2), Some((-1, 0)));
        // vizinhos de (-1,0) ordenados: (-2,0) antes de (0,0) -> bioma 2
        let claim = geo.claims.iter().find(|c| (c.cx, c.cy) == (-1, 0)).unwrap();
        assert_eq!(claim.biome, Some(2));
    }

    #[test]
    fn frontier_tension_conta_arestas_e_simetrica() {
        let mut geo = GeoState::new();
        claim_chunk(&mut geo, 0, 0, ALFA, 1, false, None);
        claim_chunk(&mut geo, 0, 1, ALFA, 1, false, None);
        claim_chunk(&mut geo, 1, 0, BETA, 1, false, None);
        claim_chunk(&mut geo, 1, 1, BETA, 1, false, None);
        claim_chunk(&mut geo, 9, 9, BETA, 1, false, None); // longe: não conta
        assert_eq!(frontier_tension(&geo.claims, ALFA, BETA), 2);
        assert_eq!(frontier_tension(&geo.claims, BETA, ALFA), 2);
        assert_eq!(frontier_tension(&geo.claims, ALFA, ALFA), 0);
        assert_eq!(frontier_tension(&geo.claims, ALFA, 99), 0);
        // diagonal não conta
        let mut geo2 = GeoState::new();
        claim_chunk(&mut geo2, 0, 0, ALFA, 1, false, None);
        claim_chunk(&mut geo2, 1, 1, BETA, 1, false, None);
        assert_eq!(frontier_tension(&geo2.claims, ALFA, BETA), 0);
        // cercado: 4 arestas
        let mut geo3 = GeoState::new();
        claim_chunk(&mut geo3, 0, 0, ALFA, 1, false, None);
        for (nx, ny) in chunk_neighbors(0, 0) {
            claim_chunk(&mut geo3, nx, ny, BETA, 1, false, None);
        }
        assert_eq!(frontier_tension(&geo3.claims, ALFA, BETA), 4);
    }

    // ---------- moeda, cunhagem e câmbio ----------

    #[test]
    fn currency_value_par_piso_e_teto() {
        approx(currency_value(100.0, 50.0), 0.5);
        approx(currency_value(0.0, 0.0), 1.0 / COINS_PER_GOLD); // par nominal
        approx(currency_value(-5.0, 10.0), 1.0 / COINS_PER_GOLD); // supply <= 0
        approx(currency_value(1_000_000.0, 0.0), 0.0001); // sem lastro: piso
        approx(currency_value(1.0, 10_000.0), 100.0); // teto
    }

    #[test]
    fn exchange_rate_deriva_do_lastro_com_clamp() {
        let mut geo = GeoState::new();
        add_currency(&mut geo, Currency { id: 1, supply: 100.0, backing: 50.0 }); // 0.5
        add_currency(&mut geo, Currency { id: 2, supply: 100.0, backing: 25.0 }); // 0.25
        approx(exchange_rate(&geo, 1, 2), 2.0);
        approx(exchange_rate(&geo, 2, 1), 0.5);
        approx(exchange_rate(&geo, 1, 1), 1.0);
        approx(exchange_rate(&geo, 1, 99), 1.0);
        approx(exchange_rate(&geo, 99, 98), 1.0);
        // extremos clampados
        add_currency(&mut geo, Currency { id: 3, supply: 1_000_000.0, backing: 0.0 });
        add_currency(&mut geo, Currency { id: 4, supply: 1.0, backing: 10_000.0 });
        approx(exchange_rate(&geo, 4, 3), EXCHANGE_MAX);
        approx(exchange_rate(&geo, 3, 4), EXCHANGE_MIN);
    }

    #[test]
    fn mint_cunha_com_lastro_e_puxa_ao_par() {
        let mut geo = GeoState::new();
        add_currency(&mut geo, Currency { id: 1, supply: 10_000.0, backing: 100.0 });
        let before = currency_value(10_000.0, 100.0); // 0.01
        approx(mint_coins(&mut geo, 1, 100.0), 100.0 * COINS_PER_GOLD);
        approx(geo.currencies[0].supply, 11_000.0);
        approx(geo.currencies[0].backing, 200.0);
        let after = currency_value(geo.currencies[0].supply, geo.currencies[0].backing);
        assert!(after > before && after < 1.0 / COINS_PER_GOLD);
        // entradas inválidas não cunham nem mexem no estado
        approx(mint_coins(&mut geo, 1, 0.0), 0.0);
        approx(mint_coins(&mut geo, 1, -10.0), 0.0);
        approx(mint_coins(&mut geo, 1, f64::NAN), 0.0);
        approx(mint_coins(&mut geo, 99, 10.0), 0.0);
        approx(geo.currencies[0].supply, 11_000.0);
        // ouro fracionário: floor(gold * 10); abaixo de 0.1 não cunha
        // nada e nem deposita o lastro
        approx(mint_coins(&mut geo, 1, 0.05), 0.0);
        approx(geo.currencies[0].backing, 200.0);
        approx(mint_coins(&mut geo, 1, 1.25), 12.0); // floor(12.5)
        approx(geo.currencies[0].backing, 201.25);
        approx(geo.currencies[0].supply, 11_012.0);
    }

    // ---------- comércio e pedágio ----------

    #[test]
    fn open_trade_route_exige_aberto_e_nao_hostil_e_dedup() {
        let mut geo = two_kingdoms();
        let route = open_trade_route(&mut geo, ALFA, BETA, Some(20.0), 3).unwrap();
        assert_eq!(geo.trade_routes[route].volume, 20.0);
        assert!(geo.trade_routes[route].active);
        assert_eq!(geo.trade_routes[route].opened_day, 3);
        // par já tem rota (qualquer direção): devolve a existente
        assert_eq!(open_trade_route(&mut geo, BETA, ALFA, None, 0), Some(route));
        assert_eq!(geo.trade_routes.len(), 1);
        // inválidos
        assert_eq!(open_trade_route(&mut geo, ALFA, ALFA, None, 0), None);
        assert_eq!(open_trade_route(&mut geo, ALFA, 99, None, 0), None);

        let mut closed = two_kingdoms();
        closed.kingdoms[1].trade_open = false;
        assert_eq!(open_trade_route(&mut closed, ALFA, BETA, None, 0), None);

        // relation exatamente no limiar recusa; um fio acima aceita
        let mut hostile = two_kingdoms();
        hostile.kingdoms[1].relation = TRADE_MIN_RELATION;
        assert_eq!(open_trade_route(&mut hostile, ALFA, BETA, None, 0), None);
        hostile.kingdoms[1].relation = TRADE_MIN_RELATION + 0.1;
        assert!(open_trade_route(&mut hostile, ALFA, BETA, None, 0).is_some());

        // volume default 10, mínimo 1
        let mut geo2 = two_kingdoms();
        let r = open_trade_route(&mut geo2, ALFA, BETA, None, 0).unwrap();
        approx(geo2.trade_routes[r].volume, 10.0);
        let mut geo3 = two_kingdoms();
        let r = open_trade_route(&mut geo3, ALFA, BETA, Some(0.0), 0).unwrap();
        approx(geo3.trade_routes[r].volume, 1.0);

        // rota inativa existente não dedup: abre uma nova
        geo.trade_routes[route].active = false;
        let new_route = open_trade_route(&mut geo, ALFA, BETA, None, 0).unwrap();
        assert_ne!(new_route, route);
        assert_eq!(geo.trade_routes.len(), 2);
    }

    #[test]
    fn trade_tick_divide_lucro_converte_e_melhora_relacao() {
        let mut geo = two_kingdoms();
        // moeda de beta vale metade: lucro de beta vem dobrado em betins
        geo.currencies[1].backing = 50.0;
        open_trade_route(&mut geo, ALFA, BETA, Some(100.0), 0);
        // rng 0.5 => fator 1.0, bruto = 100, sem postos
        let (mut rng, calls) = queue(vec![0.5]);
        let res = trade_tick(&mut geo, &mut rng);
        assert_eq!(calls.get(), 1);
        assert_eq!(res.routes_traded, 1);
        approx(res.total_volume, 100.0);
        approx(bag_get(&res.profit_by_kingdom, ALFA).unwrap(), 50.0);
        approx(bag_get(&res.profit_by_kingdom, BETA).unwrap(), 100.0);
        assert!(res.toll_by_kingdom.is_empty());
        approx(treasury(&geo, ALFA), 150.0);
        approx(treasury(&geo, BETA), 200.0);
        approx(relation(&geo, ALFA), 1.0);
        approx(relation(&geo, BETA), 1.0);
    }

    #[test]
    fn trade_tick_fator_rng_clampado() {
        // rng 0 => 0.8x; rng 1 (ou acima) => 1.2x; rng negativo => 0.8x
        for (roll, gross) in [(0.0, 80.0), (1.0, 120.0), (5.0, 120.0), (-1.0, 80.0)] {
            let mut geo = two_kingdoms();
            open_trade_route(&mut geo, ALFA, BETA, Some(100.0), 0);
            let (mut rng, _) = queue(vec![roll]);
            let res = trade_tick(&mut geo, &mut rng);
            approx(res.total_volume, gross);
            approx(bag_get(&res.profit_by_kingdom, ALFA).unwrap(), gross / 2.0);
        }
    }

    #[test]
    fn postos_cobram_pedagio_do_bruto_com_teto() {
        let mut geo = two_kingdoms();
        open_trade_route(&mut geo, ALFA, BETA, Some(100.0), 0);
        // posto de alfa na capital dele; posto de terceiro não cobra nesta rota
        assert!(add_border_post(&mut geo, 0, 0, ALFA, Some(0.1), None).is_some());
        add_kingdom(&mut geo, kingdom(GAMA, (9, 9), ALFA_COIN), 0);
        add_border_post(&mut geo, 9, 9, GAMA, Some(0.25), None);
        let (mut rng, _) = queue(vec![0.5]); // bruto 100
        let res = trade_tick(&mut geo, &mut rng);
        approx(bag_get(&res.toll_by_kingdom, ALFA).unwrap(), 10.0);
        assert_eq!(bag_get(&res.toll_by_kingdom, GAMA), None);
        approx(bag_get(&res.profit_by_kingdom, ALFA).unwrap(), 45.0); // (100-10)/2
        approx(bag_get(&res.profit_by_kingdom, BETA).unwrap(), 45.0);
        approx(treasury(&geo, ALFA), 100.0 + 10.0 + 45.0);

        // muitos postos: pedágio total trava em 30% do bruto
        let mut geo2 = two_kingdoms();
        open_trade_route(&mut geo2, ALFA, BETA, Some(100.0), 0);
        claim_chunk(&mut geo2, 1, 0, ALFA, 1, false, None);
        claim_chunk(&mut geo2, 2, 0, ALFA, 1, false, None);
        add_border_post(&mut geo2, 0, 0, ALFA, Some(0.25), None);
        add_border_post(&mut geo2, 1, 0, ALFA, Some(0.25), None);
        add_border_post(&mut geo2, 2, 0, ALFA, Some(0.25), None);
        let (mut rng, _) = queue(vec![0.5]);
        let res2 = trade_tick(&mut geo2, &mut rng);
        approx(bag_get(&res2.toll_by_kingdom, ALFA).unwrap(), 30.0);
        approx(bag_get(&res2.profit_by_kingdom, ALFA).unwrap(), 35.0);
    }

    #[test]
    fn pedagio_partilha_proporcional_e_converte_moeda() {
        // postos de alfa e beta, 0.25 cada: soma 0.5, teto 0.3 do bruto
        // 100 => 30 total, 15 para cada um antes da conversão.
        // Moeda de beta vale metade => câmbio alfa->beta = 2.
        let mut geo = two_kingdoms();
        geo.currencies[1].backing = 50.0;
        open_trade_route(&mut geo, ALFA, BETA, Some(100.0), 0);
        add_border_post(&mut geo, 0, 0, ALFA, Some(0.25), None);
        add_border_post(&mut geo, 5, 0, BETA, Some(0.25), None);
        let (mut rng, _) = queue(vec![0.5]);
        let res = trade_tick(&mut geo, &mut rng);
        approx(bag_get(&res.toll_by_kingdom, ALFA).unwrap(), 15.0);
        approx(bag_get(&res.toll_by_kingdom, BETA).unwrap(), 30.0); // 15 * 2
        // líquido 70: alfa 35, beta 35 * 2 = 70
        approx(bag_get(&res.profit_by_kingdom, ALFA).unwrap(), 35.0);
        approx(bag_get(&res.profit_by_kingdom, BETA).unwrap(), 70.0);
        approx(treasury(&geo, ALFA), 100.0 + 15.0 + 35.0);
        approx(treasury(&geo, BETA), 100.0 + 30.0 + 70.0);
    }

    #[test]
    fn add_border_post_exige_chunk_do_dono_e_clampa() {
        let mut geo = two_kingdoms();
        assert_eq!(add_border_post(&mut geo, 5, 0, ALFA, None, None), None); // chunk de beta
        assert_eq!(add_border_post(&mut geo, 3, 3, ALFA, None, None), None); // livre
        assert_eq!(add_border_post(&mut geo, 0, 0, 99, None, None), None); // fantasma
        let p = add_border_post(&mut geo, 0, 0, ALFA, Some(9.0), Some(2.9)).unwrap();
        approx(geo.border_posts[p].toll, MAX_TOLL);
        assert_eq!(geo.border_posts[p].level, 2); // floor
        let p2 = add_border_post(&mut geo, 0, 0, ALFA, None, Some(0.0)).unwrap();
        approx(geo.border_posts[p2].toll, DEFAULT_TOLL);
        assert_eq!(geo.border_posts[p2].level, 1); // mínimo 1
        let p3 = add_border_post(&mut geo, 0, 0, ALFA, Some(-1.0), None).unwrap();
        approx(geo.border_posts[p3].toll, 0.0);
    }

    #[test]
    fn rota_fechada_ou_inativa_nao_comercia_nem_consume_rng() {
        let mut geo = two_kingdoms();
        open_trade_route(&mut geo, ALFA, BETA, Some(100.0), 0);
        geo.kingdoms[1].trade_open = false;
        let (mut rng, calls) = queue(vec![0.5]);
        let res = trade_tick(&mut geo, &mut rng);
        assert_eq!(res.routes_traded, 0);
        approx(res.total_volume, 0.0);
        assert_eq!(calls.get(), 0);
        approx(treasury(&geo, ALFA), 100.0);

        let mut geo2 = two_kingdoms();
        let r = open_trade_route(&mut geo2, ALFA, BETA, Some(100.0), 0).unwrap();
        geo2.trade_routes[r].active = false;
        let (mut rng, calls) = queue(vec![0.5]);
        assert_eq!(trade_tick(&mut geo2, &mut rng).routes_traded, 0);
        assert_eq!(calls.get(), 0);

        // relation no teto não passa de 100
        let mut geo3 = two_kingdoms();
        geo3.kingdoms[0].relation = 100.0;
        geo3.kingdoms[1].relation = 99.5;
        open_trade_route(&mut geo3, ALFA, BETA, Some(100.0), 0);
        let (mut rng, _) = queue(vec![0.5]);
        trade_tick(&mut geo3, &mut rng);
        approx(relation(&geo3, ALFA), 100.0);
        approx(relation(&geo3, BETA), 100.0);
    }

    // ---------- cidades-filhas e imposto ----------

    #[test]
    fn found_daughter_city_exige_chunk_da_mae_e_um_por_chunk() {
        let mut geo = two_kingdoms();
        claim_chunk(&mut geo, 1, 0, ALFA, 1, false, None);
        let city = found_daughter_city(&mut geo, 1, 0, ALFA, Some(0.2), Some(200.0), 12)
            .unwrap();
        let c = geo.daughter_cities[city];
        approx(c.tax_rate, 0.2);
        assert_eq!(c.population, 200);
        approx(c.treasury, 0.0);
        assert_eq!(c.founded_day, 12);
        // mesmo chunk de novo, chunk alheio, chunk livre, reino fantasma
        assert_eq!(found_daughter_city(&mut geo, 1, 0, ALFA, None, None, 0), None);
        assert_eq!(found_daughter_city(&mut geo, 5, 0, ALFA, None, None, 0), None);
        assert_eq!(found_daughter_city(&mut geo, 3, 3, ALFA, None, None, 0), None);
        assert_eq!(found_daughter_city(&mut geo, 0, 0, 99, None, None, 0), None);
        // taxRate clampado; defaults de taxa/população
        claim_chunk(&mut geo, 2, 0, ALFA, 1, false, None);
        let greedy = found_daughter_city(&mut geo, 2, 0, ALFA, Some(0.9), None, 0).unwrap();
        approx(geo.daughter_cities[greedy].tax_rate, MAX_TAX_RATE);
        assert_eq!(geo.daughter_cities[greedy].population, 50);
        claim_chunk(&mut geo, 3, 0, ALFA, 1, false, None);
        let plain = found_daughter_city(&mut geo, 3, 0, ALFA, None, Some(10.9), 0).unwrap();
        approx(geo.daughter_cities[plain].tax_rate, DEFAULT_TAX_RATE);
        assert_eq!(geo.daughter_cities[plain].population, 10); // floor
        claim_chunk(&mut geo, 4, 0, ALFA, 1, false, None);
        let neg = found_daughter_city(&mut geo, 4, 0, ALFA, Some(-1.0), Some(-5.0), 0).unwrap();
        approx(geo.daughter_cities[neg].tax_rate, 0.0);
        assert_eq!(geo.daughter_cities[neg].population, 0);
    }

    #[test]
    fn daughter_tax_manda_imposto_a_mae_e_cresce() {
        let mut geo = two_kingdoms();
        claim_chunk(&mut geo, 1, 0, ALFA, 1, false, None);
        let city = found_daughter_city(&mut geo, 1, 0, ALFA, Some(0.25), Some(200.0), 0)
            .unwrap();
        let res = daughter_tax_tick(&mut geo, None); // sem rng: renda = 200
        approx(res.total_tax, 50.0);
        approx(bag_get(&res.tax_by_parent, ALFA).unwrap(), 50.0);
        approx(treasury(&geo, ALFA), 150.0);
        approx(geo.daughter_cities[city].treasury, 150.0);
        assert_eq!(geo.daughter_cities[city].population, 202); // +1%
    }

    #[test]
    fn daughter_tax_com_rng_varia_09_a_11() {
        for (roll, tax, local) in [(0.0, 9.0, 81.0), (0.5, 10.0, 90.0), (1.0, 11.0, 99.0)] {
            let mut geo = two_kingdoms();
            claim_chunk(&mut geo, 1, 0, ALFA, 1, false, None);
            let city =
                found_daughter_city(&mut geo, 1, 0, ALFA, Some(0.1), Some(100.0), 0).unwrap();
            let (mut rng, calls) = queue(vec![roll]);
            let res = daughter_tax_tick(&mut geo, Some(&mut rng));
            assert_eq!(calls.get(), 1);
            approx(res.total_tax, tax);
            approx(geo.daughter_cities[city].treasury, local);
            assert_eq!(geo.daughter_cities[city].population, 101);
        }
    }

    #[test]
    fn daughter_tax_crescimento_minimo_e_pulos() {
        // crescimento: max(1, round(pop * 0.01))
        for (pop, expected) in [(1, 2), (49, 50), (50, 51), (150, 152), (1000, 1010)] {
            let mut geo = two_kingdoms();
            claim_chunk(&mut geo, 1, 0, ALFA, 1, false, None);
            let city = found_daughter_city(
                &mut geo,
                1,
                0,
                ALFA,
                Some(0.0),
                Some(pop as f64),
                0,
            )
            .unwrap();
            daughter_tax_tick(&mut geo, None);
            assert_eq!(geo.daughter_cities[city].population, expected, "pop {pop}");
        }
        // população 0 e mãe inexistente: pula sem consumir rng
        let mut geo = two_kingdoms();
        claim_chunk(&mut geo, 1, 0, ALFA, 1, false, None);
        found_daughter_city(&mut geo, 1, 0, ALFA, Some(0.5), Some(0.0), 0);
        geo.daughter_cities.push(DaughterCity {
            cx: 0,
            cy: 0,
            parent_id: 99,
            tax_rate: 0.5,
            population: 100,
            treasury: 0.0,
            founded_day: 0,
        });
        let (mut rng, calls) = queue(vec![0.5]);
        let res = daughter_tax_tick(&mut geo, Some(&mut rng));
        assert_eq!(calls.get(), 0);
        approx(res.total_tax, 0.0);
        assert!(res.tax_by_parent.is_empty());
        approx(treasury(&geo, ALFA), 100.0);
    }

    #[test]
    fn estado_vazio() {
        let geo = GeoState::new();
        assert!(geo.claims.is_empty());
        assert!(geo.kingdoms.is_empty());
        assert!(geo.daughter_cities.is_empty());
        assert!(geo.border_posts.is_empty());
        assert!(geo.trade_routes.is_empty());
        assert!(geo.currencies.is_empty());
    }
}
