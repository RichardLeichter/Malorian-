//! Port fiel de `src/game/worldgen.ts` (hash FNV/mix32/mixInt, valueNoise/fbm,
//! clima, bioma, rio, recursos, assentamento tipo/população/índices de nome).
//!
//! A aritmética é f64 e segue a ordem das operações do TS, para o resultado
//! bater com `generateChunk` dentro de tolerância de float (na prática, os
//! hashes inteiros são bit a bit iguais e o ruído difere só por arredondamento
//! de libm, que aqui nem entra: só há +, -, *, / e floor).

pub const CHUNK_SIZE: f64 = 320.0; // WORLD_CHUNK de chunk-world.ts
pub const SEA_LEVEL: f64 = 0.39;
pub const MOUNTAIN_LEVEL: f64 = 0.74;
pub const DEFAULT_MIN_SETTLEMENT_DIST: f64 = 8.0;
pub const DEFAULT_SETTLEMENT_CHANCE: f64 = 0.02;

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
const SALT_SETTLEMENT: i32 = 71;
const SALT_SETTLEMENT_TYPE: i32 = 73;
const SALT_NAME: i32 = 83;
const SALT_POPULATION: i32 = 89;
const SALT_RESOURCE: i32 = 97;

const FREQ_ELEV: f64 = 1.0 / 1900.0;
const FREQ_MOISTURE: f64 = 1.0 / 1500.0;
const FREQ_TEMP: f64 = 1.0 / 2200.0;
const FREQ_RIVER: f64 = 1.0 / 3600.0;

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

pub fn climate_at(hash: u32, x: f64, y: f64) -> Climate {
    Climate {
        elev: shape(fbm(hash, x, y, SALT_ELEV, FREQ_ELEV, 4), 1.45),
        moisture: shape(fbm(hash, x, y, SALT_MOISTURE, FREQ_MOISTURE, 3), 1.5),
        temp: shape(fbm(hash, x, y, SALT_TEMP, FREQ_TEMP, 3), 1.5),
    }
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

pub fn river_at(hash: u32, x: f64, y: f64) -> bool {
    let v = fbm(hash, x, y, SALT_RIVER, FREQ_RIVER, 3);
    1.0 - (2.0 * v - 1.0).abs() > RIVER_RIDGE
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

    // Assentamento raro e determinístico (mesmas regras do TS).
    let mut settlement = settlement_type::NONE;
    let mut population = 0.0;
    let mut name_idx = [-1.0f64; 3];
    let eligible = biome_idx != biome::OCEANO
        && biome_idx != biome::MONTANHA
        && cx_f.hypot(cy_f) >= min_settlement_dist
        && hash01(hash, cx_f, cy_f, SALT_SETTLEMENT) < settlement_chance;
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
        // Chance 1 longe da origem: todo chunk elegível tem assentamento com
        // população/índices nas faixas do tipo.
        let mut found = 0;
        for cy in 20..80 {
            for cx in 20..80 {
                let mut out = [0.0; WORLDGEN_STRIDE];
                generate_chunk(hash, cx, cy, 8.0, 1.0, &mut out);
                let b = out[field::BIOME] as usize;
                if b == biome::OCEANO || b == biome::MONTANHA {
                    assert_eq!(out[field::SETTLEMENT_TYPE], -1.0);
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
