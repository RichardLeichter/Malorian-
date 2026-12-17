//! Núcleo jogável da reescrita do Maloria (Rust + PixiJS).
//!
//! Este módulo é a autoridade do jogo: estado limpo `version=1` em
//! [`Value`] JSON, simulação diária/estações, ações, geopolítica,
//! progressão, cidade viva resumida e a árvore de UI (nós em pixels)
//! que o Pixi apenas desenha. O integrador liga isto na ABI como
//! `maloria_game_call(op, input_json, out) -> json`:
//!
//! - `1 = new    {seed, kingdom, king}                 -> {state}`
//! - `2 = tick   {state, days}                         -> {state, messages[]}`
//! - `3 = action {state, action:{kind, args}}          -> {state, message, ok}`
//! - `4 = ui     {state, screen, viewport:{w,h}, selected, page?, hasSave?}
//!                                                     -> {nodes:[...]}`
//! - `5 = save   {state}                               -> {save: base64}`
//! - `6 = load   {save}                                -> {state}`
//! - `7 = validate {state, type/kind, x, y, w?, h?, points?}
//!                                                     -> {ok, code, message,
//!                                                        footprint, cost}`
//!   (ghost válido/inválido sem construir; op 3 também devolve `code`)
//!
//! Espaço/navegação no estado (contrato p/ a UI):
//! - `herd.pen {enclosed, area, cell, bounds, center, gate, points[]}`:
//!   cercado por flood fill; animal só anda entre `points` (dentro do
//!   cercado fechado) e só existe com `enclosed=true`.
//! - `nav {cell, routes[{role,detail:"near",from,to,path[],length,
//!   reached,count}], farFlows[{role,detail:"far",from,to,count,
//!   periodDays}]}`: perto = caminho A* p/ interpolar ida/volta;
//!   longe = fluxo agregado por tempo. `people.cohorts[].route` é o
//!   índice em `nav.routes` (-1 = sem rota perto).
//!
//! Balanceamento (1ª passada, simulação em teste
//! `balanceamento_simulacao_ritmo_de_era`, jogador sensato sem cheat):
//! Aldeia dia 21, Vila 134, Cidade 211, Capital 331, Reino 462
//! (estação = 30 dias; 1 dia = 600s reais em 1x). A cidade cresce
//! contratando moradores (ouro+comida+moradia livre); nascimentos
//! são lentos (~0,22%/dia). Campo rende ~95×fertilidade×área por
//! colheita; mercado 0,9/comerciante + 1,6; lenhador 0,85 madeira/dia.
//! Comida sobra no fim (generoso), madeira aperta no começo.
//!
//! Save novo limpo: saves antigos (v20) são recusados de propósito.
//! O binário do save é o codec MLST de `state.rs`
//! (`encode_value`/`decode_value`, sem a trava de versão 20 do
//! `encode_json`) embrulhado em base64 implementado aqui.
//!
//! Economia (estado opcional `economy`, save v1 antigo ganha os
//! padrões no `normalize`): toda entrada/saída de recurso passa por
//! `add_res` e é rastreada (fluxo do dia/da estação + categorias de
//! ouro); preços de comida/madeira/pedra/ferro/sementes variam com
//! estoque vs. alvo, estação, clima e demanda; mercado interno
//! compra/vende (exige mercado), vizinho compra/vende com câmbio e
//! saciedade, imposto/salário/ração são ajustáveis com efeito real,
//! prédios têm manutenção, moedas do tesouro trocam por ouro, e
//! dívida tem limite/juros/austeridade/reestruturação suave (sem
//! game over). Relatório em Mais/Reino -> Economia (`economy_rows`).
//!
//! Desenho das 3 melhorias aprovadas:
//! 2. Simulação por camadas — perto da capital/estradas há detalhe
//!    (construções, campos, coortes de NPCs); longe (vizinhos,
//!    cidades-filhas, claims distantes) só números agregados, com
//!    tick semanal barato (`state.simLayers`). Centenas de NPCs são
//!    contadores/coortes, nunca entidades individuais no estado.
//! 4. Próximo passo sempre claro — `state.nextStep {title, hint,
//!    progress}` recalculado a cada tick/ação e nó tocável na HUD.
//! 5. Expandir recompensa — bioma novo descoberto paga bônus real,
//!    assentamento novo vira vizinho (comércio/tensão), estrada que
//!    reivindica chunk novo explora e pode disparar os dois.

use crate::catalog;
use crate::geopolitics as geo;
use crate::rules;
use crate::state::{decode_value, encode_value, Value};
use crate::ui_world;
use crate::worldgen;

// ------------------------------------------------------------------ consts

pub const PLAYER_ID: u32 = 1;
pub const PLAYER_CURRENCY: u32 = 1;
pub const SEASON_DAYS: i64 = 30;
pub const ERA_NAMES: [&str; 6] = ["Acampamento", "Aldeia", "Vila", "Cidade", "Capital", "Reino"];
pub const SEASON_NAMES: [&str; 4] = ["Primavera", "Verão", "Outono", "Inverno"];
/// Biomas do worldgen (índice 0..=7), na ordem de `worldgen::biome`.
pub const BIOME_NAMES: [&str; 8] = [
    "Planície", "Floresta", "Pântano", "Deserto", "Tundra", "Montanha", "Costa", "Oceano",
];
pub const WEATHER_NAMES: [&str; 8] = [
    "Sol", "Chuva", "Calor", "Vento", "Geada", "Nevasca", "Neblina", "Tempestade de areia",
];
pub const JOB_IDS: [&str; 12] = [
    "agricultores", "lenhadores", "mineiros", "construtores", "ferreiros",
    "escribas", "professores", "sacerdotes", "comerciantes", "vaqueiros",
    "pescadores", "soldados",
];
/// Um dia completo (amanhecer -> noite -> amanhecer) em segundos
/// reais na velocidade 1x. As velocidades multiplicam este ritmo.
pub const DAY_LENGTH_SECONDS: f64 = 600.0;
pub const DAY_START_HOUR: f64 = 7.0;
pub const RESOURCE_IDS: [&str; 6] = ["ouro", "comida", "madeira", "pedra", "ferro", "sementes"];

struct BDef {
    id: &'static str,
    era: i64,
    days: f64,
    cost: [f64; 4], // ouro, madeira, pedra, ferro
    desc: &'static str,
}

/// Construções da reescrita (ids do catálogo). `campo`/`cerca` também
/// aparecem no menu, mas viram campo/cerca, não prédio.
const BUILDINGS: &[BDef] = &[
    BDef { id: "casa", era: 0, days: 6.0, cost: [0.0, 30.0, 5.0, 0.0], desc: "Moradia para uma família" },
    BDef { id: "campo", era: 0, days: 2.0, cost: [0.0, 5.0, 0.0, 0.0], desc: "Planta cultura" },
    BDef { id: "cerca", era: 0, days: 1.0, cost: [0.0, 4.0, 0.0, 0.0], desc: "Cercado para o rebanho" },
    BDef { id: "poco", era: 0, days: 4.0, cost: [5.0, 10.0, 15.0, 0.0], desc: "Água e esperança" },
    BDef { id: "celeiro", era: 0, days: 8.0, cost: [10.0, 50.0, 10.0, 0.0], desc: "Guarda comida" },
    BDef { id: "lenhadora", era: 0, days: 5.0, cost: [0.0, 25.0, 0.0, 0.0], desc: "+madeira" },
    BDef { id: "pedreira", era: 0, days: 6.0, cost: [5.0, 20.0, 0.0, 5.0], desc: "+pedra/minério" },
    BDef { id: "curral", era: 0, days: 5.0, cost: [0.0, 35.0, 0.0, 0.0], desc: "Rebanho maior" },
    BDef { id: "taverna", era: 1, days: 8.0, cost: [30.0, 40.0, 10.0, 0.0], desc: "Esperança" },
    BDef { id: "mercado", era: 1, days: 10.0, cost: [40.0, 50.0, 20.0, 0.0], desc: "Comércio e ouro" },
    BDef { id: "praca-fonte", era: 1, days: 9.0, cost: [35.0, 20.0, 40.0, 0.0], desc: "Esperança/aprovação" },
    BDef { id: "forja", era: 1, days: 10.0, cost: [30.0, 30.0, 30.0, 10.0], desc: "Ferreiro: barras" },
    BDef { id: "quartel", era: 1, days: 10.0, cost: [30.0, 50.0, 30.0, 5.0], desc: "Recruta soldados" },
    BDef { id: "torre", era: 1, days: 8.0, cost: [20.0, 20.0, 50.0, 0.0], desc: "Vigia: explora longe" },
    BDef { id: "muralha", era: 1, days: 4.0, cost: [0.0, 5.0, 25.0, 0.0], desc: "Defesa do reino" },
    BDef { id: "portao-muralha", era: 1, days: 4.0, cost: [10.0, 20.0, 15.0, 5.0], desc: "Portão da muralha" },
    BDef { id: "templo", era: 2, days: 14.0, cost: [80.0, 40.0, 80.0, 0.0], desc: "Fé e esperança" },
    BDef { id: "escola", era: 2, days: 12.0, cost: [60.0, 60.0, 30.0, 0.0], desc: "Pesquisa rápida" },
    BDef { id: "centro-treinamento", era: 2, days: 14.0, cost: [70.0, 60.0, 40.0, 15.0], desc: "Patentes militares" },
    BDef { id: "posto-fronteira", era: 2, days: 10.0, cost: [50.0, 40.0, 40.0, 0.0], desc: "Pedágio na fronteira" },
    BDef { id: "armazem", era: 2, days: 10.0, cost: [40.0, 60.0, 20.0, 0.0], desc: "Estoque geral" },
    BDef { id: "biblioteca", era: 3, days: 16.0, cost: [120.0, 70.0, 60.0, 0.0], desc: "Prestígio/pesquisa" },
    BDef { id: "hospital", era: 3, days: 16.0, cost: [120.0, 60.0, 70.0, 0.0], desc: "Menos mortes" },
    BDef { id: "casa-moeda", era: 3, days: 16.0, cost: [150.0, 40.0, 80.0, 30.0], desc: "Cunhar moedas" },
];

fn building_def(id: &str) -> Option<&'static BDef> {
    BUILDINGS.iter().find(|b| b.id == id)
}
fn building_name(id: &str) -> String {
    match id {
        "campo" => return "Campo".to_string(),
        "cerca" => return "Cerca".to_string(),
        _ => {}
    }
    catalog::BUILDINGS
        .iter()
        .find(|e| e.id == id)
        .map(|e| e.name.to_string())
        .unwrap_or_else(|| id.to_string())
}

// ------------------------------------------------- espaço, água e colocação
//
// Autoridade espacial da reescrita. Worldgen garante platô fértil
// na fundação e rio perto; colocação, cercado, assentamentos e
// navegação usam exatamente oceano/rio do worldgen Pixi/Rust.

/// Pegada no chão (largura × profundidade) por tipo, casada com
/// `buildingSize` do renderer (largura igual; profundidade = base).
fn footprint(ty: &str) -> (f64, f64) {
    match ty {
        "templo" | "mercado" | "biblioteca" | "hospital" | "casa-moeda"
        | "centro-treinamento" | "praca-fonte" => (84.0, 56.0),
        "poco" => (36.0, 30.0),
        "torre" => (42.0, 36.0),
        "muralha" | "portao-muralha" => (76.0, 28.0),
        "curral" => (78.0, 64.0),
        "campo" => (128.0, 88.0),
        _ => (56.0, 44.0),
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Rect {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
}
impl Rect {
    fn centered(x: f64, y: f64, w: f64, d: f64) -> Rect {
        Rect { x0: x - w / 2.0, y0: y - d / 2.0, x1: x + w / 2.0, y1: y + d / 2.0 }
    }
    /// Sobreposição de verdade (encostar na borda é permitido).
    fn overlaps(&self, o: &Rect) -> bool {
        self.x0 < o.x1 - 2.0 && o.x0 < self.x1 - 2.0
            && self.y0 < o.y1 - 2.0 && o.y0 < self.y1 - 2.0
    }
    fn contains(&self, x: f64, y: f64, pad: f64) -> bool {
        x > self.x0 - pad && x < self.x1 + pad && y > self.y0 - pad && y < self.y1 + pad
    }
    fn to_value(&self) -> Value {
        obj(vec![
            ("x", num((self.x0 + self.x1) / 2.0)),
            ("y", num((self.y0 + self.y1) / 2.0)),
            ("w", num(self.x1 - self.x0)),
            ("h", num(self.y1 - self.y0)),
        ])
    }
}

/// Casa Central desenhada na origem (base em y≈26): nada constrói em cima.
fn capital_rect() -> Rect {
    Rect { x0: -46.0, y0: 4.0, x1: 46.0, y1: 54.0 }
}
fn building_rect(b: &Value) -> Rect {
    let (w, d) = footprint(gs(b, "type", ""));
    Rect::centered(gf(b, "x", 0.0), gf(b, "y", 0.0), w, d)
}
fn field_rect(f: &Value) -> Rect {
    // x/y = centro; tamanho em fw/fh (w/h seria lido como canto pela UI).
    Rect::centered(
        gf(f, "x", 0.0),
        gf(f, "y", 0.0),
        clamp(gf(f, "fw", gf(f, "w", 128.0)), 36.0, 220.0),
        clamp(gf(f, "fh", gf(f, "h", 88.0)), 36.0, 180.0),
    )
}
fn is_wall_type(ty: &str) -> bool {
    ty == "muralha" || ty == "portao-muralha"
}

/// Hash da seed gravado no estado: exatamente o mesmo do worldgen
/// Pixi/Rust. Água de regra = oceano do bioma ou rio do worldgen;
/// não existe fórmula paralela de mar/lago/rio.
fn seed_hash(st: &Value) -> u32 {
    let raw = gf(st, "seedHash", -1.0);
    if raw >= 0.0 {
        raw as u32
    } else {
        worldgen::seed_hash_utf16(&gs(st, "seed", "maloria").encode_utf16().collect::<Vec<_>>())
    }
}
fn climate_at(st: &Value, x: f64, y: f64) -> worldgen::Climate {
    worldgen::climate_at(seed_hash(st), x, y)
}
fn biome_at(st: &Value, x: f64, y: f64) -> usize {
    worldgen::biome_from_climate(climate_at(st, x, y))
}
fn river_at(st: &Value, x: f64, y: f64) -> bool {
    worldgen::river_at(seed_hash(st), x, y)
}
fn water_at(st: &Value, x: f64, y: f64) -> bool {
    biome_at(st, x, y) == worldgen::biome::OCEANO || river_at(st, x, y)
}
fn ocean_at(st: &Value, x: f64, y: f64) -> bool {
    biome_at(st, x, y) == worldgen::biome::OCEANO
}
fn land_at(st: &Value, x: f64, y: f64) -> bool {
    !water_at(st, x, y)
}
/// Grade de construção: 40 unidades, origem na Casa Central.
pub const BUILD_GRID: f64 = 40.0;
fn snap_grid(v: f64) -> f64 {
    (v / BUILD_GRID).round() * BUILD_GRID
}
fn snap_point(x: f64, y: f64) -> (f64, f64) {
    (snap_grid(x), snap_grid(y))
}
fn fertility_at(st: &Value, x: f64, y: f64) -> f64 {
    let c = climate_at(st, x, y);
    let biome = worldgen::biome_from_climate(c);
    let base = match biome {
        0 => 0.92, // planície
        6 => 0.86, // costa
        1 => 0.72, // floresta (limpar custa rendimento)
        2 => 0.48, // pântano
        3 => 0.22, // deserto
        4 => 0.30, // tundra
        5 => 0.18, // montanha
        _ => 0.0,
    };
    let moisture_bonus = 1.0 - (c.moisture - 0.55).abs() * 0.55;
    let mut near_water = 0.0;
    for (dx, dy) in [(120.0,0.0),(-120.0,0.0),(0.0,120.0),(0.0,-120.0),(220.0,0.0),(-220.0,0.0)] {
        if water_at(st, x + dx, y + dy) { near_water = 0.10; break; }
    }
    clamp(base * moisture_bonus + near_water, 0.0, 1.05)
}
fn rect_land_fraction(st: &Value, r: &Rect) -> f64 {
    let mut land = 0.0;
    let mut total = 0.0;
    for j in 0..5 {
        for i in 0..5 {
            let x = r.x0 + (r.x1-r.x0) * i as f64 / 4.0;
            let y = r.y0 + (r.y1-r.y0) * j as f64 / 4.0;
            total += 1.0;
            if land_at(st, x, y) { land += 1.0; }
        }
    }
    land / total
}
/// Melhor sítio seco dentro de um chunk: terra firme, perto de água
/// (sem estar nela), fértil e longe de montanha/pântano. Varredura
/// determinística em grade de 40 — assentamento nunca nasce no mar.
fn best_land_site(st: &Value, cx: i64, cy: i64) -> Option<(f64, f64, f64)> {
    let (ox, oy) = (cx as f64 * 320.0, cy as f64 * 320.0);
    let mut best: Option<(f64,f64,f64)> = None;
    for gy in 0..8 {
        for gx in 0..8 {
            let x = ox + 40.0 + gx as f64 * 40.0;
            let y = oy + 40.0 + gy as f64 * 40.0;
            if !land_at(st, x, y) { continue; }
            let biome = biome_at(st, x, y);
            if biome == worldgen::biome::MONTANHA { continue; }
            let mut dry = 0.0;
            for (dx,dy) in [(60.0,0.0),(-60.0,0.0),(0.0,60.0),(0.0,-60.0),(60.0,60.0),(-60.0,-60.0)] {
                if land_at(st,x+dx,y+dy) { dry += 1.0; }
            }
            if dry < 5.0 { continue; }
            let mut water_near = 0.0;
            for ring in [120.0, 200.0, 300.0] {
                for (dx,dy) in [(ring,0.0),(-ring,0.0),(0.0,ring),(0.0,-ring)] {
                    if water_at(st,x+dx,y+dy) { water_near = 1.0 - ring/500.0; }
                }
                if water_near > 0.0 { break; }
            }
            let biome_score = match biome { 0|6 => 1.0, 1 => 0.82, 2 => 0.35, 3|4 => 0.45, _ => 0.2 };
            let center_penalty = ((x-(ox+160.0)).hypot(y-(oy+160.0)) / 900.0).min(0.25);
            let score = dry/6.0*2.0 + fertility_at(st,x,y)*1.6 + water_near + biome_score - center_penalty;
            if best.map(|(_,_,bs)| score > bs).unwrap_or(true) {
                best = Some((x,y,score));
            }
        }
    }
    best
}
fn chunk_land_fraction(st: &Value, cx: i64, cy: i64) -> f64 {
    let mut land=0.0; let mut total=0.0;
    for gy in 0..8 { for gx in 0..8 {
        total += 1.0;
        if land_at(st, cx as f64*320.0+20.0+gx as f64*40.0, cy as f64*320.0+20.0+gy as f64*40.0) { land += 1.0; }
    }}
    land/total
}
/// Margem seca mais perto da capital: pescador trabalha na beira,
/// nunca dentro da água.
fn nearest_shore(st: &Value) -> Option<(f64,f64)> {
    let mut best: Option<(f64,f64,f64)> = None;
    for ring in 4..=30 {
        let r = ring as f64 * 40.0;
        for k in 0..32 {
            let a = k as f64 / 32.0 * std::f64::consts::TAU;
            let (x,y) = (a.cos()*r, a.sin()*r);
            if !land_at(st,x,y) { continue; }
            let touches_water = [(40.0,0.0),(-40.0,0.0),(0.0,40.0),(0.0,-40.0)]
                .iter().any(|(dx,dy)| water_at(st,x+dx,y+dy));
            if touches_water {
                let d=x.hypot(y);
                if best.map(|(_,_,bd)| d<bd).unwrap_or(true) { best=Some((x,y,d)); }
            }
        }
        if best.is_some() { break; }
    }
    best.map(|(x,y,_)| (x,y))
}
fn nearest_biome_point(st: &Value, wanted: usize, max_ring: i64) -> Option<(f64,f64)> {
    for ring in 1..=max_ring {
        let r=ring as f64*80.0;
        for k in 0..24 {
            let a=k as f64/24.0*std::f64::consts::TAU;
            let (x,y)=(a.cos()*r,a.sin()*r);
            if biome_at(st,x,y)==wanted && land_at(st,x,y) { return Some((x,y)); }
        }
    }
    None
}
fn rect_in_water(st: &Value, r: &Rect) -> bool {
    // Amostra a pegada a cada ~16 un. (rio tem 36–42 de largura).
    let nx = (((r.x1 - r.x0) / 16.0).ceil() as i64).max(1);
    let ny = (((r.y1 - r.y0) / 16.0).ceil() as i64).max(1);
    for j in 0..=ny {
        for i in 0..=nx {
            let x = r.x0 + (r.x1 - r.x0) * i as f64 / nx as f64;
            let y = r.y0 + (r.y1 - r.y0) * j as f64 / ny as f64;
            if water_at(st, x, y) {
                return true;
            }
        }
    }
    false
}

/// Erro de colocação com código estável p/ a UI pintar o ghost:
/// `[codigo] mensagem` — op 3 devolve `code` separado, op 7 valida
/// sem construir. Códigos: era, territory, water, overlap-building,
/// overlap-field, overlap-road, overlap-fence, capital, unknown, cost.
fn perr(code: &str, msg: impl Into<String>) -> String {
    format!("[{code}] {}", msg.into())
}

/// Valida colocar `ty` (ou "campo" com w/h) centrado em (x,y).
/// Não cobra custo (custo é do chamador; ghost mostra afford à parte).
fn validate_placement(st: &Value, ty: &str, x: f64, y: f64, w: f64, h: f64)
    -> Result<Rect, String>
{
    if !x.is_finite() || !y.is_finite() {
        return Err(perr("unknown", "Escolha um lugar válido no mapa."));
    }
    let (x, y) = snap_point(x, y);
    let rect = if ty == "campo" {
        Rect::centered(x, y, clamp(snap_grid(w), 80.0, 200.0), clamp(snap_grid(h), 80.0, 160.0))
    } else {
        let def = building_def(ty)
            .ok_or_else(|| perr("unknown", "Essa construção não está disponível.".to_string()))?;
        if gf(st, "era", 0.0) < def.era as f64 {
            return Err(perr("era", format!(
                "{} abre na era {} (você é {})",
                building_name(ty),
                ERA_NAMES[def.era as usize],
                ERA_NAMES[(gf(st, "era", 0.0) as usize).min(5)]
            )));
        }
        let (fw, fd) = footprint(ty);
        Rect::centered(x, y, fw, fd)
    };
    let (cx, cy) = chunk_of(x, y);
    if claim_owner(st, cx, cy) != Some(PLAYER_ID) {
        return Err(perr("territory",
            "Este lugar ainda não é do seu reino. Abra uma estrada até aqui primeiro."));
    }
    if rect.overlaps(&capital_rect()) {
        return Err(perr("capital", "a Casa Central já ocupa esse lugar"));
    }
    if rect_in_water(st, &rect) || rect_land_fraction(st, &rect) < 0.92 {
        return Err(perr("water", "não constrói na água — escolha terra firme e seca"));
    }
    let biome = biome_at(st, x, y);
    if ty == "campo" {
        let fert = fertility_at(st, x, y);
        if biome == worldgen::biome::MONTANHA || biome == worldgen::biome::DESERTO || biome == worldgen::biome::TUNDRA || fert < 0.42 {
            return Err(perr("terrain", format!("solo fraco para campo ({} · fertilidade {:.0}%) — procure planície/costa perto de água", BIOME_NAMES[biome], fert*100.0)));
        }
    } else if biome == worldgen::biome::MONTANHA && !matches!(ty, "pedreira" | "torre" | "muralha" | "portao-muralha") {
        return Err(perr("terrain", "encosta íngreme demais — pedreira, torre e muralha podem; casa não"));
    } else if biome == worldgen::biome::PANTANO && matches!(ty, "casa" | "celeiro" | "mercado" | "templo" | "escola" | "hospital") {
        return Err(perr("terrain", "pântano alaga fundação — escolha terra seca"));
    }
    let wall = is_wall_type(ty);
    for b in arr_of(st, "buildings") {
        // Muralha/portão podem encostar/sobrepor outra muralha (fechar o anel).
        if wall && is_wall_type(gs(&b, "type", "")) {
            continue;
        }
        if rect.overlaps(&building_rect(&b)) {
            return Err(perr("overlap-building", format!(
                "sobrepõe {} — escolha um lugar livre", building_name(gs(&b, "type", ""))
            )));
        }
    }
    for f in arr_of(st, "fields") {
        if rect.overlaps(&field_rect(&f)) {
            return Err(perr("overlap-field", "sobrepõe um campo — escolha um lugar livre"));
        }
    }
    if ty != "curral" && pen_enclosed(st) {
        if let Some(points) = st.get("herd").and_then(|h| h.get("pen"))
            .and_then(|p| p.get("points")).and_then(|p| p.as_arr())
        {
            let inside_pen = points.iter().any(|pt| {
                pt.as_arr().map(|a| {
                    rect.contains(a[0].as_f64().unwrap_or(0.0), a[1].as_f64().unwrap_or(0.0), 6.0)
                }).unwrap_or(false)
            });
            if inside_pen {
                return Err(perr("overlap-pen",
                    "dentro do cercado é pasto do rebanho — construa fora (curral pode)"));
            }
        }
    }
    if !wall {
        // Estrada é passagem: prédio/campo não nasce em cima dela.
        // (Muralha/portão sobre estrada é o portão da cidade: permitido.)
        for r in arr_of(st, "roads") {
            if rect.contains(gf(&r, "x", 0.0), gf(&r, "y", 0.0), 8.0) {
                return Err(perr("overlap-road", "sobrepõe a estrada — afaste um pouco"));
            }
        }
        for f in arr_of(st, "fences").iter().chain(arr_of(st, "walls").iter()) {
            if rect.contains(gf(f, "x", 0.0), gf(f, "y", 0.0), 4.0) {
                return Err(perr("overlap-fence", "sobrepõe cerca/muro — afaste um pouco"));
            }
        }
    }
    Ok(rect)
}

/// Ponto de traço (cerca/muro) pode nascer aqui? Estrada pode (portão);
/// água/prédio/campo não — traço com buraco silencioso engana o jogador.
fn validate_stroke_point(st: &Value, x: f64, y: f64) -> Result<(), String> {
    if water_at(st, x, y) {
        return Err(perr("water", "cerca/muro não atravessa água — contorne ou use portão em terra firme"));
    }
    for b in arr_of(st, "buildings") {
        if is_wall_type(gs(&b, "type", "")) {
            continue;
        }
        if building_rect(&b).contains(x, y, 2.0) {
            return Err(perr("overlap-building", format!(
                "traço atravessa {} — contorne o prédio", building_name(gs(&b, "type", ""))
            )));
        }
    }
    for f in arr_of(st, "fields") {
        if field_rect(&f).contains(x, y, 2.0) {
            return Err(perr("overlap-field", "traço atravessa um campo — contorne o campo"));
        }
    }
    Ok(())
}

fn layout_sig(st: &Value, keys: &[&str]) -> u32 {
    let mut h: u32 = 0x811c_9dc5;
    let mut mix = |v: i64| {
        h ^= (v as u32).wrapping_mul(0x9e37_79b1);
        h = h.wrapping_mul(0x0100_0193);
        h ^= h >> 13;
    };
    for key in keys {
        mix(key.len() as i64);
        for item in arr_of(st, key) {
            mix(gf(&item, "x", 0.0).round() as i64);
            mix(gf(&item, "y", 0.0).round() as i64);
            mix(gf(&item, "cx", 0.0) as i64);
            mix(gf(&item, "cy", 0.0) as i64);
            for c in gs(&item, "type", "").bytes() {
                mix(c as i64);
            }
            if item.boolean("gate").unwrap_or(false) {
                mix(77);
            }
        }
    }
    h
}

// ------------------------------------------------------- cercado de verdade
//
// Flood fill em grade (célula 20, adaptativa p/ cercado gigante):
// cerca/muro/muralha são barreira (portão FECHADO p/ animal, aberto
// p/ NPC na navegação), o exterior é inundado a partir da borda e o
// que sobra sem inundar é interior. Fechado = maior componente de
// interior útil (sem água/prédio/campo) com área >= FENCE_MIN_AREA.
// Cerca em "U", reta longa ou retângulo aberto NÃO fecha, por maior
// que seja o retângulo envolvente (era a heurística antiga).

fn barrier_points(st: &Value) -> Vec<(f64, f64, bool)> {
    let mut pts = Vec::new();
    for key in ["fences", "walls"] {
        for f in arr_of(st, key) {
            pts.push((gf(&f, "x", 0.0), gf(&f, "y", 0.0), f.boolean("gate").unwrap_or(false)));
        }
    }
    pts
}

fn refresh_pen(st: &mut Value) {
    let sig = layout_sig(st, &["fences", "walls", "buildings", "fields"]);
    let herd = st.get("herd").cloned().unwrap_or(Value::Null);
    if herd.get("pen").map(|p| gf(p, "sig", -1.0)) == Some(sig as f64) {
        return; // nada mudou: flood fill não roda por tick/quadro
    }
    let pts = barrier_points(st);
    let wall_buildings: Vec<Rect> = arr_of(st, "buildings")
        .iter()
        .filter(|b| is_wall_type(gs(b, "type", "")))
        .map(building_rect)
        .collect();
    let mut pen = obj(vec![
        ("enclosed", Value::Bool(false)),
        ("area", num(0.0)),
        ("cell", num(20.0)),
        ("bounds", Value::Null),
        ("center", Value::Null),
        ("gate", Value::Null),
        ("points", Value::Arr(vec![])),
        ("sig", num(sig as f64)),
    ]);
    if pts.len() + wall_buildings.len() >= 4 {
        let (mut minx, mut miny, mut maxx, mut maxy) =
            (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
        for (x, y, _) in &pts {
            minx = minx.min(*x); miny = miny.min(*y);
            maxx = maxx.max(*x); maxy = maxy.max(*y);
        }
        for r in &wall_buildings {
            minx = minx.min(r.x0); miny = miny.min(r.y0);
            maxx = maxx.max(r.x1); maxy = maxy.max(r.y1);
        }
        let span = (maxx - minx).max(maxy - miny);
        // Grade limitada a ~320×320 células mesmo em cercado enorme.
        let cell = if span > 6400.0 { (span / 320.0 / 20.0).ceil() * 20.0 } else { 20.0 };
        let ox = (minx / cell).floor() * cell - cell * 2.0;
        let oy = (miny / cell).floor() * cell - cell * 2.0;
        let gw = (((maxx - ox) / cell).ceil() as i64 + 3).max(3) as usize;
        let gh = (((maxy - oy) / cell).ceil() as i64 + 3).max(3) as usize;
        let idx = |x: f64, y: f64| -> Option<usize> {
            let gx = ((x - ox) / cell).floor() as i64;
            let gy = ((y - oy) / cell).floor() as i64;
            if gx < 0 || gy < 0 || gx as usize >= gw || gy as usize >= gh {
                None
            } else {
                Some(gy as usize * gw + gx as usize)
            }
        };
        let mut barrier = vec![false; gw * gh];
        // Segmentos entre pontos próximos (<=68, como o renderer liga).
        let bucket = 68.0;
        let mut buckets: std::collections::HashMap<(i64, i64), Vec<usize>> =
            std::collections::HashMap::new();
        for (i, (x, y, _)) in pts.iter().enumerate() {
            buckets.entry(((x / bucket).floor() as i64, (y / bucket).floor() as i64))
                .or_default().push(i);
        }
        let mark = |barrier: &mut Vec<bool>, x: f64, y: f64| {
            if let Some(i) = idx(x, y) {
                barrier[i] = true;
            }
        };
        for (i, (x, y, _)) in pts.iter().enumerate() {
            mark(&mut barrier, *x, *y);
            let (bx, by) = ((x / bucket).floor() as i64, (y / bucket).floor() as i64);
            for jy in -1..=1 {
                for jx in -1..=1 {
                    if let Some(list) = buckets.get(&(bx + jx, by + jy)) {
                        for &j in list {
                            if j <= i {
                                continue;
                            }
                            let (qx, qy, _) = pts[j];
                            let dist = (qx - x).hypot(qy - y);
                            if dist > 68.0 {
                                continue;
                            }
                            let steps = ((dist / (cell * 0.5)).ceil() as i64).max(1);
                            for s in 0..=steps {
                                let t = s as f64 / steps as f64;
                                mark(&mut barrier, x + (qx - x) * t, y + (qy - y) * t);
                            }
                        }
                    }
                }
            }
        }
        for r in &wall_buildings {
            let mut y = r.y0;
            while y <= r.y1 {
                let mut x = r.x0;
                while x <= r.x1 {
                    mark(&mut barrier, x, y);
                    x += cell * 0.5;
                }
                y += cell * 0.5;
            }
        }
        // Inunda o exterior a partir da borda (4 direções).
        let mut outside = vec![false; gw * gh];
        let mut stack: Vec<usize> = Vec::new();
        for gx in 0..gw {
            for gy in [0, gh - 1] {
                let i = gy * gw + gx;
                if !barrier[i] && !outside[i] {
                    outside[i] = true;
                    stack.push(i);
                }
            }
        }
        for gy in 0..gh {
            for gx in [0, gw - 1] {
                let i = gy * gw + gx;
                if !barrier[i] && !outside[i] {
                    outside[i] = true;
                    stack.push(i);
                }
            }
        }
        while let Some(i) = stack.pop() {
            let (gx, gy) = (i % gw, i / gw);
            for (nx, ny) in [(gx.wrapping_sub(1), gy), (gx + 1, gy), (gx, gy.wrapping_sub(1)), (gx, gy + 1)] {
                if nx >= gw || ny >= gh {
                    continue;
                }
                let n = ny * gw + nx;
                if !barrier[n] && !outside[n] {
                    outside[n] = true;
                    stack.push(n);
                }
            }
        }
        // Interior útil: não inundado, sem água/prédio/campo dentro.
        let solid: Vec<Rect> = arr_of(st, "buildings")
            .iter()
            .filter(|b| !is_wall_type(gs(b, "type", "")))
            .map(building_rect)
            .chain(arr_of(st, "fields").iter().map(field_rect))
            .collect();
        let usable = |i: usize| -> bool {
            if barrier[i] || outside[i] {
                return false;
            }
            let cx = ox + (i % gw) as f64 * cell + cell / 2.0;
            let cy = oy + (i / gw) as f64 * cell + cell / 2.0;
            !water_at(st, cx, cy) && !solid.iter().any(|r| r.contains(cx, cy, 0.0))
        };
        // Maior componente de interior útil (um cercado pode ter vários).
        let mut seen = vec![false; gw * gh];
        let mut best: Vec<usize> = Vec::new();
        for start in 0..gw * gh {
            if seen[start] || !usable(start) {
                continue;
            }
            let mut comp = Vec::new();
            let mut queue = vec![start];
            seen[start] = true;
            while let Some(i) = queue.pop() {
                comp.push(i);
                let (gx, gy) = (i % gw, i / gw);
                for (nx, ny) in [(gx.wrapping_sub(1), gy), (gx + 1, gy), (gx, gy.wrapping_sub(1)), (gx, gy + 1)] {
                    if nx >= gw || ny >= gh {
                        continue;
                    }
                    let n = ny * gw + nx;
                    if !seen[n] && usable(n) {
                        seen[n] = true;
                        queue.push(n);
                    }
                }
            }
            if comp.len() > best.len() {
                best = comp;
            }
        }
        let area = best.len() as f64 * cell * cell;
        let enclosed = area >= rules::FENCE_MIN_AREA;
        sf(&mut pen, "area", area);
        sf(&mut pen, "cell", cell);
        pen.set("enclosed", Value::Bool(enclosed));
        if !best.is_empty() {
            let (mut bx0, mut by0, mut bx1, mut by1) =
                (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
            let (mut sx, mut sy) = (0.0, 0.0);
            for &i in &best {
                let cx = ox + (i % gw) as f64 * cell + cell / 2.0;
                let cy = oy + (i / gw) as f64 * cell + cell / 2.0;
                bx0 = bx0.min(cx); by0 = by0.min(cy);
                bx1 = bx1.max(cx); by1 = by1.max(cy);
                sx += cx; sy += cy;
            }
            pen.set("bounds", obj(vec![
                ("x", num(bx0)), ("y", num(by0)),
                ("w", num(bx1 - bx0)), ("h", num(by1 - by0)),
            ]));
            pen.set("center", Value::Arr(vec![
                num(sx / best.len() as f64), num(sy / best.len() as f64),
            ]));
            if enclosed {
                // Pontos seguros p/ animal andar (amostra cap 256).
                let stride = ((best.len() as f64 / 256.0).ceil() as usize).max(1);
                let points: Vec<Value> = best.iter().step_by(stride).map(|&i| {
                    Value::Arr(vec![
                        num(ox + (i % gw) as f64 * cell + cell / 2.0),
                        num(oy + (i / gw) as f64 * cell + cell / 2.0),
                    ])
                }).collect();
                pen.set("points", Value::Arr(points));
                // Portão que encosta no interior (vaqueiro entra por ele).
                let inside: std::collections::HashSet<usize> = best.iter().copied().collect();
                for (x, y, gate) in &pts {
                    if !gate {
                        continue;
                    }
                    let near_inside = [(0.0, 0.0), (cell, 0.0), (-cell, 0.0), (0.0, cell), (0.0, -cell)]
                        .iter()
                        .any(|(dx, dy)| idx(x + dx, y + dy).map(|i| inside.contains(&i)).unwrap_or(false));
                    if near_inside {
                        pen.set("gate", Value::Arr(vec![num(*x), num(*y)]));
                        break;
                    }
                }
            }
        }
    }
    let enclosed = pen.boolean("enclosed").unwrap_or(false);
    let herd = subm(st, "herd");
    herd.set("enclosed", Value::Bool(enclosed));
    herd.set("pen", pen);
}
fn pen_enclosed(st: &Value) -> bool {
    st.get("herd").and_then(|h| h.boolean("enclosed")).unwrap_or(false)
}
fn pen_area(st: &Value) -> f64 {
    st.get("herd").and_then(|h| h.get("pen")).map(|p| gf(p, "area", 0.0)).unwrap_or(0.0)
}

// ------------------------------------------- navegação NPC por camadas
//
// Perto: rotas A* de verdade (grade 20, estrada barata, água/prédio/
// cerca/muro bloqueiam, portão passa, campo custa caro) da capital
// até o destino de cada função — calculadas UMA vez por mudança de
// layout (assinatura em state.nav.sig), nunca por quadro nem por dia.
// A UI só interpola agentes ao longo de `path` (ida e volta), com
// deslocamento lateral por agente p/ não andar em fila indiana.
// Longe (vizinho/cidade-filha/destino >900): só fluxo agregado
// `farFlows` {from,to,count,periodDays} — posição é função do tempo,
// sem entidade nem caminho. Teto: 24 rotas, grade <=96×96, A* com
// teto de 6000 nós/rota.

const NAV_CELL: f64 = 20.0;
const NAV_NEAR_RADIUS: f64 = 900.0;

fn nav_destinations(st: &Value) -> Vec<(String, f64, f64)> {
    let buildings = arr_of(st, "buildings");
    let ready = |ty: &str| -> Option<(f64, f64)> {
        buildings.iter()
            .find(|b| gs(b, "type", "") == ty && gf(b, "progress", 0.0) >= 1.0)
            .map(|b| (gf(b, "x", 0.0), gf(b, "y", 0.0) + footprint(ty).1 / 2.0 + 16.0))
    };
    let any_building = |types: &[&str]| -> Option<(f64, f64)> {
        types.iter().find_map(|t| ready(t))
    };
    let mut out: Vec<(String, f64, f64)> = Vec::new();
    let push = |out: &mut Vec<(String, f64, f64)>, role: &str, dest: Option<(f64, f64)>| {
        if let Some((x, y)) = dest {
            if x.hypot(y) <= NAV_NEAR_RADIUS
                && !out.iter().any(|(r, ox, oy)| r == role && (ox - x).abs() < 1.0 && (oy - y).abs() < 1.0)
            {
                out.push((role.to_string(), x, y));
            }
        }
    };
    // Destino por função (o trabalho manda no caminho).
    let fields = arr_of(st, "fields");
    for f in fields.iter().take(4) {
        let r = field_rect(f);
        push(&mut out, "agricultores", Some(((r.x0 + r.x1) / 2.0, r.y1 + 14.0)));
    }
    push(&mut out, "lenhadores", any_building(&["lenhadora"]).or_else(|| {
        // Sem lenhadora: borda do claim de floresta mais perto.
        geo_arr(st, "claims").iter()
            .filter(|c| gf(c, "owner", 0.0) as u32 == PLAYER_ID && gf(c, "biome", -1.0) == 1.0)
            .map(|c| (gf(c, "cx", 0.0) * 320.0 + 160.0, gf(c, "cy", 0.0) * 320.0 + 160.0))
            .min_by(|a, b| a.0.hypot(a.1).partial_cmp(&b.0.hypot(b.1)).unwrap_or(std::cmp::Ordering::Equal))
    }).or_else(|| nearest_biome_point(st, worldgen::biome::FLORESTA, 14)));
    push(&mut out, "mineiros", any_building(&["pedreira"])
        .or_else(|| nearest_biome_point(st, worldgen::biome::MONTANHA, 18))
        .or_else(|| nearest_biome_point(st, worldgen::biome::DESERTO, 14)));
    let unfinished = buildings.iter()
        .find(|b| gf(b, "progress", 0.0) < 1.0)
        .map(|b| (gf(b, "x", 0.0), gf(b, "y", 0.0) + 36.0));
    push(&mut out, "construtores", unfinished.or_else(|| ready("casa")));
    push(&mut out, "ferreiros", any_building(&["forja", "pedreira", "casa"]));
    push(&mut out, "escribas", any_building(&["escola", "biblioteca", "casa"]));
    push(&mut out, "professores", any_building(&["escola", "biblioteca", "casa"]));
    push(&mut out, "sacerdotes", any_building(&["templo", "praca-fonte", "poco"]));
    push(&mut out, "comerciantes", any_building(&["mercado", "celeiro", "casa"]));
    // Vaqueiro vai ao portão do cercado (ou ao curral, ou à cerca).
    let gate = st.get("herd").and_then(|h| h.get("pen")).and_then(|p| p.get("gate"))
        .and_then(|g| g.as_arr()).filter(|a| a.len() >= 2)
        .map(|a| (a[0].as_f64().unwrap_or(0.0), a[1].as_f64().unwrap_or(0.0)));
    push(&mut out, "vaqueiros", gate.or_else(|| ready("curral")).or_else(|| {
        arr_of(st, "fences").first().map(|f| (gf(f, "x", 0.0), gf(f, "y", 0.0) + 24.0))
    }));
    // Pescador: margem seca mais perto (rio garantido perto da fundação).
    push(&mut out, "pescadores", nearest_shore(st));
    push(&mut out, "soldados", any_building(&["quartel", "centro-treinamento", "torre", "muralha", "casa"]));
    for b in buildings.iter().filter(|b| gs(b, "type", "") == "casa").take(3) {
        push(&mut out, "famílias", Some((gf(b, "x", 0.0), gf(b, "y", 0.0) + 36.0)));
    }
    out.truncate(24);
    out
}

fn refresh_nav(st: &mut Value) {
    let sig = layout_sig(st, &["buildings", "fields", "roads", "fences", "walls"])
        ^ (player_claims(st).len() as u32).wrapping_mul(0x85eb_ca6b)
        ^ (arr_of(st, "neighbors").len() as u32).wrapping_mul(0x27d4_eb2f)
        ^ (geo_arr(st, "daughterCities").len() as u32).wrapping_mul(0x1656_67b1);
    if st.get("nav").map(|n| gf(n, "sig", -1.0)) == Some(sig as f64) {
        return; // layout igual: rotas em cache valem (custo zero/dia)
    }
    let dests = nav_destinations(st);
    let start = (0.0, 78.0); // praça ao sul da Casa Central
    // Grade cobre capital + destinos perto, teto 96×96 células.
    let (mut minx, mut miny, mut maxx, mut maxy): (f64, f64, f64, f64) = (-320.0, -320.0, 320.0, 320.0);
    for (_, x, y) in &dests {
        minx = minx.min(*x - 80.0); miny = miny.min(*y - 80.0);
        maxx = maxx.max(*x + 80.0); maxy = maxy.max(*y + 80.0);
    }
    let cell = NAV_CELL;
    let ox = (minx / cell).floor() * cell;
    let oy = (miny / cell).floor() * cell;
    let gw = (((maxx - ox) / cell).ceil() as i64).clamp(8, 96) as usize;
    let gh = (((maxy - oy) / cell).ceil() as i64).clamp(8, 96) as usize;
    let cell_center = |gx: usize, gy: usize| {
        (ox + gx as f64 * cell + cell / 2.0, oy + gy as f64 * cell + cell / 2.0)
    };
    let mut costs = vec![1.0f32; gw * gh];
    let fields: Vec<Rect> = arr_of(st, "fields").iter().map(field_rect).collect();
    let solids: Vec<Rect> = arr_of(st, "buildings").iter().map(building_rect)
        .chain(std::iter::once(capital_rect())).collect();
    let mark_cells = |x: f64, y: f64, set: &mut std::collections::HashSet<usize>| {
        let cx = ((x - ox) / cell).floor() as i64;
        let cy = ((y - oy) / cell).floor() as i64;
        for dy in -1..=1 {
            for dx in -1..=1 {
                let (gx, gy) = (cx + dx, cy + dy);
                if gx >= 0 && gy >= 0 && (gx as usize) < gw && (gy as usize) < gh {
                    set.insert(gy as usize * gw + gx as usize);
                }
            }
        }
    };
    let mut road_cells = std::collections::HashSet::new();
    let mut bridge_cells = std::collections::HashSet::new();
    for r in arr_of(st, "roads") {
        mark_cells(gf(&r, "x", 0.0), gf(&r, "y", 0.0), &mut road_cells);
        if r.boolean("bridge").unwrap_or(false) {
            mark_cells(gf(&r, "x", 0.0), gf(&r, "y", 0.0), &mut bridge_cells);
        }
    }
    let mut barrier_cells = std::collections::HashSet::new();
    let mut gate_cells = std::collections::HashSet::new();
    for (bx, by, is_gate) in barrier_points(st) {
        if is_gate {
            mark_cells(bx, by, &mut gate_cells);
        } else {
            mark_cells(bx, by, &mut barrier_cells);
        }
    }
    for gy in 0..gh {
        for gx in 0..gw {
            let (x, y) = cell_center(gx, gy);
            let i = gy * gw + gx;
            if (water_at(st, x, y) && !bridge_cells.contains(&i))
                || solids.iter().any(|r| r.contains(x, y, 2.0))
            {
                costs[i] = 0.0; // bloqueado
                continue;
            }
            // Cerca/muro bloqueia; portão passa (custo um pouco maior).
            if barrier_cells.contains(&i) && !gate_cells.contains(&i) {
                costs[i] = 0.0;
                continue;
            }
            if gate_cells.contains(&i) {
                costs[i] = 1.3;
            } else if bridge_cells.contains(&i) {
                costs[i] = 0.5; // ponte: único jeito de cruzar rio a pé
            } else if road_cells.contains(&i) {
                costs[i] = 0.35; // estrada é o caminho natural
            } else if fields.iter().any(|r| r.contains(x, y, 0.0)) {
                costs[i] = 3.0; // não pisotear a plantação
            }
        }
    }
    let nearest_walkable = |x: f64, y: f64| -> Option<(i32, i32)> {
        let cx = ((x - ox) / cell).floor() as i64;
        let cy = ((y - oy) / cell).floor() as i64;
        for ring in 0..12i64 {
            for dy in -ring..=ring {
                for dx in -ring..=ring {
                    if dx.abs() != ring && dy.abs() != ring {
                        continue;
                    }
                    let (gx, gy) = (cx + dx, cy + dy);
                    if gx < 0 || gy < 0 || gx as usize >= gw || gy as usize >= gh {
                        continue;
                    }
                    if costs[gy as usize * gw + gx as usize] > 0.0 {
                        return Some((gx as i32, gy as i32));
                    }
                }
            }
        }
        None
    };
    let mut routes: Vec<Value> = Vec::new();
    if let Some((sx, sy)) = nearest_walkable(start.0, start.1) {
        for (role, dx, dy) in &dests {
            let Some((gx, gy)) = nearest_walkable(*dx, *dy) else { continue };
            let Some(result) = crate::astar::astar(
                &costs, gw as i32, gh as i32, sx, sy, gx, gy, cell as f32, 6000,
            ) else { continue };
            // Caminho em mundo + simplificação por linha de vista.
            let mut pts: Vec<(f64, f64)> = vec![cell_center(sx as usize, sy as usize)];
            for &i in &result.path {
                pts.push(cell_center((i as usize) % gw, (i as usize) / gw));
            }
            let clear = |a: (f64, f64), b: (f64, f64)| -> bool {
                let dist = (b.0 - a.0).hypot(b.1 - a.1);
                let steps = ((dist / 10.0).ceil() as i64).max(1);
                (0..=steps).all(|s| {
                    let t = s as f64 / steps as f64;
                    let (x, y) = (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t);
                    let gx = ((x - ox) / cell).floor() as i64;
                    let gy = ((y - oy) / cell).floor() as i64;
                    gx >= 0 && gy >= 0 && (gx as usize) < gw && (gy as usize) < gh
                        && costs[gy as usize * gw + gx as usize] > 0.0
                })
            };
            let mut simple: Vec<(f64, f64)> = Vec::new();
            let mut anchor = 0usize;
            simple.push(pts[0]);
            while anchor + 1 < pts.len() {
                let mut next = anchor + 1;
                while next + 1 < pts.len() && clear(pts[anchor], pts[next + 1]) {
                    next += 1;
                }
                simple.push(pts[next]);
                anchor = next;
            }
            if simple.len() < 2 { continue; }
            let length: f64 = simple.windows(2)
                .map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1)).sum();
            routes.push(obj(vec![
                ("role", txt(role)),
                ("detail", txt("near")),
                ("from", Value::Arr(vec![num(start.0), num(start.1)])),
                ("to", Value::Arr(vec![num(*dx), num(*dy)])),
                ("path", Value::Arr(simple.iter()
                    .map(|(x, y)| Value::Arr(vec![num(*x), num(*y)])).collect())),
                ("length", num(length)),
                ("reached", Value::Bool(result.reached)),
                ("count", num(0.0)),
                ("purpose", txt("trabalho")),
                ("home", Value::Arr(vec![num(start.0), num(start.1)])),
                ("work", Value::Arr(vec![num(*dx), num(*dy)])),
                ("safe", Value::Bool(result.reached)),
            ]));
        }
    }
    // Longe: fluxo agregado (sem caminho, sem entidade).
    let mut far: Vec<Value> = Vec::new();
    for nb in arr_of(st, "neighbors") {
        let (x, y) = (nb.num("x").unwrap_or(gf(&nb, "cx", 0.0) * 320.0 + 160.0), nb.num("y").unwrap_or(gf(&nb, "cy", 0.0) * 320.0 + 160.0));
        far.push(obj(vec![
            ("role", txt("mundo distante")),
            ("detail", txt("far")),
            ("from", Value::Arr(vec![num(0.0), num(0.0)])),
            ("to", Value::Arr(vec![num(x), num(y)])),
            ("count", num(gf(&nb, "pop", 0.0))),
            ("periodDays", num(18.0 + x.hypot(y) / 220.0)),
        ]));
    }
    for d in geo_arr(st, "daughterCities") {
        let (x, y) = (d.num("x").unwrap_or(gf(&d, "cx", 0.0) * 320.0 + 160.0), d.num("y").unwrap_or(gf(&d, "cy", 0.0) * 320.0 + 160.0));
        far.push(obj(vec![
            ("role", txt("cidade-filha")),
            ("detail", txt("far")),
            ("from", Value::Arr(vec![num(0.0), num(0.0)])),
            ("to", Value::Arr(vec![num(x), num(y)])),
            ("count", num(gf(&d, "population", 0.0))),
            ("periodDays", num(18.0 + x.hypot(y) / 220.0)),
        ]));
    }
    st.set("nav", obj(vec![
        ("cell", num(cell)),
        ("sig", num(sig as f64)),
        ("routes", Value::Arr(routes)),
        ("farFlows", Value::Arr(far)),
        ("computedDay", num(gf(st, "totalDays", 0.0))),
    ]));
}

// ------------------------------------------------------------------ helpers

fn obj(pairs: Vec<(&str, Value)>) -> Value {
    Value::Obj(pairs.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}
fn num(v: f64) -> Value {
    Value::Num(if v.is_finite() { v } else { 0.0 })
}
fn txt(s: &str) -> Value {
    Value::Str(s.to_string())
}
fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v.is_nan() { lo } else { v.max(lo).min(hi) }
}
fn gf(v: &Value, key: &str, def: f64) -> f64 {
    v.num(key).filter(|n| n.is_finite()).unwrap_or(def)
}
fn gs<'a>(v: &'a Value, key: &str, def: &'a str) -> &'a str {
    v.text(key).unwrap_or(def)
}
fn sf(v: &mut Value, key: &str, x: f64) {
    v.set(key, num(x));
}
fn ss(v: &mut Value, key: &str, x: &str) {
    v.set(key, txt(x));
}
fn subm<'a>(v: &'a mut Value, key: &str) -> &'a mut Value {
    if !matches!(v.get(key), Some(Value::Obj(_))) {
        v.set(key, Value::Obj(Vec::new()));
    }
    v.get_mut(key).expect("subm acabou de criar")
}
fn arr_of(v: &Value, key: &str) -> Vec<Value> {
    v.get(key).and_then(|a| a.as_arr()).map(|a| a.to_vec()).unwrap_or_default()
}
fn set_arr(v: &mut Value, key: &str, items: Vec<Value>) {
    v.set(key, Value::Arr(items));
}
fn push_arr(v: &mut Value, key: &str, item: Value) {
    let mut a = arr_of(v, key);
    a.push(item);
    set_arr(v, key, a);
}
fn rng(st: &mut Value) -> f64 {
    let cur = gf(st, "rng", 0x2545_f491 as f64) as u32;
    let (next, r) = rules::rand_next(cur);
    sf(st, "rng", next as f64);
    r
}
fn res(st: &Value, key: &str) -> f64 {
    st.get("resources").map(|r| gf(r, key, 0.0)).unwrap_or(0.0)
}
fn add_res(st: &mut Value, key: &str, delta: f64) {
    let cur = res(st, key);
    let next = (cur + delta).max(0.0);
    let r = subm(st, "resources");
    sf(r, key, next);
    // Livro-caixa: registra o fluxo REAL (depois do clamp em 0).
    if (next - cur).abs() > 1e-9 {
        econ_flow(st, key, next - cur);
    }
}
fn stat(st: &Value, key: &str) -> f64 {
    st.get("stats").map(|s| gf(s, key, 0.0)).unwrap_or(0.0)
}
fn add_stat(st: &mut Value, key: &str, delta: f64) {
    let cur = stat(st, key);
    sf(subm(st, "stats"), key, cur + delta);
}
fn say(st: &mut Value, msgs: &mut Vec<String>, msg: impl Into<String>) {
    let msg = msg.into();
    let mut chron = arr_of(st, "chronicle");
    chron.push(txt(&msg));
    if chron.len() > 80 {
        chron.drain(..chron.len() - 80);
    }
    set_arr(st, "chronicle", chron);
    msgs.push(msg);
}
fn next_id(st: &mut Value) -> f64 {
    let id = gf(st, "nextId", 1.0);
    sf(st, "nextId", id + 1.0);
    id
}
fn count_buildings(st: &Value, ty: &str) -> i64 {
    arr_of(st, "buildings")
        .iter()
        .filter(|b| gs(b, "type", "") == ty && gf(b, "progress", 0.0) >= 1.0)
        .count() as i64
}
fn count_any_buildings(st: &Value, ty: &str) -> i64 {
    arr_of(st, "buildings").iter().filter(|b| gs(b, "type", "") == ty).count() as i64
}
fn has_law(st: &Value, id: &str) -> bool {
    arr_of(st, "laws").iter().any(|v| v.as_str() == Some(id))
}
fn has_tech(st: &Value, id: &str) -> bool {
    arr_of(st, "techs").iter().any(|v| v.as_str() == Some(id))
}
fn job(st: &Value, id: &str) -> f64 {
    st.get("jobs").map(|j| gf(j, id, 0.0)).unwrap_or(0.0)
}
fn job_name(id: &str) -> &'static str {
    match id {
        "agricultores" => "Fazendeiro",
        "lenhadores" => "Lenhador",
        "mineiros" => "Mineiro",
        "construtores" => "Construtor",
        "ferreiros" => "Ferreiro",
        "escribas" => "Escriba",
        "professores" => "Professor",
        "sacerdotes" => "Sacerdote",
        "comerciantes" => "Comerciante",
        "vaqueiros" => "Vaqueiro",
        "pescadores" => "Pescador",
        "soldados" => "Soldado",
        _ => "Morador",
    }
}
fn job_icon(id: &str) -> &'static str {
    match id {
        "agricultores" => "🌾", "lenhadores" => "🪓", "mineiros" => "⛏",
        "construtores" => "🔨", "ferreiros" => "⚒", "escribas" => "📜",
        "professores" => "🎓", "sacerdotes" => "🕯", "comerciantes" => "⚖",
        "vaqueiros" => "🐄", "pescadores" => "🎣", "soldados" => "🛡",
        _ => "👤",
    }
}
fn job_desc(id: &str) -> &'static str {
    match id {
        "agricultores" => "planta, cuida e colhe nos campos",
        "lenhadores" => "corta madeira na floresta",
        "mineiros" => "extrai pedra e ferro",
        "construtores" => "levanta obras mais depressa",
        "ferreiros" => "forja barras e ferramentas (precisa de forja)",
        "escribas" => "acelera pesquisas e registros",
        "professores" => "ensina crianças e acelera a pesquisa (precisa de escola)",
        "sacerdotes" => "cuida da esperança do povo",
        "comerciantes" => "vende excedentes no mercado",
        "vaqueiros" => "cuida e captura animais do cercado",
        "pescadores" => "pesca na margem do rio",
        "soldados" => "patrulha, guarda e afasta ladrões",
        _ => "ajuda onde o reino precisa",
    }
}
/// Prédio que destrava a contratação do especialista (None = ofício
/// de campo, pode contratar desde o acampamento).
fn job_workplace(id: &str) -> Option<(&'static [&'static str], &'static str)> {
    match id {
        "ferreiros" => Some((&["forja"], "forja")),
        "professores" => Some((&["escola", "biblioteca"], "escola ou biblioteca")),
        "comerciantes" => Some((&["mercado"], "mercado")),
        "sacerdotes" => Some((&["templo", "praca-fonte"], "templo ou praça da fonte")),
        "soldados" => Some((&["quartel", "centro-treinamento"], "quartel")),
        "vaqueiros" => Some((&["curral"], "curral ou cercado fechado")),
        _ => None,
    }
}
fn job_unlocked(st: &Value, id: &str) -> bool {
    if id == "vaqueiros" && pen_enclosed(st) { return true; }
    match job_workplace(id) {
        None => true,
        Some((types, _)) => types.iter().any(|t| count_buildings(st, t) > 0),
    }
}
/// Preço de trazer um morador novo: ouro (viagem/contrato) + comida
/// (primeiros dias). Especialista custa mais; reino maior paga mais.
fn hire_cost(st: &Value, id: &str) -> (f64, f64) {
    let premium = match id {
        "ferreiros" | "professores" | "soldados" => 14.0,
        "comerciantes" | "sacerdotes" | "escribas" => 9.0,
        "mineiros" | "construtores" => 5.0,
        _ => 0.0,
    };
    let scale = 1.0 + gf(st, "pop", 0.0) / 220.0;
    (((8.0 + premium) * scale).ceil(), 8.0)
}
fn assigned_workers(st: &Value) -> f64 {
    JOB_IDS.iter().map(|j| job(st, j)).sum()
}
fn free_housing(st: &Value) -> f64 {
    (housing_cap(st) - gf(st, "pop", 0.0)).max(0.0)
}
/// Ofício que o reino mais precisa agora (contratação automática).
fn suggested_job(st: &Value) -> &'static str {
    let fields = arr_of(st, "fields").len() as f64;
    let unfinished = arr_of(st, "buildings").iter()
        .filter(|b| gf(b, "progress", 0.0) < 1.0).count() as f64;
    let mut best: (&'static str, f64) = ("agricultores", f64::MIN);
    for id in JOB_IDS {
        if !job_unlocked(st, id) { continue; }
        let want = match id {
            "agricultores" => 4.0 + fields * 2.5,
            "lenhadores" => 4.0 + count_buildings(st, "lenhadora") as f64 * 3.0,
            "mineiros" => 2.0 + count_buildings(st, "pedreira") as f64 * 3.0,
            "construtores" => 3.0 + unfinished * 2.0,
            "ferreiros" => count_buildings(st, "forja") as f64 * 3.0,
            "escribas" => count_buildings(st, "biblioteca") as f64 * 2.0,
            "professores" => count_buildings(st, "escola") as f64 * 3.0,
            "sacerdotes" => count_buildings(st, "templo") as f64 * 2.0,
            "comerciantes" => count_buildings(st, "mercado") as f64 * 3.0,
            "vaqueiros" => if pen_enclosed(st) { 2.0 } else { 0.0 },
            "pescadores" => 3.0,
            "soldados" => count_buildings(st, "quartel") as f64 * 4.0,
            _ => 0.0,
        };
        let deficit = want - job(st, id);
        if deficit > best.1 { best = (id, deficit); }
    }
    best.0
}

// ---------------------------------------------------------------- economia
//
// Tudo opcional no save: `economy {debt, wageLevel, austerity,
// insolventDays, restructuredDay, flowIn, flowOut, seasonIn,
// seasonOut, categories, seasonCategories, lastDay, prices,
// priceTrend}`. Save v1 sem o objeto carrega igual (normalize cria).

pub const TRADE_RESOURCES: [&str; 5] = ["comida", "madeira", "pedra", "ferro", "sementes"];

fn econ_flow(st: &mut Value, key: &str, actual: f64) {
    let (day_key, season_key) = if actual > 0.0 {
        ("flowIn", "seasonIn")
    } else {
        ("flowOut", "seasonOut")
    };
    let amount = actual.abs();
    for bucket in [day_key, season_key] {
        let cur = st.get("economy").and_then(|e| e.get(bucket)).map(|b| gf(b, key, 0.0)).unwrap_or(0.0);
        let e = subm(st, "economy");
        sf(subm(e, bucket), key, cur + amount);
    }
}
/// Categoria de ouro/moedas do dia e da estação (impostos, salários…).
fn econ_cat(st: &mut Value, cat: &str, amount: f64) {
    if amount.abs() < 1e-9 {
        return;
    }
    for bucket in ["categories", "seasonCategories"] {
        let cur = st.get("economy").and_then(|e| e.get(bucket)).map(|b| gf(b, cat, 0.0)).unwrap_or(0.0);
        let e = subm(st, "economy");
        sf(subm(e, bucket), cat, cur + amount);
    }
}
fn econ_f(st: &Value, key: &str, def: f64) -> f64 {
    st.get("economy").map(|e| gf(e, key, def)).unwrap_or(def)
}
fn econ_set(st: &mut Value, key: &str, x: f64) {
    sf(subm(st, "economy"), key, x);
}
fn debt(st: &Value) -> f64 {
    econ_f(st, "debt", 0.0).max(0.0)
}
/// Valor de 1 moeda do jogador em ouro (lastro/oferta da geopolítica).
fn coin_value(st: &Value) -> f64 {
    for c in geo_arr(st, "currencies") {
        if gf(&c, "id", 0.0) as u32 == PLAYER_CURRENCY {
            return clamp(geo::currency_value(gf(&c, "supply", 0.0), gf(&c, "backing", 0.0)), 0.01, 1.0);
        }
    }
    0.1
}
fn treasury_value(st: &Value) -> f64 {
    gf(st, "moedas", 0.0).max(0.0) * coin_value(st)
}
fn credit_limit(st: &Value) -> f64 {
    150.0 + gf(st, "pop", 0.0) * 1.2 + gf(st, "era", 0.0) * 120.0 + treasury_value(st) * 0.5
}
fn base_price(resource: &str) -> f64 {
    match resource {
        "comida" => 0.35,
        "madeira" => 0.30,
        "pedra" => 0.45,
        "ferro" => 1.40,
        "sementes" => 0.50,
        _ => 0.0,
    }
}
/// Estoque "saudável" p/ o tamanho atual do reino: preço nasce da
/// distância até ele (escassez encarece, abundância barateia).
fn target_stock(st: &Value, resource: &str) -> f64 {
    let pop = gf(st, "pop", 0.0);
    match resource {
        "comida" => 60.0 + pop * 4.0,
        "madeira" => 140.0 + pop * 0.7,
        "pedra" => 70.0 + pop * 0.4,
        "ferro" => 20.0 + pop * 0.12,
        "sementes" => 35.0 + arr_of(st, "fields").len() as f64 * 10.0,
        _ => 1.0,
    }
}
fn season_price_factor(st: &Value, resource: &str) -> f64 {
    // [primavera, verão, outono, inverno]
    let table: [f64; 4] = match resource {
        "comida" => [1.15, 0.95, 0.80, 1.45],
        "madeira" => [1.0, 0.95, 1.05, 1.20],
        "pedra" => [1.0, 0.95, 1.0, 1.15],
        "ferro" => [1.0, 0.95, 1.05, 1.15],
        "sementes" => [1.50, 1.0, 0.70, 0.90],
        _ => [1.0; 4],
    };
    table[(gf(st, "season", 0.0) as usize).min(3)]
}
/// Preço de VENDA interno (ouro/unidade): estoque, estação, clima e
/// demanda (pop/era/mercado). Comprar custa `buy_price` (spread).
fn resource_price(st: &Value, resource: &str) -> f64 {
    let base = base_price(resource);
    if base <= 0.0 {
        return 0.0;
    }
    let target = target_stock(st, resource);
    let stock = res(st, resource);
    let scarcity = clamp((target / (stock + target * 0.35)).powf(0.4), 0.5, 2.2);
    let wcode = st.get("weather").map(|w| gf(w, "code", 0.0) as i32).unwrap_or(0);
    let weather = match (resource, wcode) {
        ("comida", 2) | ("comida", 4) | ("comida", 5) | ("comida", 7) => 1.15,
        ("comida", 1) => 0.95,
        ("madeira", 1) | ("madeira", 5) => 1.10,
        ("sementes", 4) | ("sementes", 5) => 1.10,
        _ => 1.0,
    };
    let demand = 1.0 + gf(st, "era", 0.0) * 0.03
        + (count_buildings(st, "mercado") as f64 * 0.05).min(0.15)
        + (job(st, "comerciantes") * 0.004).min(0.08)
        + if resource == "comida" { (gf(st, "pop", 0.0) / 2000.0).min(0.2) } else { 0.0 };
    clamp(base * scarcity * season_price_factor(st, resource) * weather * demand, base * 0.25, base * 4.0)
}
fn market_spread(st: &Value) -> f64 {
    let discount = (count_buildings(st, "mercado") as f64 * 0.04
        + job(st, "comerciantes") * 0.01)
        .min(0.18)
        + if has_law(st, "feiras") { 0.05 } else { 0.0 };
    (1.38 - discount).max(1.12)
}
fn buy_price(st: &Value, resource: &str) -> f64 {
    resource_price(st, resource) * market_spread(st)
}
fn wage_rate(job_id: &str) -> f64 {
    match job_id {
        "ferreiros" => 0.12,
        "soldados" => 0.14,
        "professores" => 0.10,
        "escribas" | "comerciantes" => 0.09,
        "mineiros" | "sacerdotes" => 0.08,
        "construtores" => 0.07,
        "lenhadores" | "vaqueiros" => 0.06,
        _ => 0.05,
    }
}
fn wage_level(st: &Value) -> i64 {
    clamp(econ_f(st, "wageLevel", 1.0), 0.0, 2.0) as i64
}
fn wage_multiplier(st: &Value) -> f64 {
    [0.6, 1.0, 1.6][wage_level(st) as usize]
}
fn daily_wages(st: &Value) -> f64 {
    JOB_IDS.iter().map(|j| job(st, j) * wage_rate(j)).sum::<f64>() * wage_multiplier(st) * 0.55
}
/// Salário mexe na produtividade (e austeridade/atraso derrubam).
fn productivity_factor(st: &Value) -> f64 {
    let mut f = [0.90, 1.0, 1.12][wage_level(st) as usize];
    if econ_f(st, "austerity", 0.0) > 0.5 {
        f *= 0.85;
    }
    if has_law(st, "infantil") {
        f *= 1.08;
    }
    f
}
fn tax_rate(st: &Value) -> f64 {
    [0.0, 0.02, 0.04][(gf(st, "tax", 1.0) as usize).min(2)]
        + if has_law(st, "imposto-guerra") { 0.01 } else { 0.0 }
}
/// Imposto esperado/dia: população × alíquota × coleta (esperança
/// baixa = sonegação) × prosperidade (mercado/era/vinho).
fn daily_tax_expected(st: &Value) -> f64 {
    let collection = clamp(0.55 + gf(st, "hope", 50.0) / 150.0, 0.55, 1.05);
    let prosperity = 1.0 + (count_buildings(st, "mercado") as f64 * 0.06).min(0.18)
        + gf(st, "era", 0.0) * 0.02
        + if has_law(st, "imposto-vinho") && count_buildings(st, "mercado") > 0 { 0.15 } else { 0.0 };
    gf(st, "pop", 0.0) * tax_rate(st) * collection * prosperity
}
/// Manutenção diária dos prédios prontos (ouro/dia).
fn daily_upkeep(st: &Value) -> f64 {
    let mut total = 0.0;
    for b in arr_of(st, "buildings") {
        if gf(&b, "progress", 0.0) < 1.0 {
            continue;
        }
        total += match gs(&b, "type", "") {
            "casa" => 0.01,
            "poco" | "celeiro" | "curral" | "lenhadora" | "pedreira" => 0.02,
            "taverna" | "mercado" | "praca-fonte" | "forja" | "torre" | "armazem" => 0.05,
            "quartel" | "templo" | "escola" | "posto-fronteira" => 0.08,
            "centro-treinamento" | "biblioteca" | "hospital" | "casa-moeda" => 0.12,
            "muralha" | "portao-muralha" => 0.03,
            _ => 0.02,
        };
    }
    total + arr_of(st, "walls").len() as f64 * 0.004
        + if has_law(st, "propaganda") { 0.4 } else { 0.0 }
}
/// Defesa real: soldados por patente + muralhas/muros/torres + leis
/// e pesquisas militares. Usada contra ladrão/lobos e na segurança.
fn defense_score(st: &Value) -> f64 {
    let soldiers = st.get("people").and_then(|p| p.get("soldiers")).cloned().unwrap_or(Value::Null);
    let mut score = gf(&soldiers, "recruta", 0.0) * 0.7
        + gf(&soldiers, "soldado", 0.0)
        + gf(&soldiers, "veterano", 0.0) * 1.6
        + gf(&soldiers, "capitao", 0.0) * 2.5
        + count_buildings(st, "torre") as f64 * 1.5
        + count_buildings(st, "muralha") as f64 * 0.8
        + count_buildings(st, "portao-muralha") as f64 * 0.8
        + (arr_of(st, "walls").len() as f64 * 0.08).min(6.0);
    if has_law(st, "guardas") {
        score += 3.0;
    }
    if has_law(st, "milicia") {
        score += gf(st, "pop", 0.0) * 0.02;
    }
    if has_law(st, "servico") {
        score += 2.0;
    }
    if has_tech(st, "muralhas2") {
        score *= 1.25;
    }
    if has_tech(st, "polvora") {
        score *= 1.3;
    }
    score
}
fn food_cap_total(st: &Value) -> f64 {
    rules::food_cap(count_buildings(st, "celeiro"), geo_arr(st, "daughterCities").len()) as f64
        + count_buildings(st, "armazem") as f64 * 300.0
        + if has_tech(st, "defumacao") { 200.0 } else { 0.0 }
}
fn net_worth(st: &Value) -> f64 {
    let stock: f64 = TRADE_RESOURCES.iter().map(|r| res(st, r) * resource_price(st, r)).sum();
    res(st, "ouro") + treasury_value(st) + stock - debt(st)
}
/// Paga ouro; o que falta vira dívida (salário/manutenção atrasados)
/// em vez de sumir — devolve o rombo.
fn pay_gold_or_debt(st: &mut Value, amount: f64, cat: &str) -> f64 {
    if amount <= 0.0 {
        return 0.0;
    }
    let paid = res(st, "ouro").min(amount);
    if paid > 0.0 {
        add_res(st, "ouro", -paid);
    }
    let shortfall = amount - paid;
    if shortfall > 0.0 {
        econ_set(st, "debt", debt(st) + shortfall);
    }
    econ_cat(st, cat, -amount);
    shortfall
}
fn ensure_economy(st: &mut Value) {
    if !matches!(st.get("economy"), Some(Value::Obj(_))) {
        st.set("economy", obj(vec![]));
    }
    for (k, v) in [("debt", 0.0), ("wageLevel", 1.0), ("austerity", 0.0),
                   ("insolventDays", 0.0), ("restructuredDay", -999.0)] {
        if st.get("economy").and_then(|e| e.num(k)).is_none() {
            econ_set(st, k, v);
        }
    }
    for k in ["flowIn", "flowOut", "seasonIn", "seasonOut", "categories",
              "seasonCategories", "prices", "priceTrend"] {
        let e = subm(st, "economy");
        if !matches!(e.get(k), Some(Value::Obj(_))) {
            e.set(k, obj(vec![]));
        }
    }
}
/// Fecha o dia econômico: juros, austeridade/falência suave, foto
/// dos preços (tendência) e `lastDay` p/ o relatório. Sem game over:
/// dívida impagável vira reestruturação (perdão parcial + custo).
fn finalize_economy_day(st: &mut Value, msgs: &mut Vec<String>) {
    let d = debt(st);
    if d > 0.0 {
        let interest = d * 0.0015;
        let shortfall = pay_gold_or_debt(st, interest, "juros");
        let _ = shortfall; // juros não pagos já capitalizaram na dívida
    }
    let d = debt(st);
    let limit = credit_limit(st);
    let insolvent = if d > limit { econ_f(st, "insolventDays", 0.0) + 1.0 } else { 0.0 };
    econ_set(st, "insolventDays", insolvent);
    let was_austerity = econ_f(st, "austerity", 0.0) > 0.5;
    let austerity = d > limit;
    econ_set(st, "austerity", if austerity { 1.0 } else { 0.0 });
    if austerity && !was_austerity {
        say(st, msgs, format!(
            "Austeridade: a dívida ({d:.0}) passou do limite de crédito ({limit:.0}). Produção e pesquisa caem — venda excedente, ajuste imposto/salário e pague em Mais → Economia."
        ));
    }
    if insolvent >= 30.0 && gf(st, "totalDays", 0.0) - econ_f(st, "restructuredDay", -999.0) >= 90.0 {
        let forgiven = d * 0.4;
        econ_set(st, "debt", d - forgiven);
        econ_set(st, "insolventDays", 0.0);
        econ_set(st, "restructuredDay", gf(st, "totalDays", 0.0));
        let seized = (gf(st, "moedas", 0.0) * 0.5).floor();
        sf(st, "moedas", (gf(st, "moedas", 0.0) - seized).max(0.0));
        let hope = gf(st, "hope", 50.0);
        sf(st, "hope", clamp(hope - 8.0, 0.0, 100.0));
        let mut nbs = arr_of(st, "neighbors");
        for n in nbs.iter_mut() {
            sf(n, "relation", clamp(gf(n, "relation", 0.0) - 5.0, -100.0, 100.0));
        }
        set_arr(st, "neighbors", nbs);
        say(st, msgs, format!(
            "Reestruturação da dívida: credores perdoaram {forgiven:.0} de ouro e levaram {seized:.0} moedas do tesouro. O reino continua — com o crédito abalado."
        ));
    }
    // Foto de preços + tendência vs. ontem.
    let old_prices = st.get("economy").and_then(|e| e.get("prices")).cloned().unwrap_or(Value::Null);
    let mut prices = obj(vec![]);
    let mut trend = obj(vec![]);
    for r in TRADE_RESOURCES {
        let price = resource_price(st, r);
        sf(&mut prices, r, price);
        let old = gf(&old_prices, r, price);
        sf(&mut trend, r, if old > 0.0 { price / old - 1.0 } else { 0.0 });
    }
    let flow_in = st.get("economy").and_then(|e| e.get("flowIn")).cloned().unwrap_or_else(|| obj(vec![]));
    let flow_out = st.get("economy").and_then(|e| e.get("flowOut")).cloned().unwrap_or_else(|| obj(vec![]));
    let categories = st.get("economy").and_then(|e| e.get("categories")).cloned().unwrap_or_else(|| obj(vec![]));
    let (day_now, debt_now, coins_now, gold_now) = (
        gf(st, "totalDays", 0.0), debt(st), gf(st, "moedas", 0.0), res(st, "ouro"),
    );
    let e = subm(st, "economy");
    e.set("lastDay", obj(vec![
        ("day", num(day_now)),
        ("in", flow_in), ("out", flow_out), ("categories", categories),
        ("debt", num(debt_now)), ("moedas", num(coins_now)),
        ("ouro", num(gold_now)),
    ]));
    e.set("prices", prices);
    e.set("priceTrend", trend);
    e.set("flowIn", obj(vec![]));
    e.set("flowOut", obj(vec![]));
    e.set("categories", obj(vec![]));
}

fn clock_label(hour: f64) -> String {
    let h = hour.rem_euclid(24.0);
    let hh = h.floor() as i64;
    let mm = ((h - hh as f64) * 60.0).floor() as i64;
    let phase = if h < 5.0 { "madrugada" } else if h < 7.5 { "amanhecer" }
        else if h < 11.5 { "manhã" } else if h < 14.0 { "meio-dia" }
        else if h < 17.5 { "tarde" } else if h < 19.5 { "entardecer" }
        else { "noite" };
    format!("{hh:02}:{mm:02} · {phase}")
}
fn herd_total(st: &Value) -> f64 {
    let h = st.get("herd").cloned().unwrap_or(Value::Null);
    ["vacas", "ovelhas", "cabras", "porcos", "galinhas", "cavalos"]
        .iter()
        .map(|k| gf(&h, k, 0.0))
        .sum()
}
fn chunk_of(x: f64, y: f64) -> (i64, i64) {
    ((x / worldgen::CHUNK_SIZE).floor() as i64, (y / worldgen::CHUNK_SIZE).floor() as i64)
}
fn seed_utf16(st: &Value) -> Vec<u16> {
    gs(st, "seed", "maloria").encode_utf16().collect()
}
fn date_label(st: &Value) -> String {
    format!(
        "{} · dia {}/{} · ano {} · {}",
        SEASON_NAMES[(gf(st, "season", 0.0) as usize).min(3)],
        gf(st, "day", 1.0) as i64,
        SEASON_DAYS,
        gf(st, "year", 1.0) as i64,
        clock_label(gf(st, "hour", DAY_START_HOUR))
    )
}

// ------------------------------------------------------------- geo <-> JSON

fn geo_arr(st: &Value, key: &str) -> Vec<Value> {
    st.get("geo").map(|g| arr_of(g, key)).unwrap_or_default()
}
fn set_geo_arr(st: &mut Value, key: &str, items: Vec<Value>) {
    let g = subm(st, "geo");
    set_arr(g, key, items);
}

/// Monta o `GeoState` numérico a partir do JSON (jogador = id 1,
/// tesouro = moedas cunhadas em mãos; vizinhos guardam nome/moeda).
fn load_geo(st: &Value) -> geo::GeoState {
    let mut g = geo::GeoState::new();
    for c in geo_arr(st, "claims") {
        g.claims.push(geo::ChunkClaim {
            cx: gf(&c, "cx", 0.0) as i64,
            cy: gf(&c, "cy", 0.0) as i64,
            owner: gf(&c, "owner", 0.0) as u32,
            day: gf(&c, "day", 0.0) as i64,
            biome: c.num("biome").map(|b| b as i32),
        });
    }
    g.kingdoms.push(geo::KingdomGeo {
        id: PLAYER_ID,
        capital_cx: 0,
        capital_cy: 0,
        relation: 100.0,
        treasury: gf(st, "moedas", 0.0),
        currency_id: PLAYER_CURRENCY,
        trade_open: true,
        expansion: 0.0,
    });
    for nb in arr_of(st, "neighbors") {
        g.kingdoms.push(geo::KingdomGeo {
            id: gf(&nb, "id", 0.0) as u32,
            capital_cx: gf(&nb, "cx", 0.0) as i64,
            capital_cy: gf(&nb, "cy", 0.0) as i64,
            relation: gf(&nb, "relation", 0.0),
            treasury: gf(&nb, "treasury", 0.0),
            currency_id: gf(&nb, "currency", 0.0) as u32,
            trade_open: nb.boolean("tradeOpen").unwrap_or(true),
            expansion: gf(&nb, "expansion", 0.3),
        });
    }
    for c in geo_arr(st, "currencies") {
        g.currencies.push(geo::Currency {
            id: gf(&c, "id", 0.0) as u32,
            supply: gf(&c, "supply", 0.0),
            backing: gf(&c, "backing", 0.0),
        });
    }
    for p in geo_arr(st, "borderPosts") {
        g.border_posts.push(geo::BorderPost {
            cx: gf(&p, "cx", 0.0) as i64,
            cy: gf(&p, "cy", 0.0) as i64,
            owner: gf(&p, "owner", PLAYER_ID as f64) as u32,
            toll: gf(&p, "toll", geo::DEFAULT_TOLL),
            level: gf(&p, "level", 1.0) as i64,
        });
    }
    for r in geo_arr(st, "tradeRoutes") {
        g.trade_routes.push(geo::TradeRoute {
            from: gf(&r, "from", 0.0) as u32,
            to: gf(&r, "to", 0.0) as u32,
            volume: gf(&r, "volume", geo::DEFAULT_ROUTE_VOLUME),
            active: r.boolean("active").unwrap_or(true),
            opened_day: gf(&r, "openedDay", 0.0) as i64,
        });
    }
    for d in geo_arr(st, "daughterCities") {
        g.daughter_cities.push(geo::DaughterCity {
            cx: gf(&d, "cx", 0.0) as i64,
            cy: gf(&d, "cy", 0.0) as i64,
            parent_id: gf(&d, "parent", PLAYER_ID as f64) as u32,
            tax_rate: gf(&d, "taxRate", geo::DEFAULT_TAX_RATE),
            population: gf(&d, "population", 50.0) as i64,
            treasury: gf(&d, "treasury", 0.0),
            founded_day: gf(&d, "foundedDay", 0.0) as i64,
        });
    }
    g
}

/// Grava o `GeoState` de volta, preservando nomes dos vizinhos/moedas.
fn store_geo(st: &mut Value, g: &geo::GeoState) {
    set_geo_arr(
        st,
        "claims",
        g.claims
            .iter()
            .map(|c| {
                let mut o = obj(vec![
                    ("cx", num(c.cx as f64)),
                    ("cy", num(c.cy as f64)),
                    ("owner", num(c.owner as f64)),
                    ("day", num(c.day as f64)),
                ]);
                if let Some(b) = c.biome {
                    sf(&mut o, "biome", b as f64);
                }
                o
            })
            .collect(),
    );
    let old_names: Vec<(u32, String)> = geo_arr(st, "currencies")
        .iter()
        .map(|c| (gf(c, "id", 0.0) as u32, gs(c, "name", "moeda").to_string()))
        .collect();
    set_geo_arr(
        st,
        "currencies",
        g.currencies
            .iter()
            .map(|c| {
                let name = old_names
                    .iter()
                    .find(|(id, _)| *id == c.id)
                    .map(|(_, n)| n.clone())
                    .unwrap_or_else(|| format!("moeda {}", c.id));
                obj(vec![
                    ("id", num(c.id as f64)),
                    ("name", txt(&name)),
                    ("supply", num(c.supply)),
                    ("backing", num(c.backing)),
                ])
            })
            .collect(),
    );
    set_geo_arr(
        st,
        "borderPosts",
        g.border_posts
            .iter()
            .map(|p| {
                obj(vec![
                    ("cx", num(p.cx as f64)),
                    ("cy", num(p.cy as f64)),
                    ("owner", num(p.owner as f64)),
                    ("toll", num(p.toll)),
                    ("level", num(p.level as f64)),
                ])
            })
            .collect(),
    );
    set_geo_arr(
        st,
        "tradeRoutes",
        g.trade_routes
            .iter()
            .map(|r| {
                obj(vec![
                    ("from", num(r.from as f64)),
                    ("to", num(r.to as f64)),
                    ("volume", num(r.volume)),
                    ("active", Value::Bool(r.active)),
                    ("openedDay", num(r.opened_day as f64)),
                ])
            })
            .collect(),
    );
    set_geo_arr(
        st,
        "daughterCities",
        g.daughter_cities
            .iter()
            .map(|d| {
                obj(vec![
                    ("cx", num(d.cx as f64)),
                    ("cy", num(d.cy as f64)),
                    ("parent", num(d.parent_id as f64)),
                    ("taxRate", num(d.tax_rate)),
                    ("population", num(d.population as f64)),
                    ("treasury", num(d.treasury)),
                    ("foundedDay", num(d.founded_day as f64)),
                ])
            })
            .collect(),
    );
    // Vizinhos: atualiza relação/tesouro/território sem perder o nome.
    let mut neighbors = arr_of(st, "neighbors");
    for nb in neighbors.iter_mut() {
        let id = gf(nb, "id", 0.0) as u32;
        if let Some(k) = g.kingdoms.iter().find(|k| k.id == id) {
            sf(nb, "relation", k.relation);
            sf(nb, "treasury", k.treasury);
            nb.set("tradeOpen", Value::Bool(k.trade_open));
        }
        sf(nb, "territory", geo::territory_of(&g.claims, id).len() as f64);
    }
    set_arr(st, "neighbors", neighbors);
    if let Some(p) = g.kingdoms.iter().find(|k| k.id == PLAYER_ID) {
        sf(st, "moedas", p.treasury.max(0.0));
    }
}

fn player_claims(st: &Value) -> Vec<(i64, i64)> {
    geo_arr(st, "claims")
        .iter()
        .filter(|c| gf(c, "owner", 0.0) as u32 == PLAYER_ID)
        .map(|c| (gf(c, "cx", 0.0) as i64, gf(c, "cy", 0.0) as i64))
        .collect()
}
fn claim_owner(st: &Value, cx: i64, cy: i64) -> Option<u32> {
    geo_arr(st, "claims")
        .iter()
        .find(|c| gf(c, "cx", 0.0) as i64 == cx && gf(c, "cy", 0.0) as i64 == cy)
        .map(|c| gf(c, "owner", 0.0) as u32)
}
fn fog_radius(st: &Value) -> f64 {
    ui_world::fog_radius_for_tier(gf(st, "era", 0.0), player_claims(st).len() as f64)
}

// ------------------------------------------- descoberta que recompensa (5)

const NAME_A: [&str; 10] = ["Val", "Tor", "Bran", "Sel", "Kor", "Mir", "Dal", "Fen", "Aur", "Rav"];
const NAME_B: [&str; 8] = ["dor", "mir", "gar", "len", "vik", "sol", "mar", "thor"];
const NAME_C: [&str; 8] = ["ia", "os", "a", "im", "ara", "ek", "una", "or"];

/// Explora um chunk (worldgen determinístico). Com `reward`, bioma novo
/// paga bônus real e assentamento novo vira vizinho vivo (abre
/// comércio/tensão). Devolve true se era chunk novo.
fn discover(st: &mut Value, cx: i64, cy: i64, msgs: &mut Vec<String>, reward: bool) -> bool {
    let explored = geo_arr(st, "explored");
    if explored
        .iter()
        .any(|e| gf(e, "cx", 0.0) as i64 == cx && gf(e, "cy", 0.0) as i64 == cy)
    {
        return false;
    }
    let hash = gf(st, "seedHash", 0.0) as u32;
    let mut row = [0.0f64; worldgen::WORLDGEN_STRIDE];
    worldgen::generate_chunk(
        hash,
        cx,
        cy,
        worldgen::DEFAULT_MIN_SETTLEMENT_DIST,
        worldgen::DEFAULT_SETTLEMENT_CHANCE,
        &mut row,
    );
    let biome = row[worldgen::field::BIOME] as usize;
    let settlement = row[worldgen::field::SETTLEMENT_TYPE] as i32;
    let mut entry = obj(vec![
        ("cx", num(cx as f64)),
        ("cy", num(cy as f64)),
        ("biome", num(biome as f64)),
        ("river", Value::Bool(row[worldgen::field::RIVER] > 0.0)),
        ("settlement", num(settlement as f64)),
        ("pop", num(row[worldgen::field::POPULATION])),
        ("madeira", num(row[worldgen::field::MADEIRA])),
        ("pedra", num(row[worldgen::field::PEDRA])),
        ("minerio", num(row[worldgen::field::MINERIO])),
        ("comida", num(row[worldgen::field::COMIDA])),
    ]);
    let _ = &mut entry;
    let mut explored = explored;
    explored.push(entry);
    set_geo_arr(st, "explored", explored);
    add_stat(st, "discoveries", 1.0);

    // Bioma novo: bônus de estratégia/recurso, uma vez por bioma.
    let mut biomes = arr_of(st, "discoveredBiomes");
    let known = biomes.iter().any(|b| b.as_f64() == Some(biome as f64));
    if !known {
        biomes.push(num(biome as f64));
        set_arr(st, "discoveredBiomes", biomes);
        if reward {
            let (msg, deltas): (String, Vec<(&str, f64)>) = match biome {
                1 => ("Floresta nova: lenhadores acham madeira de lei (+60 madeira).".into(), vec![("madeira", 60.0)]),
                5 => ("Montanha nova: veios à mostra (+40 pedra, +25 ferro).".into(), vec![("pedra", 40.0), ("ferro", 25.0)]),
                0 => ("Planície fértil: sementes e caça (+40 sementes, +40 comida).".into(), vec![("sementes", 40.0), ("comida", 40.0)]),
                6 => ("Costa nova: pesca farta (+60 comida).".into(), vec![("comida", 60.0)]),
                3 => ("Deserto novo: salinas valem ouro (+50 ouro).".into(), vec![("ouro", 50.0)]),
                2 => ("Pântano novo: ervas medicinais (+30 comida, esperança).".into(), vec![("comida", 30.0)]),
                4 => ("Tundra nova: peles e madeira (+30 madeira, +25 ouro).".into(), vec![("madeira", 30.0), ("ouro", 25.0)]),
                _ => ("Mar aberto: peixes e rotas (+40 comida).".into(), vec![("comida", 40.0)]),
            };
            for (k, v) in deltas {
                add_res(st, k, v);
            }
            if biome == 2 {
                let h = gf(st, "hope", 50.0);
                sf(st, "hope", clamp(h + 3.0, 0.0, 100.0));
            }
            say(st, msgs, format!("Novo bioma — {}: {msg}", BIOME_NAMES[biome.min(7)]));
        }
    }

    // Assentamento novo vira vizinho (se ainda não há um na capital).
    if reward && settlement >= 0 && claim_owner(st, cx, cy).is_none() {
        let neighbors = arr_of(st, "neighbors");
        if !neighbors
            .iter()
            .any(|n| gf(n, "cx", 0.0) as i64 == cx && gf(n, "cy", 0.0) as i64 == cy)
        {
            let id = neighbors.iter().map(|n| gf(n, "id", 1.0) as u32).max().unwrap_or(1) + 1;
            let pick = |i: usize, table: &[&'static str]| -> &'static str { table[i % table.len()] };
            let name = format!(
                "{}{}{}",
                pick(row[worldgen::field::NAME_START] as usize, &NAME_A),
                pick(row[worldgen::field::NAME_MID] as usize, &NAME_B),
                pick(row[worldgen::field::NAME_END] as usize, &NAME_C)
            );
            let kind = match settlement {
                0 => "Reino de",
                1 => "Vila de",
                _ => "Acampamento de",
            };
            let Some((site_x, site_y, _)) = best_land_site(st, cx, cy) else { return true };
            let relation = (rng(st) * 70.0 - 25.0).round();
            let currency = 100 + id;
            push_arr(
                st,
                "neighbors",
                obj(vec![
                    ("id", num(id as f64)),
                    ("name", txt(&format!("{kind} {name}"))),
                    ("relation", num(relation)),
                    ("territory", num(1.0)),
                    ("cx", num(cx as f64)),
                    ("cy", num(cy as f64)),
                    ("x", num(site_x)), ("y", num(site_y)),
                    ("currency", num(currency as f64)),
                    ("currencyName", txt(&format!("moeda de {name}"))),
                    ("treasury", num(200.0 + row[worldgen::field::POPULATION] * 0.2)),
                    ("expansion", num(if settlement == 0 { 0.55 } else { 0.3 })),
                    ("tradeOpen", Value::Bool(relation > geo::TRADE_MIN_RELATION)),
                    ("pop", num(row[worldgen::field::POPULATION])),
                ]),
            );
            let mut currencies = geo_arr(st, "currencies");
            currencies.push(obj(vec![
                ("id", num(currency as f64)),
                ("name", txt(&format!("moeda de {name}"))),
                ("supply", num(1000.0)),
                ("backing", num(60.0 + rng(st) * 80.0)),
            ]));
            set_geo_arr(st, "currencies", currencies);
            let mut claims = geo_arr(st, "claims");
            claims.push(obj(vec![
                ("cx", num(cx as f64)),
                ("cy", num(cy as f64)),
                ("owner", num(id as f64)),
                ("day", num(gf(st, "totalDays", 0.0))),
                ("biome", num(biome as f64)),
            ]));
            set_geo_arr(st, "claims", claims);
            add_stat(st, "frontierDiscovery", 1.0);
            say(
                st,
                msgs,
                format!(
                    "Vizinho descoberto: {kind} {name} (relação {relation:.0}). Comércio e tensão agora são possíveis."
                ),
            );
        }
    }
    true
}

/// Reivindica chunk para o jogador (sem roubar de vizinho) e explora.
fn claim_player(st: &mut Value, cx: i64, cy: i64, msgs: &mut Vec<String>) -> bool {
    match claim_owner(st, cx, cy) {
        Some(owner) if owner != PLAYER_ID => {
            discover(st, cx, cy, msgs, true);
            return false;
        }
        Some(_) => {
            discover(st, cx, cy, msgs, true);
            return true;
        }
        None => {}
    }
    discover(st, cx, cy, msgs, true);
    // discover pode ter criado vizinho dono deste chunk.
    if claim_owner(st, cx, cy).is_some() {
        return claim_owner(st, cx, cy) == Some(PLAYER_ID);
    }
    let biome = geo_arr(st, "explored")
        .iter()
        .find(|e| gf(e, "cx", 0.0) as i64 == cx && gf(e, "cy", 0.0) as i64 == cy)
        .map(|e| gf(e, "biome", 0.0));
    let mut claims = geo_arr(st, "claims");
    let mut c = obj(vec![
        ("cx", num(cx as f64)),
        ("cy", num(cy as f64)),
        ("owner", num(PLAYER_ID as f64)),
        ("day", num(gf(st, "totalDays", 0.0))),
    ]);
    if let Some(b) = biome {
        sf(&mut c, "biome", b);
    }
    claims.push(c);
    set_geo_arr(st, "claims", claims);
    true
}

// ---------------------------------------------------------------- novo jogo

fn new_game(input: &Value) -> Value {
    let seed = gs(input, "seed", "").trim().to_string();
    let seed = if seed.is_empty() { "maloria".to_string() } else { seed };
    let kingdom = gs(input, "kingdom", "").trim().to_string();
    let kingdom = if kingdom.is_empty() { "Novo Reino".to_string() } else { kingdom };
    let king = gs(input, "king", "").trim().to_string();
    let king = if king.is_empty() { "Rei".to_string() } else { king };
    let seed_hash = worldgen::seed_hash_utf16(&seed.encode_utf16().collect::<Vec<_>>());

    let mut st = obj(vec![
        ("version", num(1.0)),
        ("seed", txt(&seed)),
        ("seedHash", num(seed_hash as f64)),
        ("kingdom", txt(&kingdom)),
        ("king", txt(&king)),
        ("year", num(1.0)),
        ("season", num(0.0)),
        ("day", num(1.0)),
        ("totalDays", num(0.0)),
        ("seasonDays", num(SEASON_DAYS as f64)),
        ("hour", num(DAY_START_HOUR)),
        ("dayPhase", num(DAY_START_HOUR / 24.0)),
        ("dayLengthSeconds", num(DAY_LENGTH_SECONDS)),
        ("era", num(0.0)),
        ("pop", num(26.0)),
        ("hope", num(58.0)),
        ("approval", num(55.0)),
        ("tax", num(1.0)),
        ("ration", num(1.0)),
        ("moedas", num(200.0)),
        ("economy", obj(vec![
            ("debt", num(0.0)), ("wageLevel", num(1.0)),
            ("austerity", num(0.0)), ("insolventDays", num(0.0)),
            ("restructuredDay", num(-999.0)),
        ])),
        ("rng", num((seed_hash ^ 0x9e37_79b9) as f64)),
        ("nextId", num(100.0)),
        (
            "resources",
            obj(vec![
                ("ouro", num(120.0)),
                ("comida", num(240.0)),
                ("madeira", num(180.0)),
                ("pedra", num(70.0)),
                ("ferro", num(12.0)),
                ("sementes", num(45.0)),
            ]),
        ),
        (
            "jobs",
            obj(vec![
                ("agricultores", num(6.0)),
                ("lenhadores", num(4.0)),
                ("mineiros", num(2.0)),
                ("construtores", num(3.0)),
                ("ferreiros", num(0.0)),
                ("escribas", num(0.0)),
                ("sacerdotes", num(0.0)),
                ("comerciantes", num(0.0)),
                ("vaqueiros", num(1.0)),
                ("pescadores", num(2.0)),
                ("professores", num(0.0)),
                ("soldados", num(0.0)),
            ]),
        ),
        ("fields", Value::Arr(vec![
            obj(vec![("id", num(1.0)), ("crop", txt("trigo")), ("x", num(-160.0)), ("y", num(120.0)), ("fw", num(160.0)), ("fh", num(80.0)), ("growth", num(0.25)), ("fertility", num(0.95))]),
            obj(vec![("id", num(2.0)), ("crop", txt("legumes")), ("x", num(160.0)), ("y", num(160.0)), ("fw", num(160.0)), ("fh", num(80.0)), ("growth", num(0.1)), ("fertility", num(0.92))]),
        ])),
        ("buildings", Value::Arr(vec![
            obj(vec![("id", num(3.0)), ("type", txt("casa")), ("x", num(-80.0)), ("y", num(-40.0)), ("progress", num(1.0)), ("level", num(1.0))]),
            obj(vec![("id", num(4.0)), ("type", txt("casa")), ("x", num(80.0)), ("y", num(-80.0)), ("progress", num(1.0)), ("level", num(1.0))]),
            obj(vec![("id", num(5.0)), ("type", txt("poco")), ("x", num(0.0)), ("y", num(40.0)), ("progress", num(1.0)), ("level", num(1.0))]),
        ])),
        ("roads", Value::Arr(vec![
            obj(vec![("x", num(0.0)), ("y", num(0.0))]),
            obj(vec![("x", num(0.0)), ("y", num(80.0))]),
            obj(vec![("x", num(0.0)), ("y", num(-80.0))]),
            obj(vec![("x", num(80.0)), ("y", num(0.0))]),
            obj(vec![("x", num(-80.0)), ("y", num(0.0))]),
        ])),
        ("fences", Value::Arr(vec![])),
        ("walls", Value::Arr(vec![])),
        (
            "herd",
            obj(vec![
                ("vacas", num(0.0)), ("ovelhas", num(0.0)), ("cabras", num(0.0)),
                ("porcos", num(0.0)), ("galinhas", num(0.0)), ("cavalos", num(0.0)),
                ("enclosed", Value::Bool(false)),
            ]),
        ),
        ("laws", Value::Arr(vec![])),
        ("techs", Value::Arr(vec![])),
        ("research", Value::Null),
        ("neighbors", Value::Arr(vec![])),
        ("discoveredBiomes", Value::Arr(vec![])),
        ("doneObjectives", Value::Arr(vec![])),
        ("pendingEvent", Value::Null),
        ("nextEventDay", num(16.0)),
        ("chronicle", Value::Arr(vec![txt(&format!("{king} fundou {kingdom}. A névoa guarda o resto do mundo."))])),
        (
            "people",
            obj(vec![
                ("families", num(7.0)), ("children", num(6.0)), ("elders", num(2.0)),
                ("hired", num(0.0)), ("autoAssign", Value::Bool(true)),
                ("births", num(0.0)), ("deaths", num(0.0)),
                ("scouts", num(1.0)), ("thievesCaught", num(0.0)), ("thievesEscaped", num(0.0)),
                ("soldiers", obj(vec![
                    ("recruta", num(0.0)), ("soldado", num(0.0)),
                    ("veterano", num(0.0)), ("capitao", num(0.0)),
                ])),
                ("cohorts", Value::Arr(vec![])),
            ]),
        ),
        (
            "stats",
            obj(vec![
                ("goodsSoldGold", num(0.0)), ("barsForged", num(0.0)),
                ("frontierDiscovery", num(0.0)), ("roadsBuilt", num(0.0)),
                ("buildingsBuilt", num(0.0)), ("harvests", num(0.0)),
                ("trades", num(0.0)), ("discoveries", num(0.0)),
                ("oreMined", num(0.0)), ("eventsResolved", num(0.0)),
            ]),
        ),
        (
            "weather",
            obj(vec![
                ("code", num(0.0)), ("label", txt("Sol")),
                ("dryDays", num(0.0)), ("frontEnd", num(4.0)),
            ]),
        ),
        (
            "river",
            obj(vec![
                ("level", num(1.0)), ("flow", num(1.0)),
                ("flood", Value::Bool(false)), ("label", txt("cheio")),
            ]),
        ),
        (
            "geo",
            obj(vec![
                ("claims", Value::Arr(vec![])),
                ("explored", Value::Arr(vec![])),
                ("daughterCities", Value::Arr(vec![])),
                ("borderPosts", Value::Arr(vec![])),
                ("tradeRoutes", Value::Arr(vec![])),
                ("currencies", Value::Arr(vec![obj(vec![
                    ("id", num(PLAYER_CURRENCY as f64)),
                    ("name", txt(&format!("moeda de {kingdom}"))),
                    ("supply", num(1000.0)),
                    ("backing", num(100.0)),
                ])])),
            ]),
        ),
        ("simLayers", obj(vec![("nearChunks", num(9.0)), ("farClaims", num(0.0)), ("lastFarTickDay", num(0.0))])),
        ("nextStep", Value::Null),
        ("seasonSummary", Value::Null),
        ("seasonStart", obj(vec![("pop",num(26.0)),("ouro",num(120.0)),("comida",num(240.0)),("madeira",num(180.0)),("pedra",num(70.0)),("ferro",num(12.0)),("buildings",num(3.0)),("harvests",num(0.0)),("trades",num(0.0))])),
    ]);

    // Território inicial 3x3 reivindicado, 5x5 explorado (sem bônus).
    let mut silent = Vec::new();
    for cy in -2..=2 {
        for cx in -2..=2 {
            discover(&mut st, cx, cy, &mut silent, false);
        }
    }
    let mut claims = Vec::new();
    for cy in -1..=1 {
        for cx in -1..=1 {
            let biome = geo_arr(&st, "explored")
                .iter()
                .find(|e| gf(e, "cx", 0.0) as i64 == cx && gf(e, "cy", 0.0) as i64 == cy)
                .map(|e| gf(e, "biome", 0.0))
                .unwrap_or(0.0);
            claims.push(obj(vec![
                ("cx", num(cx as f64)), ("cy", num(cy as f64)),
                ("owner", num(PLAYER_ID as f64)), ("day", num(0.0)),
                ("biome", num(biome)),
            ]));
        }
    }
    set_geo_arr(&mut st, "claims", claims);

    // Vizinhos vivos do catálogo, longe o bastante p/ a névoa importar.
    let spots: [(i64, i64); 5] = [(10, 2), (-9, 6), (4, -11), (-12, -8), (13, -5)];
    for (i, (preferred_cx, preferred_cy)) in spots.iter().enumerate() {
        // Fundação vizinha procura terra firme perto do ponto sorteado:
        // nunca capital/vila no oceano, rio ou montanha.
        let mut chosen = None;
        'search: for ring in 0..=14i64 {
            for dy in -ring..=ring { for dx in -ring..=ring {
                if dx.abs() != ring && dy.abs() != ring { continue; }
                let (cx, cy) = (preferred_cx + dx, preferred_cy + dy);
                if (cx as f64).hypot(cy as f64) < 7.0 { continue; }
                if let Some(site) = best_land_site(&st, cx, cy) {
                    if chunk_land_fraction(&st, cx, cy) >= 0.45 {
                        chosen = Some((cx, cy, site)); break 'search;
                    }
                }
            }}
        }
        let Some((cx, cy, (site_x, site_y, _score))) = chosen else { continue };
        let (cx, cy) = (&cx, &cy);
        let entry = catalog::NEIGHBORS[i % catalog::NEIGHBORS.len()];
        let id = (i + 2) as u32;
        let relation = (rng(&mut st) * 80.0 - 30.0).round();
        let treasury = 500.0 + rng(&mut st) * 900.0;
        let expansion = 0.35 + rng(&mut st) * 0.4;
        let pop = 600.0 + rng(&mut st) * 1800.0;
        push_arr(
            &mut st,
            "neighbors",
            obj(vec![
                ("id", num(id as f64)),
                ("name", txt(entry.name)),
                ("relation", num(relation)),
                ("territory", num(1.0)),
                ("cx", num(*cx as f64)),
                ("cy", num(*cy as f64)),
                ("x", num(site_x)), ("y", num(site_y)),
                ("currency", num((100 + id) as f64)),
                ("currencyName", txt(&format!("moeda de {}", entry.name))),
                ("treasury", num(treasury)),
                ("expansion", num(expansion)),
                ("tradeOpen", Value::Bool(relation > geo::TRADE_MIN_RELATION)),
                ("pop", num(pop)),
            ]),
        );
        let mut currencies = geo_arr(&st, "currencies");
        currencies.push(obj(vec![
            ("id", num((100 + id) as f64)),
            ("name", txt(&format!("moeda de {}", entry.name))),
            ("supply", num(2000.0)),
            ("backing", num(120.0 + rng(&mut st) * 160.0)),
        ]));
        set_geo_arr(&mut st, "currencies", currencies);
        let mut claims = geo_arr(&st, "claims");
        claims.push(obj(vec![
            ("cx", num(*cx as f64)), ("cy", num(*cy as f64)),
            ("owner", num(id as f64)), ("day", num(0.0)),
        ]));
        set_geo_arr(&mut st, "claims", claims);
    }
    // Vizinhos já têm algum território (expansão agregada inicial).
    let mut g = load_geo(&st);
    for id in 2..=6u32 {
        for _ in 0..4 {
            let mut r = || rng(&mut st);
            geo::expand_kingdom(&mut g, id, &mut r, 0);
        }
    }
    store_geo(&mut st, &g);
    update_layers(&mut st);
    update_next_step(&mut st);
    st
}

/// Garante chaves mínimas (estado parcial do integrador não quebra).
fn normalize(st: &mut Value) -> Result<(), String> {
    if !matches!(st, Value::Obj(_)) {
        return Err("Não consegui ler este reino.".into());
    }
    if st.num("version") != Some(1.0) {
        return Err("Este save é de uma versão antiga e não pode ser aberto.".into());
    }
    for (k, v) in [
        ("resources", obj(vec![])), ("jobs", obj(vec![])), ("geo", obj(vec![])),
        ("people", obj(vec![])), ("stats", obj(vec![])), ("herd", obj(vec![])),
    ] {
        if !matches!(st.get(k), Some(Value::Obj(_))) {
            st.set(k, v);
        }
    }
    for k in ["fields", "buildings", "roads", "fences", "walls", "laws", "techs", "neighbors", "chronicle"] {
        if !matches!(st.get(k), Some(Value::Arr(_))) {
            st.set(k, Value::Arr(vec![]));
        }
    }
    for j in JOB_IDS {
        if st.get("jobs").and_then(|m| m.num(j)).is_none() {
            sf(subm(st, "jobs"), j, 0.0);
        }
    }
    if st.num("hour").is_none() { sf(st, "hour", DAY_START_HOUR); }
    if st.num("dayLengthSeconds").is_none() {
        sf(st, "dayLengthSeconds", DAY_LENGTH_SECONDS);
    }
    ensure_economy(st);
    // Cercado é fato espacial, não flag salva: recalcula se o layout
    // mudou (save antigo com heurística errada é corrigido aqui).
    refresh_pen(st);
    Ok(())
}

// ------------------------------------- progressão / próximo passo (4)

fn progression_input(st: &Value) -> rules::ProgressionInput {
    let tier3 = ["escola", "templo", "biblioteca", "centro-treinamento"]
        .iter()
        .map(|t| count_buildings(st, t))
        .sum::<i64>();
    let tier4 = ["casa-moeda", "hospital", "biblioteca"]
        .iter()
        .map(|t| count_buildings(st, t))
        .sum::<i64>();
    rules::ProgressionInput {
        pop: gf(st, "pop", 0.0),
        houses: count_buildings(st, "casa") as f64,
        approval: gf(st, "approval", 50.0),
        barns: count_buildings(st, "celeiro") as f64,
        copper_coal: stat(st, "oreMined"),
        markets: count_buildings(st, "mercado") as f64,
        goods_sold_gold: stat(st, "goodsSoldGold"),
        tier3_buildings: tier3 as f64,
        bars_forged: stat(st, "barsForged"),
        tier4_buildings: tier4 as f64,
        research_prestige: arr_of(st, "techs").len() as f64,
        villages: geo_arr(st, "daughterCities").len() as f64,
        frontier_discovery: stat(st, "frontierDiscovery")
            + count_buildings(st, "posto-fronteira") as f64,
    }
}

const ERA_REQ_LABELS: [[&str; 5]; 5] = [
    ["População 45", "2 casas", "1 celeiro", "Aprovação 45%", "Minério coletado 4"],
    ["População 110", "5 casas", "1 mercado", "Aprovação 50%", "Vendas 150 ouro"],
    ["População 220", "9 casas", "Escola/templo/etc.", "Aprovação 55%", "6 barras forjadas"],
    ["População 340", "12 casas", "Casa da moeda/hospital", "Aprovação 56%", "2 pesquisas"],
    ["População 540", "18 casas", "2 cidades-filhas", "Aprovação 60%", "Descobrir fronteira"],
];

fn era_requirements(st: &Value) -> Vec<(String, i64, i64, bool)> {
    let era = gf(st, "era", 0.0) as i64;
    if era >= 5 {
        return Vec::new();
    }
    let reqs = rules::progression_requirements(era + 1, progression_input(st));
    reqs.iter()
        .enumerate()
        .map(|(i, (cur, target, done))| {
            (ERA_REQ_LABELS[era as usize][i].to_string(), *cur, *target, *done)
        })
        .collect()
}

/// Próximo passo sempre claro: escada de objetivos jogáveis; quando a
/// escada acaba, o primeiro requisito de era incompleto manda.
fn compute_next_step(st: &Value) -> Value {
    let step = |id: &str, title: String, hint: String, progress: f64, action: &str| {
        obj(vec![
            ("id", txt(id)),
            ("title", txt(&title)),
            ("hint", txt(&hint)),
            ("progress", num(clamp(progress, 0.0, 1.0))),
            ("action", txt(action)),
        ])
    };
    // Urgências que ensinam economia sem travar a escada inicial.
    let pop_now = gf(st, "pop", 0.0).max(1.0);
    let food_days = res(st, "comida") / (pop_now * rules::FOOD_PER_POP_DAY).max(0.1);
    if food_days < 6.0 && gf(st, "totalDays", 0.0) > 3.0 {
        return step("fome", "Comida acabando".into(),
            format!("Estoque p/ {food_days:.0} dias. Compre comida no mercado/vizinho (Mais → Economia) ou aperte a ração em Reino."),
            (food_days / 6.0).min(1.0), "economy");
    }
    if econ_f(st, "austerity", 0.0) > 0.5 {
        return step("divida", "Sair da austeridade".into(),
            format!("Dívida {:.0} acima do limite {:.0}: venda excedente, suba o imposto ou baixe salários e pague a dívida em Mais → Economia.", debt(st), credit_limit(st)),
            (credit_limit(st) / debt(st).max(1.0)).min(1.0), "economy");
    }
    let unfinished = arr_of(st, "buildings").iter().filter(|b| gf(b, "progress", 0.0) < 1.0).count();
    if unfinished > 0 && job(st, "construtores") < 1.0 {
        return step("obra-parada", "Obra parada: sem construtores".into(),
            "Reino → Moradores: mova alguém para construtor ou contrate — obra sem construtor não anda.".into(), 0.0, "kingdom");
    }
    let fields = arr_of(st, "fields").len() as f64;
    if fields < 2.0 {
        return step("campo", "Demarque campos".into(),
            "Construir → Campo: comida vem da terra. Tenha 2 campos.".into(), fields / 2.0, "build");
    }
    let houses = count_any_buildings(st, "casa") as f64;
    if houses < 3.0 {
        return step("casas", "Levante 3 casas".into(),
            "Famílias novas só ficam com teto. Construir → Casa.".into(), houses / 3.0, "build");
    }
    if gf(st, "pop", 0.0) < 34.0 && houses >= 3.0 {
        return step("contratar", "Contrate moradores".into(),
            "Reino → Moradores: pague ouro e comida, com casa livre, para a cidade crescer.".into(),
            gf(st, "pop", 0.0) / 34.0, "kingdom");
    }
    if count_any_buildings(st, "celeiro") < 1 {
        return step("celeiro", "Levante um celeiro".into(),
            "Sem celeiro a colheita apodrece e a era não avança.".into(), 0.0, "build");
    }
    let roads = arr_of(st, "roads").len() as f64;
    if roads < 9.0 {
        return step("estrada", "Abra uma estrada".into(),
            "A estrada amplia o território, recua a névoa e pode revelar novos lugares e vizinhos.".into(),
            roads / 9.0, "road");
    }
    if herd_total(st) < 1.0 {
        return step("cerca", "Cerque um pasto".into(),
            "Feche o perímetro da cerca (sem buraco): aldeões caçam e trazem animais para dentro.".into(),
            (pen_area(st) / rules::FENCE_MIN_AREA).min(0.9), "fence");
    }
    if gf(st, "era", 0.0) >= 1.0 && count_any_buildings(st, "mercado") < 1 {
        return step("mercado", "Abra o mercado".into(),
            "Mercado transforma excedente em ouro e destrava comércio.".into(), 0.0, "build");
    }
    if arr_of(st, "laws").is_empty() {
        return step("lei", "Assine a primeira lei".into(),
            "Reino → Leis: cada lei muda esperança/produção de verdade.".into(), 0.0, "kingdom");
    }
    if stat(st, "trades") < 1.0 && gf(st, "era", 0.0) >= 1.0 {
        return step("comercio", "Comercie com um vizinho".into(),
            "Mundo → vizinho → vender excedente. Relação e câmbio importam.".into(), 0.0, "world");
    }
    if count_buildings(st, "mercado") > 0 && stat(st, "marketTrades") < 1.0 {
        return step("mercado-interno", "Use o mercado interno".into(),
            "Mais → Economia: venda o que sobra (preço alto) e compre o que falta. Preço muda com estoque e estação.".into(), 0.0, "economy");
    }
    if res(st, "ouro") < 25.0 && treasury_value(st) > 40.0 {
        return step("trocar-moedas", "Tesouro parado em moedas".into(),
            format!("{:.0} moedas valem ~{:.0} ouro. Troque em Mais → Economia para pagar salários e obras.", gf(st, "moedas", 0.0), treasury_value(st)),
            0.5, "economy");
    }
    if gf(st, "season", 0.0) == 2.0 && food_days < 45.0 {
        return step("estoque-inverno", "Estoque para o inverno".into(),
            format!("Comida p/ {food_days:.0} dias e o inverno encarece tudo: colha, compre barato no outono e guarde no celeiro."),
            (food_days / 45.0).min(1.0), "economy");
    }
    // Requisito de era incompleto mais próximo de fechar.
    let reqs = era_requirements(st);
    if let Some((label, cur, target, _)) = reqs.iter().filter(|r| !r.3).max_by(|a, b| {
        let pa = if a.2 > 0 { a.1 as f64 / a.2 as f64 } else { 0.0 };
        let pb = if b.2 > 0 { b.1 as f64 / b.2 as f64 } else { 0.0 };
        pa.partial_cmp(&pb).unwrap_or(std::cmp::Ordering::Equal)
    }) {
        let era = gf(st, "era", 0.0) as usize;
        return step(
            "era",
            format!("Virar {}: {label}", ERA_NAMES[(era + 1).min(5)]),
            format!("{cur}/{target}. Névoa recua e prédios novos abrem na próxima era."),
            if *target > 0 { *cur as f64 / *target as f64 } else { 0.0 },
            "kingdom",
        );
    }
    if geo_arr(st, "daughterCities").is_empty() && gf(st, "era", 0.0) >= 3.0 {
        return step("filha", "Funde uma cidade-filha".into(),
            "Chunk reivindicado longe da capital vira cidade que paga imposto.".into(), 0.0, "world");
    }
    step("expandir", "Expanda o reino".into(),
        "Estradas, batedores e comércio: o mundo recompensa quem sai da névoa.".into(), 1.0, "world")
}

fn update_next_step(st: &mut Value) {
    let next = compute_next_step(st);
    st.set("nextStep", next);
}

// ------------------------------------------ simulação por camadas (2)

/// Perto (capital/estradas): detalhe. Longe: só contadores agregados.
/// NPCs viram coortes por função — nunca entidades no estado.
fn refresh_people_intelligence(st: &mut Value) {
    let pop = gf(st, "pop", 1.0).max(1.0);
    let food_days = res(st, "comida") / (pop * rules::FOOD_PER_POP_DAY).max(1.0);
    let food = clamp(food_days / 24.0 * 100.0, 0.0, 100.0);
    let home = clamp(housing_cap(st) / pop * 100.0, 0.0, 100.0);
    let wcode = st.get("weather").map(|w| gf(w,"code",0.0) as i32).unwrap_or(0);
    let weather_penalty = match wcode { 1 => 8.0, 2 => 12.0, 4|5 => 20.0, 6 => 10.0, 7 => 18.0, _ => 0.0 };
    let season_penalty = if gf(st,"season",0.0)==3.0 { 10.0 } else { 0.0 };
    let safety = clamp(48.0 + defense_score(st)*4.0 - weather_penalty*0.4, 0.0, 100.0);
    let rest = clamp(82.0 - weather_penalty*0.35 - if food<35.0 {18.0} else {0.0}, 0.0, 100.0);
    let family = clamp(45.0 + home*0.35 + gf(st,"hope",50.0)*0.2, 0.0, 100.0);
    let mood = clamp(food*0.28 + home*0.24 + rest*0.18 + safety*0.15 + family*0.15 - weather_penalty - season_penalty, 0.0, 100.0);
    let danger = weather_penalty >= 18.0 || food < 18.0;
    let routine = if danger { "abrigo" } else if food < 35.0 { "buscar comida" } else { "trabalho e família" };
    let people = subm(st, "people");
    people.set("needs", obj(vec![
        ("food", num(food)), ("rest", num(rest)), ("home", num(home)),
        ("safety", num(safety)), ("family", num(family)), ("mood", num(mood)),
    ]));
    ss(people, "routine", routine);
    people.set("danger", Value::Bool(danger));
    let hour = gf(st, "hour", DAY_START_HOUR).rem_euclid(24.0);
    sf(st, "hour", hour);
    sf(st, "dayPhase", hour / 24.0);
    sf(st, "dayLengthSeconds", DAY_LENGTH_SECONDS);
}

fn update_layers(st: &mut Value) {
    // Espaço/navegação: recalcula só se o layout mudou (assinatura).
    refresh_pen(st);
    refresh_people_intelligence(st);
    refresh_nav(st);
    let era = gf(st, "era", 0.0);
    let near_radius_chunks = 2.0 + era; // chunks ao redor da capital
    let claims = geo_arr(st, "claims");
    let road_chunks: Vec<(i64, i64)> = arr_of(st, "roads")
        .iter()
        .map(|r| chunk_of(gf(r, "x", 0.0), gf(r, "y", 0.0)))
        .collect();
    let mut near = 0.0;
    let mut far = 0.0;
    for c in &claims {
        let (cx, cy) = (gf(c, "cx", 0.0) as i64, gf(c, "cy", 0.0) as i64);
        let near_capital = (cx as f64).hypot(cy as f64) <= near_radius_chunks;
        let near_road = road_chunks
            .iter()
            .any(|(rx, ry)| (rx - cx).abs() <= 1 && (ry - cy).abs() <= 1);
        if gf(c, "owner", 0.0) as u32 == PLAYER_ID && (near_capital || near_road) {
            near += 1.0;
        } else {
            far += 1.0;
        }
    }
    // Coortes de NPCs: detalhe só perto; longe é número.
    let pop = gf(st, "pop", 0.0);
    let mut cohorts: Vec<Value> = Vec::new();
    let mut assigned = 0.0;
    for j in JOB_IDS {
        // Soldados vivem em people.soldiers (patentes); o job é o
        // espelho p/ salário — contar os dois duplicava a coorte.
        if j == "soldados" { continue; }
        let n = job(st, j);
        if n > 0.0 {
            assigned += n;
            cohorts.push(obj(vec![
                ("role", txt(j)), ("count", num(n)), ("detail", txt("near")),
            ]));
        }
    }
    let soldiers = st.get("people").and_then(|p| p.get("soldiers")).cloned().unwrap_or(Value::Null);
    let soldier_total: f64 = ["recruta", "soldado", "veterano", "capitao"]
        .iter()
        .map(|k| gf(&soldiers, k, 0.0))
        .sum();
    if soldier_total > 0.0 {
        assigned += soldier_total;
        cohorts.push(obj(vec![
            ("role", txt("soldados")), ("count", num(soldier_total)), ("detail", txt("near")),
        ]));
    }
    let rest = (pop - assigned).max(0.0);
    if rest > 0.0 {
        cohorts.push(obj(vec![
            ("role", txt("famílias")), ("count", num(rest)), ("detail", txt("near")),
        ]));
    }
    let neighbor_pop: f64 = arr_of(st, "neighbors").iter().map(|n| gf(n, "pop", 0.0)).sum();
    let daughter_pop: f64 = geo_arr(st, "daughterCities")
        .iter()
        .map(|d| gf(d, "population", 0.0))
        .sum();
    if neighbor_pop + daughter_pop > 0.0 {
        cohorts.push(obj(vec![
            ("role", txt("mundo distante")),
            ("count", num(neighbor_pop + daughter_pop)),
            ("detail", txt("far")),
        ]));
    }
    // Rotina/needs por coorte: casa -> trabalho -> almoço -> casa.
    let needs = st.get("people").and_then(|p|p.get("needs")).cloned().unwrap_or(Value::Null);
    let homes: Vec<(f64,f64)> = arr_of(st,"buildings").iter().filter(|b|gs(b,"type","")=="casa").map(|b|(gf(b,"x",0.0),gf(b,"y",0.0)+38.0)).collect();
    for (idx,c) in cohorts.iter_mut().enumerate() {
        let role = gs(c,"role","").to_string();
        let (hx,hy) = if homes.is_empty() {(0.0,78.0)} else {homes[idx % homes.len()]};
        c.set("home", Value::Arr(vec![num(hx),num(hy)]));
        c.set("needs", needs.clone());
        sf(c,"mood",gf(&needs,"mood",50.0));
        let (wake,work,lunch,end,sleep) = match role.as_str() {
            "pescadores" => (5.0,6.0,11.0,15.0,21.0),
            "soldados" => (6.0,7.0,12.0,19.0,22.0),
            "famílias" => (7.0,9.0,12.0,17.0,21.0),
            "sacerdotes"|"escribas"|"professores" => (6.0,8.0,12.0,17.0,22.0),
            _ => (6.0,7.0,12.0,18.0,22.0),
        };
        c.set("schedule", obj(vec![("wake",num(wake)),("work",num(work)),("lunch",num(lunch)),("end",num(end)),("sleep",num(sleep))]));
        ss(c,"activity", if st.get("people").and_then(|p|p.boolean("danger")).unwrap_or(false) {"abrigo"} else {"rotina"});
    }
    // Liga coorte <-> rota perto (índice em nav.routes, -1 = sem rota)
    // e atualiza o count de cada rota sem recalcular caminho.
    let mut routes = st.get("nav").map(|n| arr_of(n, "routes")).unwrap_or_default();
    for r in routes.iter_mut() {
        sf(r, "count", 0.0);
    }
    for c in cohorts.iter_mut() {
        let role = gs(c, "role", "").to_string();
        let count = gf(c, "count", 0.0);
        let mut first = -1.0;
        let mut matching = 0.0;
        for (i, r) in routes.iter_mut().enumerate() {
            if gs(r, "role", "") == role {
                if first < 0.0 {
                    first = i as f64;
                }
                matching += 1.0;
            }
        }
        if matching > 0.0 {
            for r in routes.iter_mut() {
                if gs(r, "role", "") == role {
                    sf(r, "count", count / matching);
                }
            }
        }
        sf(c, "route", first);
    }
    if let Some(nav) = st.get_mut("nav") {
        set_arr(nav, "routes", routes);
    }
    let people = subm(st, "people");
    set_arr(people, "cohorts", cohorts);
    let last_far = st.get("simLayers").map(|s| gf(s, "lastFarTickDay", 0.0)).unwrap_or(0.0);
    st.set(
        "simLayers",
        obj(vec![
            ("nearChunks", num(near)),
            ("farClaims", num(far)),
            ("nearRadiusChunks", num(near_radius_chunks)),
            ("farPopulation", num(neighbor_pop + daughter_pop)),
            ("lastFarTickDay", num(last_far)),
            ("fogRadius", num(fog_radius(st))),
        ]),
    );
}

// ---------------------------------------------------------------- objetivos

fn check_objectives(st: &mut Value, msgs: &mut Vec<String>) {
    let done = arr_of(st, "doneObjectives");
    let is_done = |id: &str| done.iter().any(|v| v.as_str() == Some(id));
    let checks: Vec<(&str, &str, bool, f64)> = vec![
        ("demarcar", "Demarcar o primeiro campo", !arr_of(st, "fields").is_empty(), 10.0),
        ("casa", "Construir as primeiras casas", count_buildings(st, "casa") >= 2, 15.0),
        ("tres-casas", "Um bairro de 3 casas", count_buildings(st, "casa") >= 3, 25.0),
        ("celeiro", "Levantar um celeiro", count_buildings(st, "celeiro") >= 1, 25.0),
        ("estrada", "Abrir a primeira estrada", stat(st, "roadsBuilt") >= 1.0, 20.0),
        ("cerca", "Cercar o rebanho", herd_total(st) >= 1.0, 25.0),
        ("colher", "Primeira colheita", stat(st, "harvests") >= 1.0, 20.0),
        ("aldeia-etapa", "Virar Aldeia", gf(st, "era", 0.0) >= 1.0, 50.0),
        ("mercado", "Abrir o mercado", count_buildings(st, "mercado") >= 1, 40.0),
        ("lei", "Assinar a primeira lei", !arr_of(st, "laws").is_empty(), 20.0),
        ("vila", "Virar Vila", gf(st, "era", 0.0) >= 2.0, 80.0),
        ("pesquisa", "Começar uma pesquisa", !arr_of(st, "techs").is_empty(), 40.0),
        ("fronteira", "Marcar a fronteira", count_buildings(st, "posto-fronteira") >= 1, 60.0),
        ("aldeia", "Fundar uma cidade-filha", !geo_arr(st, "daughterCities").is_empty(), 80.0),
        ("cidade", "Virar Cidade", gf(st, "era", 0.0) >= 3.0, 120.0),
        ("capital", "Virar Capital", gf(st, "era", 0.0) >= 4.0, 180.0),
        ("reino", "Virar Reino", gf(st, "era", 0.0) >= 5.0, 300.0),
    ];
    for (id, title, ok, reward) in checks {
        if ok && !is_done(id) {
            push_arr(st, "doneObjectives", txt(id));
            add_res(st, "ouro", reward);
            say(st, msgs, format!("Objetivo cumprido: {title} (+{reward:.0} ouro)."));
        }
    }
}

// ------------------------------------------------------------------- eventos

struct EventDef {
    id: &'static str,
    text: &'static str,
    a: &'static str,
    b: &'static str,
}
const EVENTS: &[EventDef] = &[
    EventDef { id: "refugiados", text: "Famílias fogem da névoa e pedem abrigo.", a: "Acolher (+pop, -comida)", b: "Recusar (-esperança)" },
    EventDef { id: "mercador", text: "Um mercador duvidoso oferece sementes baratas.", a: "Comprar (-ouro, +sementes)", b: "Mandar embora" },
    EventDef { id: "colheita-boa", text: "Sinais de colheita farta nos campos.", a: "Festa na praça (+esperança)", b: "Guardar tudo (+comida)" },
    EventDef { id: "lobo", text: "Lobos rondam a pastagem.", a: "Mandar soldados", b: "Reforçar cercas (-madeira)" },
    EventDef { id: "tesouro", text: "Tesouro achado numa fundação antiga.", a: "Para o tesouro (+ouro)", b: "Repartir (+esperança)" },
    EventDef { id: "chuva", text: "Chuva fora de época enche os barris.", a: "Irrigar (+campos)", b: "Guardar água (+esperança)" },
    EventDef { id: "credores", text: "Credores batem à porta do castelo.", a: "Pagar (-ouro)", b: "Enrolar (-esperança)" },
    EventDef { id: "caravana", text: "Uma caravana perdida pede escolta.", a: "Escoltar (+ouro, +relação)", b: "Ignorar" },
    EventDef { id: "poeta", text: "Um poeta quer cantar o reino.", a: "Patrocinar (-ouro, +esperança)", b: "Sem poesia hoje" },
    EventDef { id: "ruina", text: "Ruínas antigas foram avistadas além da névoa.", a: "Explorar (+ouro/pedra)", b: "Deixar quieto" },
    EventDef { id: "gafanhotos", text: "Nuvem de gafanhotos no horizonte.", a: "Colher cedo (+comida)", b: "Esperar e torcer" },
    EventDef { id: "aldeia-pede", text: "Uma aldeia pede proteção da coroa.", a: "Proteger (+pop, -ouro)", b: "Recusar" },
];

fn maybe_event(st: &mut Value, msgs: &mut Vec<String>) {
    if !matches!(st.get("pendingEvent"), None | Some(Value::Null)) {
        return;
    }
    if gf(st, "totalDays", 0.0) < gf(st, "nextEventDay", 16.0) {
        return;
    }
    let idx = (rng(st) * EVENTS.len() as f64).floor() as usize % EVENTS.len();
    let ev = &EVENTS[idx];
    let title = catalog::EVENTS
        .iter()
        .find(|e| e.id == ev.id)
        .map(|e| e.name)
        .unwrap_or(ev.id);
    st.set(
        "pendingEvent",
        obj(vec![
            ("id", txt(ev.id)),
            ("title", txt(title)),
            ("text", txt(ev.text)),
            ("choices", Value::Arr(vec![txt(ev.a), txt(ev.b)])),
        ]),
    );
    say(st, msgs, format!("Carta: {title} — decida em Cartas."));
}

fn apply_event_choice(st: &mut Value, choice: i64) -> Result<String, String> {
    let pending = st.get("pendingEvent").cloned().unwrap_or(Value::Null);
    let id = gs(&pending, "id", "").to_string();
    if id.is_empty() {
        return Err("Nenhuma carta aguarda decisão.".into());
    }
    let a = choice == 0;
    let msg = match (id.as_str(), a) {
        ("refugiados", true) => { sf(st, "pop", gf(st, "pop", 0.0) + 6.0); add_res(st, "comida", -30.0); "Refugiados acolhidos: +6 moradores." }
        ("refugiados", false) => { sf(st, "hope", clamp(gf(st, "hope", 50.0) - 6.0, 0.0, 100.0)); "Portões fechados. O povo murmura." }
        ("mercador", true) => { let cost = (35.0 * buy_price(st, "sementes") * 0.8).ceil(); add_res(st, "ouro", -cost); add_res(st, "sementes", 35.0); econ_cat(st, "mercado", -cost); "Sementes compradas abaixo do preço do dia." }
        ("mercador", false) => "Mercador mandado embora.",
        ("colheita-boa", true) => { sf(st, "hope", clamp(gf(st, "hope", 50.0) + 7.0, 0.0, 100.0)); "Festa na praça!" }
        ("colheita-boa", false) => { add_res(st, "comida", 60.0); "Celeiros cheios." }
        ("lobo", true) => {
            let soldiers = st.get("people").and_then(|p| p.get("soldiers")).cloned().unwrap_or(Value::Null);
            let total: f64 = ["recruta", "soldado", "veterano", "capitao"].iter().map(|k| gf(&soldiers, k, 0.0)).sum();
            if total >= 3.0 || defense_score(st) >= 5.0 { "Soldados e defesas espantaram os lobos." } else { add_res(st, "comida", -25.0); "Sem defesa, os lobos levaram comida." }
        }
        ("lobo", false) => { add_res(st, "madeira", -20.0); "Cercas reforçadas." }
        ("tesouro", true) => { add_res(st, "ouro", 90.0); "Tesouro para a coroa." }
        ("tesouro", false) => { sf(st, "hope", clamp(gf(st, "hope", 50.0) + 8.0, 0.0, 100.0)); "O povo celebra a generosidade." }
        ("chuva", true) => {
            let mut fields = arr_of(st, "fields");
            for f in fields.iter_mut() { sf(f, "growth", clamp(gf(f, "growth", 0.0) + 0.2, 0.0, 1.2)); }
            set_arr(st, "fields", fields);
            "Campos irrigados."
        }
        ("chuva", false) => { sf(st, "hope", clamp(gf(st, "hope", 50.0) + 3.0, 0.0, 100.0)); "Água guardada." }
        ("credores", true) => {
            let due = debt(st).min(60.0);
            if due > 0.0 {
                let paid = res(st, "ouro").min(due);
                add_res(st, "ouro", -paid);
                econ_set(st, "debt", debt(st) - paid);
                econ_cat(st, "divida", -paid);
                "Parte da dívida foi paga aos credores."
            } else {
                add_res(st, "ouro", -60.0);
                "Credores pagos (não havia dívida registrada)."
            }
        }
        ("credores", false) => { econ_set(st, "debt", debt(st) + 40.0); sf(st, "hope", clamp(gf(st, "hope", 50.0) - 5.0, 0.0, 100.0)); "Enrolou: +40 de dívida e credores furiosos." }
        ("caravana", true) => {
            add_res(st, "ouro", 55.0);
            let mut nbs = arr_of(st, "neighbors");
            if let Some(n) = nbs.first_mut() { sf(n, "relation", clamp(gf(n, "relation", 0.0) + 5.0, -100.0, 100.0)); }
            set_arr(st, "neighbors", nbs);
            "Caravana escoltada e grata."
        }
        ("caravana", false) => "A caravana seguiu sozinha.",
        ("poeta", true) => { add_res(st, "ouro", -20.0); sf(st, "hope", clamp(gf(st, "hope", 50.0) + 6.0, 0.0, 100.0)); "A canção do reino se espalha." }
        ("poeta", false) => "Silêncio na corte.",
        ("ruina", true) => { add_res(st, "ouro", 40.0); add_res(st, "pedra", 40.0); "Relíquias e pedra boa das ruínas." }
        ("ruina", false) => "As ruínas dormem.",
        ("gafanhotos", true) => { add_res(st, "comida", 35.0); "Colheita adiantada salvou parte." }
        ("gafanhotos", false) => { add_res(st, "comida", -45.0); "Os gafanhotos comeram bem." }
        ("aldeia-pede", true) => { sf(st, "pop", gf(st, "pop", 0.0) + 10.0); add_res(st, "ouro", -40.0); "Aldeia sob proteção da coroa." }
        ("aldeia-pede", false) => "A aldeia se vira sozinha.",
        _ => "Decisão registrada.",
    };
    st.set("pendingEvent", Value::Null);
    let next = gf(st, "totalDays", 0.0) + 14.0 + rng(st) * 16.0;
    sf(st, "nextEventDay", next);
    add_stat(st, "eventsResolved", 1.0);
    Ok(msg.to_string())
}

// --------------------------------------------------------------------- tick

fn housing_cap(st: &Value) -> f64 {
    let levels: Vec<i64> = arr_of(st, "buildings")
        .iter()
        .filter(|b| gs(b, "type", "") == "casa" && gf(b, "progress", 0.0) >= 1.0)
        .map(|b| gf(b, "level", 1.0) as i64)
        .collect();
    rules::housing_cap(gf(st, "era", 0.0) as i64, &levels, geo_arr(st, "daughterCities").len()) as f64
}

fn compute_approval(st: &Value) -> f64 {
    let houses = count_buildings(st, "casa");
    let share = |n: i64| clamp(n as f64 * 4.0 / houses.max(1) as f64, 0.0, 1.0);
    let friendship = {
        let nbs = arr_of(st, "neighbors");
        if nbs.is_empty() { 20.0 } else {
            nbs.iter().map(|n| gf(n, "relation", 0.0)).sum::<f64>() / nbs.len() as f64
        }
    };
    rules::approval_total(rules::ApprovalInput {
        food: res(st, "comida"),
        pop: gf(st, "pop", 1.0).max(1.0),
        variety_goods: (count_buildings(st, "mercado") * 2).min(6),
        bakeries: 0,
        taverns: count_buildings(st, "taverna"),
        fountains: count_buildings(st, "praca-fonte"),
        schools: count_buildings(st, "escola"),
        training_centers: count_buildings(st, "centro-treinamento"),
        jewelers: 0,
        has_gem: false,
        water: 55.0 + count_buildings(st, "poco") as f64 * 15.0,
        water_cap: 100.0,
        housing_cap: housing_cap(st),
        homes: houses,
        well_share: share(count_buildings(st, "poco")),
        market_share: share(count_buildings(st, "mercado")),
        temple_share: share(count_buildings(st, "templo")),
        road_share: clamp(arr_of(st, "roads").len() as f64 / 30.0, 0.0, 1.0),
        markets: count_buildings(st, "mercado"),
        temples: count_buildings(st, "templo"),
        tier: gf(st, "era", 0.0) as i64,
        tax: gf(st, "tax", 1.0) as i64,
        ration: gf(st, "ration", 1.0) as i64,
        hope: gf(st, "hope", 50.0),
        discontent: clamp(60.0 - gf(st, "hope", 50.0), 0.0, 80.0),
        festival_days: 0,
        threat: false,
        friendship,
    }) as f64
}

/// Camada distante (2): 1x por semana, tudo agregado — vizinhos
/// expandem, comércio/pedágio, imposto de cidade-filha, tensão de
/// fronteira e rendimento dos claims longe. Nada aqui é por NPC.
fn far_tick(st: &mut Value, msgs: &mut Vec<String>) {
    let day = gf(st, "totalDays", 0.0) as i64;
    let mut g = load_geo(st);
    // Expansão dos vizinhos (probabilidade = expansion, semanal).
    let neighbor_ids: Vec<u32> = g.kingdoms.iter().map(|k| k.id).filter(|id| *id != PLAYER_ID).collect();
    for id in neighbor_ids {
        let expansion = g.kingdoms.iter().find(|k| k.id == id).map(|k| k.expansion).unwrap_or(0.0);
        if rng(st) < expansion {
            let mut r = || rng(st);
            if let Some((cx, cy)) = geo::expand_kingdom(&mut g, id, &mut r, day) {
                // Encostou no jogador? Tensão vira notícia.
                let touches = geo::chunk_neighbors(cx, cy)
                    .iter()
                    .any(|(nx, ny)| g.claims.iter().any(|c| c.cx == *nx && c.cy == *ny && c.owner == PLAYER_ID));
                if touches {
                    if let Some(k) = g.kingdoms.iter_mut().find(|k| k.id == id) {
                        k.relation = clamp(k.relation - 3.0, -100.0, 100.0);
                    }
                    let name = arr_of(st, "neighbors")
                        .iter()
                        .find(|n| gf(n, "id", 0.0) as u32 == id)
                        .map(|n| gs(n, "name", "Vizinho").to_string())
                        .unwrap_or_else(|| "Vizinho".into());
                    say(st, msgs, format!("{name} expandiu até sua fronteira. Tensão sobe."));
                }
            }
        }
    }
    // Comércio agregado das rotas + pedágio dos postos.
    let mut r = || rng(st);
    let trade = geo::trade_tick(&mut g, &mut r);
    if trade.routes_traded > 0 {
        add_stat(st, "trades", trade.routes_traded as f64);
    }
    // Lucro/pedágio das rotas caem no tesouro em moedas (categorizado;
    // troque por ouro em Mais -> Economia quando precisar de caixa).
    for (id, amount) in &trade.profit_by_kingdom {
        if *id == PLAYER_ID {
            econ_cat(st, "rotas-moedas", *amount);
        }
    }
    for (id, amount) in &trade.toll_by_kingdom {
        if *id == PLAYER_ID {
            econ_cat(st, "pedagio-moedas", *amount);
        }
    }
    // Imposto das cidades-filhas.
    let mut r2 = || rng(st);
    let tax = geo::daughter_tax_tick(&mut g, Some(&mut r2));
    // Imposto alto demais trava o crescimento da cidade-filha.
    for city in g.daughter_cities.iter_mut() {
        if city.parent_id == PLAYER_ID && city.tax_rate >= 0.2 && city.population > 20 {
            city.population -= 1;
        }
    }
    store_geo(st, &g);
    if tax.total_tax > 0.5 {
        econ_cat(st, "cidades-filhas-moedas", tax.total_tax);
        say(st, msgs, format!("Cidades-filhas pagaram {:.0} moedas de imposto.", tax.total_tax));
    }
    // Rendimento agregado dos claims longe da capital (por bioma).
    let near_radius = 2.0 + gf(st, "era", 0.0);
    let (mut madeira, mut pedra, mut ferro, mut comida) = (0.0, 0.0, 0.0, 0.0);
    for c in geo_arr(st, "claims") {
        if gf(&c, "owner", 0.0) as u32 != PLAYER_ID {
            continue;
        }
        let (cx, cy) = (gf(&c, "cx", 0.0), gf(&c, "cy", 0.0));
        if cx.hypot(cy) <= near_radius {
            continue; // perto já produz via empregos/campos
        }
        match gf(&c, "biome", 0.0) as i64 {
            1 => madeira += 2.0,
            5 => { pedra += 2.0; ferro += 1.0; }
            0 | 6 => comida += 2.0,
            3 => add_res(st, "ouro", 1.0),
            _ => comida += 0.5,
        }
    }
    add_res(st, "madeira", madeira);
    add_res(st, "pedra", pedra);
    add_res(st, "ferro", ferro);
    add_res(st, "comida", comida);
    if ferro > 0.0 {
        add_stat(st, "oreMined", ferro);
    }
    // Relação deriva com tensão de fronteira.
    let g2 = load_geo(st);
    let mut nbs = arr_of(st, "neighbors");
    for nb in nbs.iter_mut() {
        let id = gf(nb, "id", 0.0) as u32;
        // Saciedade comercial esfria: demanda do vizinho volta.
        let satiety = gf(nb, "tradeSatiety", 0.0);
        sf(nb, "tradeSatiety", (satiety * 0.6).max(0.0));
        let pact = nb.boolean("pact").unwrap_or(false);
        let alliance = nb.boolean("alliance").unwrap_or(false);
        let tension = geo::frontier_tension(&g2.claims, PLAYER_ID, id);
        if tension > 0 && !pact && !alliance {
            let rel = gf(nb, "relation", 0.0);
            sf(nb, "relation", clamp(rel - tension as f64 * 0.5, -100.0, 100.0));
        }
        // Aliança/pacto e corpo diplomático aquecem a relação.
        let drift = if alliance { 1.5 } else if pact { 0.8 } else { 0.0 }
            + if has_tech(st, "diplomacia") { 0.5 } else { 0.0 };
        if drift > 0.0 {
            let rel = gf(nb, "relation", 0.0);
            sf(nb, "relation", clamp(rel + drift, -100.0, 100.0));
        }
        nb.set("tradeOpen", Value::Bool(gf(nb, "relation", 0.0) > geo::TRADE_MIN_RELATION));
        sf(nb, "territory", geo::territory_of(&g2.claims, id).len() as f64);
    }
    set_arr(st, "neighbors", nbs);
    let layers = subm(st, "simLayers");
    sf(layers, "lastFarTickDay", day as f64);
}

fn tick_day(st: &mut Value, msgs: &mut Vec<String>) {
    // Calendário/estações.
    let total = gf(st, "totalDays", 0.0) + 1.0;
    sf(st, "totalDays", total);
    let mut day = gf(st, "day", 1.0) as i64 + 1;
    let mut season = gf(st, "season", 0.0) as i64;
    let mut year = gf(st, "year", 1.0) as i64;
    if day > SEASON_DAYS {
        // Resumo da estação que terminou (antes de virar o calendário).
        let start = st.get("seasonStart").cloned().unwrap_or(Value::Null);
        let summary = obj(vec![
            ("season", num(season as f64)), ("year", num(year as f64)),
            ("pop", num(gf(st,"pop",0.0))), ("popDelta", num(gf(st,"pop",0.0)-gf(&start,"pop",gf(st,"pop",0.0)))),
            ("ouro", num(res(st,"ouro"))), ("ouroDelta", num(res(st,"ouro")-gf(&start,"ouro",res(st,"ouro")))),
            ("comida", num(res(st,"comida"))), ("comidaDelta", num(res(st,"comida")-gf(&start,"comida",res(st,"comida")))),
            ("madeiraDelta", num(res(st,"madeira")-gf(&start,"madeira",res(st,"madeira")))),
            ("pedraDelta", num(res(st,"pedra")-gf(&start,"pedra",res(st,"pedra")))),
            ("ferroDelta", num(res(st,"ferro")-gf(&start,"ferro",res(st,"ferro")))),
            ("buildings", num(arr_of(st,"buildings").len() as f64)),
            ("harvests", num(stat(st,"harvests")-gf(&start,"harvests",stat(st,"harvests")))),
            ("trades", num(stat(st,"trades")-gf(&start,"trades",stat(st,"trades")))),
            ("hope", num(gf(st,"hope",0.0))), ("approval", num(gf(st,"approval",0.0))),
            ("debt", num(debt(st))), ("moedas", num(gf(st,"moedas",0.0))),
            ("netWorth", num(net_worth(st))),
            ("seasonCategories", st.get("economy").and_then(|e| e.get("seasonCategories")).cloned().unwrap_or_else(|| obj(vec![]))),
            ("seasonIn", st.get("economy").and_then(|e| e.get("seasonIn")).cloned().unwrap_or_else(|| obj(vec![]))),
            ("seasonOut", st.get("economy").and_then(|e| e.get("seasonOut")).cloned().unwrap_or_else(|| obj(vec![]))),
        ]);
        {
            let e = subm(st, "economy");
            e.set("seasonIn", obj(vec![]));
            e.set("seasonOut", obj(vec![]));
            e.set("seasonCategories", obj(vec![]));
        }
        st.set("seasonSummary", summary);
        st.set("seasonStart", obj(vec![("pop",num(gf(st,"pop",0.0))),("ouro",num(res(st,"ouro"))),("comida",num(res(st,"comida"))),("madeira",num(res(st,"madeira"))),("pedra",num(res(st,"pedra"))),("ferro",num(res(st,"ferro"))),("buildings",num(arr_of(st,"buildings").len() as f64)),("harvests",num(stat(st,"harvests"))),("trades",num(stat(st,"trades")))]));
        say(st, msgs, format!("Resumo de {} pronto em Mais → Resumo da estação.", SEASON_NAMES[season as usize]));
        day = 1;
        season += 1;
        if season > 3 {
            season = 0;
            year += 1;
            say(st, msgs, format!("Ano {year} de {} começou.", gs(st, "kingdom", "reino")));
        } else {
            say(st, msgs, format!("Chegou o {}.", SEASON_NAMES[season as usize]));
        }
    }
    sf(st, "day", day as f64);
    sf(st, "season", season as f64);
    sf(st, "year", year as f64);
    sf(st, "hour", DAY_START_HOUR);
    sf(st, "dayPhase", DAY_START_HOUR / 24.0);
    sf(st, "dayLengthSeconds", DAY_LENGTH_SECONDS);

    // Clima/rio (rules.rs, determinístico por seed).
    let seed = seed_utf16(st);
    let weather = st.get("weather").cloned().unwrap_or(Value::Null);
    if total >= gf(&weather, "frontEnd", 0.0) {
        let code = rules::weather_for_front(&seed, total as i64, season, 0.0);
        let len = rules::weather_front_length(&seed, total as i64);
        let w = subm(st, "weather");
        sf(w, "code", code as f64);
        ss(w, "label", WEATHER_NAMES[(code as usize).min(7)]);
        sf(w, "frontEnd", total + len as f64);
    }
    let wcode = st.get("weather").map(|w| gf(w, "code", 0.0) as i32).unwrap_or(0);
    let dry = if wcode == 1 {
        0.0
    } else {
        st.get("weather").map(|w| gf(w, "dryDays", 0.0)).unwrap_or(0.0) + 1.0
    };
    sf(subm(st, "weather"), "dryDays", dry);
    let river = rules::river_state(&seed, season, day as f64, SEASON_DAYS as f64, wcode, dry, total as i64);
    let r = subm(st, "river");
    sf(r, "level", river.level);
    sf(r, "flow", river.flow);
    r.set("flood", Value::Bool(river.flood));
    ss(r, "label", ["cheia", "cheio", "normal", "baixo", "quase seco"][(river.label_code as usize).min(4)]);
    if river.flood && rng(st) < 0.2 {
        add_res(st, "comida", -15.0);
        say(st, msgs, "O rio transbordou e levou parte do estoque.".to_string());
    }

    // Construção (construtores dividem o esforço).
    let builders = job(st, "construtores").max(0.0);
    let mut buildings = arr_of(st, "buildings");
    let unfinished = buildings.iter().filter(|b| gf(b, "progress", 0.0) < 1.0).count().max(1) as f64;
    let mut finished: Vec<String> = Vec::new();
    for b in buildings.iter_mut() {
        let progress = gf(b, "progress", 0.0);
        if progress < 1.0 && builders > 0.0 {
            let days = building_def(gs(b, "type", "")).map(|d| d.days).unwrap_or(6.0);
            let next = (progress + builders / unfinished / days).min(1.0);
            sf(b, "progress", next);
            if next >= 1.0 {
                finished.push(building_name(gs(b, "type", "")));
            }
        }
    }
    set_arr(st, "buildings", buildings);
    for name in finished {
        add_stat(st, "buildingsBuilt", 1.0);
        say(st, msgs, format!("Obra pronta: {name}."));
    }

    // Campos: crescimento por estação/clima/agricultores, colheita.
    let season_factor = [1.15, 1.0, 0.85, 0.35][season as usize];
    let weather_factor = match wcode {
        1 => 1.25,
        2 => 0.7,
        4 | 5 => 0.4,
        _ => 1.0,
    };
    let farmers = job(st, "agricultores");
    let mut fields = arr_of(st, "fields");
    let field_count = fields.len().max(1) as f64;
    let mut harvest_food = 0.0;
    let mut harvest_seeds = 0.0;
    let drought = if dry > 10.0 && !has_tech(st, "cisterna2") { 0.75 } else { 1.0 };
    for f in fields.iter_mut() {
        if has_tech(st, "rodizio") {
            let fert = gf(f, "fertility", 0.85);
            sf(f, "fertility", clamp(fert + 0.002, 0.3, 1.0));
        }
        let growth = gf(f, "growth", 0.0)
            + 0.055 * season_factor * weather_factor * gf(f, "fertility", 0.85)
                * (0.55 + farmers / field_count * 0.45)
                * if has_tech(st, "sementes") { 1.2 } else { 1.0 }
                * if has_tech(st, "arados") { 1.15 } else { 1.0 }
                * if has_tech(st, "canais2") && wcode == 1 { 1.15 } else { 1.0 }
                * drought * productivity_factor(st);
        if growth >= 1.0 {
            harvest_food += 95.0 * gf(f, "fertility", 0.85)
                * clamp(gf(f, "fw", 128.0) * gf(f, "fh", 88.0) / (128.0 * 88.0), 0.6, 1.6);
            harvest_seeds += 8.0;
            sf(f, "growth", 0.0);
            // Replantio consome sementes; sem sementes, fertilidade cai.
            if res(st, "sementes") >= 4.0 {
                add_res(st, "sementes", -4.0);
            } else {
                let floor = if has_tech(st, "terracos") { 0.55 } else { 0.3 };
                sf(f, "fertility", clamp(gf(f, "fertility", 0.85) - 0.08, floor, 1.0));
            }
        } else {
            sf(f, "growth", growth);
        }
    }
    set_arr(st, "fields", fields);
    if harvest_food > 0.0 {
        let cap = food_cap_total(st);
        let room = (cap - res(st, "comida")).max(0.0);
        add_res(st, "comida", harvest_food.min(room.max(20.0)));
        add_res(st, "sementes", harvest_seeds);
        add_stat(st, "harvests", 1.0);
        say(st, msgs, format!("Colheita: +{harvest_food:.0} comida."));
    }

    // Empregos (produção perto da capital; longe é far_tick).
    let forest_claims = geo_arr(st, "claims")
        .iter()
        .filter(|c| gf(c, "owner", 0.0) as u32 == PLAYER_ID && gf(c, "biome", -1.0) == 1.0)
        .count() as f64;
    let mountain_claims = geo_arr(st, "claims")
        .iter()
        .filter(|c| gf(c, "owner", 0.0) as u32 == PLAYER_ID && gf(c, "biome", -1.0) == 5.0)
        .count() as f64;
    let jornada = if has_law(st, "jornada") { 1.2 } else { 1.0 } * productivity_factor(st);
    let outdoor = match wcode { 1 => 0.9, 5 => 0.7, 7 => 0.8, _ => 1.0 };
    add_res(st, "madeira", job(st, "lenhadores") * (0.85 + forest_claims * 0.10 + count_buildings(st, "lenhadora") as f64 * 0.40) * jornada * outdoor
        * if has_law(st, "guardas-floresta") { 1.15 } else { 1.0 });
    let ore = job(st, "mineiros") * (0.40 + mountain_claims * 0.15 + count_buildings(st, "pedreira") as f64 * 0.30) * jornada;
    add_res(st, "pedra", ore * 1.6);
    add_res(st, "ferro", ore * 0.5);
    if ore > 0.0 {
        add_stat(st, "oreMined", ore);
    }
    add_res(st, "comida", job(st, "pescadores") * 0.9 * river.flow * jornada);
    if has_tech(st, "moinhos-agua") && river.flow > 0.5 {
        add_res(st, "comida", arr_of(st, "fields").len() as f64 * 0.15);
    }
    if count_buildings(st, "forja") > 0 && job(st, "ferreiros") > 0.0 && res(st, "ferro") >= 1.0 {
        let bars = (job(st, "ferreiros") * 0.35).min(res(st, "ferro"));
        add_res(st, "ferro", -bars);
        let gold = bars * if has_tech(st, "forjas") { 3.1 } else { 2.6 };
        add_res(st, "ouro", gold);
        econ_cat(st, "forja", gold);
        add_stat(st, "barsForged", bars);
    }
    if count_buildings(st, "mercado") > 0 {
        // Banca + comerciantes vendendo EXCEDENTE de verdade (acima do
        // estoque-alvo) ao preço do dia: sem excedente, rende pouco.
        let mut gold = count_buildings(st, "mercado") as f64 * 1.6
            + job(st, "comerciantes") * 0.9;
        let capacity = count_buildings(st, "mercado") as f64 * 3.0 + job(st, "comerciantes") * 2.0;
        let mut best: Option<(&str, f64)> = None;
        for r in TRADE_RESOURCES {
            let surplus = res(st, r) - target_stock(st, r);
            if surplus > 0.0 && best.map(|(_, b)| surplus > b).unwrap_or(true) {
                best = Some((r, surplus));
            }
        }
        if let Some((r, surplus)) = best {
            let sold = (surplus * 0.02).min(capacity);
            if sold > 0.05 {
                add_res(st, r, -sold);
                gold += sold * resource_price(st, r);
            }
        }
        let gold = gold * if has_law(st, "feiras") { 1.3 } else { 1.0 }
            * if has_tech(st, "vidro") { 1.1 } else { 1.0 };
        add_res(st, "ouro", gold);
        econ_cat(st, "mercado", gold);
        add_stat(st, "goodsSoldGold", gold);
    }
    // Professores: crianças aprendem (esperança) e a pesquisa anda.
    if job(st, "professores") > 0.0 && count_buildings(st, "escola") > 0 {
        let hope = gf(st, "hope", 50.0);
        sf(st, "hope", clamp(hope + job(st, "professores") * 0.04, 0.0, 100.0));
    }
    // Salários por ofício × nível (apertado/normal/generoso) e
    // manutenção dos prédios. Sem caixa, o rombo vira dívida e a
    // esperança cai — contratar/construir sem caixa tem custo real.
    let wages = daily_wages(st);
    if wages > 0.0 {
        let shortfall = pay_gold_or_debt(st, wages, "salarios");
        if shortfall > 0.0 {
            let hope = gf(st, "hope", 50.0);
            sf(st, "hope", clamp(hope - 0.6, 0.0, 100.0));
            if (total as i64) % 7 == 0 {
                say(st, msgs, format!(
                    "Salários atrasados viraram dívida ({:.0} no total). Venda excedente ou ajuste imposto/salário em Mais → Economia.", debt(st)
                ));
            }
        }
    }
    let upkeep = daily_upkeep(st);
    if upkeep > 0.0 {
        pay_gold_or_debt(st, upkeep, "manutencao");
    }
    // Pesquisa.
    let research = st.get("research").cloned().unwrap_or(Value::Null);
    if !research.is_null() {
        let scholars = job(st, "escribas") + job(st, "professores");
        let base_speed = if scholars > 0.0 || count_buildings(st, "escola") > 0 { 0.8 } else { 0.3 };
        let speed = (base_speed + job(st, "escribas") * 0.5 + job(st, "professores") * 0.45
            + count_buildings(st, "escola") as f64 * 0.7
            + count_buildings(st, "biblioteca") as f64 * 0.8
            + if has_tech(st, "imprensa") { 0.5 } else { 0.0 })
            * if econ_f(st, "austerity", 0.0) > 0.5 { 0.5 } else { 1.0 };
        let progress = gf(&research, "progress", 0.0) + speed;
        if progress >= gf(&research, "cost", 30.0) {
            let id = gs(&research, "id", "").to_string();
            push_arr(st, "techs", txt(&id));
            st.set("research", Value::Null);
            let name = catalog::TECHS.iter().find(|e| e.id == id).map(|e| e.name).unwrap_or("pesquisa");
            say(st, msgs, format!("Pesquisa concluída: {name}."));
        } else {
            let mut research = research;
            sf(&mut research, "progress", progress);
            st.set("research", research);
        }
    }

    // Rebanho: só dentro de cercado FECHADO (flood fill); captura
    // inicial pelos aldeões. Cercado aberto/abriu buraco: o rebanho
    // foge ~1/3 por dia até zerar — cerca aberta não segura animal.
    refresh_pen(st);
    let enclosed = pen_enclosed(st);
    if !enclosed && herd_total(st) > 0.0 {
        let total = herd_total(st);
        let mut escaping = (total / 3.0).ceil();
        let herd = subm(st, "herd");
        for k in ["galinhas", "porcos", "cabras", "ovelhas", "vacas", "cavalos"] {
            if escaping <= 0.0 {
                break;
            }
            let cur = gf(herd, k, 0.0);
            let gone = cur.min(escaping);
            sf(herd, k, cur - gone);
            escaping -= gone;
        }
        say(st, msgs, format!(
            "Cercado aberto: {:.0} animais fugiram. Feche o perímetro para segurar o rebanho.",
            (total / 3.0).ceil()
        ));
    }
    if enclosed {
        let total = herd_total(st);
        let cap = rules::CURRAL_CAP as f64 + count_buildings(st, "curral") as f64 * 40.0
            + if has_law(st, "rebanhos") { 15.0 } else { 0.0 };
        if total < 4.0 && rng(st) < 0.35 {
            let herd = subm(st, "herd");
            let galinhas = gf(herd, "galinhas", 0.0);
            sf(herd, "galinhas", galinhas + 2.0);
            if total == 0.0 {
                say(st, msgs, "Aldeões capturaram galinhas e puseram no cercado.".to_string());
            }
        } else if total > 0.0 && total < cap && job(st, "vaqueiros") > 0.0
            && rng(st) < 0.12 * if has_tech(st, "criacao") { 1.6 } else { 1.0 } {
            let herd = subm(st, "herd");
            for k in ["vacas", "ovelhas", "cabras", "galinhas"] {
                if gf(herd, k, 0.0) > 0.0 {
                    let v = gf(herd, k, 0.0);
                    sf(herd, k, v + 1.0);
                    break;
                }
            }
        }
        add_res(st, "comida", total * 0.14 * (0.5 + job(st, "vaqueiros") * 0.3)
            * if has_tech(st, "veterinaria") { 1.2 } else { 1.0 }
            * if has_law(st, "terras-comuns") { 1.1 } else { 1.0 });
    }

    // Consumo, imposto, esperança, população (cidade viva resumida).
    let pop = gf(st, "pop", 0.0);
    let ration_factor = [1.25, 1.0, 0.65][(gf(st, "ration", 1.0) as usize).min(2)];
    let eaten = (pop * rules::FOOD_PER_POP_DAY * ration_factor
        + if has_law(st, "sopa") { pop * 0.01 } else { 0.0 })
        * if has_law(st, "racionamento") { 0.92 } else { 1.0 };
    let food_before = res(st, "comida");
    add_res(st, "comida", -eaten);
    let starving = food_before < eaten;
    // Excesso sem celeiro/armazém apodrece (estoque tem teto real).
    let cap = food_cap_total(st);
    if res(st, "comida") > cap + 50.0 {
        let spoiled = (res(st, "comida") - cap) * 0.01
            * if has_tech(st, "celeiros2") { 0.5 } else { 1.0 };
        add_res(st, "comida", -spoiled);
        if spoiled > 3.0 && (total as i64) % 10 == 0 {
            say(st, msgs, format!(
                "Comida apodrecendo sem armazenamento ({spoiled:.0}/dia acima do teto {cap:.0}): celeiro/armazém ou venda o excedente."
            ));
        }
    }
    let tax_income = daily_tax_expected(st);
    add_res(st, "ouro", tax_income);
    econ_cat(st, "impostos", tax_income);
    let approval = compute_approval(st);
    sf(st, "approval", approval);
    let mut hope = gf(st, "hope", 50.0);
    hope += (approval - hope) * 0.06;
    if starving {
        hope -= 2.5;
    }
    if has_law(st, "sopa") { hope += 0.15; }
    if has_law(st, "festas") { hope += 0.1; }
    if has_law(st, "jornada") { hope -= 0.12; }
    if has_law(st, "infantil") { hope -= 0.15; }
    if has_law(st, "propaganda") { hope += 0.08; }
    if has_law(st, "culto") && count_buildings(st, "templo") > 0 { hope += 0.1; }
    if has_law(st, "refugiados") { hope += 0.05; }
    if has_law(st, "racionamento") { hope -= 0.06; }
    // Imposto e salário mexem no humor todo dia.
    hope += match gf(st, "tax", 1.0) as i64 { 0 => 0.05, 2 => -0.08, _ => 0.0 };
    hope += match wage_level(st) { 0 => -0.05, 2 => 0.06, _ => 0.0 };
    if econ_f(st, "austerity", 0.0) > 0.5 { hope -= 0.1; }
    hope += job(st, "sacerdotes") * 0.03 + count_buildings(st, "templo") as f64 * 0.05;
    sf(st, "hope", clamp(hope, 0.0, 100.0));

    let cap = housing_cap(st);
    let people = st.get("people").cloned().unwrap_or(Value::Null);
    let (mut births, mut deaths) = (gf(&people, "births", 0.0), gf(&people, "deaths", 0.0));
    let mut pop = pop;
    // A cidade cresce principalmente CONTRATANDO moradores novos
    // (ação hire: custo + moradia livre). Nascimentos são lentos
    // (~0,22%/dia com comida e esperança) e não há imigração grátis:
    // sem contratar, a população quase não sobe.
    if !starving && hope > 42.0 && pop < cap {
        let food_days = res(st, "comida") / (pop * rules::FOOD_PER_POP_DAY).max(1.0);
        let food_factor = if food_days >= 18.0 { 1.0 } else if food_days >= 8.0 { 0.6 } else { 0.3 };
        let hope_factor = clamp((hope - 35.0) / 40.0, 0.25, 1.15);
        let rate = 0.0022 * food_factor * hope_factor;
        let acc = gf(&people, "birthAcc", 0.0) + pop * rate;
        let born = acc.floor().min((cap - pop).max(0.0));
        if born > 0.0 {
            pop += born;
            births += born;
            if born >= 3.0 && rng(st) < 0.3 {
                say(st, msgs, "Nasceram crianças no reino. Para crescer depressa, contrate moradores em Reino → Moradores.".to_string());
            }
        }
        sf(subm(st, "people"), "birthAcc", (acc - born).max(0.0));
    }
    let death_risk = 0.4
        * if count_buildings(st, "hospital") > 0 { 0.5 } else { 1.0 }
        * if has_tech(st, "medicina") { 0.7 } else { 1.0 }
        * if has_law(st, "quarentena") { 0.8 } else { 1.0 };
    if (starving && rng(st) < death_risk) || (season == 3 && count_buildings(st, "casa") == 0 && rng(st) < 0.1) {
        if pop > 5.0 {
            pop -= 1.0;
            deaths += 1.0;
            if starving {
                say(st, msgs, "A fome cobrou uma vida.".to_string());
            }
        }
    }
    sf(st, "pop", pop.max(1.0));
    if assigned_workers(st) > gf(st, "pop", 0.0) && assigned_workers(st) > 0.0 {
        let scale = gf(st, "pop", 0.0) / assigned_workers(st);
        for j in JOB_IDS {
            let cur = job(st, j);
            sf(subm(st, "jobs"), j, (cur * scale).floor());
        }
    }
    let p = subm(st, "people");
    sf(p, "families", (pop / 4.0).ceil());
    sf(p, "children", (pop * 0.24).round());
    sf(p, "elders", (pop * 0.08).round());
    sf(p, "births", births);
    sf(p, "deaths", deaths);

    // Soldados: treinamento promove patentes; batedor explora; ladrão tenta.
    let training = count_buildings(st, "centro-treinamento") > 0;
    if training && (total as i64) % 10 == 0 {
        let soldiers = subm(subm(st, "people"), "soldiers");
        if gf(soldiers, "veterano", 0.0) >= 5.0 && gf(soldiers, "capitao", 0.0) < 3.0 {
            let v = gf(soldiers, "veterano", 0.0);
            let c = gf(soldiers, "capitao", 0.0);
            sf(soldiers, "veterano", v - 1.0);
            sf(soldiers, "capitao", c + 1.0);
            say(st, msgs, "Um veterano virou capitão.".to_string());
        } else if gf(soldiers, "soldado", 0.0) >= 4.0 {
            let s = gf(soldiers, "soldado", 0.0);
            let v = gf(soldiers, "veterano", 0.0);
            sf(soldiers, "soldado", s - 1.0);
            sf(soldiers, "veterano", v + 1.0);
        } else if gf(soldiers, "recruta", 0.0) >= 1.0 {
            let r0 = gf(soldiers, "recruta", 0.0);
            let s = gf(soldiers, "soldado", 0.0);
            sf(soldiers, "recruta", r0 - 1.0);
            sf(soldiers, "soldado", s + 1.0);
        }
    }
    let scouts = st.get("people").map(|p| gf(p, "scouts", 0.0)).unwrap_or(0.0);
    if scouts > 0.0 && (total as i64) % 9 == 0 {
        scout_once(st, msgs);
    }
    if rng(st) < 0.02 {
        let guard = defense_score(st);
        if guard >= 3.0 {
            let p = subm(st, "people");
            let caught = gf(p, "thievesCaught", 0.0);
            sf(p, "thievesCaught", caught + 1.0);
            say(st, msgs, "Guardas pegaram um ladrão no mercado.".to_string());
        } else {
            let stolen = ((res(st, "ouro") * 0.05).min(30.0) * (1.0 - (guard * 0.1).min(0.6))).max(0.0);
            add_res(st, "ouro", -stolen);
            let p = subm(st, "people");
            let escaped = gf(p, "thievesEscaped", 0.0);
            sf(p, "thievesEscaped", escaped + 1.0);
            say(st, msgs, format!("Um ladrão fugiu com {stolen:.0} de ouro. Quartel/guardas ajudam."));
        }
    }

    // Era avança sozinha quando os requisitos fecham.
    let era = gf(st, "era", 0.0) as i64;
    if era < 5 && era_requirements(st).iter().all(|r| r.3) {
        sf(st, "era", (era + 1) as f64);
        say(
            st,
            msgs,
            format!(
                "{} virou {}! A névoa recuou (raio {:.0}) e novos prédios abriram.",
                gs(st, "kingdom", "O reino"),
                ERA_NAMES[(era + 1) as usize],
                fog_radius(st)
            ),
        );
    }

    maybe_event(st, msgs);
    check_objectives(st, msgs);
    if (total as i64) % 7 == 0 {
        far_tick(st, msgs);
    }
    finalize_economy_day(st, msgs);
    update_layers(st);
    update_next_step(st);
}

/// Batedor: explora o chunk desconhecido mais perto da capital.
fn scout_once(st: &mut Value, msgs: &mut Vec<String>) -> bool {
    let explored: Vec<(i64, i64)> = geo_arr(st, "explored")
        .iter()
        .map(|e| (gf(e, "cx", 0.0) as i64, gf(e, "cy", 0.0) as i64))
        .collect();
    let reach = 3 + gf(st, "era", 0.0) as i64 + count_buildings(st, "torre");
    let mut best: Option<(i64, i64, i64)> = None;
    for cy in -reach..=reach {
        for cx in -reach..=reach {
            if explored.contains(&(cx, cy)) {
                continue;
            }
            let d = cx * cx + cy * cy;
            if best.map(|(_, _, bd)| d < bd).unwrap_or(true) {
                best = Some((cx, cy, d));
            }
        }
    }
    match best {
        Some((cx, cy, _)) => {
            if discover(st, cx, cy, msgs, true) {
                say(st, msgs, "O batedor mapeou uma nova região.".to_string());
            }
            true
        }
        None => false,
    }
}

// -------------------------------------------------------------------- ações

fn cost_of(def: &BDef) -> Vec<(&'static str, f64)> {
    ["ouro", "madeira", "pedra", "ferro"]
        .iter()
        .zip(def.cost.iter())
        .filter(|(_, v)| **v > 0.0)
        .map(|(k, v)| (*k, *v))
        .collect()
}
fn cost_label(costs: &[(&str, f64)]) -> String {
    if costs.is_empty() {
        return "grátis".into();
    }
    costs.iter().map(|(k, v)| format!("{v:.0} {k}")).collect::<Vec<_>>().join(" · ")
}
fn pay(st: &mut Value, costs: &[(&str, f64)]) -> Result<(), String> {
    for (k, v) in costs {
        if res(st, k) < *v {
            return Err(format!("falta {k}: precisa {v:.0}, tem {:.0}", res(st, k)));
        }
    }
    for (k, v) in costs {
        add_res(st, k, -*v);
    }
    Ok(())
}
fn points_from_args(args: &Value) -> Vec<(f64, f64)> {
    let mut pts = Vec::new();
    if let Some(list) = args.get("points").and_then(|p| p.as_arr()) {
        for p in list {
            if let Some(xy) = p.as_arr() {
                if xy.len() >= 2 {
                    pts.push((xy[0].as_f64().unwrap_or(0.0), xy[1].as_f64().unwrap_or(0.0)));
                }
            } else {
                pts.push((gf(p, "x", 0.0), gf(p, "y", 0.0)));
            }
        }
    }
    if pts.is_empty() && (args.num("x").is_some() || args.num("y").is_some()) {
        pts.push((gf(args, "x", 0.0), gf(args, "y", 0.0)));
    }
    pts
}
/// Interpola segmentos em passos de ~40 unidades (estrada/cerca contínuas).
fn expand_points(pts: &[(f64, f64)]) -> Vec<(f64, f64)> {
    let pts: Vec<(f64,f64)> = pts.iter().map(|(x,y)| snap_point(*x,*y)).collect();
    let pts = &pts[..];
    let mut out = Vec::new();
    for w in pts.windows(2) {
        let (x0, y0) = w[0];
        let (x1, y1) = w[1];
        let dist = (x1 - x0).hypot(y1 - y0);
        let steps = ((dist / 40.0).ceil() as i64).max(1);
        for i in 0..steps {
            let t = i as f64 / steps as f64;
            out.push(snap_point(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t));
        }
    }
    if let Some(last) = pts.last() {
        out.push(*last);
    }
    out.dedup_by(|a,b| (a.0-b.0).abs()<1.0 && (a.1-b.1).abs()<1.0);
    out
}

fn action_build(st: &mut Value, args: &Value, msgs: &mut Vec<String>) -> Result<String, String> {
    let raw = gs(args, "type", "");
    let ty = match raw {
        "muro" => "muralha",
        "portao" => "portao-muralha",
        "ferreiro" => "forja",
        "praca" => "praca-fonte",
        other => other,
    };
    if ty == "campo" {
        return action_field(st, args);
    }
    if ty == "cerca" {
        return action_fence(st, args);
    }
    let def = building_def(ty)
        .ok_or_else(|| perr("unknown", "Essa construção não está disponível.".to_string()))?;
    let (x, y) = snap_point(gf(args, "x", 0.0), gf(args, "y", 0.0));
    // Sem sobrepor prédio/campo/estrada/cerca/água/capital, na era e
    // no território — erro com código p/ o ghost pintar vermelho.
    validate_placement(st, ty, x, y, 0.0, 0.0)?;
    pay(st, &cost_of(def)).map_err(|e| perr("cost", e))?;
    let (fw, fd) = footprint(ty);
    let id = next_id(st);
    push_arr(
        st,
        "buildings",
        obj(vec![
            ("id", num(id)), ("type", txt(ty)),
            ("x", num(x)), ("y", num(y)),
            ("w", num(fw)), ("d", num(fd)),
            ("progress", num(0.0)), ("level", num(1.0)),
        ]),
    );
    // Posto de fronteira também entra na geopolítica (pedágio).
    if ty == "posto-fronteira" {
        let (cx, cy) = chunk_of(x, y);
        let mut g = load_geo(st);
        geo::add_border_post(&mut g, cx, cy, PLAYER_ID, Some(gf(args, "toll", geo::DEFAULT_TOLL)), Some(1.0));
        store_geo(st, &g);
        add_stat(st, "frontierDiscovery", 1.0);
    }
    let _ = msgs;
    Ok(format!("Obra iniciada: {} ({}). Construtores trabalham todo dia.", building_name(ty), cost_label(&cost_of(def))))
}

fn action_field(st: &mut Value, args: &Value) -> Result<String, String> {
    let crop = gs(args, "crop", "trigo");
    if catalog::crop_index(crop).is_none() {
        return Err(perr("unknown", "Essa cultura não está disponível.".to_string()));
    }
    let (x, y) = snap_point(gf(args, "x", 0.0), gf(args, "y", 0.0));
    let w = clamp(snap_grid(gf(args, "w", 160.0)), 80.0, 200.0);
    let h = clamp(snap_grid(gf(args, "h", 80.0)), 80.0, 160.0);
    validate_placement(st, "campo", x, y, w, h)?;
    pay(st, &[("madeira", 5.0), ("sementes", 4.0)]).map_err(|e| perr("cost", e))?;
    let fertility = fertility_at(st, x, y);
    let id = next_id(st);
    push_arr(
        st,
        "fields",
        obj(vec![
            ("id", num(id)), ("crop", txt(crop)),
            ("x", num(x)), ("y", num(y)),
            ("fw", num(w)), ("fh", num(h)),
            ("growth", num(0.0)), ("fertility", num(fertility)),
        ]),
    );
    let name = catalog::CROPS.iter().find(|e| e.id == crop).map(|e| e.name).unwrap_or(crop);
    Ok(format!("Campo de {name} demarcado (fertilidade {:.0}%).", fertility * 100.0))
}

fn action_road(st: &mut Value, args: &Value, msgs: &mut Vec<String>) -> Result<String, String> {
    let pts = expand_points(&points_from_args(args));
    if pts.is_empty() {
        return Err("Arraste para desenhar a estrada.".into());
    }
    // Planeja antes de cobrar: traço que fica sem madeira no meio não
    // deixa meia estrada paga. Trecho em cima de prédio/campo é
    // pulado (sem cobrar) em vez de nascer sobreposto.
    let solids: Vec<Rect> = arr_of(st, "buildings").iter().map(building_rect)
        .chain(arr_of(st, "fields").iter().map(field_rect))
        .chain(std::iter::once(capital_rect()))
        .collect();
    let mut roads = arr_of(st, "roads");
    let mut fresh: Vec<(f64, f64)> = Vec::new();
    let mut bridges: Vec<(f64,f64)> = Vec::new();
    let mut skipped = 0;
    for (x, y) in &pts {
        if ocean_at(st, *x, *y) {
            return Err(perr("water", "estrada não atravessa oceano — contorne pela costa; ponte só sobre rio"));
        }
        if roads.iter().any(|r| (gf(r, "x", 0.0) - x).abs() < 20.0 && (gf(r, "y", 0.0) - y).abs() < 20.0)
            || fresh.iter().any(|(fx, fy)| (fx - x).abs() < 20.0 && (fy - y).abs() < 20.0)
        {
            continue;
        }
        if solids.iter().any(|r| r.contains(*x, *y, 0.0)) {
            skipped += 1;
            continue;
        }
        if river_at(st, *x, *y) { bridges.push((*x,*y)); }
        fresh.push((*x, *y));
    }
    if fresh.is_empty() {
        return Err(perr("overlap-building",
            "nenhum trecho livre: já há estrada/prédio/campo aí"));
    }
    pay(st, &[("madeira", 2.0 * fresh.len() as f64 + 8.0 * bridges.len() as f64), ("pedra", 5.0 * bridges.len() as f64)]).map_err(|e| perr("cost", e))?;
    let added = fresh.len();
    let mut new_claims = 0;
    for (x, y) in &fresh {
        roads.push(obj(vec![("x", num(*x)), ("y", num(*y)), ("bridge", Value::Bool(river_at(st,*x,*y)))]));
        let (cx, cy) = chunk_of(*x, *y);
        let before = player_claims(st).len();
        claim_player(st, cx, cy, msgs);
        if player_claims(st).len() > before {
            new_claims += 1;
        }
        // Estrada também revela os chunks vizinhos (névoa recua).
        for (nx, ny) in geo::chunk_neighbors(cx, cy) {
            discover(st, nx, ny, msgs, true);
        }
    }
    set_arr(st, "roads", roads);
    add_stat(st, "roadsBuilt", added as f64);
    let _ = (added, new_claims);
    Ok(format!(
        "Estrada aberta! O território cresceu e a névoa recuou.{}{}",
        if bridges.is_empty() { String::new() } else { " A estrada cruza o rio por uma ponte.".to_string() },
        if skipped > 0 { " Alguns trechos foram desviados de construções e campos.".to_string() } else { String::new() },
    ))
}

/// Traço de cerca/muro: valida tudo e cobra tudo de uma vez (atômico).
fn action_stroke(st: &mut Value, args: &Value, wall: bool) -> Result<String, String> {
    let pts = expand_points(&points_from_args(args));
    if pts.is_empty() {
        return Err(if wall { "Arraste para desenhar o muro." } else { "Arraste para desenhar a cerca." }.into());
    }
    if wall && gf(st, "era", 0.0) < 1.0 {
        return Err(perr("era", format!(
            "Muralha abre na era Aldeia (você é {})",
            ERA_NAMES[(gf(st, "era", 0.0) as usize).min(5)]
        )));
    }
    let gate = args.boolean("gate").unwrap_or(false);
    let key = if wall { "walls" } else { "fences" };
    let mut existing = arr_of(st, key);
    let mut fresh: Vec<(f64, f64)> = Vec::new();
    for (x, y) in &pts {
        if existing.iter().any(|f| (gf(f, "x", 0.0) - x).abs() < 20.0 && (gf(f, "y", 0.0) - y).abs() < 20.0)
            || fresh.iter().any(|(fx, fy)| (fx - x).abs() < 20.0 && (fy - y).abs() < 20.0)
        {
            continue;
        }
        validate_stroke_point(st, *x, *y)?;
        fresh.push((*x, *y));
    }
    if fresh.is_empty() {
        return Err(perr("overlap-fence", "já há cerca/muro aí"));
    }
    let n = fresh.len() as f64;
    if wall {
        pay(st, &[("pedra", 6.0 * n), ("madeira", 1.0 * n)]).map_err(|e| perr("cost", e))?;
    } else {
        pay(st, &[("madeira", 3.0 * n)]).map_err(|e| perr("cost", e))?;
    }
    let roads = arr_of(st, "roads");
    for (i, (x, y)) in fresh.iter().enumerate() {
        // Portão: pedido explícito no 1º trecho, ou onde cruza estrada.
        let on_road = roads.iter().any(|r| {
            (gf(r, "x", 0.0) - x).hypot(gf(r, "y", 0.0) - y) < 26.0
        });
        existing.push(obj(vec![
            ("x", num(*x)), ("y", num(*y)),
            ("gate", Value::Bool((gate && i == 0) || on_road)),
        ]));
    }
    set_arr(st, key, existing);
    refresh_pen(st);
    if pen_enclosed(st) {
        Ok(format!(
            "{} levantado ({} trechos). Cercado FECHADO (área útil {:.0}): aldeões vão capturar animais e pôr dentro.",
            if wall { "Muro" } else { "Cerca" }, fresh.len(), pen_area(st)
        ))
    } else {
        Ok(format!(
            "{} levantado ({} trechos). Cercado ainda aberto{} — feche o perímetro sem buraco para o rebanho entrar e ficar.",
            if wall { "Muro" } else { "Cerca" },
            fresh.len(),
            if pen_area(st) > 0.0 {
                format!(" (área cercada {:.0}/{:.0})", pen_area(st), rules::FENCE_MIN_AREA)
            } else {
                String::new()
            }
        ))
    }
}

fn action_fence(st: &mut Value, args: &Value) -> Result<String, String> {
    action_stroke(st, args, false)
}

fn find_neighbor(st: &Value, args: &Value) -> Result<Value, String> {
    let nbs = arr_of(st, "neighbors");
    if let Some(id) = args.num("neighbor").or_else(|| args.num("id")) {
        return nbs
            .iter()
            .find(|n| gf(n, "id", 0.0) == id)
            .cloned()
            .ok_or_else(|| "vizinho não encontrado".to_string());
    }
    let name = gs(args, "neighbor", "");
    nbs.iter()
        .find(|n| gs(n, "name", "") == name)
        .cloned()
        .ok_or_else(|| "informe o vizinho (id)".to_string())
}

fn do_action(st: &mut Value, action: &Value, msgs: &mut Vec<String>) -> Result<String, String> {
    let kind = gs(action, "kind", "");
    let args = action.get("args").cloned().unwrap_or_else(|| obj(vec![]));
    match kind {
        "build" => action_build(st, &args, msgs),
        "field" => action_field(st, &args),
        "road" => action_road(st, &args, msgs),
        "fence" => action_fence(st, &args),
        "wall" => action_stroke(st, &args, true),
        "demolish" => {
            let id = gf(&args, "id", -1.0);
            let mut buildings = arr_of(st, "buildings");
            let before = buildings.len();
            let mut refund = 0.0;
            buildings.retain(|b| {
                if gf(b, "id", 0.0) == id {
                    if let Some(def) = building_def(gs(b, "type", "")) {
                        refund = def.cost[1] * 0.4;
                    }
                    false
                } else {
                    true
                }
            });
            if buildings.len() == before {
                let mut fields = arr_of(st, "fields");
                let fb = fields.len();
                fields.retain(|f| gf(f, "id", 0.0) != id);
                let removed = fields.len() != fb;
                set_arr(st, "fields", fields);
                if removed {
                    return Ok("Campo removido.".into());
                }
                // Sem id: demole o trecho de cerca/muro mais perto de x/y
                // (abrir buraco no cercado solta o rebanho no tick).
                if args.num("x").is_some() {
                    let (x, y) = (gf(&args, "x", 0.0), gf(&args, "y", 0.0));
                    // Estrada/ponte também demole pelo toque.
                    {
                        let mut pts = arr_of(st, "roads");
                        let nearest = pts.iter().enumerate().map(|(i,f)| (i,(gf(f,"x",0.0)-x).hypot(gf(f,"y",0.0)-y))).min_by(|a,b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
                        if let Some((i,dist)) = nearest { if dist < 36.0 { let was_bridge = pts[i].boolean("bridge").unwrap_or(false); pts.remove(i); set_arr(st,"roads",pts); return Ok(if was_bridge {"Ponte demolida.".into()} else {"Trecho de estrada demolido.".into()}); } }
                    }
                    for key in ["fences", "walls"] {
                        let mut pts = arr_of(st, key);
                        let nearest = pts.iter().enumerate()
                            .map(|(i, f)| (i, (gf(f, "x", 0.0) - x).hypot(gf(f, "y", 0.0) - y)))
                            .min_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
                        if let Some((i, dist)) = nearest {
                            if dist < 36.0 {
                                pts.remove(i);
                                set_arr(st, key, pts);
                                refresh_pen(st);
                                return Ok(if pen_enclosed(st) {
                                    "Trecho demolido. Cercado continua fechado.".into()
                                } else {
                                    "Trecho demolido. Cercado ABERTO — o rebanho vai fugir!".into()
                                });
                            }
                        }
                    }
                }
                return Err("Não há nada para demolir aqui. Toque numa construção, campo, estrada, cerca ou muro.".into());
            }
            set_arr(st, "buildings", buildings);
            add_res(st, "madeira", refund);
            Ok(format!("Demolido. Recuperou {refund:.0} madeira."))
        }
        "hire" => {
            // Comprar/contratar NPC: paga ouro+comida, exige moradia
            // livre e (p/ especialista) o prédio do ofício pronto.
            // Sem job nos args, atribui o ofício mais necessário.
            let count = clamp(gf(&args, "count", 1.0), 1.0, 10.0).floor();
            let requested = gs(&args, "job", "");
            let chosen: &'static str = if requested.is_empty() || requested == "auto" {
                suggested_job(st)
            } else {
                match JOB_IDS.iter().find(|j| **j == requested) {
                    Some(j) => j,
                    None => return Err("Esse ofício não existe. Escolha um da lista de moradores.".into()),
                }
            };
            if !job_unlocked(st, chosen) {
                let need = job_workplace(chosen).map(|(_, n)| n).unwrap_or("prédio do ofício");
                return Err(format!(
                    "Para contratar {}, construa primeiro: {need}.",
                    job_name(chosen).to_lowercase()
                ));
            }
            if free_housing(st) < count {
                return Err(format!(
                    "Sem moradia livre ({:.0}/{:.0}). Levante casas em Construir antes de contratar.",
                    gf(st, "pop", 0.0), housing_cap(st)
                ));
            }
            let (gold_each, food_each) = hire_cost(st, chosen);
            pay(st, &[("ouro", gold_each * count), ("comida", food_each * count)])
                .map_err(|e| format!("Contratar {count:.0} {} custa {:.0} ouro e {:.0} comida — {e}.",
                    job_name(chosen).to_lowercase(), gold_each * count, food_each * count))?;
            econ_cat(st, "contratacao", -(gold_each * count));
            sf(st, "pop", gf(st, "pop", 0.0) + count);
            let cur = job(st, chosen);
            sf(subm(st, "jobs"), chosen, cur + count);
            if chosen == "soldados" {
                let soldiers = subm(subm(st, "people"), "soldiers");
                let r0 = gf(soldiers, "recruta", 0.0);
                sf(soldiers, "recruta", r0 + count);
            }
            let hired = st.get("people").map(|p| gf(p, "hired", 0.0)).unwrap_or(0.0);
            sf(subm(st, "people"), "hired", hired + count);
            add_stat(st, "hired", count);
            Ok(format!(
                "{} {} chegou ao reino e já tem casa e trabalho. População: {:.0}.",
                count as i64,
                if count > 1.0 { format!("{}s", job_name(chosen).to_lowercase()) }
                    else { job_name(chosen).to_lowercase() },
                gf(st, "pop", 0.0)
            ))
        }
        "auto_assign" => {
            // Redistribui quem está livre pelos ofícios que faltam,
            // respeitando prédio destravado; quem já trabalha fica.
            let pop = gf(st, "pop", 0.0);
            let mut moved = 0.0;
            while assigned_workers(st) < pop {
                let j = suggested_job(st);
                // suggested sempre devolve alguém; para não lotar um
                // ofício só, para quando o déficit some.
                let before = job(st, j);
                sf(subm(st, "jobs"), j, before + 1.0);
                moved += 1.0;
                if moved >= pop { break; }
                // trava de segurança: no máximo metade da pop num ofício
                if job(st, j) > pop * 0.5 + 4.0 { break; }
            }
            Ok(format!(
                "Atribuição automática: {moved:.0} moradores entraram em ofícios que faltavam ({:.0}/{:.0} trabalhando).",
                assigned_workers(st), pop
            ))
        }
        "jobs" => {
            // Trabalhadores não passam da população (sem exército de
            // agricultores fantasma produzindo do nada).
            let pop = gf(st, "pop", 0.0);
            if let Some(map) = args.get("jobs") {
                for j in JOB_IDS {
                    if let Some(v) = map.num(j) {
                        sf(subm(st, "jobs"), j, v.max(0.0));
                    }
                }
                let assigned: f64 = JOB_IDS.iter().map(|j| job(st, j)).sum();
                if assigned > pop && assigned > 0.0 {
                    for j in JOB_IDS {
                        let cur = job(st, j);
                        sf(subm(st, "jobs"), j, (cur * pop / assigned).floor());
                    }
                }
            } else {
                let j = gs(&args, "job", "");
                if !JOB_IDS.contains(&j) {
                    return Err("Esse trabalho não está disponível.".to_string());
                }
                if gf(&args, "delta", 1.0) > 0.0 && !job_unlocked(st, j) {
                    let need = job_workplace(j).map(|(_, n)| n).unwrap_or("prédio do ofício");
                    return Err(format!("{} precisa de {need} pronto para trabalhar.", job_name(j)));
                }
                let delta = gf(&args, "delta", 1.0);
                let assigned: f64 = JOB_IDS.iter().map(|k| job(st, k)).sum();
                if delta > 0.0 && assigned + delta > pop {
                    return Err(format!(
                        "sem moradores livres: {assigned:.0}/{pop:.0} já trabalham — tire de outro emprego ou cresça a população"
                    ));
                }
                let cur = job(st, j);
                sf(subm(st, "jobs"), j, (cur + delta).max(0.0));
                if j == "soldados" && delta != 0.0 {
                    let soldiers = subm(subm(st, "people"), "soldiers");
                    let r0 = gf(soldiers, "recruta", 0.0);
                    sf(soldiers, "recruta", (r0 + delta).max(0.0));
                }
            }
            let assigned: f64 = JOB_IDS.iter().map(|j| job(st, j)).sum();
            Ok(format!("Empregos ajustados: {assigned:.0} trabalhadores de {:.0} moradores.", gf(st, "pop", 0.0)))
        }
        "tax" => {
            let level = clamp(gf(&args, "level", 1.0), 0.0, 2.0);
            sf(st, "tax", level);
            Ok(format!(
                "Imposto {}: ~{:.1} ouro/dia esperados. Alto enche o caixa e azeda o humor; baixo faz o contrário.",
                ["baixo", "normal", "alto"][level as usize], daily_tax_expected(st)
            ))
        }
        "ration" => {
            let level = clamp(gf(&args, "level", 1.0), 0.0, 2.0);
            sf(st, "ration", level);
            Ok(format!(
                "Ração {}: o povo come {:.1} de comida/dia.",
                ["farta", "normal", "apertada"][level as usize],
                gf(st, "pop", 0.0) * rules::FOOD_PER_POP_DAY * [1.25, 1.0, 0.65][level as usize]
            ))
        }
        "wages" => {
            let level = if args.num("level").is_some() {
                clamp(gf(&args, "level", 1.0), 0.0, 2.0)
            } else {
                ((wage_level(st) + 1) % 3) as f64
            };
            econ_set(st, "wageLevel", level);
            Ok(format!(
                "Salários {}: {:.1} ouro/dia no total. Generoso produz mais e anima; apertado economiza e desanima.",
                ["apertados", "normais", "generosos"][level as usize], daily_wages(st)
            ))
        }
        "market" => {
            // Mercado interno: compra/vende ao preço do dia (estoque,
            // estação, clima, demanda). Exige mercado pronto.
            if count_buildings(st, "mercado") < 1 {
                return Err("Mercado interno exige um mercado pronto (era Aldeia). Sem ele, comercie com vizinhos em Mundo.".into());
            }
            let resource = gs(&args, "resource", "comida");
            if !TRADE_RESOURCES.contains(&resource) {
                return Err("O mercado negocia comida, madeira, pedra, ferro e sementes.".into());
            }
            let amount = clamp(gf(&args, "amount", 10.0), 1.0, 500.0).floor();
            let mode = gs(&args, "mode", "sell");
            if mode == "buy" {
                let cost = (amount * buy_price(st, resource) * 100.0).ceil() / 100.0;
                pay(st, &[("ouro", cost)]).map_err(|e| format!(
                    "Comprar {amount:.0} de {resource} custa {cost:.1} ouro ({:.2}/un) — {e}.",
                    buy_price(st, resource)
                ))?;
                add_res(st, resource, amount);
                econ_cat(st, "mercado", -cost);
                add_stat(st, "marketTrades", 1.0);
                Ok(format!("Comprou {amount:.0} de {resource} por {cost:.1} ouro. Estoque: {:.0} (alvo {:.0}).",
                    res(st, resource), target_stock(st, resource)))
            } else if mode == "sell" {
                pay(st, &[(resource, amount)]).map_err(|e| format!("Vender {amount:.0} de {resource} — {e}."))?;
                let bonus = if has_law(st, "feiras") { 1.1 } else { 1.0 }
                    * (1.0 + (job(st, "comerciantes") * 0.005).min(0.05));
                let gold = amount * resource_price(st, resource) * bonus;
                add_res(st, "ouro", gold);
                econ_cat(st, "mercado", gold);
                add_stat(st, "goodsSoldGold", gold);
                add_stat(st, "marketTrades", 1.0);
                Ok(format!("Vendeu {amount:.0} de {resource} por {gold:.1} ouro ({:.2}/un). Estoque: {:.0} (alvo {:.0}).",
                    resource_price(st, resource), res(st, resource), target_stock(st, resource)))
            } else {
                Err("Use mode buy (comprar) ou sell (vender).".into())
            }
        }
        "loan" => {
            let amount = clamp(gf(&args, "amount", 100.0), 10.0, 1000.0).floor();
            let room = credit_limit(st) - debt(st);
            if amount > room {
                return Err(format!(
                    "Crédito esgotado: dívida {:.0} de limite {:.0}. Pague parte da dívida ou cresça o reino/tesouro.",
                    debt(st), credit_limit(st)
                ));
            }
            add_res(st, "ouro", amount);
            econ_set(st, "debt", debt(st) + amount * 1.02);
            econ_cat(st, "emprestimo", amount);
            Ok(format!("Empréstimo de {amount:.0} ouro (taxa de 2%, juros de 0,15%/dia). Dívida total: {:.0}.", debt(st)))
        }
        "repay" => {
            let wanted = clamp(gf(&args, "amount", 50.0), 1.0, 100000.0);
            let paid = wanted.min(debt(st)).min(res(st, "ouro"));
            if paid <= 0.0 {
                return Err(if debt(st) <= 0.0 {
                    "Sem dívida para pagar. Caixa limpo!".into()
                } else {
                    "Sem ouro em caixa para pagar a dívida — venda excedente ou troque moedas do tesouro.".into()
                });
            }
            add_res(st, "ouro", -paid);
            econ_set(st, "debt", debt(st) - paid);
            econ_cat(st, "divida", -paid);
            Ok(format!("Pagou {paid:.0} da dívida. Restam {:.0}.", debt(st)))
        }
        "exchange_coins" => {
            // Moedas do tesouro (rotas, cidades-filhas, cunhagem)
            // viram ouro pelo valor do lastro, menos spread.
            if count_buildings(st, "mercado") < 1 && count_buildings(st, "casa-moeda") < 1 {
                return Err("Trocar moedas exige mercado ou casa da moeda prontos.".into());
            }
            let wanted = clamp(gf(&args, "amount", 100.0), 1.0, 100000.0).floor();
            let amount = wanted.min(gf(st, "moedas", 0.0));
            if amount < 1.0 {
                return Err("Tesouro sem moedas para trocar.".into());
            }
            let value = coin_value(st);
            let gold = amount * value * 0.92;
            sf(st, "moedas", gf(st, "moedas", 0.0) - amount);
            add_res(st, "ouro", gold);
            econ_cat(st, "cambio", gold);
            Ok(format!("Trocou {amount:.0} moedas por {gold:.1} ouro (moeda vale {value:.3} ouro de lastro)."))
        }
        "daughter_tax" => {
            let (cx, cy) = (gf(&args, "cx", 0.0) as i64, gf(&args, "cy", 0.0) as i64);
            let rates = [0.0, 0.05, 0.10, 0.15, 0.20];
            let mut cities = geo_arr(st, "daughterCities");
            let mut found = None;
            for city in cities.iter_mut() {
                if gf(city, "cx", 0.0) as i64 == cx && gf(city, "cy", 0.0) as i64 == cy {
                    let cur = gf(city, "taxRate", 0.1);
                    let idx = rates.iter().position(|r| (r - cur).abs() < 0.001).unwrap_or(2);
                    let next = rates[(idx + 1) % rates.len()];
                    sf(city, "taxRate", next);
                    found = Some(next);
                }
            }
            set_geo_arr(st, "daughterCities", cities);
            match found {
                Some(rate) => Ok(format!(
                    "Imposto da cidade-filha: {:.0}% da renda dela toda semana.{}",
                    rate * 100.0,
                    if rate >= 0.2 { " Alto assim trava o crescimento dela." } else { "" }
                )),
                None => Err("Cidade-filha não encontrada aí.".into()),
            }
        }
        "law" => {
            let id = gs(&args, "id", "");
            let entry = catalog::LAWS.iter().find(|e| e.id == id)
                .ok_or_else(|| format!("lei desconhecida: {id}"))?;
            let mut laws = arr_of(st, "laws");
            if laws.iter().any(|v| v.as_str() == Some(id)) {
                laws.retain(|v| v.as_str() != Some(id));
                set_arr(st, "laws", laws);
                Ok(format!("Lei revogada: {}.", entry.name))
            } else {
                pay(st, &[("ouro", 15.0)])?;
                laws.push(txt(id));
                set_arr(st, "laws", laws);
                Ok(format!("Lei assinada: {}.", entry.name))
            }
        }
        "research" => {
            let id = gs(&args, "id", "");
            let entry = catalog::TECHS.iter().find(|e| e.id == id)
                .ok_or_else(|| format!("pesquisa desconhecida: {id}"))?;
            if has_tech(st, id) {
                return Err("já pesquisado".into());
            }
            pay(st, &[("ouro", 30.0)])?;
            st.set("research", obj(vec![
                ("id", txt(id)), ("progress", num(0.0)), ("cost", num(36.0)),
            ]));
            Ok(format!("Pesquisando {} — escribas/escola aceleram.", entry.name))
        }
        "diplomacy" => {
            let nb = find_neighbor(st, &args)?;
            let id = gf(&nb, "id", 0.0) as u32;
            let mode = gs(&args, "mode", "gift");
            let (delta, msg) = match mode {
                "gift" => { pay(st, &[("ouro", 40.0)])?; econ_cat(st, "diplomacia", -40.0);
                    (if has_tech(st, "diplomacia") { 12.0 } else { 8.0 }, "Presente enviado; relação melhorou.") }
                "pact" => {
                    if gf(&nb, "relation", 0.0) < 0.0 {
                        return Err("A relação está baixa demais para um pacto. Envie um presente ou comercie primeiro.".into());
                    }
                    (12.0, "Pacto de não-agressão assinado.")
                }
                "alliance" => {
                    if gf(&nb, "relation", 0.0) < 40.0 {
                        return Err("aliança exige relação 40+".into());
                    }
                    pay(st, &[("ouro", 80.0)])?;
                    (15.0, "Aliança selada!")
                }
                "insult" => (-15.0, "Insulto entregue. Eles não esquecerão."),
                other => return Err(format!("modo diplomático desconhecido: {other}")),
            };
            let mut nbs = arr_of(st, "neighbors");
            for n in nbs.iter_mut() {
                if gf(n, "id", 0.0) as u32 == id {
                    sf(n, "relation", clamp(gf(n, "relation", 0.0) + delta, -100.0, 100.0));
                    match mode {
                        "pact" => { n.set("pact", Value::Bool(true)); }
                        "alliance" => {
                            n.set("pact", Value::Bool(true));
                            n.set("alliance", Value::Bool(true));
                        }
                        "insult" => {
                            n.set("pact", Value::Bool(false));
                            n.set("alliance", Value::Bool(false));
                        }
                        _ => {}
                    }
                    n.set("tradeOpen", Value::Bool(gf(n, "relation", 0.0) > geo::TRADE_MIN_RELATION));
                }
            }
            set_arr(st, "neighbors", nbs);
            Ok(format!("{}: {msg}", gs(&nb, "name", "Vizinho")))
        }
        "trade" => {
            let nb = find_neighbor(st, &args)?;
            let id = gf(&nb, "id", 0.0) as u32;
            if gf(&nb, "relation", 0.0) <= geo::TRADE_MIN_RELATION {
                return Err("Este vizinho está hostil demais para comerciar. Presente diplomático ajuda.".into());
            }
            // Abre rota (comércio semanal agregado) + compra/venda imediata.
            let mut g = load_geo(st);
            let route = geo::open_trade_route(&mut g, PLAYER_ID, id, Some(14.0), gf(st, "totalDays", 0.0) as i64);
            let exchange = clamp(geo::exchange_rate(&g, PLAYER_CURRENCY, gf(&nb, "currency", 0.0) as u32), 0.6, 1.6);
            store_geo(st, &g);
            if route.is_none() {
                return Err("não foi possível abrir a rota".into());
            }
            let resource = gs(&args, "resource", "comida");
            let amount = clamp(gf(&args, "amount", 0.0), 0.0, 500.0).floor();
            if amount > 0.0 {
                if !TRADE_RESOURCES.contains(&resource) {
                    return Err("Comercie comida, madeira, pedra, ferro ou sementes.".into());
                }
                let mode = gs(&args, "mode", "sell");
                // Saciedade: vender muito do mesmo derruba o preço dele
                // (esfria toda semana); aliança/navegação pagam melhor.
                let satiety = gf(&nb, "tradeSatiety", 0.0);
                let bonus = if nb.boolean("alliance").unwrap_or(false) { 1.1 } else { 1.0 }
                    * if has_tech(st, "navegacao") { 1.1 } else { 1.0 }
                    * if count_buildings(st, "mercado") > 0 { 1.25 } else { 1.0 };
                let (gold, msg) = if mode == "buy" {
                    let supply = 50.0 + gf(&nb, "pop", 0.0) * 0.05;
                    if amount > supply {
                        return Err(format!(
                            "{} só tem {supply:.0} de {resource} para vender agora.",
                            gs(&nb, "name", "O vizinho")
                        ));
                    }
                    let cost = amount * buy_price(st, resource) * exchange / bonus;
                    pay(st, &[("ouro", cost)]).map_err(|e| format!(
                        "Comprar {amount:.0} de {resource} de {} custa {cost:.1} ouro (câmbio {exchange:.2}) — {e}.",
                        gs(&nb, "name", "vizinho")
                    ))?;
                    add_res(st, resource, amount);
                    econ_cat(st, "comercio", -cost);
                    (cost, format!(
                        "Comprou {amount:.0} de {resource} de {} por {cost:.1} ouro (câmbio {exchange:.2}). A rota semanal está ativa.",
                        gs(&nb, "name", "vizinho")
                    ))
                } else if mode == "sell" {
                    pay(st, &[(resource, amount)])?;
                    let gold = amount * resource_price(st, resource) * exchange * bonus
                        / (1.0 + satiety / 200.0);
                    if gold > gf(&nb, "treasury", 0.0) {
                        add_res(st, resource, amount);
                        return Err(format!(
                            "O tesouro de {} ({:.0} moedas) não cobre essa venda ({gold:.0} ouro). Venda menos.",
                            gs(&nb, "name", "vizinho"), gf(&nb, "treasury", 0.0)
                        ));
                    }
                    add_res(st, "ouro", gold);
                    econ_cat(st, "comercio", gold);
                    add_stat(st, "goodsSoldGold", gold);
                    (gold, format!(
                        "Venda feita: {amount:.0} de {resource} para {} por {gold:.1} ouro (câmbio {exchange:.2}). A rota semanal está ativa.",
                        gs(&nb, "name", "vizinho")
                    ))
                } else {
                    return Err("Use mode buy (comprar) ou sell (vender).".into());
                };
                add_stat(st, "trades", 1.0);
                let mut nbs = arr_of(st, "neighbors");
                for n in nbs.iter_mut() {
                    if gf(n, "id", 0.0) as u32 == id {
                        sf(n, "relation", clamp(gf(n, "relation", 0.0) + if mode == "buy" { 1.0 } else { 2.0 }, -100.0, 100.0));
                        sf(n, "tradeSatiety", satiety + amount);
                        let treasury = gf(n, "treasury", 0.0);
                        sf(n, "treasury", (treasury + if mode == "buy" { gold } else { -gold }).max(0.0));
                    }
                }
                set_arr(st, "neighbors", nbs);
                return Ok(msg);
            }
            Ok(format!("Rota comercial aberta com {} (câmbio {exchange:.2}). Lucro em moedas toda semana — troque por ouro na Economia.", gs(&nb, "name", "vizinho")))
        }
        "mint" => {
            if count_buildings(st, "casa-moeda") < 1 && gf(st, "era", 0.0) < 3.0 {
                return Err("cunhar exige Casa da moeda (era Cidade)".into());
            }
            let gold = gf(&args, "gold", 20.0);
            pay(st, &[("ouro", gold)])?;
            let mut g = load_geo(st);
            let minted = geo::mint_coins(&mut g, PLAYER_CURRENCY, gold);
            store_geo(st, &g);
            if minted <= 0.0 {
                add_res(st, "ouro", gold);
                return Err("Ouro insuficiente para cunhar moedas.".into());
            }
            let moedas = gf(st, "moedas", 0.0);
            sf(st, "moedas", moedas + minted);
            econ_cat(st, "cunhagem", -gold);
            Ok(format!(
                "Cunhou {minted:.0} moedas com {gold:.0} ouro de lastro. Tesouro: {:.0} moedas (~{:.0} ouro); moeda forte melhora o câmbio.",
                gf(st, "moedas", 0.0), treasury_value(st)
            ))
        }
        "scout" => {
            pay(st, &[("ouro", 10.0)])?;
            let p = subm(st, "people");
            if gf(p, "scouts", 0.0) < 1.0 {
                sf(p, "scouts", 1.0);
            }
            if scout_once(st, msgs) {
                Ok("Batedor voltou com mapa novo.".into())
            } else {
                Ok("Batedor não achou nada novo por perto — avance a era/torre.".into())
            }
        }
        "recruit" => {
            if count_buildings(st, "quartel") < 1 && count_buildings(st, "centro-treinamento") < 1 {
                return Err("recrutar exige quartel ou centro de treinamento".into());
            }
            let count = clamp(gf(&args, "count", 3.0), 1.0, 20.0);
            pay(st, &[("ouro", count * 8.0), ("comida", count * 4.0)])?;
            econ_cat(st, "contratacao", -(count * 8.0));
            let soldiers = subm(subm(st, "people"), "soldiers");
            let cur = gf(soldiers, "recruta", 0.0);
            sf(soldiers, "recruta", cur + count);
            let cur_job = job(st, "soldados");
            sf(subm(st, "jobs"), "soldados", cur_job + count);
            Ok(format!("{count:.0} recrutas alistados. Centro de treinamento promove patentes."))
        }
        "event_choice" => {
            let choice = gf(&args, "choice", 0.0) as i64;
            let msg = apply_event_choice(st, choice)?;
            say(st, msgs, msg.clone());
            Ok(msg)
        }
        "found_daughter" => {
            let (cx, cy) = if args.num("cx").is_some() {
                (gf(&args, "cx", 0.0) as i64, gf(&args, "cy", 0.0) as i64)
            } else {
                chunk_of(gf(&args, "x", 0.0), gf(&args, "y", 0.0))
            };
            if gf(st, "era", 0.0) < 2.0 {
                return Err("cidade-filha abre na era Vila".into());
            }
            if claim_owner(st, cx, cy) != Some(PLAYER_ID) {
                return Err("A cidade-filha precisa ficar dentro do seu território. Abra uma estrada até lá.".into());
            }
            if chunk_land_fraction(st,cx,cy) < 0.45 || best_land_site(st,cx,cy).is_none() {
                return Err(perr("water", "Não há terra firme aqui para fundar a cidade. Escolha uma planície ou costa seca."));
            }
            pay(st, &[("ouro", 80.0), ("madeira", 60.0), ("comida", 50.0)])?;
            let mut g = load_geo(st);
            let founded = geo::found_daughter_city(
                &mut g, cx, cy, PLAYER_ID,
                Some(gf(&args, "taxRate", geo::DEFAULT_TAX_RATE)),
                Some(gf(&args, "population", 50.0)),
                gf(st, "totalDays", 0.0) as i64,
            );
            store_geo(st, &g);
            if founded.is_none() {
                return Err("Já existe uma cidade-filha nesta região.".into());
            }
            sf(st, "pop", (gf(st, "pop", 0.0) - 15.0).max(10.0));
            Ok("Cidade-filha fundada! Ela pagará impostos toda semana.".to_string())
        }
        "border_post" => {
            let (cx, cy) = if args.num("cx").is_some() {
                (gf(&args, "cx", 0.0) as i64, gf(&args, "cy", 0.0) as i64)
            } else {
                chunk_of(gf(&args, "x", 0.0), gf(&args, "y", 0.0))
            };
            if claim_owner(st, cx, cy) != Some(PLAYER_ID) {
                return Err("O posto precisa ficar dentro do seu território.".into());
            }
            if best_land_site(st,cx,cy).is_none() {
                return Err(perr("water", "posto precisa de terra firme — nada de posto no mar/rio"));
            }
            pay(st, &[("ouro", 30.0), ("madeira", 25.0), ("pedra", 25.0)])?;
            let mut g = load_geo(st);
            let post = geo::add_border_post(
                &mut g, cx, cy, PLAYER_ID,
                Some(gf(&args, "toll", geo::DEFAULT_TOLL)), Some(1.0),
            );
            store_geo(st, &g);
            if post.is_none() {
                return Err("não foi possível erguer o posto".into());
            }
            add_stat(st, "frontierDiscovery", 1.0);
            Ok("Posto de fronteira erguido! Ele cobrará pedágio das rotas.".to_string())
        }
        _other => Err("Isso não está disponível agora.".into()),
    }
}

// ----------------------------------------------------------------------- UI
// Layout é decisão Rust; Pixi só desenha. Nó:
// {id,kind,x,y,w,h,label,action,args,enabled,style} em px do viewport.

struct Ui {
    nodes: Vec<Value>,
    w: f64,
    h: f64,
}
impl Ui {
    fn node(&mut self, id: &str, kind: &str, x: f64, y: f64, w: f64, h: f64,
            label: &str, action: Option<&str>, args: Value, enabled: bool, style: &str) {
        self.nodes.push(obj(vec![
            ("id", txt(id)),
            ("kind", txt(kind)),
            ("x", num(x)), ("y", num(y)), ("w", num(w)), ("h", num(h)),
            ("label", txt(label)),
            ("action", action.map(txt).unwrap_or(Value::Null)),
            ("args", args),
            ("enabled", Value::Bool(enabled)),
            ("style", txt(style)),
        ]));
    }
    fn panel(&mut self, id: &str, x: f64, y: f64, w: f64, h: f64) {
        self.node(id, "panel", x, y, w, h, "", None, obj(vec![]), true, "inventory");
    }
    fn label(&mut self, id: &str, x: f64, y: f64, w: f64, h: f64, text: &str, style: &str) {
        self.node(id, "label", x, y, w, h, text, None, obj(vec![]), true, style);
    }
    fn button(&mut self, id: &str, x: f64, y: f64, w: f64, h: f64, text: &str,
              action: &str, args: Value, enabled: bool, style: &str) {
        self.node(id, "button", x, y, w, h.max(48.0), text, Some(action), args, enabled, style);
    }
    fn bar(&mut self, id: &str, x: f64, y: f64, w: f64, progress: f64, label: &str) {
        self.node(id, "bar", x, y, w, 14.0, label,
                  None, obj(vec![("progress", num(clamp(progress, 0.0, 1.0)))]), true, "xp");
    }
    fn queue_bar(&mut self, id: &str, x: f64, y: f64, w: f64, progress: f64,
                 label: &str, tooltip: &str) {
        self.node(id, "bar", x, y, w, 20.0, label, None,
                  obj(vec![("progress", num(clamp(progress, 0.0, 1.0))),
                           ("tooltip", txt(tooltip))]), true, "queue");
    }
}

struct Row {
    label: String,
    action: String,
    args: Value,
    enabled: bool,
    style: &'static str,
    tooltip: String,
}
fn row(label: String, action: &str, args: Value, enabled: bool) -> Row {
    let tooltip = label.clone();
    Row { label, action: action.into(), args, enabled, style: "slot", tooltip }
}
fn row_styled(label: String, action: &str, args: Value, enabled: bool,
              style: &'static str) -> Row {
    let tooltip = label.clone();
    Row { label, action: action.into(), args, enabled, style, tooltip }
}
fn tip(mut r: Row, tooltip: String) -> Row {
    r.tooltip = tooltip;
    r
}
/// Mescla chaves extras nos args sem apagar o contrato existente
/// (tool/type/kind/screen continuam exatamente como eram).
fn args_with(args: &Value, extra: Vec<(&str, Value)>) -> Value {
    let mut pairs: Vec<(String, Value)> = match args {
        Value::Obj(pairs) => pairs.clone(),
        _ => Vec::new(),
    };
    for (k, v) in extra {
        pairs.retain(|(key, _)| key != k);
        pairs.push((k.to_string(), v));
    }
    Value::Obj(pairs)
}
fn signed(v: f64) -> String {
    if v >= 0.0 { format!("+{v:.1}") } else { format!("{v:.1}") }
}
/// Taxa líquida/dia do recurso: fechamento de ontem quando existe;
/// antes disso, o fluxo parcial de hoje (rotulado como tal).
fn resource_rate(st: &Value, key: &str) -> (f64, &'static str) {
    let econ = st.get("economy").cloned().unwrap_or(Value::Null);
    let last = econ.get("lastDay").cloned().unwrap_or(Value::Null);
    if !last.is_null() {
        let flow_in = last.get("in").cloned().unwrap_or(Value::Null);
        let flow_out = last.get("out").cloned().unwrap_or(Value::Null);
        (gf(&flow_in, key, 0.0) - gf(&flow_out, key, 0.0), "ontem")
    } else {
        let flow_in = econ.get("flowIn").cloned().unwrap_or(Value::Null);
        let flow_out = econ.get("flowOut").cloned().unwrap_or(Value::Null);
        (gf(&flow_in, key, 0.0) - gf(&flow_out, key, 0.0), "hoje até agora")
    }
}
fn resource_icon(key: &str) -> &'static str {
    match key {
        "ouro" => "🪙", "comida" => "🍞", "madeira" => "🪵",
        "pedra" => "🪨", "ferro" => "⛏", "sementes" => "🌱",
        _ => "•",
    }
}
fn resource_tooltip(st: &Value, key: &str) -> String {
    let (rate, source) = resource_rate(st, key);
    if key == "ouro" {
        format!("Ouro: estoque {:.0} · taxa {}/dia ({source}) · imposto ~{:.1}/dia, salários {:.1}/dia, manutenção {:.1}/dia · tesouro {:.0} moedas (~{:.0} ouro) · dívida {:.0}/{:.0}",
            res(st, key), signed(rate), daily_tax_expected(st), daily_wages(st),
            daily_upkeep(st), gf(st, "moedas", 0.0), treasury_value(st),
            debt(st), credit_limit(st))
    } else {
        format!("{}: estoque {:.0} (alvo {:.0}) · taxa {}/dia ({source}) · vende a {:.2} e compra a {:.2} ouro/un no mercado",
            key, res(st, key), target_stock(st, key), signed(rate),
            resource_price(st, key), buy_price(st, key))
    }
}
/// Badges numeradas só de pendência real do estado (nada inventado):
/// carta esperando, obras na fila, alertas do reino (moradia cheia,
/// comida curta, esperança baixa, defesa fraca já na Aldeia),
/// vizinhos hostis (relação <= -50 recusa comércio) e economia em
/// austeridade/dívida pesada. Lei/pesquisa disponíveis NÃO viram
/// badge: são opção permanente, não pendência — badge eterno é ruído.
fn badge_for(st: &Value, id: &str) -> (i64, String) {
    match id {
        "cards" => {
            if matches!(st.get("pendingEvent"), None | Some(Value::Null)) {
                (0, "nenhuma carta esperando".into())
            } else {
                (1, "1 carta esperando decisão".into())
            }
        }
        "build" => {
            let n = arr_of(st, "buildings").iter()
                .filter(|b| gf(b, "progress", 0.0) < 1.0).count() as i64;
            (n, format!("{n} obra(s) em andamento na fila"))
        }
        "kingdom" => {
            let mut reasons: Vec<String> = Vec::new();
            if free_housing(st) <= 0.0 {
                reasons.push("moradia cheia: construa casas p/ contratar".into());
            }
            let food_days = res(st, "comida")
                / (gf(st, "pop", 0.0) * rules::FOOD_PER_POP_DAY).max(0.01);
            if food_days < 10.0 {
                reasons.push(format!("comida p/ só {food_days:.0} dias"));
            }
            if gf(st, "hope", 50.0) < 35.0 {
                reasons.push(format!("esperança baixa ({:.0}%)", gf(st, "hope", 0.0)));
            }
            if gf(st, "era", 0.0) >= 1.0 && defense_score(st) < 3.0 {
                reasons.push(format!("defesa fraca ({:.0}): recrute ou levante muralha/torre", defense_score(st)));
            }
            (reasons.len() as i64, reasons.join(" · "))
        }
        "world" => {
            let hostile: Vec<String> = arr_of(st, "neighbors").iter()
                .filter(|nb| gf(nb, "relation", 0.0) <= geo::TRADE_MIN_RELATION)
                .map(|nb| gs(nb, "name", "vizinho").to_string()).collect();
            (hostile.len() as i64,
             if hostile.is_empty() { "nenhum vizinho hostil".into() }
             else { format!("vizinho(s) hostil(is): {}", hostile.join(", ")) })
        }
        "economy" | "more" => {
            let mut reasons: Vec<String> = Vec::new();
            if econ_f(st, "austerity", 0.0) > 0.5 {
                reasons.push(format!("austeridade: dívida {:.0} acima do limite {:.0}",
                    debt(st), credit_limit(st)));
            } else if debt(st) > 0.0 && res(st, "ouro") < debt(st) * 0.25 {
                reasons.push(format!("dívida {:.0} com caixa baixo ({:.0} ouro)",
                    debt(st), res(st, "ouro")));
            }
            (reasons.len() as i64, reasons.join(" · "))
        }
        _ => (0, String::new()),
    }
}
fn tab_args(st: &Value, id: &str, name: &str) -> Value {
    let (badge, reason) = badge_for(st, id);
    let tooltip = if badge > 0 {
        format!("{name} — {reason}")
    } else {
        format!("{name} — {reason}")
    };
    obj(vec![("screen", txt(id)), ("badge", num(badge as f64)),
             ("badgeReason", txt(&reason)), ("tooltip", txt(&tooltip))])
}
/// Tooltip detalhada das linhas relevantes (produção/custo/efeito),
/// gerada do estado real quando a linha não traz a sua.
fn enrich_tooltip(st: &Value, r: &Row) -> String {
    if r.tooltip != r.label {
        return r.tooltip.clone();
    }
    let kind = r.args.get("args").map(|a| gs(a, "kind", "")).unwrap_or("");
    let inner = r.args.get("args").cloned().unwrap_or(Value::Null);
    match (r.action.as_str(), kind) {
        ("action", "hire") => {
            let j = gs(&inner, "job", "auto");
            let job_id = if j == "auto" { suggested_job(st) } else { j };
            let (gold, food) = hire_cost(st, job_id);
            format!("Contratar {}: {gold:.0} ouro + {food:.0} comida · {} · vagas em casas: {:.0} · trabalhando agora: {:.0}",
                job_name(job_id).to_lowercase(), job_desc(job_id),
                free_housing(st), job(st, job_id))
        }
        ("action", "jobs") => format!("Mover morador: sem custo · {} · trabalhando: {:.0} de {:.0} moradores",
            job_desc(gs(&inner, "job", "")), assigned_workers(st), gf(st, "pop", 0.0)),
        ("action", "law") => format!("Lei: assinar custa 15 ouro, efeito permanente · caixa {:.0} ouro", res(st, "ouro")),
        ("action", "research") => {
            let cur = st.get("research").cloned().unwrap_or(Value::Null);
            if cur.is_null() {
                "Pesquisa: 30 ouro p/ começar · escribas e escola/biblioteca aceleram · progresso aparece na fila da HUD".into()
            } else {
                format!("Pesquisa em andamento: {:.0}/{:.0} — começar outra substitui a fila", gf(&cur, "progress", 0.0), gf(&cur, "cost", 36.0))
            }
        }
        ("action", "recruit") => format!("Recrutar 3 soldados: 24 ouro + 12 comida (8 ouro + 4 comida cada), na hora, sem fila · defesa atual {:.0} · salário de soldado entra na folha diária",
            defense_score(st)),
        ("action", "market") => {
            let res_id = gs(&inner, "resource", "");
            format!("Mercado interno de {res_id}: estoque {:.0} (alvo {:.0}) · vende a {:.2}, compra a {:.2} ouro/un · preço muda com escassez, estação e clima",
                res(st, res_id), target_stock(st, res_id),
                resource_price(st, res_id), buy_price(st, res_id))
        }
        ("action", "tax") => format!("Imposto: ~{:.1} ouro/dia no nível atual · alto rende mais e pesa na esperança/aprovação", daily_tax_expected(st)),
        ("action", "wages") => format!("Salários: {:.1} ouro/dia · generosos sobem a produtividade, apertados derrubam", daily_wages(st)),
        ("action", "ration") => format!("Ração: {:.1} comida/dia p/ {:.0} moradores · farta anima, apertada economiza e entristece",
            gf(st, "pop", 0.0) * rules::FOOD_PER_POP_DAY, gf(st, "pop", 0.0)),
        ("action", "loan") => format!("Empréstimo: +100 ouro, dívida sobe 102 (taxa 2%) e rende juros de 0,15%/dia · crédito livre {:.0}",
            (credit_limit(st) - debt(st)).max(0.0)),
        ("action", "repay") => format!("Pagar dívida: deve {:.0} de limite {:.0} · caixa {:.0} ouro", debt(st), credit_limit(st), res(st, "ouro")),
        ("action", "exchange_coins") => format!("Câmbio: 100 moedas viram ~{:.1} ouro (moeda vale {:.3}) · tesouro {:.0} moedas",
            100.0 * coin_value(st) * 0.92, coin_value(st), gf(st, "moedas", 0.0)),
        ("action", "mint") => format!("Cunhar: 20 ouro viram moedas do tesouro (vale {:.3} ouro cada) · tesouro {:.0} moedas",
            coin_value(st), gf(st, "moedas", 0.0)),
        ("action", "trade") => "Comércio com vizinho: preço interno × câmbio do vizinho · rota ativa paga pedágio em postos de fronteira".into(),
        ("action", "diplomacy") => match gs(&inner, "mode", "") {
            "gift" => "Presente: 40 ouro, relação melhora na hora".into(),
            "pact" => "Pacto de não-agressão: sem custo, exige relação não-hostil".into(),
            "alliance" => "Aliança: 80 ouro e relação 40+ · aliado ajuda na defesa".into(),
            _ => r.label.clone(),
        },
        ("action", "scout") => "Batedor: 10 ouro p/ revelar mapa e talvez descobrir vizinho/bioma novo".into(),
        ("action", "auto_assign") => format!("Atribuir livres: {:.0} moradores sem ofício de {:.0} · grátis, usa o ofício mais necessário",
            (gf(st, "pop", 0.0) - assigned_workers(st)).max(0.0), gf(st, "pop", 0.0)),
        ("screen", _) => {
            let target = gs(&r.args, "screen", "");
            let (badge, reason) = badge_for(st, target);
            if badge > 0 { format!("{} — {reason}", r.label) } else { r.label.clone() }
        }
        ("save", _) => "Salvar o reino neste aparelho".into(),
        ("load", _) => "Carregar o save deste aparelho (substitui o reino atual)".into(),
        ("export_save", _) => "Exportar save como arquivo p/ guardar ou levar p/ outro aparelho".into(),
        ("import_save", _) => "Importar save de arquivo (substitui o reino atual)".into(),
        ("photo", _) => "Foto do reino: PNG do mapa sem interface".into(),
        ("map_big", _) => "Mapa grande: visão ampla do território e dos vizinhos".into(),
        _ => r.label.clone(),
    }
}
/// Fila visível na HUD: obras em andamento + pesquisa. Recrutamento
/// é instantâneo neste jogo (sem fila), então não inventa barra.
fn queue_items(st: &Value) -> Vec<(String, String, f64, String)> {
    let mut items = Vec::new();
    let buildings = arr_of(st, "buildings");
    let unfinished: Vec<&Value> = buildings.iter()
        .filter(|b| gf(b, "progress", 0.0) < 1.0).collect();
    let builders = job(st, "construtores");
    for (i, b) in unfinished.iter().enumerate() {
        let ty = gs(b, "type", "");
        let progress = gf(b, "progress", 0.0);
        let days = building_def(ty).map(|d| d.days).unwrap_or(6.0);
        let eta = if builders > 0.0 {
            format!("~{:.0} dia(s) restantes com {:.0} construtor(es) dividindo {} obra(s)",
                (1.0 - progress) * days * unfinished.len() as f64 / builders,
                builders, unfinished.len())
        } else {
            "parada: nenhum construtor trabalhando".to_string()
        };
        items.push((
            format!("queue-build-{i}"),
            format!("🔨 {} {:.0}%", building_name(ty), progress * 100.0),
            progress,
            format!("Obra: {} · {:.0}% pronta · {eta}", building_name(ty), progress * 100.0),
        ));
    }
    let research = st.get("research").cloned().unwrap_or(Value::Null);
    if !research.is_null() {
        let id = gs(&research, "id", "");
        let name = catalog::TECHS.iter().find(|e| e.id == id)
            .map(|e| e.name).unwrap_or("pesquisa");
        let progress = gf(&research, "progress", 0.0) / gf(&research, "cost", 36.0).max(1.0);
        items.push((
            "queue-research".to_string(),
            format!("🔬 {name} {:.0}%", progress * 100.0),
            progress,
            format!("Pesquisa: {name} · {:.0}/{:.0} · escribas e escola/biblioteca aceleram",
                gf(&research, "progress", 0.0), gf(&research, "cost", 36.0)),
        ));
    }
    items
}

/// Geometria compartilhada HUD/painel/doca: uma fonte só p/ nada
/// se sobrepor. Barra de recursos sticky (48px, 1 linha) no topo,
/// relógio+velocidades logo abaixo dela, painel lateral direito
/// (300–340px; celular min(340, vw-56) deixando faixa de mapa
/// clicável à esquerda), doca de abas embaixo e, na tela build,
/// doca de cards acima da doca de abas. Sem backdrop: o mapa fora
/// do painel continua visível e clicável (renderer fecha no toque
/// fora; nenhum nó modal-backdrop é emitido).
fn dock_geom(vw: f64, vh: f64) -> (f64, f64, f64, f64, f64) {
    let phone = vw < 600.0;
    let slot = if phone { ((vw - 16.0) / 5.0).clamp(54.0, 64.0) } else { 68.0 };
    let dock_w = slot * 5.0 + 12.0;
    let dock_h = slot + 12.0;
    ((vw - dock_w) / 2.0, vh - dock_h - 6.0, dock_w, dock_h, slot)
}
fn panel_geom(vw: f64, vh: f64, screen: &str, queue_len: usize)
    -> Option<(f64, f64, f64, f64)>
{
    if matches!(screen, "game" | "build" | "home" | "create") {
        return None;
    }
    let phone = vw < 600.0;
    let w = if phone { 340.0_f64.min(vw - 56.0) } else { 340.0 };
    let x = vw - w - 8.0;
    let y = 112.0; // abaixo da barra sticky + relógio/velocidades
    let (_, dock_y, _, _, _) = dock_geom(vw, vh);
    // Celular: reserva a faixa do objetivo (+ fila) acima da doca,
    // p/ HUD continuar visível sem cobrir o painel.
    let reserve = if phone {
        72.0 + queue_len.min(2) as f64 * 24.0
    } else {
        0.0
    };
    let bottom = dock_y - 8.0 - reserve;
    Some((x, y, w, (bottom - y).max(240.0)))
}
fn build_dock_geom(vw: f64, vh: f64) -> (f64, f64, f64, f64, f64) {
    let card = if vw < 600.0 { 76.0 } else { 88.0 };
    let h = 48.0 + card + 16.0;
    let (_, dock_y, _, _, _) = dock_geom(vw, vh);
    (8.0, dock_y - 8.0 - h, vw - 16.0, h, card)
}

/// Painel lateral compacto (não modal): título + X fixos, abas com
/// badge, linhas paginadas em 1 coluna e rodapé com altura própria.
/// HUD (barra/doca/objetivo) continua emitido e fora do painel.
fn menu(ui: &mut Ui, st: &Value, screen: &str, title: &str, rows: Vec<Row>,
        page: usize, footer: Option<&str>) {
    let queue_len = queue_items(st).len();
    let Some((x, y, mw, mh)) = panel_geom(ui.w, ui.h, screen, queue_len) else {
        return;
    };
    ui.node("menu", "panel", x, y, mw, mh, "", None,
            obj(vec![("anchor", txt("right")), ("mapClickable", Value::Bool(true)),
                     ("tooltip", txt(title))]), true, "side-panel");
    ui.label("menu-title", x + 14.0, y + 6.0, mw - 80.0, 42.0, title, "menu-title");
    ui.button("menu-close", x + mw - 60.0, y + 4.0, 52.0, 52.0, "✕", "close",
              obj(vec![("tooltip", txt("Fechar painel (o mapa continua clicável fora dele)"))]),
              true, "danger");
    let active_tab = match screen {
        "settings" | "summary" => "more",
        "economy" => "kingdom",
        other => other,
    };
    let menu_tabs = [("build", "Construir"), ("kingdom", "Reino"),
        ("world", "Mundo"), ("cards", "Cartas"), ("more", "Mais")];
    let tab_w = (mw - 28.0 - 32.0) / 5.0;
    for (i, (id, label)) in menu_tabs.iter().enumerate() {
        ui.button(&format!("menu-tab-{id}"),
            x + 14.0 + i as f64 * (tab_w + 8.0), y + 56.0, tab_w, 52.0,
            label, "screen", tab_args(st, id, label), true,
            if active_tab == *id { "active" } else { "tab" });
    }
    ui.node("menu-rule", "bar", x + 14.0, y + 114.0, mw - 28.0, 3.0, "",
            None, obj(vec![("progress", num(1.0))]), true, "menu-rule");
    let list_y = y + 122.0;
    let footer_h = if footer.is_some() { 46.0 } else { 0.0 };
    let nav_h = 62.0;
    let list_h = (mh - 122.0 - nav_h - footer_h).max(56.0);
    let row_h = 58.0;
    let rows_per_page = ((list_h / row_h).floor() as usize).max(1);
    let pages = ((rows.len() + rows_per_page - 1) / rows_per_page).max(1);
    let page = page.min(pages - 1);
    let slot_w = mw - 28.0;
    for (i, r) in rows.iter().skip(page * rows_per_page).take(rows_per_page).enumerate() {
        let tooltip = enrich_tooltip(st, r);
        let mut extra = vec![("tooltip", txt(&tooltip))];
        // Linha que abre tela com pendência carrega a badge dela
        // (ex.: Economia dentro de Reino/Mais).
        if r.action == "screen" {
            let target = gs(&r.args, "screen", "");
            let (badge, reason) = badge_for(st, target);
            extra.push(("badge", num(badge as f64)));
            extra.push(("badgeReason", txt(&reason)));
        }
        ui.button(
            &format!("row-{i}"),
            x + 14.0,
            list_y + i as f64 * row_h,
            slot_w,
            52.0,
            &r.label,
            &r.action,
            args_with(&r.args, extra),
            r.enabled,
            r.style,
        );
    }
    if let Some(text) = footer {
        ui.label("menu-footer", x + 14.0, y + mh - nav_h - footer_h + 2.0,
                 mw - 28.0, footer_h - 6.0, text, "tooltip");
    }
    let nav_y = y + mh - nav_h + 6.0;
    let nav_w = 104.0;
    ui.button("page-prev", x + 14.0, nav_y, nav_w, 50.0, "◀ Antes", "page",
              obj(vec![("page", num(page.saturating_sub(1) as f64)),
                       ("tooltip", txt("Página anterior do painel"))]),
              page > 0, "tab");
    ui.label("page-info", x + mw / 2.0 - 44.0, nav_y + 7.0, 88.0, 36.0,
             &format!("{}/{pages}", page + 1), "page-info");
    ui.button("page-next", x + mw - nav_w - 14.0, nav_y, nav_w, 50.0, "Depois ▶", "page",
              obj(vec![("page", num((page + 1).min(pages - 1) as f64)),
                       ("tooltip", txt("Próxima página do painel"))]),
              page + 1 < pages, "tab");
}

/// Doca inferior de construção: cards quadrados grandes paginados,
/// hover sobe (args.hover/hoverRaise p/ o renderer) e custo no
/// card + tooltip detalhada. Não é painel lateral nem modal.
fn build_dock(ui: &mut Ui, st: &Value, page: usize) {
    let (x, y, w, h, card) = build_dock_geom(ui.w, ui.h);
    let rows = build_rows(st);
    ui.node("build-dock", "panel", x, y, w, h, "", None,
            obj(vec![("anchor", txt("bottom")), ("mapClickable", Value::Bool(true)),
                     ("tooltip", txt("Construir: escolha um card, toque ou arraste no mapa e confirme. A grade só aparece enquanto você constrói."))]),
            true, "build-dock");
    ui.label("build-title", x + 12.0, y + 4.0, 132.0, 42.0, "🔨 Construir", "menu-title");
    let per_page = (((w - 24.0 + 8.0) / (card + 8.0)).floor() as usize).max(1);
    let pages = ((rows.len() + per_page - 1) / per_page).max(1);
    let page = page.min(pages - 1);
    // Cabeçalho à direita: paginação + fechar, alvos >= 48.
    let close_x = x + w - 56.0;
    ui.button("menu-close", close_x, y + 2.0, 48.0, 48.0, "✕", "close",
              obj(vec![("tooltip", txt("Fechar a doca de construção"))]), true, "danger");
    ui.button("page-next", close_x - 56.0, y + 2.0, 48.0, 48.0, "▶", "page",
              obj(vec![("page", num((page + 1).min(pages - 1) as f64)),
                       ("tooltip", txt("Mais construções"))]),
              page + 1 < pages, "tab");
    ui.label("page-info", close_x - 104.0, y + 8.0, 48.0, 36.0,
             &format!("{}/{pages}", page + 1), "page-info");
    ui.button("page-prev", close_x - 152.0, y + 2.0, 48.0, 48.0, "◀", "page",
              obj(vec![("page", num(page.saturating_sub(1) as f64)),
                       ("tooltip", txt("Construções anteriores"))]),
              page > 0, "tab");
    for (i, r) in rows.iter().skip(page * per_page).take(per_page).enumerate() {
        ui.button(
            &format!("build-card-{i}"),
            x + 12.0 + i as f64 * (card + 8.0),
            y + 54.0,
            card,
            card,
            &r.label,
            &r.action,
            args_with(&r.args, vec![("tooltip", txt(&r.tooltip))]),
            r.enabled,
            r.style,
        );
    }
}

fn hud(ui: &mut Ui, st: &Value, screen: &str, speed: f64) {
    let (vw, vh) = (ui.w, ui.h);
    let phone = vw < 600.0;
    let queue = queue_items(st);
    let panel = panel_geom(vw, vh, screen, queue.len());
    let (dock_x, dock_y, dock_w, dock_h, slot) = dock_geom(vw, vh);

    // 1) Barra de recursos sticky: 1 linha de 48px no topo, sempre
    // visível (inclusive com painel/doca abertos). Ícone+estoque no
    // chip; taxa/estoque/alvo/preço na tooltip (args).
    ui.node("hud-top", "panel", 0.0, 0.0, vw, 48.0, "", None,
            obj(vec![("sticky", Value::Bool(true)),
                     ("tooltip", txt(&format!("{} · {} · {} · moradores {:.0}/{:.0} · esperança {:.0}% · aprovação {:.0}%",
                        gs(st, "kingdom", "Reino"),
                        ERA_NAMES[(gf(st, "era", 0.0) as usize).min(5)],
                        date_label(st), gf(st, "pop", 0.0), housing_cap(st),
                        gf(st, "hope", 0.0), gf(st, "approval", 0.0))))]),
            true, "resource-bar");
    let chip_w = ((vw - 56.0) / 6.0).min(132.0);
    for (i, key) in RESOURCE_IDS.iter().enumerate() {
        let (rate, _) = resource_rate(st, key);
        ui.button(&format!("res-{key}"), 4.0 + i as f64 * chip_w, 0.0, chip_w - 2.0, 48.0,
            &format!("{} {:.0}", resource_icon(key), res(st, key)),
            "noop",
            obj(vec![("resource", txt(key)), ("stock", num(res(st, key))),
                     ("value", num(res(st, key))),
                     ("cap", num(if *key == "comida" { food_cap_total(st) } else { target_stock(st, key) })),
                     ("full", Value::Bool(*key == "comida" && res(st, key) >= food_cap_total(st))),
                     ("rate", num(rate)), ("tooltip", txt(&resource_tooltip(st, key)))]),
            true, "resource");
    }
    // Título só quando sobra barra (desktop): celular/tablet a
    // barra é dos recursos; reino/data vivem nas tooltips/relógio.
    let chips_end = 4.0 + 6.0 * chip_w;
    if vw - 56.0 - chips_end >= 180.0 {
        ui.label("hud-title", chips_end + 8.0, 8.0, vw - 56.0 - chips_end - 8.0, 32.0,
            &format!("{} · {}", gs(st, "kingdom", "Reino"),
                     ERA_NAMES[(gf(st, "era", 0.0) as usize).min(5)]), "hud-title");
    }
    // 10) Engrenagem de configurações no topo, alvo 48×48.
    ui.button("settings-gear", vw - 48.0, 0.0, 48.0, 48.0, "⚙", "screen",
              obj(vec![("screen", txt("settings")), ("badge", num(0.0)),
                       ("tooltip", txt("Configurações: qualidade, áudio, salvamento automático, exportar/importar save"))]),
              true, if screen == "settings" { "active" } else { "tab" });

    // 7) Relógio + pausa/velocidades juntos, canto superior direito
    // logo abaixo da barra; com painel em tablet/PC o conjunto
    // desliza p/ esquerda do painel (nunca por baixo dele).
    let clock_w = if phone { 96.0 } else { 150.0 };
    let speeds = [("⏸", 0.0), ("▶", 1.0), ("x4", 4.0), ("x12", 12.0), ("x30", 30.0)];
    let cluster_w = clock_w + 5.0 * 48.0 + 36.0;
    let cluster_x = match panel {
        Some((px, _, _, _)) if !phone => px - cluster_w - 8.0,
        _ => vw - cluster_w - 8.0,
    };
    let cluster_y = 52.0;
    ui.node("speed-panel", "panel", cluster_x, cluster_y, cluster_w, 56.0, "", None,
            obj(vec![("tooltip", txt(&format!("Relógio e velocidade · {}", date_label(st))))]),
            true, "speed-panel");
    ui.node("hud-clock", "label", cluster_x + 6.0, cluster_y + 4.0, clock_w, 48.0,
            &format!("🕐 {}", clock_label(gf(st, "hour", DAY_START_HOUR))),
            None,
            obj(vec![("tooltip", txt(&format!("{} · {} · velocidade atual {}",
                date_label(st),
                st.get("weather").map(|x| gs(x, "label", "Sol")).unwrap_or("Sol"),
                if speed == 0.0 { "pausado".to_string() } else { format!("x{speed:.0}") })))]),
            true, "hud-clock");
    for (i, (label, value)) in speeds.iter().enumerate() {
        ui.button(&format!("speed-{i}"),
            cluster_x + clock_w + 10.0 + i as f64 * 50.0, cluster_y + 4.0, 48.0, 48.0,
            label, "speed",
            obj(vec![("value", num(*value)),
                     ("tooltip", txt(&if *value == 0.0 {
                         "Pausar o tempo".to_string()
                     } else {
                         format!("Velocidade x{value:.0} (1 dia = {:.0}s em x1)", DAY_LENGTH_SECONDS)
                     }))]),
            true, if (speed - value).abs() < 0.01 { "active" } else { "mc" });
    }

    // Objetivo + fila (3) sem sobrepor painel/doca de construção:
    // coluna esquerda em tablet/PC e no jogo; faixa acima da doca
    // no celular com painel e acima da doca de cards no build.
    let next = st.get("nextStep").cloned().unwrap_or(Value::Null);
    let (obj_x, obj_y, obj_w) = if screen == "build" {
        let (_, build_y, _, _, _) = build_dock_geom(vw, vh);
        (8.0, build_y - 72.0, 420.0_f64.min(vw - 16.0))
    } else if panel.is_some() && phone {
        (8.0, dock_y - 64.0, vw - 16.0)
    } else if let Some((px, _, _, _)) = panel {
        (8.0, 112.0, 340.0_f64.min(px - 16.0))
    } else {
        (8.0, 112.0, 340.0_f64.min(vw - 16.0))
    };
    if !next.is_null() {
        ui.button("next-step", obj_x, obj_y, obj_w, 48.0,
            &format!("{} — {}", gs(&next, "title", ""), gs(&next, "hint", "")),
            "next_step",
            obj(vec![("target", txt(gs(&next, "action", "build"))),
                     ("tooltip", txt(&format!("Próximo passo: {} — {} ({:.0}%)",
                        gs(&next, "title", ""), gs(&next, "hint", ""),
                        gf(&next, "progress", 0.0) * 100.0)))]),
            true, "objective");
        ui.bar("next-step-bar", obj_x + 8.0, obj_y + 50.0, obj_w - 16.0,
               gf(&next, "progress", 0.0), "");
    }
    let queue_cap = if panel.is_some() && phone { 2 } else { 3 };
    let shown = queue.len().min(queue_cap);
    if shown > 0 {
        let above = screen == "build" || (panel.is_some() && phone);
        let queue_y = if above {
            obj_y - 8.0 - shown as f64 * 24.0
        } else {
            obj_y + 68.0
        };
        for (i, (id, label, progress, tooltip)) in queue.iter().take(shown).enumerate() {
            let extra = if i == shown - 1 && queue.len() > shown {
                format!(" · +{} na fila (badge da aba Construir)", queue.len() - shown)
            } else {
                String::new()
            };
            ui.queue_bar(id, obj_x, queue_y + i as f64 * 24.0, obj_w, *progress,
                         label, &format!("{tooltip}{extra}"));
        }
    }

    // Doca de abas inferior, sempre visível, com badge numérica.
    ui.panel("dock", dock_x, dock_y, dock_w, dock_h);
    let tabs = [("build", "🔨\nConstruir"), ("kingdom", "👑\nReino"),
                ("world", "🗺\nMundo"), ("cards", "🃏\nCartas"), ("more", "☰\nMais")];
    for (i, (id, label)) in tabs.iter().enumerate() {
        let name = label.split('\n').nth(1).unwrap_or(label);
        ui.button(&format!("tab-{id}"), dock_x + 6.0 + i as f64 * slot, dock_y + 6.0,
            slot - 3.0, slot, label, "screen", tab_args(st, id, name), true,
            if screen == *id { "active" } else { "tab" });
    }
}

fn building_icon(id: &str) -> &'static str {
    match id {
        "casa" => "🏠", "campo" => "🌾", "cerca" => "🚧", "poco" => "💧",
        "celeiro" => "🏚", "lenhadora" => "🪓", "pedreira" => "⛏",
        "curral" => "🐄", "taverna" => "🍺", "mercado" => "⚖",
        "praca-fonte" => "⛲", "forja" => "⚒", "quartel" => "🛡",
        "torre" => "🗼", "muralha" => "🧱", "portao-muralha" => "🚪",
        "templo" => "🕯", "escola" => "🎓", "centro-treinamento" => "⚔",
        "posto-fronteira" => "🛂", "armazem" => "📦", "biblioteca" => "📚",
        "hospital" => "🏥", "casa-moeda" => "🪙",
        _ => "🔨",
    }
}
/// O que a construção produz/faz, p/ tooltip do card (dados reais
/// das mecânicas: defesa, estoque, ofícios destravados etc.).
fn building_production(id: &str) -> &'static str {
    match id {
        "casa" => "moradia p/ uma família: sem casa livre não contrata morador novo",
        "poco" => "água perto das casas: esperança e saúde do bairro",
        "celeiro" => "guarda comida: sobe o teto de estoque de comida",
        "lenhadora" => "produção: lenhadores rendem mais madeira/dia",
        "pedreira" => "produção: mineiros extraem pedra e minério (ferro)",
        "curral" => "rebanho maior: vaqueiros cuidam e capturam animais do cercado",
        "taverna" => "esperança: povo descansa e a aprovação respira",
        "mercado" => "comércio: destrava comerciantes, compra/venda interna e ouro/dia",
        "praca-fonte" => "esperança e aprovação; destrava sacerdotes",
        "forja" => "produção: ferreiros forjam barras (ouro) — destrava ferreiros",
        "quartel" => "recruta soldados (defesa) — destrava soldados",
        "torre" => "defesa +1,5 e vigia: explora mais longe, recua a névoa",
        "muralha" => "defesa +0,8 por trecho; feche o anel com portão",
        "portao-muralha" => "defesa +0,8 e passagem na muralha onde cruza a estrada",
        "templo" => "fé e esperança; destrava sacerdotes",
        "escola" => "pesquisa rápida; destrava professores",
        "centro-treinamento" => "patentes militares: soldados promovem e defendem mais",
        "posto-fronteira" => "pedágio em moedas nas rotas que cruzam a fronteira",
        "armazem" => "estoque geral: +300 de teto de comida e guarda excedente",
        "biblioteca" => "prestígio e pesquisa; destrava professores",
        "hospital" => "menos mortes: população cresce com segurança",
        "casa-moeda" => "cunhar moedas do tesouro a partir de ouro",
        _ => "construção do reino",
    }
}
fn cost_short(costs: &[(&str, f64)]) -> String {
    if costs.is_empty() {
        return "grátis".into();
    }
    costs.iter().map(|(k, v)| format!("{v:.0}{}", resource_icon(k)))
        .collect::<Vec<_>>().join(" ")
}
fn cost_obj(costs: &[(&str, f64)]) -> Value {
    obj(costs.iter().map(|(k, v)| (*k, num(*v))).collect())
}
fn build_card(st: &Value, label: String, args: Value, enabled: bool,
              tooltip: String, costs: &[(&str, f64)]) -> Row {
    let affordable = costs.iter().all(|(k, v)| res(st, k) >= *v);
    tip(row_styled(label, "tool",
        args_with(&args, vec![
            ("cost", cost_obj(costs)),
            ("affordable", Value::Bool(affordable)),
            ("hover", txt("raise")),
            ("hoverRaise", num(12.0)),
        ]), enabled, "build-card"), tooltip)
}

fn build_rows(st: &Value) -> Vec<Row> {
    let era = gf(st, "era", 0.0);
    let mut rows = vec![
        build_card(st, "🌾 Campo\n5🪵 4🌱".into(),
            obj(vec![("tool", txt("field"))]), true,
            format!("Campo: arraste um retângulo na grade em solo fértil perto de água · custo 5 madeira + 4 sementes · produção: colheita ~95 × fertilidade × área por estação (agricultores plantam e colhem) · você tem {:.0} madeira e {:.0} sementes",
                res(st, "madeira"), res(st, "sementes")),
            &[("madeira", 5.0), ("sementes", 4.0)]),
        build_card(st, format!("🧱 Muro\n6🪨 1🪵{}", if era >= 1.0 { "" } else { " 🔒" }),
            obj(vec![("tool", txt("wall"))]), era >= 1.0,
            format!("Muro: arraste na grade, portão onde cruza estrada · custo 6 pedra + 1 madeira por trecho · defesa sobe com o anel fechado{}",
                if era >= 1.0 { "".to_string() } else { format!(" · 🔒 abre na era Aldeia (você é {})", ERA_NAMES[(era as usize).min(5)]) }),
            &[("pedra", 6.0), ("madeira", 1.0)]),
        build_card(st, "🧨 Demolir\ngrátis".into(),
            obj(vec![("tool", txt("demolish"))]), true,
            "Demolir: toque em prédio, campo, estrada, cerca ou muro p/ remover (sem custo, sem reembolso)".into(),
            &[]),
        build_card(st, "👆 Selecionar\ngrátis".into(),
            obj(vec![("tool", txt("select"))]), true,
            "Selecionar: toque no mapa p/ ver detalhes do que já existe · sem custo".into(),
            &[]),
        build_card(st, "🛤 Estrada\n2🪵/trecho".into(),
            obj(vec![("tool", txt("road"))]), true,
            format!("Estrada: amplia o território e recua a névoa · custo 2 madeira por trecho (ponte sobre rio: +8 madeira +5 pedra) · NPCs andam mais rápido nela · você tem {:.0} madeira",
                res(st, "madeira")),
            &[("madeira", 2.0)]),
        build_card(st, "🚧 Cerca\n3🪵/trecho".into(),
            obj(vec![("tool", txt("fence"))]), true,
            format!("Cerca: feche o cercado do rebanho · custo 3 madeira por trecho · animal doméstico só aparece com cercado fechado (vaqueiros capturam) · você tem {:.0} madeira",
                res(st, "madeira")),
            &[("madeira", 3.0)]),
        build_card(st, "🚪 Portão\n3🪵/trecho".into(),
            obj(vec![("tool", txt("fence-gate"))]), true,
            "Portão de cerca: segura os animais e deixa os aldeões passarem · custo 3 madeira por trecho".into(),
            &[("madeira", 3.0)]),
    ];
    for def in BUILDINGS {
        let era_ok = era >= def.era as f64;
        let costs = cost_of(def);
        let afford = costs.iter().all(|(k, v)| res(st, k) >= *v);
        let missing: Vec<String> = costs.iter()
            .filter(|(k, v)| res(st, k) < *v)
            .map(|(k, v)| format!("faltam {:.0} {k}", v - res(st, k))).collect();
        let lock = if era_ok { String::new() } else { format!(" 🔒{}", ERA_NAMES[def.era as usize]) };
        let tooltip = format!("{} — {} · {} · custo {} · obra de {:.0} dia(s) (construtores dividem o esforço; progresso na fila da HUD) · era {}{} · já tem {} pronta(s){}",
            building_name(def.id), def.desc, building_production(def.id), cost_label(&costs),
            def.days, ERA_NAMES[def.era as usize], lock,
            count_buildings(st, def.id),
            if missing.is_empty() { String::new() } else { format!(" · {}", missing.join(", ")) });
        rows.push(build_card(st,
            format!("{} {}\n{}{}", building_icon(def.id), building_name(def.id),
                    cost_short(&costs), if era_ok { "" } else { " 🔒" }),
            obj(vec![("tool", txt("build")), ("type", txt(def.id))]),
            era_ok && afford, tooltip, &costs));
    }
    rows
}

fn kingdom_rows(st: &Value) -> Vec<Row> {
    let mut rows = Vec::new();
    let era = gf(st, "era", 0.0) as usize;
    rows.push(row(
        format!("Era {} · aprovação {:.0}% · esperança {:.0}% · moradia {:.0}/{:.0}",
                ERA_NAMES[era.min(5)], gf(st, "approval", 0.0), gf(st, "hope", 0.0),
                gf(st, "pop", 0.0), housing_cap(st)),
        "noop", obj(vec![]), false,
    ));
    rows.push(row_styled(format!(
        "💰 Economia: caixa {:.0} · tesouro ~{:.0} · dívida {:.0} — abrir relatório/mercado",
        res(st, "ouro"), treasury_value(st), debt(st)),
        "screen", obj(vec![("screen", txt("economy"))]), true, "primary"));
    rows.push(row(format!("Imposto: {} (toque para trocar)", ["baixo", "normal", "alto"][(gf(st, "tax", 1.0) as usize).min(2)]),
                  "action", obj(vec![("kind", txt("tax")), ("args", obj(vec![("level", num((gf(st, "tax", 1.0) + 1.0) % 3.0))]))]), true));
    rows.push(row(format!("Ração: {} (toque para trocar)", ["farta", "normal", "apertada"][(gf(st, "ration", 1.0) as usize).min(2)]),
                  "action", obj(vec![("kind", txt("ration")), ("args", obj(vec![("level", num((gf(st, "ration", 1.0) + 1.0) % 3.0))]))]), true));
    // Moradores: contratar é o motor do crescimento.
    let free = free_housing(st);
    let suggested = suggested_job(st);
    let (sg, sf_) = hire_cost(st, suggested);
    rows.push(row_styled(
        format!("👥 Moradores {:.0}/{:.0} · {} trabalhando · {} vagas em casas",
                gf(st, "pop", 0.0), housing_cap(st), assigned_workers(st) as i64, free as i64),
        "noop", obj(vec![]), false, "info"));
    rows.push(row_styled(
        format!("➕ Contratar {} (sugerido) · {:.0} ouro + {:.0} comida",
                job_name(suggested).to_lowercase(), sg, sf_),
        "action",
        obj(vec![("kind", txt("hire")), ("args", obj(vec![("job", txt("auto")), ("count", num(1.0))]))]),
        free >= 1.0 && res(st, "ouro") >= sg && res(st, "comida") >= sf_, "primary"));
    rows.push(row_styled(
        "✨ Atribuir moradores livres automaticamente".into(),
        "action", obj(vec![("kind", txt("auto_assign")), ("args", obj(vec![]))]),
        assigned_workers(st) < gf(st, "pop", 0.0), "slot"));
    for (label, cur, target, done) in era_requirements(st) {
        rows.push(row(
            format!("{} {} para {}: {cur}/{target}", if done { "✅" } else { "⬜" }, label,
                    ERA_NAMES[(era + 1).min(5)]),
            "noop", obj(vec![]), false,
        ));
    }
    for j in JOB_IDS {
        let (gold, food) = hire_cost(st, j);
        let unlocked = job_unlocked(st, j);
        let lock = if unlocked { String::new() } else {
            format!(" · 🔒 precisa de {}", job_workplace(j).map(|(_, n)| n).unwrap_or("prédio"))
        };
        rows.push(row_styled(
            format!("{} {} · {:.0} trabalhando — {}{}",
                    job_icon(j), job_name(j), job(st, j), job_desc(j), lock),
            "noop", obj(vec![]), false, "info"));
        rows.push(row_styled(
            format!("➕ Contratar {} · {:.0} ouro + {:.0} comida",
                    job_name(j).to_lowercase(), gold, food),
            "action",
            obj(vec![("kind", txt("hire")), ("args", obj(vec![("job", txt(j)), ("count", num(1.0))]))]),
            unlocked && free >= 1.0 && res(st, "ouro") >= gold && res(st, "comida") >= food,
            "primary"));
        rows.push(row(format!("↔ Mover 1 morador livre para {}", job_name(j).to_lowercase()), "action",
                      obj(vec![("kind", txt("jobs")), ("args", obj(vec![("job", txt(j)), ("delta", num(1.0))]))]),
                      unlocked && assigned_workers(st) < gf(st, "pop", 0.0)));
        rows.push(row(format!("↩ Tirar 1 de {} (fica livre)", job_name(j).to_lowercase()), "action",
                      obj(vec![("kind", txt("jobs")), ("args", obj(vec![("job", txt(j)), ("delta", num(-1.0))]))]),
                      job(st, j) > 0.0));
    }
    for law in catalog::LAWS {
        let active = has_law(st, law.id);
        rows.push(row(format!("{} Lei: {} (15 ouro)", if active { "✅" } else { "📜" }, law.name),
                      "action", obj(vec![("kind", txt("law")), ("args", obj(vec![("id", txt(law.id))]))]), true));
    }
    for tech in catalog::TECHS {
        let done = has_tech(st, tech.id);
        rows.push(row(format!("{} Pesquisa: {} (30 ouro)", if done { "✅" } else { "🔬" }, tech.name),
                      "action", obj(vec![("kind", txt("research")), ("args", obj(vec![("id", txt(tech.id))]))]), !done));
    }
    rows.push(row("⚔ Recrutar 3 soldados (quartel)".into(), "action",
                  obj(vec![("kind", txt("recruit")), ("args", obj(vec![("count", num(3.0))]))]),
                  count_buildings(st, "quartel") > 0 || count_buildings(st, "centro-treinamento") > 0));
    rows
}


/// Relatório econômico claro + mercado interno + alavancas
/// (imposto/salário/dívida/tesouro). Acessível por Mais e Reino.
fn economy_rows(st: &Value) -> Vec<Row> {
    let mut rows = Vec::new();
    let sign = |v: f64| if v >= 0.0 { format!("+{v:.1}") } else { format!("{v:.1}") };
    rows.push(row_styled(format!(
        "🪙 Caixa {:.0} ouro · tesouro {:.0} moedas (~{:.0} ouro) · dívida {:.0}/{:.0} · patrimônio {:.0}",
        res(st, "ouro"), gf(st, "moedas", 0.0), treasury_value(st),
        debt(st), credit_limit(st), net_worth(st)),
        "noop", obj(vec![]), false, "info"));
    if econ_f(st, "austerity", 0.0) > 0.5 {
        rows.push(row_styled(
            "⚠ AUSTERIDADE: dívida acima do limite — produção/pesquisa caem. Venda excedente e pague a dívida.".into(),
            "noop", obj(vec![]), false, "danger"));
    }
    // Ontem: produção/consumo rastreados + categorias de ouro.
    let last = st.get("economy").and_then(|e| e.get("lastDay")).cloned().unwrap_or(Value::Null);
    if last.is_null() {
        rows.push(row("📒 O livro-caixa fecha no fim do dia: produção, consumo e ouro por categoria.".into(),
                      "noop", obj(vec![]), false));
    } else {
        let flow_in = last.get("in").cloned().unwrap_or(Value::Null);
        let flow_out = last.get("out").cloned().unwrap_or(Value::Null);
        rows.push(row_styled(format!(
            "📒 Ontem — ouro entrou {:.1}, saiu {:.1} (saldo {})",
            gf(&flow_in, "ouro", 0.0), gf(&flow_out, "ouro", 0.0),
            sign(gf(&flow_in, "ouro", 0.0) - gf(&flow_out, "ouro", 0.0))),
            "noop", obj(vec![]), false, "info"));
        for r in TRADE_RESOURCES {
            rows.push(row(format!(
                "  {}: produziu/entrou {:.1} · consumiu/saiu {:.1} · estoque {:.0} (alvo {:.0})",
                r, gf(&flow_in, r, 0.0), gf(&flow_out, r, 0.0), res(st, r), target_stock(st, r)),
                "noop", obj(vec![]), false));
        }
        let cats = last.get("categories").cloned().unwrap_or(Value::Null);
        for (key, label) in [
            ("impostos", "Impostos"), ("mercado", "Mercado interno"),
            ("comercio", "Comércio c/ vizinhos"), ("forja", "Forja"),
            ("salarios", "Salários"), ("manutencao", "Manutenção"),
            ("juros", "Juros"), ("contratacao", "Contratação"),
            ("emprestimo", "Empréstimo"), ("divida", "Pagamento de dívida"),
            ("cambio", "Troca de moedas"), ("cunhagem", "Cunhagem"),
            ("rotas-moedas", "Rotas (moedas)"), ("pedagio-moedas", "Pedágio (moedas)"),
            ("cidades-filhas-moedas", "Cidades-filhas (moedas)"),
        ] {
            let v = gf(&cats, key, 0.0);
            if v.abs() > 0.05 {
                rows.push(row(format!("  {label}: {}", sign(v)), "noop", obj(vec![]), false));
            }
        }
    }
    // Preços do dia + mercado interno comprar/vender.
    let has_market = count_buildings(st, "mercado") > 0;
    rows.push(row_styled(
        if has_market {
            "⚖ Mercado interno — preço muda com estoque, estação, clima e demanda".into()
        } else {
            "⚖ Sem mercado pronto: construa um (era Aldeia) p/ comprar/vender aqui; vizinhos vendem em Mundo".into()
        },
        "noop", obj(vec![]), false, "info"));
    let trend = st.get("economy").and_then(|e| e.get("priceTrend")).cloned().unwrap_or(Value::Null);
    for r in TRADE_RESOURCES {
        let sell = resource_price(st, r);
        let buy = buy_price(st, r);
        let t = gf(&trend, r, 0.0);
        let arrow = if t > 0.02 { "↑" } else if t < -0.02 { "↓" } else { "→" };
        rows.push(row(format!(
            "{} {r}: vende {sell:.2} · compra {buy:.2} ouro/un · estoque {:.0}/{:.0}",
            arrow, res(st, r), target_stock(st, r)),
            "noop", obj(vec![]), false));
        for amount in [10.0, 50.0] {
            rows.push(row(format!("  Vender {amount:.0} {r} (+{:.1} ouro)", amount * sell),
                          "action", obj(vec![("kind", txt("market")), ("args", obj(vec![
                              ("mode", txt("sell")), ("resource", txt(r)), ("amount", num(amount))]))]),
                          has_market && res(st, r) >= amount));
            rows.push(row(format!("  Comprar {amount:.0} {r} (-{:.1} ouro)", amount * buy),
                          "action", obj(vec![("kind", txt("market")), ("args", obj(vec![
                              ("mode", txt("buy")), ("resource", txt(r)), ("amount", num(amount))]))]),
                          has_market && res(st, "ouro") >= amount * buy));
        }
    }
    // Alavancas: imposto, salário, ração.
    rows.push(row(format!(
        "🧾 Imposto: {} (~{:.1} ouro/dia) — toque p/ trocar",
        ["baixo", "normal", "alto"][(gf(st, "tax", 1.0) as usize).min(2)], daily_tax_expected(st)),
        "action", obj(vec![("kind", txt("tax")), ("args", obj(vec![
            ("level", num((gf(st, "tax", 1.0) + 1.0) % 3.0))]))]), true));
    rows.push(row(format!(
        "💼 Salários: {} ({:.1} ouro/dia) — toque p/ trocar",
        ["apertados", "normais", "generosos"][wage_level(st) as usize], daily_wages(st)),
        "action", obj(vec![("kind", txt("wages")), ("args", obj(vec![]))]), true));
    rows.push(row(format!(
        "🍞 Ração: {} ({:.1} comida/dia) — toque p/ trocar",
        ["farta", "normal", "apertada"][(gf(st, "ration", 1.0) as usize).min(2)],
        gf(st, "pop", 0.0) * rules::FOOD_PER_POP_DAY * [1.25, 1.0, 0.65][(gf(st, "ration", 1.0) as usize).min(2)]),
        "action", obj(vec![("kind", txt("ration")), ("args", obj(vec![
            ("level", num((gf(st, "ration", 1.0) + 1.0) % 3.0))]))]), true));
    rows.push(row(format!("🏠 Manutenção dos prédios: {:.1} ouro/dia", daily_upkeep(st)),
                  "noop", obj(vec![]), false));
    // Dívida e tesouro.
    let room = (credit_limit(st) - debt(st)).max(0.0);
    rows.push(row(format!("🏦 Pegar empréstimo de 100 ouro (crédito livre: {room:.0})"),
                  "action", obj(vec![("kind", txt("loan")), ("args", obj(vec![("amount", num(100.0))]))]),
                  room >= 100.0));
    rows.push(row(format!("🏦 Pagar 50 da dívida (deve {:.0})", debt(st)),
                  "action", obj(vec![("kind", txt("repay")), ("args", obj(vec![("amount", num(50.0))]))]),
                  debt(st) > 0.0 && res(st, "ouro") > 0.0));
    rows.push(row("🏦 Quitar a dívida toda".into(),
                  "action", obj(vec![("kind", txt("repay")), ("args", obj(vec![("amount", num(100000.0))]))]),
                  debt(st) > 0.0 && res(st, "ouro") >= debt(st)));
    rows.push(row(format!(
        "🪙 Trocar 100 moedas por ouro (~{:.1} ouro; moeda vale {:.3})",
        100.0 * coin_value(st) * 0.92, coin_value(st)),
        "action", obj(vec![("kind", txt("exchange_coins")), ("args", obj(vec![("amount", num(100.0))]))]),
        gf(st, "moedas", 0.0) >= 1.0 && (has_market || count_buildings(st, "casa-moeda") > 0)));
    rows.push(row(format!("🪙 Cunhar moedas com 20 ouro (tesouro: {:.0} moedas)", gf(st, "moedas", 0.0)),
                  "action", obj(vec![("kind", txt("mint")), ("args", obj(vec![("gold", num(20.0))]))]),
                  count_buildings(st, "casa-moeda") > 0 && res(st, "ouro") >= 20.0));
    for d in geo_arr(st, "daughterCities") {
        rows.push(row(format!(
            "🏘 Cidade-filha ({:.0}, {:.0}) · {:.0} hab · imposto {:.0}% — toque p/ trocar",
            gf(&d, "cx", 0.0), gf(&d, "cy", 0.0),
            gf(&d, "population", 0.0), gf(&d, "taxRate", 0.1) * 100.0),
            "action", obj(vec![("kind", txt("daughter_tax")), ("args", obj(vec![
                ("cx", num(gf(&d, "cx", 0.0))), ("cy", num(gf(&d, "cy", 0.0)))]))]), true));
    }
    rows.push(row(format!(
        "🛡 Defesa {:.0} · rotas comerciais ativas: {}",
        defense_score(st),
        geo_arr(st, "tradeRoutes").iter().filter(|r| r.boolean("active").unwrap_or(true)).count()),
        "noop", obj(vec![]), false));
    rows
}

fn world_rows(st: &Value) -> Vec<Row> {
    let mut rows = vec![
        row(format!("Território: {} regiões · exploradas: {} · névoa a {:.0}",
                    player_claims(st).len(), geo_arr(st, "explored").len(), fog_radius(st)),
            "noop", obj(vec![]), false),
        row("🧭 Mandar batedor (10 ouro)".into(), "action",
            obj(vec![("kind", txt("scout")), ("args", obj(vec![]))]), res(st, "ouro") >= 10.0),
        row(format!("🪙 Cunhar moedas com 20 ouro (tem {:.0} moedas)", gf(st, "moedas", 0.0)),
            "action", obj(vec![("kind", txt("mint")), ("args", obj(vec![("gold", num(20.0))]))]),
            count_buildings(st, "casa-moeda") > 0),
    ];
    let geo_now = load_geo(st);
    for nb in arr_of(st, "neighbors") {
        let id = gf(&nb, "id", 0.0);
        let exchange = clamp(geo::exchange_rate(&geo_now, PLAYER_CURRENCY, gf(&nb, "currency", 0.0) as u32), 0.6, 1.6);
        let bond = if nb.boolean("alliance").unwrap_or(false) { " · ⚔ aliança" }
            else if nb.boolean("pact").unwrap_or(false) { " · 🕊 pacto" } else { "" };
        rows.push(row(
            format!("{} · relação {:.0} · {} regiões · {} · câmbio {exchange:.2}{bond}",
                    gs(&nb, "name", "Vizinho"), gf(&nb, "relation", 0.0),
                    gf(&nb, "territory", 0.0), gs(&nb, "currencyName", "moeda")),
            "noop", obj(vec![]), false,
        ));
        rows.push(row(format!("  🤝 Abrir rota com {}", gs(&nb, "name", "vizinho")), "action",
                      obj(vec![("kind", txt("trade")), ("args", obj(vec![("neighbor", num(id))]))]),
                      gf(&nb, "relation", 0.0) > geo::TRADE_MIN_RELATION));
        rows.push(row(format!("  🍞 Vender 50 comida (~{:.0} ouro)", 50.0 * resource_price(st, "comida") * exchange), "action",
                      obj(vec![("kind", txt("trade")), ("args", obj(vec![
                          ("neighbor", num(id)), ("mode", txt("sell")), ("resource", txt("comida")), ("amount", num(50.0))]))]),
                      res(st, "comida") >= 50.0 && gf(&nb, "relation", 0.0) > geo::TRADE_MIN_RELATION));
        rows.push(row(format!("  🍞 Comprar 50 comida (~{:.0} ouro)", 50.0 * buy_price(st, "comida") * exchange), "action",
                      obj(vec![("kind", txt("trade")), ("args", obj(vec![
                          ("neighbor", num(id)), ("mode", txt("buy")), ("resource", txt("comida")), ("amount", num(50.0))]))]),
                      gf(&nb, "relation", 0.0) > geo::TRADE_MIN_RELATION));
        rows.push(row(format!("  🪵 Vender 50 madeira (~{:.0} ouro)", 50.0 * resource_price(st, "madeira") * exchange), "action",
                      obj(vec![("kind", txt("trade")), ("args", obj(vec![
                          ("neighbor", num(id)), ("mode", txt("sell")), ("resource", txt("madeira")), ("amount", num(50.0))]))]),
                      res(st, "madeira") >= 50.0 && gf(&nb, "relation", 0.0) > geo::TRADE_MIN_RELATION));
        rows.push(row(format!("  ⛏ Comprar 20 ferro (~{:.0} ouro)", 20.0 * buy_price(st, "ferro") * exchange), "action",
                      obj(vec![("kind", txt("trade")), ("args", obj(vec![
                          ("neighbor", num(id)), ("mode", txt("buy")), ("resource", txt("ferro")), ("amount", num(20.0))]))]),
                      gf(&nb, "relation", 0.0) > geo::TRADE_MIN_RELATION));
        rows.push(row("  🎁 Presente diplomático (40 ouro)".into(), "action",
                      obj(vec![("kind", txt("diplomacy")), ("args", obj(vec![
                          ("neighbor", num(id)), ("mode", txt("gift"))]))]),
                      res(st, "ouro") >= 40.0));
        rows.push(row("  🕊 Pacto de não-agressão".into(), "action",
                      obj(vec![("kind", txt("diplomacy")), ("args", obj(vec![
                          ("neighbor", num(id)), ("mode", txt("pact"))]))]),
                      gf(&nb, "relation", 0.0) >= 0.0));
        rows.push(row("  ⚔ Aliança (80 ouro, relação 40+)".into(), "action",
                      obj(vec![("kind", txt("diplomacy")), ("args", obj(vec![
                          ("neighbor", num(id)), ("mode", txt("alliance"))]))]),
                      gf(&nb, "relation", 0.0) >= 40.0 && res(st, "ouro") >= 80.0));
    }
    for d in geo_arr(st, "daughterCities") {
        rows.push(row(format!("🏘 Cidade-filha ({:.0}, {:.0}) · {:.0} hab · imposto {:.0}%",
                              gf(&d, "cx", 0.0), gf(&d, "cy", 0.0),
                              gf(&d, "population", 0.0), gf(&d, "taxRate", 0.1) * 100.0),
                      "noop", obj(vec![]), false));
    }
    rows.push(row("🏘 Fundar cidade-filha: toque no mapa, dentro do seu território (era Vila ou maior)".into(),
                  "tool", obj(vec![("tool", txt("found_daughter"))]), gf(st, "era", 0.0) >= 2.0));
    rows.push(row("🛂 Posto de fronteira: toque no mapa, dentro do seu território".into(),
                  "tool", obj(vec![("tool", txt("border_post"))]), true));
    rows
}

fn cards_rows(st: &Value) -> Vec<Row> {
    let mut rows = Vec::new();
    let pending = st.get("pendingEvent").cloned().unwrap_or(Value::Null);
    if !pending.is_null() {
        rows.push(row(format!("🃏 {} — {}", gs(&pending, "title", ""), gs(&pending, "text", "")),
                      "noop", obj(vec![]), false));
        for (i, choice) in arr_of(&pending, "choices").iter().enumerate() {
            rows.push(row(format!("➜ {}", choice.as_str().unwrap_or("")), "action",
                          obj(vec![("kind", txt("event_choice")),
                                   ("args", obj(vec![("choice", num(i as f64))]))]), true));
        }
    } else {
        rows.push(row("Nenhuma carta esperando. O reino respira.".into(), "noop", obj(vec![]), false));
    }
    rows.push(row("— Objetivos —".into(), "noop", obj(vec![]), false));
    for id in arr_of(st, "doneObjectives") {
        let name = catalog::OBJECTIVES.iter()
            .find(|e| Some(e.id) == id.as_str())
            .map(|e| e.name)
            .unwrap_or("objetivo");
        rows.push(row(format!("✅ {name}"), "noop", obj(vec![]), false));
    }
    rows.push(row("— Crônica —".into(), "noop", obj(vec![]), false));
    for entry in arr_of(st, "chronicle").iter().rev().take(20) {
        rows.push(row(entry.as_str().unwrap_or("").to_string(), "noop", obj(vec![]), false));
    }
    rows
}

fn settings_rows(input: &Value) -> Vec<Row> {
    let set = input.get("settings").cloned().unwrap_or(Value::Null);
    let quality = gs(&set, "quality", "auto");
    let sound = set.boolean("sound").unwrap_or(false);
    let auto_save = set.boolean("autoSave").unwrap_or(true);
    let minimap = set.boolean("minimap").unwrap_or(true);
    let particles = set.boolean("particles").unwrap_or(true);
    let summary = set.boolean("summaryAuto").unwrap_or(true);
    vec![
        tip(row(format!("🎛 Qualidade/renderizador: {} (toque para trocar)", match quality {"high"=>"alta","balanced"=>"equilibrada","performance"=>"desempenho",_=>"automática"}), "setting:quality", obj(vec![]), true),
            "Qualidade: muda resolução e partículas na hora; desempenho p/ celular fraco, alta p/ tela grande".into()),
        tip(row(format!("🔊 Áudio — sons do reino: {}", if sound {"ligados"} else {"desligados"}), "setting:sound", obj(vec![]), true),
            "Áudio: sons ambientes e de ações do reino; começa desligado".into()),
        tip(row(format!("💾 Salvamento automático: {}", if auto_save {"ligado"} else {"desligado"}), "setting:autoSave", obj(vec![]), true),
            "Salvamento automático: grava o reino sozinho em intervalos e ao sair; desligado, só salva no botão Salvar".into()),
        tip(row(format!("🗺 Minimapa: {}", if minimap {"visível"} else {"oculto"}), "setting:minimap", obj(vec![]), true),
            "Minimapa: reflexo do mapa do jogo (geração e território vivem no mapa principal)".into()),
        tip(row(format!("✨ Partículas/clima: {}", if particles {"ligadas"} else {"reduzidas"}), "setting:particles", obj(vec![]), true),
            "Partículas: chuva, neve e efeitos do clima; reduzidas p/ ganhar fluidez".into()),
        tip(row(format!("📜 Resumo ao virar estação: {}", if summary {"abrir aviso"} else {"só registrar"}), "setting:summary", obj(vec![]), true),
            "Resumo da estação: aviso com população, ouro, comida e obras ao virar a estação".into()),
        tip(row("📷 Foto do reino (PNG sem interface)".into(), "photo", obj(vec![]), true),
            "Foto do reino: PNG do mapa sem HUD nem painéis".into()),
        tip(row("⬇ Exportar save (arquivo)".into(), "export_save", obj(vec![]), true),
            "Exportar save: baixa o arquivo do reino p/ guardar ou levar p/ outro aparelho".into()),
        tip(row("⬆ Importar save (arquivo)".into(), "import_save", obj(vec![]), true),
            "Importar save: carrega um arquivo exportado (substitui o reino atual)".into()),
    ]
}
fn summary_rows(st: &Value) -> Vec<Row> {
    let sum = st.get("seasonSummary").cloned().unwrap_or(Value::Null);
    if sum.is_null() {
        return vec![
            row(format!("Estação atual: {} · dia {:.0}/{:.0}", SEASON_NAMES[(gf(st,"season",0.0) as usize).min(3)], gf(st,"day",1.0), SEASON_DAYS), "noop", obj(vec![]), false),
            row(format!("População {:.0} · esperança {:.0}% · aprovação {:.0}%", gf(st,"pop",0.0),gf(st,"hope",0.0),gf(st,"approval",0.0)), "noop", obj(vec![]), false),
            row("O resumo completo fecha ao virar a estação.".into(), "noop", obj(vec![]), false),
        ];
    }
    let delta = |v:f64| if v>=0.0 {format!("+{v:.0}")} else {format!("{v:.0}")};
    vec![
        row(format!("{} do ano {:.0} fechou", SEASON_NAMES[(gf(&sum,"season",0.0) as usize).min(3)], gf(&sum,"year",1.0)), "noop", obj(vec![]), false),
        row(format!("👥 População {:.0} ({}) · ❤ {:.0}% · aprovação {:.0}%", gf(&sum,"pop",0.0),delta(gf(&sum,"popDelta",0.0)),gf(&sum,"hope",0.0),gf(&sum,"approval",0.0)), "noop", obj(vec![]), false),
        row(format!("🪙 Ouro {:.0} ({}) · 🍞 comida {:.0} ({})", gf(&sum,"ouro",0.0),delta(gf(&sum,"ouroDelta",0.0)),gf(&sum,"comida",0.0),delta(gf(&sum,"comidaDelta",0.0))), "noop", obj(vec![]), false),
        row(format!("🪵 Madeira {} · 🪨 pedra {} · ⛏ ferro {}", delta(gf(&sum,"madeiraDelta",0.0)),delta(gf(&sum,"pedraDelta",0.0)),delta(gf(&sum,"ferroDelta",0.0))), "noop", obj(vec![]), false),
        row(format!("🏠 Construções {:.0} · 🌾 colheitas {} · 🤝 comércios {}", gf(&sum,"buildings",0.0),delta(gf(&sum,"harvests",0.0)),delta(gf(&sum,"trades",0.0))), "noop", obj(vec![]), false),
        row(format!("💰 Tesouro {:.0} moedas · dívida {:.0} · patrimônio {:.0}", gf(&sum,"moedas",0.0),gf(&sum,"debt",0.0),gf(&sum,"netWorth",0.0)), "noop", obj(vec![]), false),
    ]
}

fn ui_nodes(input: &Value) -> Value {
    let viewport = input.get("viewport").cloned().unwrap_or_else(|| obj(vec![]));
    let w = clamp(gf(&viewport, "w", 390.0), 280.0, 4096.0);
    let h = clamp(gf(&viewport, "h", 844.0), 360.0, 4096.0);
    let screen = gs(input, "screen", "home").to_string();
    let page = gf(input, "page", 0.0).max(0.0) as usize;
    let mut st = input.get("state").cloned().unwrap_or(Value::Null);
    if let Some(hour) = input.num("clockHour") {
        if matches!(st, Value::Obj(_)) {
            sf(&mut st, "hour", hour.rem_euclid(24.0));
        }
    }
    let has_state = st.num("version") == Some(1.0);
    let has_save = input.boolean("hasSave").unwrap_or(has_state);
    let mut ui = Ui { nodes: Vec::new(), w, h };

    match screen.as_str() {
        "home" => {
            let bw = (w - 48.0).min(380.0);
            let x = (w - bw) / 2.0;
            let top = (h * 0.18).max(48.0);
            ui.label("title", x, top, bw, 64.0, "MALORIA", "title");
            ui.label("subtitle", x, top + 66.0, bw, 32.0,
                     "Governe um reino. A névoa guarda o mundo.", "pill");
            let mut y = top + 130.0;
            ui.button("continue", x, y, bw, 56.0, "▶ Continuar", "continue", obj(vec![]), has_save, "primary");
            y += 68.0;
            ui.button("create", x, y, bw, 56.0, "👑 Criar reino", "screen",
                      obj(vec![("screen", txt("create"))]), true, "primary");
            y += 68.0;
            ui.button("load", x, y, bw, 56.0, "💾 Carregar", "load", obj(vec![]), has_save, "mc");
        }
        "create" => {
            let bw = (w - 48.0).min(420.0);
            let x = (w - bw) / 2.0;
            let top = (h * 0.12).max(32.0);
            ui.panel("create-panel", x, top, bw, 430.0);
            ui.label("create-title", x + 16.0, top + 10.0, bw - 76.0, 40.0, "Criar reino", "title");
            ui.button("create-close", x + bw - 56.0, top + 6.0, 48.0, 48.0, "✕", "screen",
                      obj(vec![("screen", txt("home"))]), true, "danger");
            // Campos de texto são overlay do Pixi (nó label = âncora).
            ui.label("field-kingdom", x + 16.0, top + 70.0, bw - 32.0, 52.0,
                     "Nome do reino: (toque para digitar)", "field");
            ui.label("field-king", x + 16.0, top + 132.0, bw - 32.0, 52.0,
                     "Nome do rei/rainha: (toque para digitar)", "field");
            ui.label("field-seed", x + 16.0, top + 194.0, bw - 32.0, 52.0,
                     "Seed do mundo: (toque para digitar)", "field");
            ui.button("random-seed", x + 16.0, top + 258.0, bw - 32.0, 52.0,
                      "🎲 Seed aleatória", "random_seed", obj(vec![]), true, "tab");
            ui.button("create-confirm", x + 16.0, top + 322.0, bw - 32.0, 60.0,
                      "👑 Fundar reino", "create_confirm", obj(vec![]), true, "primary");
        }
        _ => {
            if !has_state {
                // Sem estado, jogo cai p/ home (integrador não quebra).
                return ui_nodes(&obj(vec![
                    ("screen", txt("home")),
                    ("viewport", obj(vec![("w", num(w)), ("h", num(h))])),
                    ("hasSave", Value::Bool(has_save)),
                ]));
            }
            let speed = input.num("speed")
                .filter(|v| [0.0, 1.0, 4.0, 12.0, 30.0].contains(v))
                .unwrap_or(1.0);
            hud(&mut ui, &st, &screen, speed);
            match screen.as_str() {
                "build" => build_dock(&mut ui, &st, page),
                "kingdom" => menu(&mut ui, &st, "kingdom", "👑 Reino e moradores", kingdom_rows(&st), page, Some("Contratar traz morador novo com casa e ofício. Mover só troca quem já mora aqui.")),
                "world" => menu(&mut ui, &st, "world", "🗺 Mundo", world_rows(&st), page,
                                Some("Vizinhos expandem toda semana. Comércio paga pedágio em postos.")),
                "cards" => menu(&mut ui, &st, "cards", "🃏 Cartas e crônica", cards_rows(&st), page, None),
                "settings" => menu(&mut ui, &st, "settings", "⚙ Configurações", settings_rows(input), page, Some("Qualidade muda resolução/partículas na hora; som começa desligado.")),
                "summary" => menu(&mut ui, &st, "summary", "📜 Resumo da estação", summary_rows(&st), page, None),
                "economy" => menu(&mut ui, &st, "economy", "💰 Economia e mercado", economy_rows(&st), page,
                                Some("Preço sobe com escassez/inverno e cai com excedente. Venda o que sobra, compre o que falta, cuide da dívida.")),
                "more" => menu(&mut ui, &st, "more", "☰ Mais", vec![
                    row("💾 Salvar".into(), "save", obj(vec![]), true),
                    row("📂 Carregar".into(), "load", obj(vec![]), has_save),
                    row("⚙ Configurações".into(), "screen", obj(vec![("screen",txt("settings"))]), true),
                    row("💰 Economia e mercado".into(), "screen", obj(vec![("screen",txt("economy"))]), true),
                    row("📜 Resumo da estação".into(), "screen", obj(vec![("screen",txt("summary"))]), true),
                    row("🗺 Mapa grande".into(), "map_big", obj(vec![]), true),
                    row("🧭 Minimapa ligar/desligar".into(), "setting:minimap", obj(vec![]), true),
                    row("📷 Foto do reino".into(), "photo", obj(vec![]), true),
                    row("⬇ Exportar save".into(), "export_save", obj(vec![]), true),
                    row("⬆ Importar save".into(), "import_save", obj(vec![]), true),
                    row("👑 Novo reino".into(), "screen", obj(vec![("screen", txt("create"))]), true),
                    row("🏠 Tela inicial".into(), "screen", obj(vec![("screen", txt("home"))]), true),
                    row(format!("Clima: {} · Rio: {} (nível {:.2})",
                                st.get("weather").map(|x| gs(x, "label", "Sol")).unwrap_or("Sol"),
                                st.get("river").map(|x| gs(x, "label", "normal")).unwrap_or("normal"),
                                st.get("river").map(|x| gf(x, "level", 1.0)).unwrap_or(1.0)),
                        "noop", obj(vec![]), false),
                    row(format!("Rebanho: {:.0} cabeças · cercado: {}",
                                herd_total(&st),
                                if pen_enclosed(&st) {
                                    format!("fechado (área {:.0})", pen_area(&st))
                                } else if pen_area(&st) > 0.0 {
                                    format!("aberto (área {:.0}/{:.0})", pen_area(&st), rules::FENCE_MIN_AREA)
                                } else {
                                    "aberto".to_string()
                                }),
                        "noop", obj(vec![]), false),
                ], page, None),
                _ => {}
            }
            // Painel de seleção detalhado (acima de velocidades/doca).
            if screen == "game" {
            if let Some(selected) = input.get("selected").filter(|s| !s.is_null()) {
                let sw = (w - 24.0).min(540.0);
                let sh = 148.0;
                let (_, dock_y, _, _, _) = dock_geom(w, h);
                let sy = (dock_y - sh - 8.0).max(140.0);
                ui.panel("selection", 12.0, sy, sw, sh);
                ui.label("selection-title", 24.0, sy + 8.0, sw - 84.0, 32.0,
                         gs(selected, "label", "Selecionado"), "title");
                ui.button("selection-close", 12.0 + sw - 60.0, sy + 8.0, 52.0, 52.0, "✕",
                          "deselect", obj(vec![]), true, "danger");
                ui.label("selection-desc", 24.0, sy + 44.0, sw - 24.0, 52.0,
                         gs(selected, "desc", ""), "small");
                let detail = gs(selected, "detail", "");
                if !detail.is_empty() {
                    ui.label("selection-detail", 24.0, sy + 92.0, sw - 190.0, 48.0, detail, "small");
                }
                if selected.num("id").is_some() || selected.num("x").is_some() {
                    ui.button("selection-demolish", 12.0 + sw - 172.0, sy + sh - 60.0, 160.0, 52.0, "🧨 Demolir",
                              "action",
                              obj(vec![("kind", txt("demolish")),
                                       ("args", obj(vec![("id", num(gf(selected, "id", -1.0))), ("x", num(gf(selected,"x",0.0))), ("y", num(gf(selected,"y",0.0)))]))]),
                              true, "danger");
                }
            }
            }
        }
    }
    obj(vec![("nodes", Value::Arr(ui.nodes))])
}

// --------------------------------------------------------------- save/load

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
fn base64_encode(data: &[u8]) -> String {
    let mut out = String::new();
    for chunk in data.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(B64[(n >> 18) as usize & 63] as char);
        out.push(B64[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { B64[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { B64[n as usize & 63] as char } else { '=' });
    }
    out
}
fn base64_decode(text: &str) -> Result<Vec<u8>, String> {
    let mut vals = Vec::new();
    for c in text.bytes() {
        if c == b'=' || c.is_ascii_whitespace() {
            continue;
        }
        let v = B64.iter().position(|&b| b == c).ok_or("base64 inválido")? as u32;
        vals.push(v);
    }
    let mut out = Vec::new();
    for chunk in vals.chunks(4) {
        if chunk.len() < 2 {
            return Err("base64 truncado".into());
        }
        let n = (chunk[0] << 18)
            | (chunk[1] << 12)
            | (chunk.get(2).copied().unwrap_or(0) << 6)
            | chunk.get(3).copied().unwrap_or(0);
        out.push((n >> 16) as u8);
        if chunk.len() > 2 {
            out.push((n >> 8) as u8);
        }
        if chunk.len() > 3 {
            out.push(n as u8);
        }
    }
    Ok(out)
}

// ------------------------------------------------------------------ despacho

/// Entrada única do núcleo. Ver protocolo no topo do módulo.
pub fn game_call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        1 => Ok(obj(vec![("state", new_game(input))])),
        2 => {
            let mut st = input.get("state").cloned().ok_or("tick sem state")?;
            normalize(&mut st)?;
            let days = clamp(gf(input, "days", 1.0), 0.0, 3650.0) as i64;
            let mut msgs = Vec::new();
            for _ in 0..days {
                tick_day(&mut st, &mut msgs);
            }
            if days == 0 {
                update_layers(&mut st);
                update_next_step(&mut st);
            }
            Ok(obj(vec![
                ("state", st),
                ("messages", Value::Arr(msgs.into_iter().map(|m| txt(&m)).collect())),
            ]))
        }
        3 => {
            let mut st = input.get("state").cloned().ok_or("action sem state")?;
            normalize(&mut st)?;
            let action = input.get("action").cloned().unwrap_or_else(|| obj(vec![]));
            let mut msgs = Vec::new();
            let (ok, message, code) = match do_action(&mut st, &action, &mut msgs) {
                Ok(m) => {
                    say(&mut st, &mut msgs, m.clone());
                    (true, m, "ok".to_string())
                }
                Err(e) => {
                    // Erro de colocação vem "[codigo] mensagem".
                    if let Some(rest) = e.strip_prefix('[') {
                        if let Some((code, msg)) = rest.split_once("] ") {
                            (false, msg.to_string(), code.to_string())
                        } else {
                            (false, e, "error".to_string())
                        }
                    } else {
                        (false, e, "error".to_string())
                    }
                }
            };
            check_objectives(&mut st, &mut msgs);
            update_layers(&mut st);
            update_next_step(&mut st);
            Ok(obj(vec![
                ("state", st),
                ("message", txt(&message)),
                ("ok", Value::Bool(ok)),
                ("code", txt(&code)),
                ("messages", Value::Arr(msgs.into_iter().map(|m| txt(&m)).collect())),
            ]))
        }
        4 => Ok(ui_nodes(input)),
        5 => {
            let mut st = input.get("state").cloned().ok_or("save sem state")?;
            normalize(&mut st)?;
            let bytes = encode_value(&st)?;
            Ok(obj(vec![("save", txt(&base64_encode(&bytes)))]))
        }
        6 => {
            let save = input.get("save").cloned().ok_or("load sem save")?;
            let mut st = match save.as_str() {
                Some(text) => decode_value(&base64_decode(text)?)?,
                None => save, // tolera state cru (debug do integrador)
            };
            normalize(&mut st)?;
            update_layers(&mut st);
            update_next_step(&mut st);
            Ok(obj(vec![("state", st)]))
        }
        7 => {
            // Ghost autoritativo sem construir/cobrar: prédio, campo,
            // estrada/ponte, cerca/muro e demolir, já com snap da grade.
            let mut st = input.get("state").cloned().ok_or("validate sem state")?;
            normalize(&mut st)?;
            let raw = if gs(input,"kind","").is_empty() { gs(input,"type","") } else { gs(input,"kind","") };
            let ty = match raw {
                "muro" => "muralha", "portao" => "portao-muralha",
                "ferreiro" => "forja", "praca" => "praca-fonte",
                "field" => "campo", "build" => gs(input,"type","casa"),
                other => other,
            };
            let (x, y) = snap_point(gf(input,"x",0.0), gf(input,"y",0.0));
            let (w,h) = (clamp(snap_grid(gf(input,"w",160.0)),80.0,200.0), clamp(snap_grid(gf(input,"h",80.0)),80.0,160.0));
            let mut costs: Vec<(&str,f64)> = Vec::new();
            let mut bridges = 0.0;
            let result: Result<Rect,String> = match ty {
                "road" | "fence" | "wall" | "fence-gate" => {
                    let pts = expand_points(&points_from_args(input));
                    if pts.len() < 2 {
                        Err(perr("unknown","arraste um trecho maior na grade"))
                    } else if ty == "road" {
                        let solids: Vec<Rect> = arr_of(&st,"buildings").iter().map(building_rect).chain(arr_of(&st,"fields").iter().map(field_rect)).chain(std::iter::once(capital_rect())).collect();
                        let mut err = None;
                        for (px,py) in &pts {
                            if ocean_at(&st,*px,*py) { err=Some(perr("water","estrada não atravessa oceano — contorne pela costa; ponte só sobre rio")); break; }
                            if solids.iter().any(|r|r.contains(*px,*py,0.0)) { err=Some(perr("overlap-building","trecho sobre prédio/campo/Casa Central — contorne")); break; }
                            if river_at(&st,*px,*py) { bridges += 1.0; }
                        }
                        costs = vec![("madeira",2.0*pts.len() as f64+8.0*bridges),("pedra",5.0*bridges)];
                        let (mut x0,mut y0,mut x1,mut y1)=(f64::MAX,f64::MAX,f64::MIN,f64::MIN);
                        for (px,py) in &pts { x0=x0.min(*px);y0=y0.min(*py);x1=x1.max(*px);y1=y1.max(*py); }
                        err.map(Err).unwrap_or_else(||Ok(Rect{x0,y0,x1,y1}))
                    } else {
                        if ty=="wall" && gf(&st,"era",0.0)<1.0 {
                            Err(perr("era","Muralha abre na era Aldeia"))
                        } else {
                            let mut err=None;
                            for (px,py) in &pts { if let Err(e)=validate_stroke_point(&st,*px,*py) { err=Some(e); break; } }
                            costs = if ty=="wall" {vec![("pedra",6.0*pts.len() as f64),("madeira",pts.len() as f64)]} else {vec![("madeira",3.0*pts.len() as f64)]};
                            let (mut x0,mut y0,mut x1,mut y1)=(f64::MAX,f64::MAX,f64::MIN,f64::MIN);
                            for (px,py) in &pts { x0=x0.min(*px);y0=y0.min(*py);x1=x1.max(*px);y1=y1.max(*py); }
                            err.map(Err).unwrap_or_else(||Ok(Rect{x0,y0,x1,y1}))
                        }
                    }
                }
                "demolish" => {
                    let near_building = arr_of(&st,"buildings").iter().any(|b|(gf(b,"x",0.0)-x).hypot(gf(b,"y",0.0)-y)<80.0);
                    let near_field = arr_of(&st,"fields").iter().any(|f|field_rect(f).contains(x,y,8.0));
                    let near_line = ["roads","fences","walls"].iter().any(|k|arr_of(&st,k).iter().any(|f|(gf(f,"x",0.0)-x).hypot(gf(f,"y",0.0)-y)<40.0));
                    if near_building||near_field||near_line { Ok(Rect::centered(x,y,80.0,80.0)) }
                    else { Err(perr("unknown","Não há nada para demolir aqui. Toque numa construção, campo, estrada, cerca ou muro.")) }
                }
                "campo" => { costs=vec![("madeira",5.0),("sementes",4.0)]; validate_placement(&st,ty,x,y,w,h) }
                _ => { costs=building_def(ty).map(cost_of).unwrap_or_default(); validate_placement(&st,ty,x,y,w,h) }
            };
            let (ok,code,message,rect) = match result {
                Ok(rect) => match costs.iter().find(|(k,v)|res(&st,k)<*v) {
                    Some((k,v)) => (false,"cost".to_string(),format!("falta {k}: precisa {v:.0}, tem {:.0}",res(&st,k)),rect),
                    None => (true,"ok".to_string(), if bridges>0.0 {format!("pode construir — inclui {bridges:.0} ponte(s) sobre o rio")} else {"pode construir aqui".to_string()},rect),
                },
                Err(e) => {
                    let rect = if ty=="campo" {Rect::centered(x,y,w,h)} else {let (fw,fd)=footprint(ty);Rect::centered(x,y,fw,fd)};
                    if let Some(rest)=e.strip_prefix('[') {
                        if let Some((code,msg))=rest.split_once("] ") {(false,code.to_string(),msg.to_string(),rect)} else {(false,"error".into(),e,rect)}
                    } else {(false,"error".into(),e,rect)}
                }
            };
            Ok(obj(vec![
                ("ok",Value::Bool(ok)),("code",txt(&code)),("message",txt(&message)),
                ("footprint",rect.to_value()),("x",num(x)),("y",num(y)),
                ("bridges",num(bridges)),
                ("cost",obj(costs.iter().map(|(k,v)|(*k,num(*v))).collect())),
                ("grid",num(BUILD_GRID)),
            ]))
        }
        other => Err(format!("op desconhecida: {other} (1=new 2=tick 3=action 4=ui 5=save 6=load 7=validate)")),
    }
}

// -------------------------------------------------------------------- testes

#[cfg(test)]
mod tests {
    use super::*;

    fn new_state() -> Value {
        game_call(1, &obj(vec![
            ("seed", txt("teste-maloria")),
            ("kingdom", txt("Reino Teste")),
            ("king", txt("Rei Teste")),
        ]))
        .unwrap()
        .get("state")
        .unwrap()
        .clone()
    }
    fn tick(st: Value, days: f64) -> Value {
        game_call(2, &obj(vec![("state", st), ("days", num(days))]))
            .unwrap()
            .get("state")
            .unwrap()
            .clone()
    }
    fn act(st: Value, kind: &str, args: Value) -> (Value, bool, String) {
        let out = game_call(3, &obj(vec![
            ("state", st),
            ("action", obj(vec![("kind", txt(kind)), ("args", args)])),
        ]))
        .unwrap();
        (
            out.get("state").unwrap().clone(),
            out.boolean("ok").unwrap(),
            out.text("message").unwrap().to_string(),
        )
    }
    fn rich(st: &mut Value) {
        for k in RESOURCE_IDS {
            add_res(st, k, 5000.0);
        }
    }

    #[test]
    fn new_tick_120_dias_sem_quebrar() {
        let st = tick(new_state(), 120.0);
        assert_eq!(gf(&st, "version", 0.0), 1.0);
        assert_eq!(gf(&st, "totalDays", 0.0), 120.0);
        assert_eq!(gf(&st, "year", 0.0), 2.0);
        assert!(gf(&st, "pop", 0.0) >= 1.0);
        for k in RESOURCE_IDS {
            assert!(res(&st, k) >= 0.0 && res(&st, k).is_finite(), "{k}");
        }
        assert!(!arr_of(&st, "neighbors").is_empty());
        assert!(player_claims(&st).len() >= 9);
    }

    #[test]
    fn build_e_road_expandem_claim() {
        let mut st = new_state();
        rich(&mut st);
        let claims_before = player_claims(&st).len();
        let (st, ok, msg) = act(st, "build", obj(vec![
            ("type", txt("celeiro")), ("x", num(-150.0)), ("y", num(-120.0)),
        ]));
        assert!(ok, "{msg}");
        assert_eq!(count_any_buildings(&st, "celeiro"), 1);
        // Estrada p/ leste reivindica chunks novos e explora vizinhos.
        let (st, ok, msg) = act(st, "road", obj(vec![
            ("points", Value::Arr(vec![
                Value::Arr(vec![num(0.0), num(0.0)]),
                Value::Arr(vec![num(1100.0), num(0.0)]),
            ])),
        ]));
        assert!(ok, "{msg}");
        assert!(player_claims(&st).len() > claims_before, "claims não cresceram");
        assert!(claim_owner(&st, 3, 0) == Some(PLAYER_ID));
        assert!(geo_arr(&st, "explored").len() > 25);
        // Construir fora do território é recusado com motivo.
        let (_, ok, msg) = act(st, "build", obj(vec![
            ("type", txt("casa")), ("x", num(9000.0)), ("y", num(9000.0)),
        ]));
        assert!(!ok && msg.contains("estrada"), "{msg}");
    }

    #[test]
    fn save_load_round_trip() {
        let st = tick(new_state(), 35.0);
        let saved = game_call(5, &obj(vec![("state", st.clone())])).unwrap();
        let save = saved.text("save").unwrap().to_string();
        assert!(!save.is_empty());
        let loaded = game_call(6, &obj(vec![("save", txt(&save))])).unwrap();
        let back = loaded.get("state").unwrap();
        assert_eq!(gf(back, "totalDays", 0.0), gf(&st, "totalDays", 0.0));
        assert_eq!(gs(back, "kingdom", ""), "Reino Teste");
        assert_eq!(player_claims(back), player_claims(&st));
        // Save antigo (v20) é recusado: save novo limpo.
        let mut old = st.clone();
        sf(&mut old, "version", 20.0);
        assert!(game_call(5, &obj(vec![("state", old)])).is_err());
        assert!(game_call(6, &obj(vec![("save", txt("!!!"))])).is_err());
    }

    fn ui_out(st: &Value, screen: &str, w: f64, h: f64, page: f64, speed: f64) -> Vec<Value> {
        let out = game_call(4, &obj(vec![
            ("state", st.clone()),
            ("screen", txt(screen)),
            ("viewport", obj(vec![("w", num(w)), ("h", num(h))])),
            ("selected", Value::Null),
            ("page", num(page)),
            ("speed", num(speed)),
            ("settings", obj(vec![("autoSave", Value::Bool(true)),
                                   ("sound", Value::Bool(true))])),
        ])).unwrap();
        arr_of(&out, "nodes")
    }
    fn node_by<'a>(nodes: &'a [Value], id: &str) -> &'a Value {
        nodes.iter().find(|n| gs(n, "id", "") == id)
            .unwrap_or_else(|| panic!("sem nó {id}: {:?}",
                nodes.iter().map(|n| gs(n, "id", "")).collect::<Vec<_>>()))
    }
    fn overlaps(a: &Value, b: &Value) -> bool {
        gf(a, "x", 0.0) < gf(b, "x", 0.0) + gf(b, "w", 0.0) - 1.0
            && gf(a, "x", 0.0) + gf(a, "w", 0.0) > gf(b, "x", 0.0) + 1.0
            && gf(a, "y", 0.0) < gf(b, "y", 0.0) + gf(b, "h", 0.0) - 1.0
            && gf(a, "y", 0.0) + gf(a, "h", 0.0) > gf(b, "y", 0.0) + 1.0
    }

    #[test]
    fn ui_home_game_e_menus_com_fechar() {
        let st = new_state();
        for (screen, w, h) in [
            ("home", 390.0, 844.0), ("create", 390.0, 844.0),
            ("game", 390.0, 844.0), ("build", 390.0, 844.0),
            ("kingdom", 834.0, 1112.0), ("world", 1440.0, 900.0),
            ("cards", 390.0, 844.0), ("more", 390.0, 844.0), ("settings",390.0,844.0),("summary",390.0,844.0),
            ("economy", 390.0, 844.0),
        ] {
            let nodes = ui_out(&st, screen, w, h, 0.0, 1.0);
            assert!(!nodes.is_empty(), "{screen} sem nós");
            for n in &nodes {
                for k in ["id", "kind", "x", "y", "w", "h", "label", "action", "args", "enabled", "style"] {
                    assert!(n.get(k).is_some(), "{screen} nó sem {k}");
                }
                assert!(gf(n, "x", -1.0) >= -1.0 && gf(n, "x", 0.0) + gf(n, "w", 0.0) <= w + 1.0,
                        "{screen} nó fora da tela: {:?}", n.text("id"));
                assert!(gf(n, "y", -1.0) >= -1.0 && gf(n, "y", 0.0) + gf(n, "h", 0.0) <= h + 1.0,
                        "{screen} nó fora da tela (y): {:?}", n.text("id"));
                if gs(n, "kind", "") == "button" {
                    assert!(gf(n, "h", 0.0) >= 48.0, "{screen} botão <48px altura: {:?}", n.text("id"));
                    assert!(gf(n, "w", 0.0) >= 48.0, "{screen} botão <48px largura: {:?} w={}",
                            n.text("id"), gf(n, "w", 0.0));
                }
            }
            if ["build", "kingdom", "world", "cards", "more", "settings", "summary", "economy", "create"].contains(&screen) {
                assert!(nodes.iter().any(|n| gs(n, "label", "") == "✕"),
                        "{screen} sem botão de fechar");
            }
            if screen == "game" {
                for tab in ["tab-build", "tab-kingdom", "tab-world", "tab-cards", "tab-more"] {
                    assert!(nodes.iter().any(|n| gs(n, "id", "") == tab), "sem {tab}");
                }
                assert!(nodes.iter().all(|n| gs(n, "style", "") != "glass"), "vidro fosco vazou");
                assert!(nodes.iter().all(|n| !["parchment", "wood"].contains(&gs(n, "style", ""))), "estilo antigo vazou");
            }
        }
    }

    #[test]
    fn ui_layout_painel_lateral_doca_cards_badges_tooltips() {
        // Estado com pendências reais: carta, obra na fila, pesquisa,
        // austeridade e vizinho hostil.
        let mut st = new_state();
        st.set("pendingEvent", obj(vec![
            ("title", txt("Carta")), ("text", txt("Decida")),
            ("choices", Value::Arr(vec![txt("Sim"), txt("Não")])),
        ]));
        let mut buildings = arr_of(&st, "buildings");
        buildings.push(obj(vec![("id", num(900.0)), ("type", txt("celeiro")),
            ("x", num(200.0)), ("y", num(200.0)), ("progress", num(0.4)), ("level", num(1.0))]));
        set_arr(&mut st, "buildings", buildings);
        st.set("research", obj(vec![("id", txt("sementes")),
            ("progress", num(9.0)), ("cost", num(36.0))]));
        econ_set(&mut st, "austerity", 1.0);
        econ_set(&mut st, "debt", 999.0);
        let mut neighbors = arr_of(&st, "neighbors");
        if neighbors.is_empty() {
            neighbors.push(obj(vec![("id", num(2.0)), ("name", txt("Hostil")),
                ("relation", num(-80.0)), ("territory", num(3.0)),
                ("currency", num(2.0)), ("currencyName", txt("moeda"))]));
        } else {
            sf(&mut neighbors[0], "relation", -80.0);
        }
        set_arr(&mut st, "neighbors", neighbors);
        // nextStep garantido p/ objetivo na HUD.
        let st = tick(st, 1.0);
        let mut st = st;
        st.set("pendingEvent", obj(vec![
            ("title", txt("Carta")), ("text", txt("Decida")),
            ("choices", Value::Arr(vec![txt("Sim"), txt("Não")])),
        ]));
        econ_set(&mut st, "austerity", 1.0);
        econ_set(&mut st, "debt", 999.0);
        let mut neighbors = arr_of(&st, "neighbors");
        if !neighbors.is_empty() { sf(&mut neighbors[0], "relation", -80.0); }
        set_arr(&mut st, "neighbors", neighbors);

        for (w, h) in [(390.0, 844.0), (834.0, 1112.0), (1440.0, 900.0)] {
            for screen in ["game", "build", "kingdom", "world", "cards",
                           "more", "settings", "summary", "economy"] {
                let nodes = ui_out(&st, screen, w, h, 0.0, 4.0);
                // Sem modal cheio: nenhum backdrop, mapa clicável.
                assert!(!nodes.iter().any(|n| gs(n, "id", "") == "modal-backdrop"),
                        "{screen} {w}x{h} com backdrop modal");
                // HUD sempre visível: barra sticky 1 linha, engrenagem,
                // relógio+velocidades, objetivo e doca.
                let top = node_by(&nodes, "hud-top");
                assert_eq!(gf(top, "y", -1.0), 0.0, "{screen} barra não sticky no topo");
                assert_eq!(gf(top, "h", 0.0), 48.0, "{screen} barra não é 1 linha de 48");
                assert_eq!(gf(top, "w", 0.0), w, "{screen} barra não cobre a largura");
                let gear = node_by(&nodes, "settings-gear");
                assert_eq!(gs(gear, "label", ""), "⚙");
                assert_eq!(gs(gear, "action", ""), "screen");
                assert_eq!(gear.get("args").map(|a| gs(a, "screen", "")), Some("settings"));
                assert!(gf(gear, "w", 0.0) >= 48.0 && gf(gear, "h", 0.0) >= 48.0);
                assert!(gf(gear, "y", 99.0) < 48.0, "engrenagem fora da barra do topo");
                let clock = node_by(&nodes, "hud-clock");
                let speed_panel = node_by(&nodes, "speed-panel");
                assert!(gf(clock, "y", 0.0) >= 48.0, "relógio sobre a barra");
                assert!(overlaps(clock, speed_panel), "relógio fora do conjunto de velocidades");
                // Velocidade ativa = input.speed (4 => speed-2).
                assert_eq!(gs(node_by(&nodes, "speed-2"), "style", ""), "active",
                           "{screen} velocidade ativa errada");
                assert_ne!(gs(node_by(&nodes, "speed-1"), "style", ""), "active");
                node_by(&nodes, "next-step");
                node_by(&nodes, "dock");
                // Recursos: 6 chips na barra, tooltip taxa/estoque.
                for key in RESOURCE_IDS {
                    let chip = node_by(&nodes, &format!("res-{key}"));
                    assert!(gf(chip, "y", 99.0) < 48.0 && gf(chip, "h", 0.0) >= 48.0,
                            "{key} fora da barra de 1 linha");
                    let args = chip.get("args").unwrap();
                    let tooltip = gs(args, "tooltip", "");
                    assert!(tooltip.contains("estoque") && tooltip.contains("taxa"),
                            "{key} tooltip sem taxa/estoque: {tooltip}");
                    assert!(args.num("stock").is_some() && args.num("rate").is_some());
                }
                // Fila: obra + pesquisa como barras com progresso.
                let queue: Vec<&Value> = nodes.iter()
                    .filter(|n| gs(n, "id", "").starts_with("queue-")).collect();
                assert!(queue.len() >= 2, "{screen} {w} fila sem barras: {}", queue.len());
                for q in &queue {
                    assert_eq!(gs(q, "kind", ""), "bar");
                    let args = q.get("args").unwrap();
                    let p = args.num("progress").unwrap();
                    assert!((0.0..=1.0).contains(&p));
                    assert!(!gs(args, "tooltip", "").is_empty());
                }
                // Badges numeradas nas abas da doca.
                let badge = |id: &str| node_by(&nodes, id).get("args")
                    .and_then(|a| a.num("badge")).unwrap_or(-1.0);
                assert_eq!(badge("tab-cards"), 1.0, "{screen} badge cartas");
                assert_eq!(badge("tab-build"), 1.0, "{screen} badge obras na fila");
                assert!(badge("tab-more") >= 1.0, "{screen} badge economia/austeridade");
                assert!(badge("tab-world") >= 1.0, "{screen} badge vizinho hostil");
                for tab in ["tab-build", "tab-kingdom", "tab-world", "tab-cards", "tab-more"] {
                    let args = node_by(&nodes, tab).get("args").unwrap();
                    assert!(!gs(args, "tooltip", "").is_empty(), "{tab} sem tooltip");
                }
                // Sem sobreposição entre peças principais da HUD.
                let mut principal: Vec<&Value> = vec![
                    top, speed_panel, node_by(&nodes, "next-step"),
                    node_by(&nodes, "dock"),
                ];
                principal.extend(queue.iter().copied());
                if let Some(menu) = nodes.iter().find(|n| gs(n, "id", "") == "menu") {
                    principal.push(menu);
                }
                if let Some(bd) = nodes.iter().find(|n| gs(n, "id", "") == "build-dock") {
                    principal.push(bd);
                }
                for i in 0..principal.len() {
                    for j in i + 1..principal.len() {
                        assert!(!overlaps(principal[i], principal[j]),
                            "{screen} {w}x{h} sobreposição {} x {}",
                            gs(principal[i], "id", ""), gs(principal[j], "id", ""));
                    }
                }
                if screen == "build" {
                    // Doca inferior de cards quadrados grandes, paginada,
                    // sem painel lateral pesado.
                    assert!(!nodes.iter().any(|n| gs(n, "id", "") == "menu"),
                            "build com painel lateral");
                    let bd = node_by(&nodes, "build-dock");
                    assert!(gf(bd, "y", 0.0) > h / 2.0, "build dock não é inferior");
                    let cards: Vec<&Value> = nodes.iter()
                        .filter(|n| gs(n, "id", "").starts_with("build-card-")).collect();
                    assert!(cards.len() >= 4, "poucos cards: {}", cards.len());
                    for c in &cards {
                        assert!((gf(c, "w", 0.0) - gf(c, "h", 0.0)).abs() < 0.01,
                                "card não quadrado");
                        assert!(gf(c, "w", 0.0) >= 72.0, "card pequeno demais");
                        assert!(gf(c, "y", 0.0) >= gf(bd, "y", 0.0)
                                && gf(c, "y", 0.0) + gf(c, "h", 0.0)
                                    <= gf(bd, "y", 0.0) + gf(bd, "h", 0.0) + 1.0,
                                "card fora da doca");
                        let args = c.get("args").unwrap();
                        assert_eq!(gs(args, "hover", ""), "raise", "card sem hover sobe");
                        assert!(args.get("cost").is_some(), "card sem custo em args");
                        let tooltip = gs(args, "tooltip", "");
                        assert!(tooltip.contains("custo") || tooltip.contains("grátis")
                                || tooltip.contains("sem custo"),
                                "card tooltip sem custo: {tooltip}");
                    }
                    node_by(&nodes, "page-next");
                    node_by(&nodes, "page-info");
                } else if screen != "game" {
                    // Painel lateral compacto direito, não cobre a tela.
                    let menu = node_by(&nodes, "menu");
                    let mw = gf(menu, "w", 0.0);
                    assert!(mw <= 340.0, "{screen} painel {mw} > 340");
                    assert!(mw >= 300.0, "{screen} painel {mw} < 300");
                    if w < 600.0 {
                        assert!((mw - (340.0_f64.min(w - 56.0))).abs() < 0.01,
                                "{screen} painel celular fora de min(340, vw-56): {mw}");
                        assert!(gf(menu, "x", 0.0) >= 40.0,
                                "{screen} sem faixa de mapa clicável à esquerda");
                    }
                    assert!(gf(menu, "x", 0.0) + mw <= w + 1.0);
                    assert!(gf(menu, "x", 0.0) + mw >= w - 9.0,
                            "{screen} painel não ancorado à direita");
                    assert!(gf(menu, "y", 0.0) >= 108.0, "{screen} painel sobre barra/relógio");
                    let dock = node_by(&nodes, "dock");
                    assert!(gf(menu, "y", 0.0) + gf(menu, "h", 0.0) <= gf(dock, "y", 0.0) + 1.0,
                            "{screen} painel sobre a doca");
                    // Abas do painel com badge + linhas com tooltip.
                    assert!(node_by(&nodes, "menu-tab-cards").get("args")
                        .and_then(|a| a.num("badge")) == Some(1.0));
                    for r in nodes.iter().filter(|n| gs(n, "id", "").starts_with("row-")) {
                        let args = r.get("args").unwrap();
                        assert!(!gs(args, "tooltip", "").is_empty(),
                                "{screen} linha sem tooltip: {}", gs(r, "label", ""));
                    }
                }
            }
        }
        // Settings: áudio, autosave, export/import na 1ª página.
        let nodes = ui_out(&st, "settings", 390.0, 844.0, 0.0, 1.0);
        let actions: Vec<&str> = nodes.iter().map(|n| gs(n, "action", "")).collect();
        assert!(actions.contains(&"setting:autoSave"), "settings sem setting:autoSave: {actions:?}");
        assert!(actions.contains(&"setting:sound"), "settings sem áudio");
        let nodes2 = ui_out(&st, "settings", 390.0, 844.0, 1.0, 1.0);
        let actions2: Vec<&str> = nodes2.iter().map(|n| gs(n, "action", "")).collect();
        assert!(actions.contains(&"export_save") || actions2.contains(&"export_save"),
                "settings sem exportar save");
        assert!(actions.contains(&"import_save") || actions2.contains(&"import_save"),
                "settings sem importar save");
        // Sem pendência, badge zera (não inventa).
        let clean = new_state();
        let nodes = ui_out(&clean, "game", 390.0, 844.0, 0.0, 0.0);
        assert_eq!(node_by(&nodes, "tab-cards").get("args")
            .and_then(|a| a.num("badge")), Some(0.0));
        assert_eq!(gs(node_by(&nodes, "speed-0"), "style", ""), "active",
                   "pausa ativa com speed=0");
        // Card de construção paginado: página 2 traz prédios com
        // tooltip de produção/custo/obra.
        let nodes = ui_out(&clean, "build", 1440.0, 900.0, 1.0, 1.0);
        let cards: Vec<&Value> = nodes.iter()
            .filter(|n| gs(n, "id", "").starts_with("build-card-")).collect();
        assert!(!cards.is_empty());
        assert!(cards.iter().any(|c| {
            let t = gs(c.get("args").unwrap(), "tooltip", "");
            t.contains("obra de") && t.contains("custo")
        }), "cards da página 2 sem tooltip produção/custo");
    }

    #[test]
    fn era_requisitos_calculam_e_progride() {
        let mut st = new_state();
        let reqs = era_requirements(&st);
        assert_eq!(reqs.len(), 5);
        assert!(reqs.iter().any(|r| !r.3));
        // Força os requisitos da Aldeia e o tick promove a era.
        rich(&mut st);
        sf(&mut st, "pop", 60.0);
        sf(&mut st, "approval", 80.0);
        add_stat(&mut st, "oreMined", 10.0);
        let (st, ok, msg) = act(st, "build", obj(vec![
            ("type", txt("celeiro")), ("x", num(-150.0)), ("y", num(-120.0)),
        ]));
        assert!(ok, "{msg}");
        let mut st = st;
        // Celeiro pronto na hora p/ o teste (construção é testada no tick).
        let mut buildings = arr_of(&st, "buildings");
        for b in buildings.iter_mut() {
            sf(b, "progress", 1.0);
        }
        set_arr(&mut st, "buildings", buildings);
        let fog_before = fog_radius(&st);
        let st = tick(st, 3.0);
        assert_eq!(gf(&st, "era", 0.0), 1.0, "era não avançou: {:?}", era_requirements(&st));
        assert!(fog_radius(&st) > fog_before, "névoa não recuou com a era");
    }

    #[test]
    fn melhoria2_simulacao_por_camadas() {
        let st = tick(new_state(), 30.0);
        let layers = st.get("simLayers").unwrap().clone();
        assert!(gf(&layers, "nearChunks", 0.0) >= 9.0);
        assert!(gf(&layers, "farClaims", 0.0) > 0.0, "vizinhos longe contam como far");
        assert!(gf(&layers, "farPopulation", 0.0) > 500.0);
        assert!(gf(&layers, "lastFarTickDay", 0.0) >= 28.0, "tick distante semanal rodou");
        // NPCs são coortes: perto detalhado, longe só número.
        let cohorts = st.get("people").map(|p| arr_of(p, "cohorts")).unwrap_or_default();
        assert!(cohorts.iter().any(|c| gs(c, "detail", "") == "near"));
        assert!(cohorts.iter().any(|c| gs(c, "detail", "") == "far"));
        let near_sum: f64 = cohorts
            .iter()
            .filter(|c| gs(c, "detail", "") == "near")
            .map(|c| gf(c, "count", 0.0))
            .sum();
        assert!((near_sum - gf(&st, "pop", 0.0)).abs() < 1.0, "coortes perto somam a pop");
    }

    #[test]
    fn melhoria4_proximo_passo_sempre_claro() {
        let st = new_state();
        let next = st.get("nextStep").unwrap().clone();
        assert!(!gs(&next, "title", "").is_empty());
        assert!(!gs(&next, "hint", "").is_empty());
        let p = gf(&next, "progress", -1.0);
        assert!((0.0..=1.0).contains(&p));
        // Depois de cumprir a escada inicial, o passo muda.
        let mut st = st;
        rich(&mut st);
        let (st, ok, _) = act(st, "build", obj(vec![
            ("type", txt("casa")), ("x", num(-40.0)), ("y", num(80.0)),
        ]));
        assert!(ok);
        let (st, ok, _) = act(st, "build", obj(vec![
            ("type", txt("celeiro")), ("x", num(40.0)), ("y", num(80.0)),
        ]));
        assert!(ok);
        let next2 = st.get("nextStep").unwrap().clone();
        assert_ne!(gs(&next2, "id", ""), "casas");
        // Nó do próximo passo existe na HUD.
        let out = game_call(4, &obj(vec![
            ("state", st),
            ("screen", txt("game")),
            ("viewport", obj(vec![("w", num(390.0)), ("h", num(844.0))])),
        ]))
        .unwrap();
        assert!(arr_of(&out, "nodes").iter().any(|n| gs(n, "id", "") == "next-step"));
        assert!(arr_of(&out, "nodes").iter().any(|n| gs(n, "id", "") == "next-step-bar"));
    }

    #[test]
    fn melhoria5_expandir_recompensa() {
        let mut st = new_state();
        rich(&mut st);
        let biomes_before = arr_of(&st, "discoveredBiomes").len();
        let discoveries_before = stat(&st, "discoveries");
        // Estradas cardinais: chunks/biomas novos; oceano recusa sem cobrar
        // e a expansão segue pelas direções de terra firme/ponte.
        let mut st = st;
        let mut built = 0;
        for (x,y) in [(2400.0,0.0),(-2400.0,0.0),(0.0,2400.0),(0.0,-2400.0),(2400.0,2400.0),(-2400.0,-2400.0)] {
            let (next, ok, _) = act(st, "road", obj(vec![("points", Value::Arr(vec![Value::Arr(vec![num(0.0),num(0.0)]),Value::Arr(vec![num(x),num(y)])]))]));
            st = next; if ok { built += 1; }
        }
        assert!(built >= 2, "nenhuma estrada de expansão em terra");
        assert!(stat(&st, "discoveries") > discoveries_before + 10.0);
        assert!(
            arr_of(&st, "discoveredBiomes").len() > biomes_before,
            "nenhum bioma novo numa estrada de 13 chunks"
        );
        // Bônus real entrou na crônica/estado.
        let chron = arr_of(&st, "chronicle");
        assert!(
            chron.iter().any(|c| c.as_str().map(|s| s.contains("Novo bioma")).unwrap_or(false)),
            "bônus de bioma não registrado"
        );
        // Batedor também descobre (e pode abrir vizinho/comércio).
        let (st, ok, msg) = act(st, "scout", obj(vec![]));
        assert!(ok, "{msg}");
        assert!(stat(&st, "discoveries") > discoveries_before + 10.0);
    }

    #[test]
    fn acoes_ponta_a_ponta() {
        let mut st = new_state();
        rich(&mut st);
        sf(&mut st, "era", 3.0); // destrava quartel/casa-moeda/cidade-filha
        let steps: Vec<(&str, Value)> = vec![
            ("field", obj(vec![("crop", txt("milho")), ("x", num(-160.0)), ("y", num(-200.0))])),
            ("jobs", obj(vec![("job", txt("agricultores")), ("delta", num(2.0))])),
            ("tax", obj(vec![("level", num(2.0))])),
            ("ration", obj(vec![("level", num(0.0))])),
            ("law", obj(vec![("id", txt("sopa"))])),
            ("research", obj(vec![("id", txt("sementes"))])),
            ("build", obj(vec![("type", txt("quartel")), ("x", num(-40.0)), ("y", num(-140.0))])),
            ("build", obj(vec![("type", txt("casa-moeda")), ("x", num(-150.0)), ("y", num(20.0))])),
            ("fence", obj(vec![("points", Value::Arr(vec![
                Value::Arr(vec![num(-200.0), num(200.0)]),
                Value::Arr(vec![num(-80.0), num(200.0)]),
                Value::Arr(vec![num(-80.0), num(320.0)]),
                Value::Arr(vec![num(-200.0), num(320.0)]),
                Value::Arr(vec![num(-200.0), num(200.0)]),
            ]))])),
        ];
        for (kind, args) in steps {
            let (next, ok, msg) = act(st, kind, args);
            assert!(ok, "{kind}: {msg}");
            st = next;
        }
        assert!(st.get("herd").and_then(|h| h.boolean("enclosed")).unwrap_or(false));
        // Prédios prontos p/ recrutar/cunhar.
        let mut buildings = arr_of(&st, "buildings");
        for b in buildings.iter_mut() {
            sf(b, "progress", 1.0);
        }
        set_arr(&mut st, "buildings", buildings);
        for (kind, args) in [
            ("recruit", obj(vec![("count", num(5.0))])),
            ("mint", obj(vec![("gold", num(30.0))])),
            ("diplomacy", obj(vec![("neighbor", num(2.0)), ("mode", txt("gift"))])),
            ("trade", obj(vec![("neighbor", num(2.0)), ("resource", txt("comida")), ("amount", num(50.0))])),
            ("border_post", obj(vec![("cx", num(1.0)), ("cy", num(0.0))])),
            ("found_daughter", obj(vec![("cx", num(-1.0)), ("cy", num(1.0))])),
        ] {
            let (next, ok, msg) = act(st, kind, args);
            assert!(ok, "{kind}: {msg}");
            st = next;
        }
        assert!(gf(&st, "moedas", 0.0) > 200.0);
        assert_eq!(geo_arr(&st, "daughterCities").len(), 1);
        assert_eq!(geo_arr(&st, "borderPosts").len(), 1);
        // Evento: força carta e resolve.
        sf(&mut st, "nextEventDay", 0.0);
        let st = tick(st, 1.0);
        assert!(!matches!(st.get("pendingEvent"), None | Some(Value::Null)));
        let (st, ok, msg) = act(st, "event_choice", obj(vec![("choice", num(0.0))]));
        assert!(ok, "{msg}");
        assert!(matches!(st.get("pendingEvent"), Some(Value::Null)));
        // Demolir devolve madeira.
        let id = arr_of(&st, "buildings")[0].num("id").unwrap();
        let (_, ok, msg) = act(st, "demolish", obj(vec![("id", num(id))]));
        assert!(ok, "{msg}");
    }
    fn fence_rect(st: Value, x0: f64, y0: f64, x1: f64, y1: f64, close: bool)
        -> (Value, bool, String)
    {
        let mut pts = vec![
            Value::Arr(vec![num(x0), num(y0)]),
            Value::Arr(vec![num(x1), num(y0)]),
            Value::Arr(vec![num(x1), num(y1)]),
            Value::Arr(vec![num(x0), num(y1)]),
        ];
        if close {
            pts.push(Value::Arr(vec![num(x0), num(y0)]));
        }
        act(st, "fence", obj(vec![("points", Value::Arr(pts))]))
    }

    #[test]
    fn cercado_flood_fill_aberto_nao_segura() {
        // Retângulo ABERTO (falta fechar o último lado): a heurística
        // antiga dizia fechado pela área do retângulo envolvente.
        let mut st = new_state();
        rich(&mut st);
        let (st2, ok, msg) = fence_rect(st.clone(), -160.0, 240.0, 40.0, 360.0, false);
        assert!(ok, "{msg}");
        assert!(!pen_enclosed(&st2), "cerca aberta fechou o cercado: {msg}");
        // Sem cercado fechado, nenhum animal doméstico aparece.
        let st2 = tick(st2, 30.0);
        assert_eq!(herd_total(&st2), 0.0, "animal sem cercado fechado");
        // "U" grande também não fecha.
        let (st3, ok, _) = act(st.clone(), "fence", obj(vec![("points", Value::Arr(vec![
            Value::Arr(vec![num(-160.0), num(240.0)]),
            Value::Arr(vec![num(-160.0), num(360.0)]),
            Value::Arr(vec![num(40.0), num(360.0)]),
            Value::Arr(vec![num(40.0), num(240.0)]),
        ]))]));
        assert!(ok);
        assert!(!pen_enclosed(&st3), "cerca em U fechou o cercado");
        // Fechando o perímetro: flood fill acha o interior.
        let (st4, ok, msg) = fence_rect(st, -160.0, 240.0, 40.0, 360.0, true);
        assert!(ok, "{msg}");
        assert!(pen_enclosed(&st4), "cercado fechado não detectado: {msg}");
        assert!(pen_area(&st4) >= rules::FENCE_MIN_AREA, "área {}", pen_area(&st4));
        let pen = st4.get("herd").unwrap().get("pen").unwrap().clone();
        let points = arr_of(&pen, "points");
        assert!(!points.is_empty(), "sem pontos seguros p/ animal");
        for p in &points {
            let a = p.as_arr().unwrap();
            let (x, y) = (a[0].as_f64().unwrap(), a[1].as_f64().unwrap());
            assert!(x > -160.0 && x < 40.0 && y > 240.0 && y < 360.0,
                "ponto de animal fora do cercado: {x},{y}");
        }
        // Aldeões capturam e o rebanho fica.
        let st4 = tick(st4, 40.0);
        assert!(herd_total(&st4) > 0.0, "rebanho não entrou no cercado fechado");
        // Abrir buraco (demolir trecho) solta o rebanho.
        let herd_before = herd_total(&st4);
        let (st5, ok, msg) = act(st4, "demolish", obj(vec![
            ("x", num(-80.0)), ("y", num(240.0)),
        ]));
        assert!(ok, "{msg}");
        assert!(!pen_enclosed(&st5), "buraco na cerca não abriu o cercado: {msg}");
        let st5 = tick(st5, 6.0);
        assert!(herd_total(&st5) < herd_before,
            "rebanho não fugiu do cercado aberto: {} -> {}", herd_before, herd_total(&st5));
        // Muro (action "wall", era Aldeia) também fecha cercado.
        let mut st6 = new_state();
        rich(&mut st6);
        let (_, ok, msg) = act(st6.clone(), "wall", obj(vec![("points", Value::Arr(vec![
            Value::Arr(vec![num(-140.0), num(220.0)]),
            Value::Arr(vec![num(40.0), num(220.0)]),
        ]))]));
        assert!(!ok && msg.contains("Aldeia"), "muro na era 0: {msg}");
        sf(&mut st6, "era", 1.0);
        let (st6, ok, msg) = act(st6, "wall", obj(vec![("points", Value::Arr(vec![
            Value::Arr(vec![num(-140.0), num(220.0)]),
            Value::Arr(vec![num(40.0), num(220.0)]),
            Value::Arr(vec![num(40.0), num(340.0)]),
            Value::Arr(vec![num(-140.0), num(340.0)]),
            Value::Arr(vec![num(-140.0), num(220.0)]),
        ]))]));
        assert!(ok, "{msg}");
        assert!(pen_enclosed(&st6), "muro fechado não virou cercado: {msg}");
        assert!(!arr_of(&st6, "walls").is_empty());
    }

    #[test]
    fn colocacao_sem_sobreposicao_com_codigo() {
        let mut st = new_state();
        rich(&mut st);
        // Em cima de casa existente.
        let (_, ok, msg) = act(st.clone(), "build", obj(vec![
            ("type", txt("casa")), ("x", num(-80.0)), ("y", num(-40.0)),
        ]));
        assert!(!ok && msg.contains("sobrepõe"), "{msg}");
        // Em cima de campo.
        let (_, ok, msg) = act(st.clone(), "build", obj(vec![
            ("type", txt("celeiro")), ("x", num(-160.0)), ("y", num(120.0)),
        ]));
        assert!(!ok && msg.contains("campo"), "{msg}");
        // Em cima da estrada.
        let (_, ok, msg) = act(st.clone(), "build", obj(vec![
            ("type", txt("casa")), ("x", num(80.0)), ("y", num(0.0)),
        ]));
        assert!(!ok && msg.contains("estrada"), "{msg}");
        // Na água (lago a noroeste é água em qualquer seed).
        let (_, ok, msg) = act(st.clone(), "build", obj(vec![
            ("type", txt("casa")), ("x", num(-375.0)), ("y", num(-220.0)),
        ]));
        assert!(!ok && (msg.contains("água") || msg.contains("território") || msg.contains("reino")), "{msg}");
        // Campo sobre campo e campo sobre prédio.
        let (_, ok, _) = act(st.clone(), "field", obj(vec![
            ("crop", txt("trigo")), ("x", num(-160.0)), ("y", num(120.0)),
        ]));
        assert!(!ok, "campo sobre campo passou");
        let (_, ok, _) = act(st.clone(), "field", obj(vec![
            ("crop", txt("trigo")), ("x", num(-80.0)), ("y", num(-40.0)),
        ]));
        assert!(!ok, "campo sobre casa passou");
        // Lugar livre passa; encostar na borda também.
        let (st2, ok, msg) = act(st.clone(), "build", obj(vec![
            ("type", txt("casa")), ("x", num(-150.0)), ("y", num(-120.0)),
        ]));
        assert!(ok, "{msg}");
        let (_, ok, msg) = act(st2, "build", obj(vec![
            ("type", txt("casa")), ("x", num(-94.0)), ("y", num(-120.0)),
        ]));
        assert!(ok, "casa encostada na vizinha recusada: {msg}");
        // op 7 (ghost): código estável + pegada, sem construir.
        let out = game_call(7, &obj(vec![
            ("state", st.clone()), ("type", txt("casa")),
            ("x", num(-80.0)), ("y", num(-40.0)),
        ])).unwrap();
        assert_eq!(out.boolean("ok"), Some(false));
        assert_eq!(out.text("code"), Some("overlap-building"));
        let fp = out.get("footprint").unwrap();
        assert_eq!(gf(fp, "w", 0.0), 56.0);
        let out = game_call(7, &obj(vec![
            ("state", st.clone()), ("type", txt("casa")),
            ("x", num(-150.0)), ("y", num(-120.0)),
        ])).unwrap();
        assert_eq!(out.boolean("ok"), Some(true), "{:?}", out.text("message"));
        assert_eq!(out.text("code"), Some("ok"));
        // op 3 também devolve code separado da mensagem.
        let out = game_call(3, &obj(vec![
            ("state", st), ("action", obj(vec![
                ("kind", txt("build")),
                ("args", obj(vec![("type", txt("casa")), ("x", num(0.0)), ("y", num(30.0))])),
            ])),
        ])).unwrap();
        assert_eq!(out.boolean("ok"), Some(false));
        assert_eq!(out.text("code"), Some("capital"));
    }

    #[test]
    fn navegacao_perto_astar_longe_agregado() {
        let mut st = new_state();
        rich(&mut st);
        // Muro de casas bloqueando o caminho direto capital -> campo leste?
        // Usa o layout inicial: rotas p/ campos/casas/pescador existem,
        // nenhum ponto do caminho cai em água/prédio, e há fluxo far.
        let st = tick(st, 1.0);
        let nav = st.get("nav").expect("state.nav").clone();
        let routes = arr_of(&nav, "routes");
        assert!(!routes.is_empty(), "sem rotas perto");
        assert!(routes.iter().any(|r| gs(r, "role", "") == "agricultores"),
            "agricultor sem rota p/ campo");
        for r in &routes {
            assert_eq!(gs(r, "detail", ""), "near");
            let path = arr_of(r, "path");
            assert!(path.len() >= 2, "rota {} sem caminho", gs(r, "role", ""));
            for p in &path {
                let a = p.as_arr().unwrap();
                let (x, y) = (a[0].as_f64().unwrap(), a[1].as_f64().unwrap());
                assert!(!water_at(&st, x, y), "rota {} atravessa água em {x},{y}", gs(r, "role", ""));
                for b in arr_of(&st, "buildings") {
                    assert!(!building_rect(&b).contains(x, y, -4.0),
                        "rota {} atravessa prédio em {x},{y}", gs(r, "role", ""));
                }
            }
        }
        let far = arr_of(&nav, "farFlows");
        assert!(!far.is_empty(), "sem fluxo agregado longe");
        assert!(far.iter().all(|f| gs(f, "detail", "") == "far"
            && f.get("path").is_none() && gf(f, "periodDays", 0.0) > 0.0));
        // Coortes ligadas a rotas; cache: tick sem mudar layout mantém sig.
        let cohorts = st.get("people").map(|p| arr_of(p, "cohorts")).unwrap_or_default();
        assert!(cohorts.iter().any(|c| gs(c, "detail", "") == "near" && gf(c, "route", -1.0) >= 0.0),
            "coorte perto sem rota");
        let sig = gf(&nav, "sig", 0.0);
        let st2 = tick(st, 5.0);
        assert_eq!(gf(st2.get("nav").unwrap(), "sig", 0.0), sig,
            "rotas recalculadas sem mudança de layout");
        // Cercado fechado com portão: vaqueiro tem rota até o portão e
        // o caminho não atravessa a cerca (só pelo portão).
        let mut st3 = new_state();
        rich(&mut st3);
        let (st3, ok, msg) = act(st3, "fence", obj(vec![
            ("gate", Value::Bool(true)),
            ("points", Value::Arr(vec![
                Value::Arr(vec![num(-140.0), num(220.0)]),
                Value::Arr(vec![num(40.0), num(220.0)]),
                Value::Arr(vec![num(40.0), num(340.0)]),
                Value::Arr(vec![num(-140.0), num(340.0)]),
                Value::Arr(vec![num(-140.0), num(220.0)]),
            ])),
        ]));
        assert!(ok, "{msg}");
        assert!(pen_enclosed(&st3));
        let nav3 = st3.get("nav").unwrap().clone();
        let vaq = arr_of(&nav3, "routes").into_iter()
            .find(|r| gs(r, "role", "") == "vaqueiros")
            .expect("vaqueiro sem rota");
        assert!(vaq.boolean("reached").unwrap_or(false), "vaqueiro não alcança o portão");
    }

    #[test]
    fn contratar_npc_custa_exige_casa_e_oficio() {
        let st = new_state();
        assert_eq!(DAY_LENGTH_SECONDS, 600.0);
        assert_eq!(gf(&st, "hour", 0.0), DAY_START_HOUR);
        let pop0 = gf(&st, "pop", 0.0);
        let gold0 = res(&st, "ouro");
        let food0 = res(&st, "comida");
        let (st, ok, msg) = act(st, "hire", obj(vec![
            ("job", txt("agricultores")), ("count", num(1.0)),
        ]));
        assert!(ok, "{msg}");
        assert_eq!(gf(&st, "pop", 0.0), pop0 + 1.0);
        // custo cobrado (objetivo pode pagar bônus junto da ação)
        assert!(res(&st, "comida") < food0);
        assert_eq!(stat(&st, "hired"), 1.0);
        let _ = gold0;
        assert_eq!(job(&st, "agricultores"), 7.0);
        // Especialista sem prédio não contrata.
        let (_, ok, msg) = act(st.clone(), "hire", obj(vec![
            ("job", txt("ferreiros")), ("count", num(1.0)),
        ]));
        assert!(!ok && msg.contains("forja"), "{msg}");
        let (_, ok, msg) = act(st.clone(), "hire", obj(vec![
            ("job", txt("professores")), ("count", num(1.0)),
        ]));
        assert!(!ok && msg.contains("escola"), "{msg}");
        // Sem moradia livre não contrata.
        let mut full = st.clone();
        let cap = housing_cap(&full);
        sf(&mut full, "pop", cap);
        let (_, ok, msg) = act(full, "hire", obj(vec![
            ("job", txt("agricultores")), ("count", num(1.0)),
        ]));
        assert!(!ok && msg.contains("moradia"), "{msg}");
        // Automático escolhe ofício destravado e atribui.
        let (st, ok, msg) = act(st, "hire", obj(vec![
            ("job", txt("auto")), ("count", num(2.0)),
        ]));
        assert!(ok, "{msg}");
        assert_eq!(gf(&st, "pop", 0.0), pop0 + 3.0);
        // Menu Reino mostra contratação e relógio na HUD.
        let out = game_call(4, &obj(vec![
            ("state", st.clone()), ("screen", txt("kingdom")),
            ("viewport", obj(vec![("w", num(390.0)), ("h", num(844.0))])),
            ("clockHour", num(18.5)),
        ])).unwrap();
        let labels: Vec<String> = arr_of(&out, "nodes").iter()
            .map(|n| gs(n, "label", "").to_string()).collect();
        assert!(labels.iter().any(|l| l.contains("Contratar")), "{labels:?}");
        let out = game_call(4, &obj(vec![
            ("state", st), ("screen", txt("game")),
            ("viewport", obj(vec![("w", num(390.0)), ("h", num(844.0))])),
            ("clockHour", num(18.5)),
        ])).unwrap();
        let title = arr_of(&out, "nodes").into_iter()
            .find(|n| gs(n, "id", "") == "hud-clock").unwrap();
        assert!(gs(&title, "label", "").contains("18:30"), "{}", gs(&title, "label", ""));
    }

    #[test]
    fn balanceamento_simulacao_ritmo_de_era() {
        // Jogador sensato, sem cheat de recurso: constrói o básico,
        // cerca, ajusta empregos e segue o próximo passo. Mede em que
        // dia cada era cai (documentado no relatório).
        let mut st = new_state();
        let find_spot = |st: &Value, ty: &str| -> Option<(f64, f64)> {
            let mut best: Option<(f64, f64, f64)> = None;
            let mut y = -280.0;
            while y <= 420.0 {
                let mut x = -280.0;
                while x <= 280.0 {
                    if validate_placement(st, ty, x, y, 128.0, 88.0).is_ok() {
                        let d = x.hypot(y);
                        if best.map(|(_, _, bd)| d < bd).unwrap_or(true) {
                            best = Some((x, y, d));
                        }
                    }
                    x += 20.0;
                }
                y += 20.0;
            }
            best.map(|(x, y, _)| (x, y))
        };
        let build = |st: Value, ty: &str| -> Value {
            match find_spot(&st, ty) {
                Some((x, y)) => {
                    let (next, ok, _) = act(st.clone(), "build", obj(vec![
                        ("type", txt(ty)), ("x", num(x)), ("y", num(y)),
                    ]));
                    if ok { next } else { st }
                }
                None => st,
            }
        };
        st = build(st, "casa");
        st = build(st, "celeiro");
        st = build(st, "campo");
        let (next, ok, msg) = fence_rect(st.clone(), -140.0, 220.0, 40.0, 340.0, true);
        assert!(ok, "cerca da simulação: {msg}");
        st = next;
        let (next, ok, _) = act(st, "jobs", obj(vec![("jobs", obj(vec![
            ("agricultores", num(8.0)), ("lenhadores", num(5.0)),
            ("mineiros", num(3.0)), ("construtores", num(4.0)),
            ("vaqueiros", num(2.0)), ("pescadores", num(2.0)),
        ]))]));
        assert!(ok);
        st = next;
        let mut era_day = [None; 6];
        era_day[0] = Some(0);
        let mut min_food = f64::MAX;
        for day in 1..=760 {
            st = tick(st, 1.0);
            min_food = min_food.min(res(&st, "comida"));
            let era = gf(&st, "era", 0.0) as usize;
            if era_day[era].is_none() {
                era_day[era] = Some(day);
                eprintln!("era {} ({}) no dia {} pop={:.0} comida={:.0} madeira={:.0} ouro={:.0}",
                    era, ERA_NAMES[era], day, gf(&st, "pop", 0.0),
                    res(&st, "comida"), res(&st, "madeira"), res(&st, "ouro"));
            }
            if day % 10 == 0 {
                // Crescimento é contratar: traz moradores quando há
                // casa livre e caixa (como um jogador sensato).
                for _ in 0..12 {
                    let pop_target = [52.0, 122.0, 232.0, 352.0, 552.0, 600.0][era.min(5)];
                    if res(&st, "ouro") < 18.0 || free_housing(&st) < 2.0
                        || gf(&st, "pop", 0.0) >= pop_target { break; }
                    let (next, ok, _) = act(st.clone(), "hire", obj(vec![
                        ("job", txt("auto")), ("count", num(1.0)),
                    ]));
                    if !ok { break; }
                    st = next;
                }
                // Segue a progressão: casas, mercado, forja, vendas.
                if count_any_buildings(&st, "casa") < 20 {
                    st = build(st, "casa");
                }
                if era >= 1 && count_any_buildings(&st, "mercado") < 1 {
                    st = build(st, "mercado");
                    let (next, _, _) = act(st, "jobs", obj(vec![("jobs", obj(vec![
                        ("comerciantes", num(3.0)), ("ferreiros", num(2.0)),
                        ("agricultores", num(8.0)),
                    ]))]));
                    st = next;
                }
                if era >= 1 && count_any_buildings(&st, "forja") < 1 {
                    st = build(st, "forja");
                }
                if era >= 1 && count_any_buildings(&st, "taverna") < 1 {
                    st = build(st, "taverna");
                }
                if era >= 2 && count_any_buildings(&st, "escola") < 1 {
                    st = build(st, "escola");
                    let (next, _, _) = act(st, "jobs", obj(vec![("jobs", obj(vec![
                        ("escribas", num(2.0)),
                    ]))]));
                    st = next;
                    let (next, _, _) = act(st, "research", obj(vec![("id", txt("sementes"))]));
                    st = next;
                }
                if res(&st, "comida") > 320.0 {
                    let nb = arr_of(&st, "neighbors").into_iter()
                        .max_by(|a, b| gf(a, "relation", 0.0)
                            .partial_cmp(&gf(b, "relation", 0.0))
                            .unwrap_or(std::cmp::Ordering::Equal));
                    if let Some(nb) = nb {
                        let (next, _, _) = act(st, "trade", obj(vec![
                            ("neighbor", num(gf(&nb, "id", 0.0))),
                            ("resource", txt("comida")), ("amount", num(200.0)),
                        ]));
                        st = next;
                    }
                }
                if count_any_buildings(&st, "poco") < 3 {
                    st = build(st, "poco");
                }
                if count_any_buildings(&st, "celeiro") < 3 {
                    st = build(st, "celeiro");
                }
                if era >= 1 && count_any_buildings(&st, "praca-fonte") < 1 {
                    st = build(st, "praca-fonte");
                }
                if era >= 2 && count_any_buildings(&st, "templo") < 1 {
                    st = build(st, "templo");
                }
                if era >= 2 && count_any_buildings(&st, "posto-fronteira") < 1 {
                    st = build(st, "posto-fronteira");
                }
                if era >= 4 && gf(&st, "ration", 1.0) > 0.0 {
                    let (next, _, _) = act(st, "ration", obj(vec![("level", num(0.0))]));
                    st = next;
                }
                if era >= 3 && gf(&st, "tax", 1.0) > 0.0 {
                    let (next, _, _) = act(st, "tax", obj(vec![("level", num(0.0))]));
                    st = next;
                }
                if arr_of(&st, "fields").len() < 12 {
                    st = build(st, "campo");
                }
                if era >= 3 && count_any_buildings(&st, "biblioteca") < 1 {
                    st = build(st, "biblioteca");
                }
                if era >= 3 && count_any_buildings(&st, "casa-moeda") < 1 {
                    st = build(st, "casa-moeda");
                }
                if era >= 2 && arr_of(&st, "techs").len() < 2
                    && matches!(st.get("research"), None | Some(Value::Null))
                {
                    let tech = ["sementes", "rodizio", "canais2"].iter()
                        .find(|t| !has_tech(&st, t)).unwrap_or(&"canais2");
                    let (next, _, _) = act(st, "research", obj(vec![("id", txt(tech))]));
                    st = next;
                }
                if era >= 3 && geo_arr(&st, "daughterCities").len() < 2 {
                    for (cx, cy) in [(-1.0, 1.0), (1.0, 1.0), (-1.0, -1.0)] {
                        let (next, ok, _) = act(st.clone(), "found_daughter", obj(vec![
                            ("cx", num(cx)), ("cy", num(cy)),
                        ]));
                        if ok {
                            st = next;
                            break;
                        }
                    }
                }
                if day % 60 == 0 {
                    // Reforça empregos conforme a população cresce.
                    let pop_now = gf(&st, "pop", 0.0);
                    let (next, _, _) = act(st, "jobs", obj(vec![("jobs", obj(vec![
                        ("agricultores", num((pop_now * 0.10).max(16.0))),
                        ("lenhadores", num(8.0)),
                        ("mineiros", num(5.0)), ("construtores", num(8.0)),
                        ("comerciantes", num(5.0)), ("ferreiros", num(3.0)),
                        ("escribas", num(3.0)), ("vaqueiros", num(3.0)),
                        ("pescadores", num(4.0)),
                    ]))]));
                    st = next;
                }
            }
            if era >= 5 {
                break;
            }
        }
        eprintln!("simulação: era_dias={era_day:?} pop={:.0} comida_min={min_food:.0} rebanho={:.0} techs={:?} research={:?} ouro={:.0}",
            gf(&st, "pop", 0.0), herd_total(&st), arr_of(&st, "techs"), st.get("research"), res(&st, "ouro"));
        assert!(era_day[1].map(|d| d <= 45).unwrap_or(false),
            "Aldeia demorou demais: {:?}", era_day[1]);
        assert!(era_day[2].map(|d| d <= 170).unwrap_or(false),
            "Vila demorou demais: {:?}", era_day[2]);
        assert!(era_day[3].map(|d| d <= 260).unwrap_or(false),
            "Cidade demorou demais: {:?}", era_day[3]);
        assert!(era_day[4].map(|d| d <= 390).unwrap_or(false),
            "Capital demorou/inacessível: {:?} reqs={:?}", era_day[4], era_requirements(&st));
        assert!(era_day[5].map(|d| d <= 540).unwrap_or(false),
            "Reino demorou/inacessível: {:?} reqs={:?}", era_day[5], era_requirements(&st));
        assert!(herd_total(&st) > 0.0, "rebanho não vingou na simulação");
        assert!(gf(&st, "pop", 0.0) > 60.0, "população estagnou");
    }


    #[test]
    fn fundacao_e_vizinhos_sempre_em_terra_firme() {
        for seed in ["a","maloria-1","oceano","seed-999","Galiaburgo","x"] {
            let st=game_call(1,&obj(vec![("seed",txt(seed)),("kingdom",txt("Teste")),("king",txt("Rei"))])).unwrap().get("state").unwrap().clone();
            for (x,y) in [(0.0,0.0),(-80.0,-40.0),(80.0,-80.0),(-160.0,120.0),(160.0,160.0)] {
                assert!(land_at(&st,x,y),"{seed} fundação na água em {x},{y} bioma {}",biome_at(&st,x,y));
            }
            assert!(nearest_shore(&st).is_some(),"{seed} sem margem p/ pescador");
            for nb in arr_of(&st,"neighbors") {
                assert!(land_at(&st,gf(&nb,"x",0.0),gf(&nb,"y",0.0)),"{seed} vizinho na água");
            }
            for f in arr_of(&st,"fields") { assert!(gf(&f,"fertility",0.0)>=0.8); }
        }
    }

    #[test]
    fn construcao_snap_grade_ponte_e_validacao_com_motivo() {
        let mut st=new_state();rich(&mut st);
        let out=game_call(7,&obj(vec![("state",st.clone()),("kind",txt("road")),("points",Value::Arr(vec![Value::Arr(vec![num(13.0),num(7.0)]),Value::Arr(vec![num(613.0),num(7.0)])]))])).unwrap();
        assert!(out.boolean("ok").unwrap_or(false),"{:?}",out.text("message"));
        assert!(gf(&out,"bridges",0.0)>0.0,"rio a leste deve virar ponte: {:?}",out.text("message"));
        let (st2,ok,msg)=act(st.clone(),"road",obj(vec![("points",Value::Arr(vec![Value::Arr(vec![num(13.0),num(7.0)]),Value::Arr(vec![num(613.0),num(7.0)])]))]));
        assert!(ok,"{msg}");assert!(arr_of(&st2,"roads").iter().any(|r|r.boolean("bridge").unwrap_or(false)));
        assert!(arr_of(&st2,"roads").iter().all(|r|gf(r,"x",0.0)%40.0==0.0&&gf(r,"y",0.0)%40.0==0.0));
        let bad=game_call(7,&obj(vec![("state",st),("kind",txt("casa")),("x",num(0.0)),("y",num(0.0))])).unwrap();
        assert!(!bad.boolean("ok").unwrap_or(true));assert!(!bad.text("message").unwrap_or("").is_empty());
    }

    #[test]
    fn npc_rotina_needs_e_rotas_seguras() {
        let st=tick(new_state(),2.0);
        let people=st.get("people").unwrap();
        assert!(people.get("needs").is_some());
        let cohorts=arr_of(people,"cohorts");
        assert!(cohorts.iter().all(|c|c.get("schedule").is_some()&&c.get("home").is_some()));
        let nav=st.get("nav").unwrap();
        for r in arr_of(nav,"routes") {
            for pt in arr_of(&r,"path") {
                let a=pt.as_arr().unwrap();let (x,y)=(a[0].as_f64().unwrap(),a[1].as_f64().unwrap());
                let bridge=arr_of(&st,"roads").iter().any(|rd|rd.boolean("bridge").unwrap_or(false)&&(gf(rd,"x",0.0)-x).hypot(gf(rd,"y",0.0)-y)<50.0);
                assert!(!water_at(&st,x,y)||bridge,"rota {} na água {x},{y}",gs(&r,"role",""));
            }
        }
        let fisher=arr_of(nav,"routes").into_iter().find(|r|gs(r,"role","")=="pescadores").expect("rota pescador");
        let to=arr_of(&fisher,"to");assert!(land_at(&st,to[0].as_f64().unwrap(),to[1].as_f64().unwrap()));
    }


    #[test]
    fn economia_precos_variam_com_estoque_estacao_e_demanda() {
        let mut st = new_state();
        // Escassez encarece, abundância barateia.
        sf(subm(&mut st, "resources"), "comida", 5.0);
        let scarce = resource_price(&st, "comida");
        sf(subm(&mut st, "resources"), "comida", 5000.0);
        let abundant = resource_price(&st, "comida");
        assert!(scarce > abundant * 1.5, "escassez {scarce} vs abundância {abundant}");
        // Inverno encarece comida; outono (colheita) barateia.
        sf(subm(&mut st, "resources"), "comida", 200.0);
        sf(&mut st, "season", 2.0);
        let autumn = resource_price(&st, "comida");
        sf(&mut st, "season", 3.0);
        let winter = resource_price(&st, "comida");
        assert!(winter > autumn * 1.4, "inverno {winter} vs outono {autumn}");
        // Comprar sempre custa mais que vender (sem arbitragem interna).
        assert!(buy_price(&st, "comida") > resource_price(&st, "comida"));
        assert!(market_spread(&st) >= 1.12);
    }

    #[test]
    fn economia_mercado_interno_compra_vende_e_exige_mercado() {
        let mut st = new_state();
        rich(&mut st);
        // Sem mercado, recusa ensinando o caminho.
        let (st2, ok, msg) = act(st.clone(), "market", obj(vec![
            ("mode", txt("sell")), ("resource", txt("madeira")), ("amount", num(10.0)),
        ]));
        assert!(!ok && msg.contains("mercado"), "{msg}");
        let _ = st2;
        // Mercado pronto na hora p/ o teste.
        push_arr(&mut st, "buildings", obj(vec![
            ("id", num(900.0)), ("type", txt("mercado")),
            ("x", num(200.0)), ("y", num(-200.0)), ("progress", num(1.0)), ("level", num(1.0)),
        ]));
        let gold0 = res(&st, "ouro");
        let wood0 = res(&st, "madeira");
        let (st, ok, msg) = act(st, "market", obj(vec![
            ("mode", txt("sell")), ("resource", txt("madeira")), ("amount", num(50.0)),
        ]));
        assert!(ok, "{msg}");
        assert!(res(&st, "ouro") > gold0 && (wood0 - res(&st, "madeira") - 50.0).abs() < 0.01);
        assert!(stat(&st, "goodsSoldGold") > 0.0 && stat(&st, "marketTrades") >= 1.0);
        let gold1 = res(&st, "ouro");
        let iron0 = res(&st, "ferro");
        let (st, ok, msg) = act(st, "market", obj(vec![
            ("mode", txt("buy")), ("resource", txt("ferro")), ("amount", num(10.0)),
        ]));
        assert!(ok, "{msg}");
        assert!(res(&st, "ouro") < gold1 && (res(&st, "ferro") - iron0 - 10.0).abs() < 0.01);
        // Sem estoque, erro claro sem cobrar.
        let mut poor = st.clone();
        sf(subm(&mut poor, "resources"), "ferro", 5.0);
        let (_, ok, _) = act(poor, "market", obj(vec![
            ("mode", txt("sell")), ("resource", txt("ferro")), ("amount", num(500.0)),
        ]));
        assert!(!ok);
    }

    #[test]
    fn economia_livro_caixa_rastreia_producao_consumo_e_categorias() {
        let st = tick(new_state(), 3.0);
        let last = st.get("economy").and_then(|e| e.get("lastDay")).cloned().unwrap();
        let flow_in = last.get("in").cloned().unwrap();
        let flow_out = last.get("out").cloned().unwrap();
        // Lenhadores produzem madeira; o povo come comida; salários saem.
        assert!(gf(&flow_in, "madeira", 0.0) > 0.0, "produção de madeira não rastreada");
        assert!(gf(&flow_out, "comida", 0.0) > 0.0, "consumo de comida não rastreado");
        let cats = last.get("categories").cloned().unwrap();
        assert!(gf(&cats, "salarios", 0.0) < 0.0, "salários sem categoria");
        assert!(gf(&cats, "impostos", 0.0) > 0.0, "impostos sem categoria");
        assert!(gf(&cats, "manutencao", 0.0) < 0.0, "manutenção sem categoria");
        // Preços fotografados p/ tendência do relatório.
        let prices = st.get("economy").and_then(|e| e.get("prices")).cloned().unwrap();
        assert!(gf(&prices, "comida", 0.0) > 0.0);
    }

    #[test]
    fn economia_divida_limite_juros_austeridade_e_falencia_suave() {
        let mut st = new_state();
        let gold0 = res(&st, "ouro");
        let (st, ok, msg) = act(st, "loan", obj(vec![("amount", num(100.0))]));
        assert!(ok, "{msg}");
        assert!(res(&st, "ouro") - gold0 >= 100.0,
            "ouro {} -> {}", gold0, res(&st, "ouro"));
        assert!((debt(&st) - 102.0).abs() < 0.01, "taxa de 2% na dívida: {}", debt(&st));
        // Pagar reduz; limite barra empréstimo infinito.
        let (st, ok, _) = act(st, "repay", obj(vec![("amount", num(50.0))]));
        assert!(ok && (debt(&st) - 52.0).abs() < 0.01);
        let (_, ok, msg) = act(st.clone(), "loan", obj(vec![("amount", num(1000.0))]));
        assert!(!ok && msg.contains("Crédito"), "{msg}");
        // Dívida impagável: austeridade e, depois, reestruturação
        // suave (perdão parcial) — sem game over, pop continua viva.
        let mut st = st;
        let big_debt = credit_limit(&st) * 3.0;
        econ_set(&mut st, "debt", big_debt);
        econ_set(&mut st, "insolventDays", 29.0);
        sf(subm(&mut st, "resources"), "ouro", 0.0);
        let debt_before = debt(&st);
        let st = tick(st, 2.0);
        assert!(debt(&st) < debt_before * 0.75, "reestruturação não perdoou: {} -> {}", debt_before, debt(&st));
        assert!(gf(&st, "pop", 0.0) >= 1.0);
        assert!(arr_of(&st, "chronicle").iter()
            .any(|c| c.as_str().map(|t| t.contains("Reestruturação")).unwrap_or(false)));
    }

    #[test]
    fn economia_salario_imposto_e_tesouro_moedas() {
        let mut st = new_state();
        // Salário generoso custa mais e produz mais; apertado, o inverso.
        econ_set(&mut st, "wageLevel", 0.0);
        let (cheap, slow) = (daily_wages(&st), productivity_factor(&st));
        econ_set(&mut st, "wageLevel", 2.0);
        assert!(daily_wages(&st) > cheap * 2.0 && productivity_factor(&st) > slow);
        // Imposto alto rende mais que baixo (mesma pop/esperança).
        sf(&mut st, "tax", 0.0);
        assert_eq!(daily_tax_expected(&st), 0.0);
        sf(&mut st, "tax", 2.0);
        assert!(daily_tax_expected(&st) > 0.5);
        // Moedas do tesouro viram ouro (com mercado pronto).
        push_arr(&mut st, "buildings", obj(vec![
            ("id", num(901.0)), ("type", txt("mercado")),
            ("x", num(200.0)), ("y", num(-200.0)), ("progress", num(1.0)), ("level", num(1.0)),
        ]));
        let (gold0, coins0) = (res(&st, "ouro"), gf(&st, "moedas", 0.0));
        let (st, ok, msg) = act(st, "exchange_coins", obj(vec![("amount", num(100.0))]));
        assert!(ok, "{msg}");
        assert!(res(&st, "ouro") > gold0 && (coins0 - gf(&st, "moedas", 0.0) - 100.0).abs() < 0.01);
        assert!(treasury_value(&st) > 0.0 && coin_value(&st) > 0.0);
    }

    #[test]
    fn economia_comercio_vizinho_compra_e_saciedade() {
        let mut st = new_state();
        rich(&mut st);
        // Vizinho amigável e com tesouro p/ comprar.
        let mut nbs = arr_of(&st, "neighbors");
        sf(&mut nbs[0], "relation", 50.0);
        sf(&mut nbs[0], "treasury", 5000.0);
        let nb_id = gf(&nbs[0], "id", 0.0);
        set_arr(&mut st, "neighbors", nbs);
        let food0 = res(&st, "comida");
        let (st, ok, msg) = act(st, "trade", obj(vec![
            ("neighbor", num(nb_id)), ("mode", txt("buy")),
            ("resource", txt("comida")), ("amount", num(50.0)),
        ]));
        assert!(ok, "{msg}");
        assert!((res(&st, "comida") - food0 - 50.0).abs() < 0.01);
        // Vender repetido satura o vizinho (preço cai, sem loop infinito).
        let gold0 = res(&st, "ouro");
        let (st, ok, msg) = act(st, "trade", obj(vec![
            ("neighbor", num(nb_id)), ("mode", txt("sell")),
            ("resource", txt("comida")), ("amount", num(50.0)),
        ]));
        assert!(ok, "{msg}");
        let first_gain = res(&st, "ouro") - gold0;
        let gold1 = res(&st, "ouro");
        let (st, ok, msg) = act(st, "trade", obj(vec![
            ("neighbor", num(nb_id)), ("mode", txt("sell")),
            ("resource", txt("comida")), ("amount", num(50.0)),
        ]));
        assert!(ok, "{msg}");
        assert!(res(&st, "ouro") - gold1 < first_gain, "saciedade não derrubou o preço");
        let nb = arr_of(&st, "neighbors").into_iter().find(|n| gf(n, "id", 0.0) == nb_id).unwrap();
        assert!(gf(&nb, "tradeSatiety", 0.0) >= 150.0);
    }

    #[test]
    fn economia_tela_e_save_antigo_sem_economy() {
        // Save v1 sem o objeto economy carrega e ganha padrões.
        let mut st = new_state();
        st.set("economy", Value::Null);
        let st = tick(st, 2.0);
        assert!(matches!(st.get("economy"), Some(Value::Obj(_))));
        assert_eq!(debt(&st), 0.0);
        // Tela de economia com fechar e linhas de mercado/dívida.
        let out = game_call(4, &obj(vec![
            ("state", st.clone()), ("screen", txt("economy")),
            ("viewport", obj(vec![("w", num(390.0)), ("h", num(844.0))])),
            ("selected", Value::Null),
        ])).unwrap();
        let nodes = arr_of(&out, "nodes");
        assert!(nodes.iter().any(|n| gs(n, "label", "") == "✕"), "economia sem fechar");
        assert!(nodes.iter().any(|n| gs(n, "label", "").contains("Caixa")), "sem saldo");
        assert!(nodes.iter().any(|n| gs(n, "label", "").contains("Ontem")), "sem livro-caixa");
        // Acesso por Mais e Reino.
        for screen in ["more", "kingdom"] {
            let out = game_call(4, &obj(vec![
                ("state", st.clone()), ("screen", txt(screen)),
                ("viewport", obj(vec![("w", num(390.0)), ("h", num(844.0))])),
                ("selected", Value::Null), ("page", num(0.0)),
            ])).unwrap();
            assert!(arr_of(&out, "nodes").iter()
                .any(|n| gs(n, "label", "").contains("Economia")),
                "{screen} sem acesso à economia");
        }
        // Round-trip de save preserva dívida/salário.
        let mut st = st;
        econ_set(&mut st, "debt", 77.0);
        econ_set(&mut st, "wageLevel", 2.0);
        let saved = game_call(5, &obj(vec![("state", st)])).unwrap();
        let loaded = game_call(6, &obj(vec![("save", txt(saved.text("save").unwrap()))])).unwrap();
        let back = loaded.get("state").unwrap();
        assert_eq!(debt(back), 77.0);
        assert_eq!(wage_level(back), 2);
    }

    #[test]
    fn economia_proximo_passo_ensina_e_defesa_conta_muros() {
        let mut st = new_state();
        // Fome iminente vira próximo passo econômico.
        sf(&mut st, "totalDays", 10.0);
        sf(subm(&mut st, "resources"), "comida", 5.0);
        update_next_step(&mut st);
        let next = st.get("nextStep").unwrap().clone();
        assert_eq!(gs(&next, "id", ""), "fome");
        // Defesa soma muros/muralha/torre, não só soldados.
        let base = defense_score(&st);
        let mut walls = arr_of(&st, "walls");
        for i in 0..20 {
            walls.push(obj(vec![("x", num(i as f64 * 40.0)), ("y", num(400.0)), ("gate", Value::Bool(false))]));
        }
        set_arr(&mut st, "walls", walls);
        push_arr(&mut st, "buildings", obj(vec![
            ("id", num(902.0)), ("type", txt("torre")),
            ("x", num(-200.0)), ("y", num(-200.0)), ("progress", num(1.0)), ("level", num(1.0)),
        ]));
        assert!(defense_score(&st) > base + 2.0);
    }

    #[test]
    fn resumo_estacao_fecha() {
        let st=tick(new_state(),31.0);
        assert!(!matches!(st.get("seasonSummary"),None|Some(Value::Null)));
    }

}
