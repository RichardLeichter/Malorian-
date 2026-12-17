//! Geração procedural do mundo: hash FNV/mix32/mixInt, valueNoise/fbm,
//! clima, bioma, rio, recursos, assentamento tipo/população/índices de nome.
//! Fórmulas idênticas às de `src/rewrite/worldgen.ts` (mesma ordem de
//! operações; só +, -, *, /, floor, abs e sqrt IEEE, sem transcendentais),
//! para o mapa mostrar exatamente o que o núcleo gera, bit a bit.
//!
//! Garantias da geração (qualquer seed):
//! - Capital na origem sobre platô continental fértil: raio
//!   `CAPITAL_PLATEAU_RADIUS` sempre terra firme planicie/floresta (sem
//!   oceano/costa/montanha/tundra/deserto/pantano), com transição suave
//!   (smoothstep) até `CAPITAL_TRANSITION_RADIUS`, onde o clima procedural
//!   cru volta a mandar e os biomas variam para sempre.
//! - Água perto, não na vila: rio garantido a leste, centro em
//!   `HOME_RIVER_X ± HOME_RIVER_MEANDER` (margem oeste sempre >= 304, longe
//!   das casas/campos iniciais, que ficam a x <= 204), contínuo em todo y.
//! - Rio natural (crista de ruído) nunca dentro do platô: só o rio leste
//!   passa perto da capital; na transição o limiar da crista afina até o
//!   normal, então rios naturais nascem fora do entorno jogável.
//! - Assentamento de chunk nunca com centro em oceano/montanha/rio e exige
//!   fração mínima de amostras de terra firme dentro do chunk.

pub const CHUNK_SIZE: f64 = 320.0; // WORLD_CHUNK de chunk-world.ts
pub const SEA_LEVEL: f64 = 0.39;
pub const MOUNTAIN_LEVEL: f64 = 0.74;
pub const DEFAULT_MIN_SETTLEMENT_DIST: f64 = 8.0;
pub const DEFAULT_SETTLEMENT_CHANCE: f64 = 0.02;
/// Platô da capital: núcleo garantido + anel de transição (unidades).
pub const CAPITAL_PLATEAU_RADIUS: f64 = 1100.0;
pub const CAPITAL_TRANSITION_RADIUS: f64 = 2600.0;
/// Rio garantido a leste da capital: centro base, meandro máximo e
/// meia-largura. Centro em [325, 435]; margem oeste em [304, 414].
pub const HOME_RIVER_X: f64 = 380.0;
pub const HOME_RIVER_MEANDER: f64 = 55.0;
pub const HOME_RIVER_HALF_WIDTH: f64 = 21.0;
/// Assentamento de chunk exige esta fração de amostras de terra firme
/// (grade 5x5) dentro do chunk, além de centro sem oceano/montanha/rio.
pub const SETTLEMENT_MIN_LAND_FRACTION: f64 = 0.6;

/// Índices de bioma na ordem de `BIOMES` do TS.
pub mod biome {
    pub const PLANICIE: usize = 0;
    pub const FLORESTA: usize = 1;
    pub const PANTANO: usize = 2;
    pub const DESERTO: usize = 3;
    pub const TUNDRA: usize = 4;
    pub const MONTANHA: usize = 5;
    pub const COSTA: usize = 6;
    pub const OCEANO: usize = 7;
}

/// Índices de tipo de assentamento (ordem da união `SettlementType` do TS).
pub mod settlement_type {
    pub const REINO: i32 = 0;
    pub const VILA: i32 = 1;
    pub const ACAMPAMENTO: i32 = 2;
    pub const NONE: i32 = -1;
}

// [madeira, pedra, minerio, comida] por bioma — BIOME_RESOURCE_BASE do TS.
const BIOME_RESOURCE_BASE: [[f64; 4]; 8] = [
    [25.0, 15.0, 5.0, 70.0],  // planicie
    [85.0, 10.0, 5.0, 45.0],  // floresta
    [40.0, 5.0, 3.0, 55.0],   // pantano
    [2.0, 35.0, 40.0, 5.0],   // deserto
    [20.0, 40.0, 25.0, 15.0], // tundra
    [10.0, 90.0, 75.0, 5.0],  // montanha
    [20.0, 15.0, 5.0, 65.0],  // costa
    [0.0, 0.0, 0.0, 35.0],    // oceano
];

// Tamanhos das listas de sílabas do TS (NAME_START/MID/END). O kernel devolve
// só os índices; quem monta o nome é o TS, com as listas dele.
pub const NAME_START_LEN: usize = 30;
pub const NAME_MID_LEN: usize = 15;
pub const NAME_END_LEN: usize = 16;

const SALT_ELEV: i32 = 11;
const SALT_MOISTURE: i32 = 23;
const SALT_TEMP: i32 = 37;
const SALT_RIVER: i32 = 53;
const SALT_HOME_RIVER: i32 = 59;
const SALT_SETTLEMENT: i32 = 71;
const SALT_SETTLEMENT_TYPE: i32 = 73;
const SALT_NAME: i32 = 83;
const SALT_POPULATION: i32 = 89;
const SALT_RESOURCE: i32 = 97;

const FREQ_ELEV: f64 = 1.0 / 1900.0;
const FREQ_MOISTURE: f64 = 1.0 / 1500.0;
const FREQ_TEMP: f64 = 1.0 / 2200.0;
const FREQ_RIVER: f64 = 1.0 / 3600.0;
const FREQ_HOME_RIVER: f64 = 1.0 / 900.0;

const RIVER_RIDGE: f64 = 0.993;

// ---- Hash determinístico (mesma conta do TS) ----

pub fn mix32(mut h: u32) -> u32 {
    h ^= h >> 16;
    h = h.wrapping_mul(0x7feb_352d);
    h ^= h >> 15;
    h = h.wrapping_mul(0x846c_a68b);
    h ^= h >> 16;
    h
}

/// `v | 0` do JS (ToInt32) sobre um f64 inteiro: módulo 2^32, bits em u32.
fn to_i32_bits(v: f64) -> u32 {
    v.rem_euclid(4_294_967_296.0) as u32
}

/// Mistura um inteiro qualquer (negativo ou > 2^32) em 2 partes de 32 bits.
/// `v` é f64 inteiro-valorado, exatamente como no TS (coordenadas de rede do
/// ruído e de chunk chegam como f64); a divisão/floor replica o JS.
fn mix_int(mut h: u32, v: f64) -> u32 {
    // Caminho quente: v cabe em i32 (rede do ruído perto da origem) —
    // hi é 0 ou -1 e lo|0 são os próprios bits de v, sem divisão/floor.
    // Fora disso, a conta f64 idêntica à do JS para coordenadas enormes.
    let (lo_bits, hi_bits) = if (-2_147_483_648.0..2_147_483_648.0).contains(&v) {
        let v32 = v as i32;
        (v32 as u32, if v32 < 0 { u32::MAX } else { 0 })
    } else {
        let hi = (v / 4_294_967_296.0).floor();
        let lo = v - hi * 4_294_967_296.0;
        (to_i32_bits(lo), to_i32_bits(hi))
    };
    h ^= lo_bits;
    h = h.wrapping_mul(0x85eb_ca6b);
    h ^= h >> 13;
    h ^= hi_bits;
    h = h.wrapping_mul(0xc2b2_ae35);
    h ^= h >> 16;
    h
}

/// seedHash do TS sobre unidades UTF-16 (charCodeAt): FNV-1a + mix32.
/// O caminho normal é o TS hashear a string e passar o u32; esta versão
/// existe para o port ser completo e testável dos dois lados.
pub fn seed_hash_utf16(units: &[u16]) -> u32 {
    let mut h: u32 = 0x811c_9dc5;
    for &unit in units {
        h ^= unit as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    mix32(h ^ units.len() as u32)
}

/// Sorteio determinístico em [0, 1) por (seed, x, y, canal).
fn hash01(hash: u32, x: f64, y: f64, salt: i32) -> f64 {
    // (hash ^ Math.imul(salt + 1, 0x9e3779b1)) | 0
    let mut h = hash ^ (salt.wrapping_add(1) as u32).wrapping_mul(0x9e37_79b1);
    h = mix_int(h, x);
    h = mix_int(h, y);
    mix32(h) as f64 / 4_294_967_296.0
}

// ---- Ruído de valor global contínuo (fbm) ----

fn smooth(t: f64) -> f64 {
    t * t * (3.0 - 2.0 * t)
}

fn clamp01(v: f64) -> f64 {
    if v < 0.0 {
        0.0
    } else if v > 1.0 {
        1.0
    } else {
        v
    }
}

fn value_noise(hash: u32, x: f64, y: f64, salt: i32) -> f64 {
    let ix = x.floor();
    let iy = y.floor();
    let fx = x - ix;
    let fy = y - iy;
    let u = smooth(fx);
    let v = smooth(fy);
    let a = hash01(hash, ix, iy, salt);
    let b = hash01(hash, ix + 1.0, iy, salt);
    let c = hash01(hash, ix, iy + 1.0, salt);
    let d = hash01(hash, ix + 1.0, iy + 1.0, salt);
    a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

fn fbm(hash: u32, x: f64, y: f64, salt: i32, base_freq: f64, octaves: u32) -> f64 {
    let mut sum = 0.0;
    let mut amp = 1.0;
    let mut total = 0.0;
    let mut freq = base_freq;
    for o in 0..octaves {
        sum += amp * value_noise(hash, x * freq, y * freq, salt + o as i32 * 101);
        total += amp;
        amp *= 0.5;
        freq *= 2.0;
    }
    sum / total
}

fn shape(v: f64, contrast: f64) -> f64 {
    clamp01(0.5 + (v - 0.5) * contrast)
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Climate {
    pub elev: f64,
    pub moisture: f64,
    pub temp: f64,
}

/// Peso do platô da capital: 1 dentro do núcleo, 0 fora da transição,
/// smoothstep no anel entre os dois raios. Comparações em dist² evitam
/// sqrt no caminho quente (núcleo e mundo distante).
fn plateau_weight(x: f64, y: f64) -> f64 {
    let d2 = x * x + y * y;
    if d2 <= CAPITAL_PLATEAU_RADIUS * CAPITAL_PLATEAU_RADIUS {
        return 1.0;
    }
    if d2 >= CAPITAL_TRANSITION_RADIUS * CAPITAL_TRANSITION_RADIUS {
        return 0.0;
    }
    let t = (d2.sqrt() - CAPITAL_PLATEAU_RADIUS)
        / (CAPITAL_TRANSITION_RADIUS - CAPITAL_PLATEAU_RADIUS);
    1.0 - smooth(t)
}

/// Mistura o clima cru em direção ao alvo fértil do platô. O alvo mantém
/// uma fração da variação crua (não é chapado), mas com amplitude pequena
/// o bastante para o núcleo ser sempre planicie/floresta:
/// elev em [0.46, 0.58], moisture em [0.51, 0.61], temp em [0.44, 0.60].
fn apply_plateau(raw: Climate, w: f64) -> Climate {
    if w == 0.0 {
        return raw;
    }
    Climate {
        elev: raw.elev + (0.52 + (raw.elev - 0.5) * 0.12 - raw.elev) * w,
        moisture: raw.moisture + (0.56 + (raw.moisture - 0.5) * 0.1 - raw.moisture) * w,
        temp: raw.temp + (0.52 + (raw.temp - 0.5) * 0.16 - raw.temp) * w,
    }
}

/// Clima global contínuo num ponto do mundo. Sem efeito de latitude: longe
/// da origem os biomas continuam variando, em qualquer direção, para sempre.
/// Perto da origem o platô (acima) garante terra firme fértil.
pub fn climate_at(hash: u32, x: f64, y: f64) -> Climate {
    let raw = Climate {
        elev: shape(fbm(hash, x, y, SALT_ELEV, FREQ_ELEV, 4), 1.45),
        moisture: shape(fbm(hash, x, y, SALT_MOISTURE, FREQ_MOISTURE, 3), 1.5),
        temp: shape(fbm(hash, x, y, SALT_TEMP, FREQ_TEMP, 3), 1.5),
    };
    apply_plateau(raw, plateau_weight(x, y))
}

/// Só a elevação (com platô), para amostras de terra firme sem pagar o
/// clima inteiro. Mesma conta do campo elev de `climate_at`.
fn elev_at(hash: u32, x: f64, y: f64) -> f64 {
    let raw = shape(fbm(hash, x, y, SALT_ELEV, FREQ_ELEV, 4), 1.45);
    let w = plateau_weight(x, y);
    if w == 0.0 {
        return raw;
    }
    raw + (0.52 + (raw - 0.5) * 0.12 - raw) * w
}

pub fn biome_from_climate(c: Climate) -> usize {
    if c.elev < SEA_LEVEL {
        return biome::OCEANO;
    }
    if c.elev < SEA_LEVEL + 0.03 {
        return biome::COSTA;
    }
    if c.elev >= MOUNTAIN_LEVEL {
        return biome::MONTANHA;
    }
    if c.temp < 0.32 {
        return biome::TUNDRA;
    }
    if c.moisture >= 0.66 && c.elev < 0.54 {
        return biome::PANTANO;
    }
    if c.temp >= 0.64 && c.moisture < 0.4 {
        return biome::DESERTO;
    }
    if c.moisture >= 0.57 {
        return biome::FLORESTA;
    }
    biome::PLANICIE
}

/// Centro do rio garantido a leste na altura y: meandro contínuo de fbm
/// (canal próprio), sempre em `HOME_RIVER_X ± HOME_RIVER_MEANDER`.
pub fn home_river_center_x(hash: u32, y: f64) -> f64 {
    let v = fbm(hash, y, 12345.0, SALT_HOME_RIVER, FREQ_HOME_RIVER, 3);
    HOME_RIVER_X + (v - 0.5) * 2.0 * HOME_RIVER_MEANDER
}

pub fn home_river_at(hash: u32, x: f64, y: f64) -> bool {
    // Faixa possível do canal: fora dela nem calcula o meandro.
    if x < HOME_RIVER_X - HOME_RIVER_MEANDER - HOME_RIVER_HALF_WIDTH
        || x > HOME_RIVER_X + HOME_RIVER_MEANDER + HOME_RIVER_HALF_WIDTH
    {
        return false;
    }
    (x - home_river_center_x(hash, y)).abs() <= HOME_RIVER_HALF_WIDTH
}

/// Rio = rio leste garantido OU crista do ruído natural: onde o fbm cruza
/// 0,5 forma uma linha contínua (1 - |2v - 1| perto de 1). A linha
/// atravessa chunks sem emenda porque o campo é global; o chunk só
/// pergunta se a linha passa por ele. Dentro do platô da capital só o rio
/// leste existe — o natural nunca atravessa centro/casas/campos/entorno;
/// na transição o limiar sobe com o peso do platô (crista afina e some
/// antes do núcleo) e fora dela vale o limiar normal.
pub fn river_at(hash: u32, x: f64, y: f64) -> bool {
    if home_river_at(hash, x, y) {
        return true;
    }
    let w = plateau_weight(x, y);
    if w == 1.0 {
        return false;
    }
    let v = fbm(hash, x, y, SALT_RIVER, FREQ_RIVER, 3);
    1.0 - (2.0 * v - 1.0).abs() > RIVER_RIDGE + w * (1.0 - RIVER_RIDGE)
}

/// Água de regra: oceano ou rio sobre terra (rio não corre em montanha;
/// no oceano ele já é mar). Costa não é água nem terra firme.
pub fn is_water_at(hash: u32, x: f64, y: f64) -> bool {
    let elev = elev_at(hash, x, y);
    if elev < SEA_LEVEL {
        return true;
    }
    if elev >= MOUNTAIN_LEVEL {
        return false;
    }
    river_at(hash, x, y)
}

/// Terra firme aproveitável: acima da costa, abaixo da montanha, sem rio.
pub fn is_land_at(hash: u32, x: f64, y: f64) -> bool {
    let elev = elev_at(hash, x, y);
    if elev < SEA_LEVEL + 0.03 || elev >= MOUNTAIN_LEVEL {
        return false;
    }
    !river_at(hash, x, y)
}

/// Qualidade do sítio para assentamento em [0, 1]: 0 em água/costa/
/// montanha/rio; perto de 1 no clima fértil do platô (elev ~0,52,
/// moisture ~0,56, temp ~0,52). Mesma fórmula no TS.
pub fn settlement_site_score_at(hash: u32, x: f64, y: f64) -> f64 {
    let climate = climate_at(hash, x, y);
    if climate.elev < SEA_LEVEL + 0.03 || climate.elev >= MOUNTAIN_LEVEL {
        return 0.0;
    }
    if river_at(hash, x, y) {
        return 0.0;
    }
    let elev_score = 1.0 - clamp01((climate.elev - 0.52).abs() / 0.22);
    let moisture_score = 1.0 - clamp01((climate.moisture - 0.56).abs() / 0.44);
    let temp_score = 1.0 - clamp01((climate.temp - 0.52).abs() / 0.48);
    clamp01(0.45 * elev_score + 0.35 * moisture_score + 0.2 * temp_score)
}

/// Fração das amostras do chunk (grade 5x5, passo 64, centrada no chunk)
/// que são terra firme (`is_land_at`), em [0, 1].
pub fn chunk_land_fraction(hash: u32, cx: i64, cy: i64) -> f64 {
    let center_x = (cx as f64 + 0.5) * CHUNK_SIZE;
    let center_y = (cy as f64 + 0.5) * CHUNK_SIZE;
    let step = CHUNK_SIZE / 5.0;
    let mut land = 0;
    for dy in -2..=2 {
        for dx in -2..=2 {
            if is_land_at(hash, center_x + dx as f64 * step, center_y + dy as f64 * step) {
                land += 1;
            }
        }
    }
    land as f64 / 25.0
}

/// Score médio do sítio do chunk (média das 25 amostras), em [0, 1].
pub fn chunk_settlement_site_score(hash: u32, cx: i64, cy: i64) -> f64 {
    let center_x = (cx as f64 + 0.5) * CHUNK_SIZE;
    let center_y = (cy as f64 + 0.5) * CHUNK_SIZE;
    let step = CHUNK_SIZE / 5.0;
    let mut sum = 0.0;
    for dy in -2..=2 {
        for dx in -2..=2 {
            sum += settlement_site_score_at(
                hash,
                center_x + dx as f64 * step,
                center_y + dy as f64 * step,
            );
        }
    }
    sum / 25.0
}

/// Linha de saída do batch: 14 f64 por chunk, nesta ordem (ABI documentada
/// também em `src/game/wasm-core.ts`).
pub const WORLDGEN_STRIDE: usize = 14;
pub mod field {
    pub const BIOME: usize = 0;
    pub const ELEV: usize = 1;
    pub const MOISTURE: usize = 2;
    pub const TEMP: usize = 3;
    pub const RIVER: usize = 4;
    pub const MADEIRA: usize = 5;
    pub const PEDRA: usize = 6;
    pub const MINERIO: usize = 7;
    pub const COMIDA: usize = 8;
    pub const SETTLEMENT_TYPE: usize = 9;
    pub const POPULATION: usize = 10;
    pub const NAME_START: usize = 11;
    pub const NAME_MID: usize = 12;
    pub const NAME_END: usize = 13;
}

/// Math.round do JS: floor(v + 0.5) (inclusive o meio para cima, também em
/// negativos — aqui os valores são >= 0, mas a forma é a mesma).
fn js_round(v: f64) -> f64 {
    (v + 0.5).floor()
}

/// Gera um chunk em `out` (14 f64). cx/cy são i64 (coordenadas enormes);
/// a conta de centro/clima usa f64 como o TS, então além de 2^53 a precisão
/// é a mesma do JS (que também não representa o inteiro exato).
pub fn generate_chunk(
    hash: u32,
    cx: i64,
    cy: i64,
    min_settlement_dist: f64,
    settlement_chance: f64,
    out: &mut [f64; WORLDGEN_STRIDE],
) {
    let cx_f = cx as f64;
    let cy_f = cy as f64;
    let center_x = (cx_f + 0.5) * CHUNK_SIZE;
    let center_y = (cy_f + 0.5) * CHUNK_SIZE;
    let climate = climate_at(hash, center_x, center_y);
    let biome_idx = biome_from_climate(climate);

    // Rio: amostra 5x5 dentro do chunk; oceano/montanha não têm rio.
    let mut river = false;
    if biome_idx != biome::OCEANO && biome_idx != biome::MONTANHA {
        let step = CHUNK_SIZE / 5.0;
        'outer: for dy in -2..=2 {
            for dx in -2..=2 {
                if river_at(hash, center_x + dx as f64 * step, center_y + dy as f64 * step) {
                    river = true;
                    break 'outer;
                }
            }
        }
        // O canal leste (42 de largura) pode passar entre as amostras da
        // grade: interseção analítica do canal com a faixa x do chunk,
        // amostrada no meandro em y = base/centro/topo do chunk.
        let x0 = cx_f * CHUNK_SIZE;
        let x1 = x0 + CHUNK_SIZE;
        if !river
            && x1 >= HOME_RIVER_X - HOME_RIVER_MEANDER - HOME_RIVER_HALF_WIDTH
            && x0 <= HOME_RIVER_X + HOME_RIVER_MEANDER + HOME_RIVER_HALF_WIDTH
        {
            for y in [cy_f * CHUNK_SIZE, center_y, (cy_f + 1.0) * CHUNK_SIZE] {
                let c = home_river_center_x(hash, y);
                if c + HOME_RIVER_HALF_WIDTH >= x0 && c - HOME_RIVER_HALF_WIDTH <= x1 {
                    river = true;
                    break;
                }
            }
        }
    }

    // Recursos: base do bioma ±30% determinístico + bônus de rio.
    let base = BIOME_RESOURCE_BASE[biome_idx];
    let mut resources = [0.0f64; 4];
    for (i, slot) in resources.iter_mut().enumerate() {
        let jitter = base[i] * (0.7 + 0.6 * hash01(hash, cx_f, cy_f, SALT_RESOURCE + i as i32));
        *slot = js_round(jitter).min(100.0);
    }
    if river {
        resources[3] = (resources[3] + 15.0).min(100.0); // comida
        resources[0] = (resources[0] + 10.0).min(100.0); // madeira
    }

    // Assentamento raro e determinístico: centro nunca em
    // oceano/montanha/rio e chunk com amostras suficientes de terra firme
    // (grade 5x5). As checagens de sítio vêm depois do sorteio de chance
    // (curto-circuito), para só ~chance dos chunks pagarem as 25 amostras.
    let mut settlement = settlement_type::NONE;
    let mut population = 0.0;
    let mut name_idx = [-1.0f64; 3];
    let eligible = biome_idx != biome::OCEANO
        && biome_idx != biome::MONTANHA
        && cx_f.hypot(cy_f) >= min_settlement_dist
        && hash01(hash, cx_f, cy_f, SALT_SETTLEMENT) < settlement_chance
        && !river_at(hash, center_x, center_y)
        && chunk_land_fraction(hash, cx, cy) >= SETTLEMENT_MIN_LAND_FRACTION;
    if eligible {
        let rich_land = matches!(biome_idx, biome::PLANICIE | biome::FLORESTA | biome::COSTA);
        let type_roll = hash01(hash, cx_f, cy_f, SALT_SETTLEMENT_TYPE);
        settlement = if rich_land && type_roll < 0.15 {
            settlement_type::REINO
        } else if rich_land && type_roll < 0.5 {
            settlement_type::VILA
        } else {
            settlement_type::ACAMPAMENTO
        };
        let pop_roll = hash01(hash, cx_f, cy_f, SALT_POPULATION);
        population = js_round(match settlement {
            settlement_type::REINO => 800.0 + pop_roll * 2200.0,
            settlement_type::VILA => 120.0 + pop_roll * 480.0,
            _ => 12.0 + pop_roll * 48.0,
        });
        let pick = |len: usize, salt: i32| (hash01(hash, cx_f, cy_f, salt) * len as f64).floor();
        name_idx = [
            pick(NAME_START_LEN, SALT_NAME),
            pick(NAME_MID_LEN, SALT_NAME + 1),
            pick(NAME_END_LEN, SALT_NAME + 2),
        ];
    }

    out[field::BIOME] = biome_idx as f64;
    out[field::ELEV] = climate.elev;
    out[field::MOISTURE] = climate.moisture;
    out[field::TEMP] = climate.temp;
    out[field::RIVER] = if river { 1.0 } else { 0.0 };
    out[field::MADEIRA] = resources[0];
    out[field::PEDRA] = resources[1];
    out[field::MINERIO] = resources[2];
    out[field::COMIDA] = resources[3];
    out[field::SETTLEMENT_TYPE] = settlement as f64;
    out[field::POPULATION] = population;
    out[field::NAME_START] = name_idx[0];
    out[field::NAME_MID] = name_idx[1];
    out[field::NAME_END] = name_idx[2];
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chunk(hash: u32, cx: i64, cy: i64) -> [f64; WORLDGEN_STRIDE] {
        let mut out = [0.0; WORLDGEN_STRIDE];
        generate_chunk(
            hash,
            cx,
            cy,
            DEFAULT_MIN_SETTLEMENT_DIST,
            DEFAULT_SETTLEMENT_CHANCE,
            &mut out,
        );
        out
    }

    #[test]
    fn seed_hash_deterministico_e_separa_seeds() {
        let a: Vec<u16> = "maloria-teste".encode_utf16().collect();
        let b: Vec<u16> = "outra-seed".encode_utf16().collect();
        assert_eq!(seed_hash_utf16(&a), seed_hash_utf16(&a));
        assert_ne!(seed_hash_utf16(&a), seed_hash_utf16(&b));
        assert_ne!(seed_hash_utf16(&[]), seed_hash_utf16(&a));
    }

    #[test]
    fn chunk_deterministico_em_qualquer_ordem_e_sinal() {
        let hash = seed_hash_utf16(&"maloria-teste".encode_utf16().collect::<Vec<_>>());
        for (cx, cy) in [(0, 0), (3, -7), (-40, 25), (1_000_000, -999_999)] {
            assert_eq!(chunk(hash, cx, cy), chunk(hash, cx, cy));
        }
        // Seeds diferentes geram mundos diferentes (clima diverge em algum chunk).
        let other = seed_hash_utf16(&"outra".encode_utf16().collect::<Vec<_>>());
        let mut differs = false;
        for cx in -20..20 {
            if chunk(hash, cx, 3)[field::ELEV] != chunk(other, cx, 3)[field::ELEV] {
                differs = true;
            }
        }
        assert!(differs);
    }

    #[test]
    fn clima_e_recursos_dentro_das_faixas() {
        let hash = 12345;
        let mut biomes_seen = [false; 8];
        for cy in -60..60 {
            for cx in -60..60 {
                let c = chunk(hash, cx, cy);
                for f in [field::ELEV, field::MOISTURE, field::TEMP] {
                    assert!((0.0..=1.0).contains(&c[f]), "campo {f} fora de 0..1: {}", c[f]);
                }
                for f in [field::MADEIRA, field::PEDRA, field::MINERIO, field::COMIDA] {
                    assert!((0.0..=100.0).contains(&c[f]));
                    assert_eq!(c[f], c[f].round(), "recurso deve ser inteiro");
                }
                assert!(c[field::RIVER] == 0.0 || c[field::RIVER] == 1.0);
                let b = c[field::BIOME] as usize;
                assert!(b < 8);
                biomes_seen[b] = true;
                if b == biome::OCEANO || b == biome::MONTANHA {
                    assert_eq!(c[field::RIVER], 0.0);
                    assert_eq!(c[field::SETTLEMENT_TYPE], -1.0);
                }
            }
        }
        // Num quadrado 120x120 vários biomas aparecem (campo não é chapado).
        assert!(biomes_seen.iter().filter(|&&s| s).count() >= 5, "{biomes_seen:?}");
    }

    #[test]
    fn biome_from_climate_regras() {
        let c = |elev, moisture, temp| Climate { elev, moisture, temp };
        assert_eq!(biome_from_climate(c(0.1, 0.5, 0.5)), biome::OCEANO);
        assert_eq!(biome_from_climate(c(0.40, 0.5, 0.5)), biome::COSTA);
        assert_eq!(biome_from_climate(c(0.9, 0.5, 0.5)), biome::MONTANHA);
        assert_eq!(biome_from_climate(c(0.6, 0.5, 0.1)), biome::TUNDRA);
        assert_eq!(biome_from_climate(c(0.5, 0.8, 0.5)), biome::PANTANO);
        assert_eq!(biome_from_climate(c(0.6, 0.2, 0.9)), biome::DESERTO);
        assert_eq!(biome_from_climate(c(0.6, 0.7, 0.5)), biome::FLORESTA);
        assert_eq!(biome_from_climate(c(0.6, 0.5, 0.5)), biome::PLANICIE);
    }

    #[test]
    fn assentamento_respeita_distancia_chance_e_faixas() {
        let hash = 777;
        // Chance 0: nenhum assentamento, nunca.
        for cx in -30..30 {
            let mut out = [0.0; WORLDGEN_STRIDE];
            generate_chunk(hash, cx, 40, 0.0, 0.0, &mut out);
            assert_eq!(out[field::SETTLEMENT_TYPE], -1.0);
            assert_eq!(out[field::POPULATION], 0.0);
            assert_eq!(out[field::NAME_START], -1.0);
        }
        // Perto da origem (dist < 8): protegido mesmo com chance 1.
        for cx in -7..=7 {
            for cy in -7..=7 {
                if (cx as f64).hypot(cy as f64) >= 8.0 {
                    continue;
                }
                let mut out = [0.0; WORLDGEN_STRIDE];
                generate_chunk(hash, cx, cy, 8.0, 1.0, &mut out);
                assert_eq!(out[field::SETTLEMENT_TYPE], -1.0, "chunk {cx},{cy}");
            }
        }
        // Chance 1 longe da origem: todo chunk elegível (centro sem
        // oceano/montanha/rio e fração de terra firme suficiente) tem
        // assentamento com população/índices nas faixas do tipo; chunk
        // inelegível nunca tem.
        let mut found = 0;
        for cy in 20..80 {
            for cx in 20..80 {
                let mut out = [0.0; WORLDGEN_STRIDE];
                generate_chunk(hash, cx, cy, 8.0, 1.0, &mut out);
                let b = out[field::BIOME] as usize;
                let center_x = (cx as f64 + 0.5) * CHUNK_SIZE;
                let center_y = (cy as f64 + 0.5) * CHUNK_SIZE;
                let site_ok = b != biome::OCEANO
                    && b != biome::MONTANHA
                    && !river_at(hash, center_x, center_y)
                    && chunk_land_fraction(hash, cx, cy) >= SETTLEMENT_MIN_LAND_FRACTION;
                if !site_ok {
                    assert_eq!(out[field::SETTLEMENT_TYPE], -1.0, "chunk {cx},{cy}");
                    continue;
                }
                found += 1;
                let pop = out[field::POPULATION];
                match out[field::SETTLEMENT_TYPE] as i32 {
                    settlement_type::REINO => assert!((800.0..=3000.0).contains(&pop)),
                    settlement_type::VILA => assert!((120.0..=600.0).contains(&pop)),
                    settlement_type::ACAMPAMENTO => assert!((12.0..=60.0).contains(&pop)),
                    other => panic!("tipo inválido {other}"),
                }
                assert!((0.0..NAME_START_LEN as f64).contains(&out[field::NAME_START]));
                assert!((0.0..NAME_MID_LEN as f64).contains(&out[field::NAME_MID]));
                assert!((0.0..NAME_END_LEN as f64).contains(&out[field::NAME_END]));
            }
        }
        assert!(found > 100, "poucos chunks elegíveis: {found}");
    }

    #[test]
    fn capital_sempre_em_terra_firme_fertil() {
        // Qualquer seed: núcleo do platô é planicie/floresta, sem água
        // (exceto o canal do rio leste) e sem rio natural no raio inicial.
        for hash in 0..64u32 {
            let mut y = -1100.0;
            while y <= 1100.0 {
                let mut x = -1100.0;
                while x <= 1100.0 {
                    if x * x + y * y <= CAPITAL_PLATEAU_RADIUS * CAPITAL_PLATEAU_RADIUS {
                        let c = climate_at(hash, x, y);
                        assert!((0.459..=0.581).contains(&c.elev), "hash {hash} {x},{y} {c:?}");
                        assert!((0.509..=0.611).contains(&c.moisture), "hash {hash} {x},{y} {c:?}");
                        assert!((0.439..=0.601).contains(&c.temp), "hash {hash} {x},{y} {c:?}");
                        let b = biome_from_climate(c);
                        assert!(b == biome::PLANICIE || b == biome::FLORESTA, "hash {hash} {x},{y} bioma {b}");
                        if home_river_at(hash, x, y) {
                            assert!(is_water_at(hash, x, y));
                            assert!(!is_land_at(hash, x, y));
                        } else {
                            assert!(is_land_at(hash, x, y), "hash {hash} {x},{y}");
                            assert!(!is_water_at(hash, x, y), "hash {hash} {x},{y}");
                        }
                        if !home_river_at(hash, x, y) {
                            assert!(!river_at(hash, x, y), "rio natural no platô: hash {hash} {x},{y}");
                        }
                    }
                    x += 100.0;
                }
                y += 100.0;
            }
            // Centro/casas/campos iniciais (x <= 204) nunca são rio/água.
            for (x, y) in [(0.0, 0.0), (-90.0, -40.0), (80.0, -60.0), (-160.0, 120.0), (140.0, 150.0), (204.0, 194.0)] {
                assert!(is_land_at(hash, x, y), "hash {hash} inicial {x},{y}");
                assert!(!river_at(hash, x, y), "hash {hash} inicial {x},{y}");
            }
            assert!(settlement_site_score_at(hash, 0.0, 0.0) > 0.5);
        }
    }

    #[test]
    fn rio_leste_garantido_continuo_e_fora_da_vila() {
        for hash in 0..64u32 {
            // Na altura da capital o centro está a algumas centenas a leste.
            let c0 = home_river_center_x(hash, 0.0);
            assert!((325.0..=435.0).contains(&c0), "hash {hash} centro {c0}");
            assert!(river_at(hash, c0, 0.0));
            assert!(is_water_at(hash, c0, 0.0));
            assert_eq!(settlement_site_score_at(hash, c0, 0.0), 0.0);
            // Margem oeste nunca invade a área inicial (x <= 280 seco).
            let mut y = -2000.0;
            while y <= 2000.0 {
                assert!(!home_river_at(hash, 280.0, y), "hash {hash} y {y}");
                assert!(!home_river_at(hash, 500.0, y), "hash {hash} y {y}");
                y += 50.0;
            }
            // Contínuo fora da área inicial: centro existe e meandra suave
            // (sem saltos) bem além do platô, nos dois sentidos.
            let mut y = -20000.0;
            while y < 20000.0 {
                let c = home_river_center_x(hash, y);
                assert!((325.0..=435.0).contains(&c), "hash {hash} y {y} centro {c}");
                assert!(home_river_at(hash, c, y));
                let jump = (home_river_center_x(hash, y + 10.0) - c).abs();
                assert!(jump < 5.0, "hash {hash} y {y} salto {jump}");
                y += 250.0;
            }
            // Chunk a leste da capital contém o rio garantido.
            assert_eq!(chunk(hash, 1, 0)[field::RIVER], 1.0, "hash {hash}");
            let b = chunk(hash, 0, 0)[field::BIOME] as usize;
            assert!(b == biome::PLANICIE || b == biome::FLORESTA, "hash {hash} bioma {b}");
        }
    }

    #[test]
    fn helpers_de_sitio_nas_faixas() {
        let hash = 2024;
        for cy in -40..40 {
            for cx in -40..40 {
                let frac = chunk_land_fraction(hash, cx, cy);
                assert!((0.0..=1.0).contains(&frac), "chunk {cx},{cy} frac {frac}");
                let score = chunk_settlement_site_score(hash, cx, cy);
                assert!((0.0..=1.0).contains(&score), "chunk {cx},{cy} score {score}");
                // Score positivo exige alguma terra firme amostrada.
                if score > 0.0 {
                    assert!(frac > 0.0, "chunk {cx},{cy}");
                }
            }
        }
        // Chunk da capital: quase tudo terra firme (rio leste pode amostrar).
        assert!(chunk_land_fraction(hash, 0, 0) >= 0.8);
        assert!(chunk_settlement_site_score(hash, 0, 0) > 0.5);
    }

    #[test]
    fn coordenadas_enormes_nao_quebram_nem_colidem_com_pequenas() {
        let hash = 42;
        let big = chunk(hash, 1 << 40, -(1 << 40));
        let small = chunk(hash, 0, 0);
        assert!(big[field::ELEV].is_finite());
        assert_ne!(big, small);
        // Vizinhos enormes continuam distintos entre si.
        assert_ne!(chunk(hash, 1 << 40, 0), chunk(hash, (1 << 40) + 1, 0));
    }
}
