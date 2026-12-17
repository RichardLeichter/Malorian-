//! Regras numéricas centrais portadas de `engine.ts`.
//!
//! Este módulo não conhece strings nem objetos JS: o estado textual continua
//! sendo representado por códigos/tabelas na borda, mas as decisões e contas
//! abaixo são as mesmas do motor TypeScript.

pub const FOOD_PER_POP_DAY: f64 = 0.08;
pub const PEOPLE_CAP: usize = 240;
pub const CURRAL_CAP: i64 = 70;
pub const FENCE_MIN_AREA: f64 = 3600.0;
pub const FENCE_CLOSE_GAP: f64 = 64.0;
pub const CENTRAL_SUPPLY_RADIUS: f64 = 350.0;
pub const FARM_SHED_RADIUS: f64 = 300.0;
pub const PRICE_HISTORY_DAYS: usize = 60;
pub const CENTRAL_BUILDER_DAYS: [i64; 5] = [30, 48, 72, 104, 144];

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    v.max(lo).min(hi)
}

/// Mulberry32 exatamente como `rand(s)` em engine.ts. Retorna o novo estado
/// e o valor em [0, 1).
pub fn rand_next(state: u32) -> (u32, f64) {
    let state = state.wrapping_add(0x6d2b_79f5);
    let mut t = state;
    t = (t ^ (t >> 15)).wrapping_mul(t | 1);
    t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
    (state, ((t ^ (t >> 14)) as f64) / 4_294_967_296.0)
}

pub fn rand_int(state: u32, lo: i64, hi: i64) -> (u32, i64) {
    let (state, r) = rand_next(state);
    (state, lo + (r * ((hi - lo + 1) as f64)).floor() as i64)
}

pub fn housing_cap(tier: i64, house_levels: &[i64], villages: usize) -> i64 {
    let base = [36, 64, 110, 180, 280, 420]
        .get(tier as usize)
        .copied()
        .unwrap_or(36);
    // No TS, tier inválido alto indexa undefined e quebra; na borda Rust o
    // chamador normaliza tier para 0..=5. Para casas, level ausente vira 1
    // antes de chegar aqui; valores fora da tabela usam o fallback de
    // houseShelterCap (25), sem inventar capacidade nova.
    let houses: i64 = house_levels
        .iter()
        .map(|level| [0, 25, 42, 60].get(*level as usize).copied().unwrap_or(25))
        .sum();
    base + houses + villages as i64 * 40
}

pub fn central_shelter_cap(tier: i64) -> i64 {
    [36, 64, 110, 180, 280, 420]
        .get(tier as usize)
        .copied()
        .unwrap_or(36)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ShelterInfo {
    pub homeless: i64,
    pub central_cap: i64,
    pub tavern_cap: i64,
    pub barn_cap: i64,
    pub overflow: i64,
}

pub fn shelter_info(
    pop: i64,
    tier: i64,
    house_levels: &[i64],
    villages: usize,
    taverns: i64,
    barns: i64,
) -> ShelterInfo {
    let house_cap: i64 = house_levels
        .iter()
        .map(|level| [0, 25, 42, 60].get(*level as usize).copied().unwrap_or(25))
        .sum::<i64>()
        + villages as i64 * 40;
    let homeless = (pop - house_cap).max(0);
    let central_cap = central_shelter_cap(tier);
    let tavern_cap = taverns * 30;
    let barn_cap = barns * 20;
    ShelterInfo {
        homeless,
        central_cap,
        tavern_cap,
        barn_cap,
        overflow: (homeless - central_cap - tavern_cap - barn_cap).max(0),
    }
}

pub fn food_cap(barns: i64, villages: usize) -> i64 {
    260 + barns * 520 + villages as i64 * 80
}

pub fn water_cap(has_cisterna2: bool, wells: i64, tier: i64) -> i64 {
    (if has_cisterna2 { 150 } else { 100 }) + wells * 18 + tier * 10
}

pub fn firewood_cap(warehouses: i64, yards: i64) -> i64 {
    120 + warehouses * 160 + yards * 60
}

pub fn build_radius(tier: i64) -> i64 {
    [900, 1100, 1300, 1500, 1700, 1900]
        .get(tier as usize)
        .copied()
        .unwrap_or(900)
}

#[derive(Debug, Clone, Copy, Default)]
pub struct ApprovalInput {
    pub food: f64,
    pub pop: f64,
    pub variety_goods: i64,
    pub bakeries: i64,
    pub taverns: i64,
    pub fountains: i64,
    pub schools: i64,
    pub training_centers: i64,
    pub jewelers: i64,
    pub has_gem: bool,
    pub water: f64,
    pub water_cap: f64,
    pub housing_cap: f64,
    pub homes: i64,
    pub well_share: f64,
    pub market_share: f64,
    pub temple_share: f64,
    pub road_share: f64,
    pub markets: i64,
    pub temples: i64,
    pub tier: i64,
    pub tax: i64,
    pub ration: i64,
    pub hope: f64,
    pub discontent: f64,
    pub festival_days: i64,
    pub threat: bool,
    pub friendship: f64,
}

/// Total de aprovação. Os rótulos continuam na borda de apresentação; cada
/// parcela arredondada aqui segue a mesma ordem/regra de `approval`.
pub fn approval_total(input: ApprovalInput) -> i64 {
    fn add(total: &mut f64, value: f64) {
        *total += value.round();
    }
    let mut total = 42.0;
    let food_days = input.food / (input.pop * FOOD_PER_POP_DAY).max(1.0);
    add(
        &mut total,
        if food_days >= 45.0 {
            10.0
        } else if food_days >= 30.0 {
            7.0
        } else if food_days >= 18.0 {
            4.0
        } else if food_days >= 10.0 {
            0.0
        } else if food_days >= 5.0 {
            -8.0
        } else {
            -16.0
        },
    );
    add(&mut total, (input.variety_goods * 2).min(6) as f64);
    if input.bakeries > 0 { add(&mut total, 2.0); }
    if input.taverns > 0 { add(&mut total, 3.0); }
    if input.fountains > 0 { add(&mut total, 3.0); }
    if input.schools > 0 { add(&mut total, 2.0); }
    if input.training_centers > 0 { add(&mut total, 1.0); }
    if input.jewelers > 0 && input.has_gem { add(&mut total, 2.0); }
    let water_pct = input.water / input.water_cap * 100.0;
    add(
        &mut total,
        if water_pct >= 55.0 {
            7.0
        } else if water_pct >= 35.0 {
            4.0
        } else if water_pct >= 20.0 {
            0.0
        } else {
            -10.0
        },
    );
    let free = input.housing_cap - input.pop;
    add(
        &mut total,
        if free < 0.0 {
            -12.0
        } else if free >= input.housing_cap * 0.15 {
            6.0
        } else if free > 0.0 {
            3.0
        } else {
            -4.0
        },
    );
    if input.homes > 0 {
        add(&mut total, input.well_share * 6.0 - 2.0);
        if input.tier >= 1 {
            if input.markets == 0 {
                add(&mut total, -4.0);
            } else {
                add(&mut total, input.market_share * 8.0 - 2.0);
            }
        }
        if input.tier >= 2 && input.temples > 0 {
            add(&mut total, input.temple_share * 5.0 - 1.0);
        }
        add(&mut total, input.road_share * 4.0 - 1.0);
    }
    add(&mut total, if input.tax == 0 { 4.0 } else if input.tax == 2 { -7.0 } else { 0.0 });
    add(&mut total, if input.ration == 0 { 4.0 } else if input.ration == 2 { -7.0 } else { 0.0 });
    add(&mut total, clamp((input.hope - 50.0) * 0.12, -6.0, 6.0));
    add(&mut total, clamp(-(input.discontent - 25.0) * 0.1, -7.0, 3.0));
    if input.festival_days > 0 { add(&mut total, 4.0); }
    if input.threat { add(&mut total, -5.0); }
    add(&mut total, clamp((input.friendship - 25.0) * 0.09, -3.0, 7.0));
    clamp(total, 2.0, 98.0).round() as i64
}

#[derive(Debug, Clone, Copy, Default)]
pub struct ProgressionInput {
    pub pop: f64,
    pub houses: f64,
    pub approval: f64,
    pub barns: f64,
    pub copper_coal: f64,
    pub markets: f64,
    pub goods_sold_gold: f64,
    pub tier3_buildings: f64,
    pub bars_forged: f64,
    pub tier4_buildings: f64,
    pub research_prestige: f64,
    pub villages: f64,
    pub frontier_discovery: f64,
}

/// Cinco requisitos `(atual_limitado, alvo, concluído)` para subir à etapa.
/// A ordem é a de `progressionReqsFor`; rótulos ficam na apresentação.
pub fn progression_requirements(target_tier: i64, input: ProgressionInput) -> [(i64, i64, bool); 5] {
    let req = |current: f64, target: i64| {
        (
            (current.floor() as i64).min(target),
            target,
            current >= target as f64,
        )
    };
    // Aprovação é a exceção do TS: current mostra o percentual real,
    // mesmo acima do alvo (ex.: 67/45 no print do Richard).
    let approval_req = |target: i64| {
        (
            input.approval.floor() as i64,
            target,
            input.approval >= target as f64,
        )
    };
    match target_tier {
        1 => [
            req(input.pop, 45),
            req(input.houses, 2),
            req(input.barns, 1),
            approval_req(45),
            req(input.copper_coal, 4),
        ],
        2 => [
            req(input.pop, 110),
            req(input.houses, 5),
            req(input.markets, 1),
            approval_req(50),
            req(input.goods_sold_gold, 150),
        ],
        3 => [
            req(input.pop, 220),
            req(input.houses, 9),
            req(input.tier3_buildings, 1),
            approval_req(55),
            req(input.bars_forged, 6),
        ],
        4 => [
            req(input.pop, 340),
            req(input.houses, 12),
            req(input.tier4_buildings, 1),
            approval_req(56),
            req(input.research_prestige, 2),
        ],
        5 => [
            req(input.pop, 540),
            req(input.houses, 18),
            req(input.villages, 2),
            approval_req(60),
            req(input.frontier_discovery, 1),
        ],
        _ => [(0, 0, false); 5],
    }
}

pub fn central_upgrade_cost(tier: i64) -> (i64, i64, i64) {
    [
        (20, 70, 22),
        (60, 110, 60),
        (120, 150, 110),
        (260, 200, 180),
        (450, 270, 300),
    ]
    .get(tier as usize)
    .copied()
    .unwrap_or((0, 0, 0))
}

/// Hash de frente climática sobre unidades UTF-16 da seed.
pub fn front_hash(seed_utf16: &[u16], start_day: i64, salt: i64) -> f64 {
    let mut h = (2_166_136_261u32 as i32)
        ^ (start_day as i32).wrapping_add(1).wrapping_mul(2_654_435_761u32 as i32)
        ^ (salt as i32).wrapping_add(1).wrapping_mul(40_503);
    for unit in seed_utf16 {
        h ^= *unit as i32;
        h = h.wrapping_mul(16_777_619);
    }
    h ^= (h as u32 >> 15) as i32;
    h = h.wrapping_mul(2_246_822_519u32 as i32);
    h ^= (h as u32 >> 13) as i32;
    (h as u32) as f64 / 4_294_967_296.0
}

pub fn weather_front_length(seed_utf16: &[u16], start_day: i64) -> i64 {
    3 + (front_hash(seed_utf16, start_day, 7) * 4.0).floor() as i64
}

/// Códigos: 0 sol, 1 chuva, 2 calor, 3 vento, 4 geada, 5 nevasca,
/// 6 neblina, 7 tempestade de areia.
pub fn weather_for_front(
    seed_utf16: &[u16],
    start_day: i64,
    season: i64,
    crisis: f64,
) -> i32 {
    let r = front_hash(seed_utf16, start_day, 13);
    match season {
        0 => {
            if r < 0.36 { 1 } else if r < 0.5 { 6 } else if r < 0.82 { 0 } else { 3 }
        }
        1 => {
            let sand = 0.1 + crisis / 400.0;
            if r < 0.1 {
                1
            } else if r < 0.1 + sand {
                7
            } else if r < 0.58 + crisis / 250.0 {
                2
            } else {
                0
            }
        }
        2 => {
            if r < 0.26 { 1 } else if r < 0.42 { 6 } else if r < 0.78 { 0 } else { 3 }
        }
        _ => {
            if r < 0.16 {
                5
            } else if r < 0.38 {
                4
            } else if r < 0.5 {
                6
            } else if r < 0.68 {
                1
            } else {
                0
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RiverState {
    pub level: f64,
    pub label_code: i32, // 0 cheia, 1 cheio, 2 normal, 3 baixo, 4 quase seco
    pub flood: bool,
    pub flow: f64,
}

pub fn river_state(
    seed_utf16: &[u16],
    season: i64,
    day: f64,
    season_days: f64,
    weather_code: i32,
    dry_days: f64,
    total_days: i64,
) -> RiverState {
    let base = [1.05, 0.62, 0.8, 0.72]
        .get(season as usize)
        .copied()
        .unwrap_or(0.8);
    let mut level = base;
    if season == 0 {
        level += 0.2 * (1.0 - day / season_days);
    }
    level += match weather_code {
        1 => 0.28,
        6 => 0.08,
        5 => -0.12,
        4 => -0.15,
        2 => -0.14,
        7 => -0.1,
        _ => 0.0,
    };
    level -= (0.25f64).min(((dry_days - 3.0).max(0.0)) * 0.012);
    level += (front_hash(seed_utf16, (total_days / 7) * 7, 29) - 0.5) * 0.16;
    level = clamp(level, 0.15, 1.6);
    let flow = clamp(level.powf(1.2), 0.1, 1.55);
    let flood = level >= 1.28;
    let label_code = if flood {
        0
    } else if level >= 1.05 {
        1
    } else if level >= 0.75 {
        2
    } else if level >= 0.45 {
        3
    } else {
        4
    };
    RiverState {
        level: (level * 100.0).round() / 100.0,
        label_code,
        flood,
        flow: (flow * 100.0).round() / 100.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rng_matches_mulberry32_sequence() {
        let (s1, a) = rand_next(12345);
        let (_s2, b) = rand_next(s1);
        assert_eq!(s1, 12345u32.wrapping_add(0x6d2b_79f5));
        assert!((0.0..1.0).contains(&a));
        assert!((0.0..1.0).contains(&b));
        assert_ne!(a, b);
        let (_, n) = rand_int(99, 3, 7);
        assert!((3..=7).contains(&n));
    }

    #[test]
    fn caps_and_shelter_match_tables() {
        assert_eq!(housing_cap(0, &[1, 2], 1), 36 + 25 + 42 + 40);
        assert_eq!(central_shelter_cap(5), 420);
        assert_eq!(food_cap(2, 3), 260 + 1040 + 240);
        assert_eq!(water_cap(true, 2, 3), 150 + 36 + 30);
        let info = shelter_info(100, 0, &[1], 0, 1, 1);
        assert_eq!(info.homeless, 75);
        assert_eq!(info.overflow, 0);
    }

    #[test]
    fn approval_and_progression_thresholds() {
        let input = ApprovalInput {
            food: 1000.0,
            pop: 26.0,
            water: 100.0,
            water_cap: 100.0,
            housing_cap: 36.0,
            friendship: 20.0,
            ..Default::default()
        };
        assert!(approval_total(input) >= 45);
        let reqs = progression_requirements(
            1,
            ProgressionInput {
                pop: 45.0,
                houses: 2.0,
                barns: 1.0,
                approval: 67.0,
                copper_coal: 0.0,
                ..Default::default()
            },
        );
        assert_eq!(reqs[0], (45, 45, true));
        assert_eq!(reqs[3], (67, 45, true));
        assert_eq!(reqs[4], (0, 4, false));
    }

    #[test]
    fn weather_and_river_are_deterministic() {
        let seed: Vec<u16> = "maloria".encode_utf16().collect();
        assert_eq!(weather_front_length(&seed, 10), weather_front_length(&seed, 10));
        assert!((3..=6).contains(&weather_front_length(&seed, 10)));
        let a = river_state(&seed, 0, 0.0, 30.0, 1, 0.0, 0);
        let b = river_state(&seed, 0, 0.0, 30.0, 1, 0.0, 0);
        assert_eq!(a, b);
        assert!(a.level >= 1.28 && a.flood);
    }
}
