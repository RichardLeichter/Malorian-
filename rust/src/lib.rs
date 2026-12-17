//! Núcleo Rust→WebAssembly do Maloria.
//!
//! ABI crua `extern "C"` sobre a memória linear, sem wasm-bindgen/wasm-pack
//! e sem dependências: o TS (`src/game/wasm-core.ts`) aloca buffers com
//! `maloria_alloc`, escreve as entradas como typed arrays sobre a memória,
//! chama o kernel e lê as saídas. Convenções:
//! - ponteiros são offsets u32 na memória linear (usize no nativo);
//! - retorno i32 negativo = entrada inválida (o bridge traduz para `null`
//!   e quem chama cai no fallback TS);
//! - coordenadas de chunk i64 viajam como dois i32 (lo, hi) — sem BigInt
//!   no caminho quente; reconstrução: `(hi as i64) << 32 | (lo as u32)`.
//!
//! Kernels: worldgen batch (port de worldgen.ts), A* denso (núcleo do
//! findPathLocal sem suavização), scene collect com double-buffer,
//! partículas SoA (ParticlePool.update) e agentes (waypoint em lote).

pub mod astar;
pub mod catalog;
pub mod game;
pub mod state;
pub mod engine_core;
pub mod geopolitics;
pub mod rules;
pub mod scene;
pub mod sim;
pub mod ui_world;
pub mod worldgen;

use std::alloc::{alloc, dealloc, Layout};

/// Versão da ABI (o bridge confere e expõe em diagnósticos).
pub const ABI_VERSION: u32 = 2;

#[no_mangle]
pub extern "C" fn maloria_version() -> u32 {
    ABI_VERSION
}

/// Aloca `size` bytes com alinhamento `align` (potência de dois, 1..=16).
/// Devolve null em tamanho 0/inválido ou falta de memória. O buffer é do
/// chamador até `maloria_dealloc` com o mesmo size/align.
#[no_mangle]
pub extern "C" fn maloria_alloc(size: u32, align: u32) -> *mut u8 {
    if size == 0 || align == 0 || align > 16 || !align.is_power_of_two() {
        return std::ptr::null_mut();
    }
    match Layout::from_size_align(size as usize, align as usize) {
        Ok(layout) => unsafe { alloc(layout) },
        Err(_) => std::ptr::null_mut(),
    }
}

#[no_mangle]
pub extern "C" fn maloria_dealloc(ptr: *mut u8, size: u32, align: u32) {
    if ptr.is_null() || size == 0 || align == 0 || align > 16 || !align.is_power_of_two() {
        return;
    }
    if let Ok(layout) = Layout::from_size_align(size as usize, align as usize) {
        unsafe { dealloc(ptr, layout) };
    }
}

/// seedHash sobre unidades UTF-16 (charCodeAt) — mesmo resultado do TS.
#[no_mangle]
pub extern "C" fn maloria_seed_hash(units: *const u16, len: u32) -> u32 {
    if units.is_null() && len > 0 {
        return 0;
    }
    let slice = if len == 0 {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(units, len as usize) }
    };
    worldgen::seed_hash_utf16(slice)
}

/// Worldgen em lote.
/// - `coords`: `count` quádruplas i32 [cx_lo, cx_hi, cy_lo, cy_hi];
/// - `out`: `count * 14` f64 — [biomeIdx, elev, moisture, temp, river(0/1),
///   madeira, pedra, minerio, comida, settlementTypeIdx(-1 nenhum;
///   0 reino, 1 vila, 2 acampamento), population, nameStartIdx, nameMidIdx,
///   nameEndIdx] (índices de nome -1 sem assentamento);
/// - devolve `count` ou -1 (ponteiro nulo, opções inválidas como no TS).
#[no_mangle]
pub extern "C" fn maloria_worldgen_batch(
    seed_hash: u32,
    coords: *const i32,
    count: u32,
    out: *mut f64,
    min_settlement_dist: f64,
    settlement_chance: f64,
) -> i32 {
    if count > 0 && (coords.is_null() || out.is_null()) {
        return -1;
    }
    if !min_settlement_dist.is_finite()
        || min_settlement_dist < 0.0
        || !settlement_chance.is_finite()
        || !(0.0..=1.0).contains(&settlement_chance)
    {
        return -1;
    }
    let n = count as usize;
    let coords = if n == 0 {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(coords, n * 4) }
    };
    let out = if n == 0 {
        &mut []
    } else {
        unsafe { std::slice::from_raw_parts_mut(out, n * worldgen::WORLDGEN_STRIDE) }
    };
    let join = |lo: i32, hi: i32| ((hi as i64) << 32) | (lo as u32 as i64);
    for i in 0..n {
        let cx = join(coords[i * 4], coords[i * 4 + 1]);
        let cy = join(coords[i * 4 + 2], coords[i * 4 + 3]);
        let mut row = [0.0f64; worldgen::WORLDGEN_STRIDE];
        worldgen::generate_chunk(seed_hash, cx, cy, min_settlement_dist, settlement_chance, &mut row);
        out[i * worldgen::WORLDGEN_STRIDE..(i + 1) * worldgen::WORLDGEN_STRIDE].copy_from_slice(&row);
    }
    count as i32
}

/// A* sobre grade densa de custos f32 (`w*h`, 0 = bloqueado).
/// - `out`: até `out_cap` índices i32 (caminho sem a célula inicial, com a
///   final; truncado se out_cap for menor que o caminho — passe w*h);
/// - `meta`: 3 i32 [reached(0/1), expanded, bestIdx] (bestIdx = última
///   célula do caminho, ou a inicial se caminho vazio);
/// - devolve o comprimento do caminho ou -1 (entrada inválida).
#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn maloria_astar(
    costs: *const f32,
    w: i32,
    h: i32,
    start_x: i32,
    start_y: i32,
    goal_x: i32,
    goal_y: i32,
    cell_size: f32,
    max_nodes: u32,
    out: *mut i32,
    out_cap: u32,
    meta: *mut i32,
) -> i32 {
    if costs.is_null() || w <= 0 || h <= 0 {
        return -1;
    }
    let total = match (w as usize).checked_mul(h as usize) {
        Some(t) => t,
        None => return -1,
    };
    let costs = unsafe { std::slice::from_raw_parts(costs, total) };
    let result = match astar::astar(
        costs, w, h, start_x, start_y, goal_x, goal_y, cell_size, max_nodes,
    ) {
        Some(r) => r,
        None => return -1,
    };
    if !out.is_null() && out_cap > 0 {
        let n = result.path.len().min(out_cap as usize);
        let out_slice = unsafe { std::slice::from_raw_parts_mut(out, n) };
        out_slice.copy_from_slice(&result.path[..n]);
    }
    if !meta.is_null() {
        let meta_slice = unsafe { std::slice::from_raw_parts_mut(meta, 3) };
        meta_slice[0] = result.reached as i32;
        meta_slice[1] = result.expanded as i32;
        meta_slice[2] = result
            .path
            .last()
            .copied()
            .unwrap_or(start_y * w + start_x);
    }
    result.path.len() as i32
}

/// Scene collect SoA com double-buffer interno (ver scene.rs).
/// - `caps`/`keep`: `num_kinds` entradas (u32/f32);
/// - devolve o total coletado ou -1 (ponteiro nulo com n > 0);
/// - resultado em `maloria_scene_active_ptr/len`, contagens por
///   `maloria_scene_count_for_kind`, alternância em `..._active_index`.
#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn maloria_scene_collect(
    xs: *const f32,
    ys: *const f32,
    kinds: *const u8,
    flags: *const u8,
    n: u32,
    view_x0: f32,
    view_y0: f32,
    view_x1: f32,
    view_y1: f32,
    pad: f32,
    caps: *const u32,
    keep: *const f32,
    num_kinds: u32,
    seed: u32,
) -> i32 {
    if n > 0 && (xs.is_null() || ys.is_null() || kinds.is_null() || flags.is_null()) {
        return -1;
    }
    if num_kinds > 0 && (caps.is_null() || keep.is_null()) {
        return -1;
    }
    let n = n as usize;
    let k = num_kinds as usize;
    let (xs, ys, kinds, flags, caps, keep) = unsafe {
        (
            if n == 0 { &[] } else { std::slice::from_raw_parts(xs, n) },
            if n == 0 { &[] } else { std::slice::from_raw_parts(ys, n) },
            if n == 0 { &[] } else { std::slice::from_raw_parts(kinds, n) },
            if n == 0 { &[] } else { std::slice::from_raw_parts(flags, n) },
            if k == 0 { &[] } else { std::slice::from_raw_parts(caps, k) },
            if k == 0 { &[] } else { std::slice::from_raw_parts(keep, k) },
        )
    };
    let total = scene::scene_collect(
        xs,
        ys,
        kinds,
        flags,
        scene::ViewRect { x0: view_x0, y0: view_y0, x1: view_x1, y1: view_y1 },
        pad,
        caps,
        keep,
        seed,
    );
    total as i32
}

#[no_mangle]
pub extern "C" fn maloria_scene_active_ptr() -> *const i32 {
    scene::scene_active_ptr()
}

#[no_mangle]
pub extern "C" fn maloria_scene_active_len() -> u32 {
    scene::scene_active_len() as u32
}

#[no_mangle]
pub extern "C" fn maloria_scene_active_index() -> u32 {
    scene::scene_active_index() as u32
}

#[no_mangle]
pub extern "C" fn maloria_scene_count_for_kind(kind: u32) -> u32 {
    scene::scene_count_for_kind(kind as usize)
}

/// Partículas SoA in-place (buffers de `capacity` elementos, `count` vivos).
/// `has_bounds` != 0 usa o retângulo. Devolve o novo count ou -1.
#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn maloria_particles_update(
    x: *mut f32,
    y: *mut f32,
    vx: *mut f32,
    vy: *mut f32,
    life: *mut f32,
    max_life: *mut f32,
    size: *mut f32,
    kind: *mut u8,
    color: *mut u32,
    count: u32,
    capacity: u32,
    dt: f64,
    time: f64,
    has_bounds: u32,
    bounds_x0: f32,
    bounds_y0: f32,
    bounds_x1: f32,
    bounds_y1: f32,
) -> i32 {
    let cap = capacity as usize;
    if cap > 0
        && (x.is_null()
            || y.is_null()
            || vx.is_null()
            || vy.is_null()
            || life.is_null()
            || max_life.is_null()
            || size.is_null()
            || kind.is_null()
            || color.is_null())
    {
        return -1;
    }
    if !dt.is_finite() || !time.is_finite() {
        return -1;
    }
    let mut buffers = unsafe {
        sim::ParticleBuffers {
            x: std::slice::from_raw_parts_mut(x, cap),
            y: std::slice::from_raw_parts_mut(y, cap),
            vx: std::slice::from_raw_parts_mut(vx, cap),
            vy: std::slice::from_raw_parts_mut(vy, cap),
            life: std::slice::from_raw_parts_mut(life, cap),
            max_life: std::slice::from_raw_parts_mut(max_life, cap),
            size: std::slice::from_raw_parts_mut(size, cap),
            kind: std::slice::from_raw_parts_mut(kind, cap),
            color: std::slice::from_raw_parts_mut(color, cap),
        }
    };
    let bounds = if has_bounds != 0 {
        Some((bounds_x0, bounds_y0, bounds_x1, bounds_y1))
    } else {
        None
    };
    sim::particles_update(&mut buffers, count as usize, dt, time, bounds) as i32
}

/// Agentes em lote in-place (x/y atualizados, `arrived` u8 por agente).
/// Devolve quantos chegaram ou -1.
#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn maloria_agents_step(
    x: *mut f32,
    y: *mut f32,
    tx: *const f32,
    ty: *const f32,
    speed: *const f32,
    n: u32,
    dt: f32,
    arrive_radius: f32,
    arrived: *mut u8,
) -> i32 {
    if n > 0
        && (x.is_null() || y.is_null() || tx.is_null() || ty.is_null() || speed.is_null() || arrived.is_null())
    {
        return -1;
    }
    let n = n as usize;
    let (x, y, tx, ty, speed, arrived) = unsafe {
        (
            std::slice::from_raw_parts_mut(x, n),
            std::slice::from_raw_parts_mut(y, n),
            std::slice::from_raw_parts(tx, n),
            std::slice::from_raw_parts(ty, n),
            std::slice::from_raw_parts(speed, n),
            std::slice::from_raw_parts_mut(arrived, n),
        )
    };
    sim::agents_step(x, y, tx, ty, speed, dt, arrive_radius, arrived) as i32
}

/// Batch numérico genérico (ABI v2): regras/políticas puras sem strings.
/// `op` define entrada/saída f64; retorno = nº de saídas ou -1.
/// 1 aprovação (25→1), 2 progressão (14→15), 3 zoom-out (2→9),
/// 4 popover (14→3: largura,left,top), 5 moeda (4→3: valor,câmbio, cunhagem),
/// 6 utilidade/snap/lod/hash/rebanho (12→7), 7 névoa (tier,chunks→raio).
#[no_mangle]
pub extern "C" fn maloria_numeric_batch(
    op: u32,
    input: *const f64,
    input_len: u32,
    out: *mut f64,
    out_cap: u32,
) -> i32 {
    if input.is_null() || out.is_null() {
        return -1;
    }
    let input = unsafe { std::slice::from_raw_parts(input, input_len as usize) };
    let out = unsafe { std::slice::from_raw_parts_mut(out, out_cap as usize) };
    let need = |n: usize, m: usize| input.len() >= n && out.len() >= m;
    match op {
        1 if need(25, 1) => {
            let v = |i: usize| input[i];
            let b = |i: usize| input[i] != 0.0;
            out[0] = rules::approval_total(rules::ApprovalInput {
                food: v(0), pop: v(1), variety_goods: v(2) as i64,
                bakeries: v(3) as i64, taverns: v(4) as i64, fountains: v(5) as i64,
                schools: v(6) as i64, training_centers: v(7) as i64,
                jewelers: v(8) as i64, has_gem: b(9), water: v(10),
                water_cap: v(11), housing_cap: v(12), homes: v(13) as i64,
                well_share: v(14), market_share: v(15), temple_share: v(16),
                road_share: v(17), markets: v(18) as i64, temples: v(19) as i64,
                tier: v(20) as i64, tax: v(21) as i64, ration: v(22) as i64,
                hope: v(23), discontent: v(24),
                // festival/threat/friendship viajam nos índices opcionais 25..28
                festival_days: input.get(25).copied().unwrap_or(0.0) as i64,
                threat: input.get(26).copied().unwrap_or(0.0) != 0.0,
                friendship: input.get(27).copied().unwrap_or(20.0),
            }) as f64;
            1
        }
        2 if need(14, 15) => {
            let p = rules::ProgressionInput {
                pop: input[1], houses: input[2], approval: input[3], barns: input[4],
                copper_coal: input[5], markets: input[6], goods_sold_gold: input[7],
                tier3_buildings: input[8], bars_forged: input[9],
                tier4_buildings: input[10], research_prestige: input[11],
                villages: input[12], frontier_discovery: input[13],
            };
            for (i, (current, target, done)) in
                rules::progression_requirements(input[0] as i64, p).iter().enumerate()
            {
                out[i * 3] = *current as f64;
                out[i * 3 + 1] = *target as f64;
                out[i * 3 + 2] = if *done { 1.0 } else { 0.0 };
            }
            15
        }
        3 if need(2, 9) => {
            let p = engine_core::zoom_out_policy(input[0], input[1] as u8);
            out[..9].copy_from_slice(&[
                p.lod.as_u8() as f64, p.tree_keep, p.agent_cap as f64,
                p.animal_cap as f64, p.label_cap as f64, p.particle_cap as f64,
                if p.shadows { 1.0 } else { 0.0 },
                if p.scenes { 1.0 } else { 0.0 }, p.water_passes as f64,
            ]);
            9
        }
        4 if need(14, 3) => {
            let insets = ui_world::SafeInsets {
                top: input[10], right: input[11], bottom: input[12], left: input[13],
            };
            out[0] = ui_world::popover_width(input[0], input[5], input[8], insets);
            let pos = ui_world::clamp_popover_position(
                ui_world::PopoverAnchor {
                    left: input[1], right: input[2], top: input[3], bottom: input[4],
                },
                ui_world::PopoverSize { width: out[0], height: input[7] },
                ui_world::PopoverViewport { width: input[5], height: input[6] },
                input[8], input[9], insets,
            );
            out[1] = pos.left;
            out[2] = pos.top;
            3
        }
        5 if need(4, 3) => {
            // supply, backing, supply2, backing2 -> valor, câmbio, valor2
            out[0] = geopolitics::currency_value(input[0], input[1]);
            out[2] = geopolitics::currency_value(input[2], input[3]);
            out[1] = if out[0] == 0.0 { 1.0 } else {
                (out[0] / out[2]).clamp(geopolitics::EXCHANGE_MIN, geopolitics::EXCHANGE_MAX)
            };
            3
        }
        6 if need(12, 7) => {
            out[0] = engine_core::utility_score(&engine_core::UtilityInput {
                urgency: input[0], distance: input[1], crew: input[2],
                capacity: input[3], skill: input[4], same_as_before: input[5] != 0.0,
                jitter: input[6],
            });
            let (x, y) = engine_core::snap_to_build_grid(input[7], input[8], input[9], input[10]);
            out[1] = x;
            out[2] = y;
            out[3] = engine_core::lod_for_scale(
                input[11],
                engine_core::LodTier::from_u8(input.get(12).copied().unwrap_or(255.0) as u8),
            ).as_u8() as f64;
            out[4] = engine_core::hash01(input[7]);
            out[5] = engine_core::visual_herd_count(input[8], input[9]);
            out[6] = engine_core::tile_level_for_scale(input[11], input[10]) as f64;
            7
        }
        7 if need(2, 1) => {
            out[0] = ui_world::fog_radius_for_tier(input[0], input[1]);
            1
        }
        _ => -1,
    }
}

/// Clima/rio com seed UTF-16. Saída: [frenteDias, climaCódigo, nível,
/// fluxo, cheia, rótuloCódigo].
#[no_mangle]
pub extern "C" fn maloria_weather_river(
    seed: *const u16,
    seed_len: u32,
    start_day: i64,
    season: i64,
    crisis: f64,
    day: f64,
    season_days: f64,
    weather_code: i32,
    dry_days: f64,
    total_days: i64,
    out: *mut f64,
) -> i32 {
    if out.is_null() || (seed.is_null() && seed_len > 0) {
        return -1;
    }
    let seed = if seed_len == 0 {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(seed, seed_len as usize) }
    };
    let river = rules::river_state(
        seed, season, day, season_days, weather_code, dry_days, total_days,
    );
    let out = unsafe { std::slice::from_raw_parts_mut(out, 6) };
    out[0] = rules::weather_front_length(seed, start_day) as f64;
    out[1] = rules::weather_for_front(seed, start_day, season, crisis) as f64;
    out[2] = river.level;
    out[3] = river.flow;
    out[4] = if river.flood { 1.0 } else { 0.0 };
    out[5] = river.label_code as f64;
    6
}

/// Alfa de névoa em lote: pontos [x,y]*n, fontes [x,y,r]*m.
#[no_mangle]
pub extern "C" fn maloria_fog_alpha_batch(
    points: *const f64,
    point_count: u32,
    sources: *const f64,
    source_count: u32,
    out: *mut f64,
) -> i32 {
    if out.is_null()
        || (point_count > 0 && points.is_null())
        || (source_count > 0 && sources.is_null())
    {
        return -1;
    }
    let points = if point_count == 0 {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(points, point_count as usize * 2) }
    };
    let raw_sources = if source_count == 0 {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(sources, source_count as usize * 3) }
    };
    let sources: Vec<ui_world::FogSource> = raw_sources
        .chunks_exact(3)
        .map(|c| ui_world::FogSource { x: c[0], y: c[1], r: c[2] })
        .collect();
    let out = unsafe { std::slice::from_raw_parts_mut(out, point_count as usize) };
    for (i, point) in points.chunks_exact(2).enumerate() {
        out[i] = ui_world::fog_alpha_at(point[0], point[1], &sources);
    }
    point_count as i32
}

/// Tensão de fronteira: claims [cx,cy,owner]*n (coords dentro de i64).
#[no_mangle]
pub extern "C" fn maloria_frontier_tension(
    claims: *const f64,
    claim_count: u32,
    a: u32,
    b: u32,
) -> i64 {
    if claim_count > 0 && claims.is_null() {
        return -1;
    }
    let raw = if claim_count == 0 {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(claims, claim_count as usize * 3) }
    };
    let claims: Vec<geopolitics::ChunkClaim> = raw
        .chunks_exact(3)
        .map(|c| geopolitics::ChunkClaim {
            cx: c[0] as i64,
            cy: c[1] as i64,
            owner: c[2] as u32,
            day: 0,
            biome: None,
        })
        .collect();
    geopolitics::frontier_tension(&claims, a, b) as i64
}


/// Reescrita Rust+PixiJS: chamada de jogo JSON in/out.
/// op: 1=new 2=tick 3=action 4=ui 5=save 6=load.
/// Retorna bytes escritos em out; se out_cap insuficiente, retorna
/// -(bytes necessários); -1 entrada inválida/erro (erro vai como JSON
/// {"error":...} quando cabe).
#[no_mangle]
pub extern "C" fn maloria_game_call(
    op: u32,
    input: *const u8,
    input_len: u32,
    out: *mut u8,
    out_cap: u32,
) -> i32 {
    if input_len > 0 && input.is_null() { return -1; }
    let bytes = if input_len == 0 { &[][..] } else {
        unsafe { std::slice::from_raw_parts(input, input_len as usize) }
    };
    let value = match state::parse_json(bytes) {
        Ok(v) => match game::game_call(op, &v) {
            Ok(r) => r,
            Err(e) => state::Value::Obj(vec![("error".to_string(), state::Value::Str(e))]),
        },
        Err(e) => state::Value::Obj(vec![("error".to_string(), state::Value::Str(e))]),
    };
    let result = match state::write_json(&value) { Ok(v) => v, Err(_) => return -1 };
    let out_bytes = &result[..];
    if (out_cap as usize) < out_bytes.len() {
        return -(out_bytes.len() as i32);
    }
    if out.is_null() { return -1; }
    unsafe { std::ptr::copy_nonoverlapping(out_bytes.as_ptr(), out, out_bytes.len()); }
    out_bytes.len() as i32
}

/// Codec binário do estado (MLST): JSON -> binário / binário -> JSON.
/// Mesmo contrato de retorno de maloria_game_call.
#[no_mangle]
pub extern "C" fn maloria_state_codec(
    encode: u32,
    input: *const u8,
    input_len: u32,
    out: *mut u8,
    out_cap: u32,
) -> i32 {
    if input_len > 0 && input.is_null() { return -1; }
    let bytes = if input_len == 0 { &[][..] } else {
        unsafe { std::slice::from_raw_parts(input, input_len as usize) }
    };
    let result = if encode != 0 { state::encode_json(bytes) } else { state::decode_to_json(bytes) };
    match result {
        Ok(v) => {
            if (out_cap as usize) < v.len() { return -(v.len() as i32); }
            if out.is_null() { return -1; }
            unsafe { std::ptr::copy_nonoverlapping(v.as_ptr(), out, v.len()); }
            v.len() as i32
        }
        Err(_) => -1,
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn abi_alloc_worldgen_e_astar() {
        assert_eq!(maloria_version(), 2);
        // alloc/dealloc com alinhamento.
        let ptr = maloria_alloc(64, 8);
        assert!(!ptr.is_null());
        assert_eq!(ptr as usize % 8, 0);
        maloria_dealloc(ptr, 64, 8);
        assert!(maloria_alloc(0, 8).is_null());
        assert!(maloria_alloc(64, 3).is_null());

        // Worldgen via ABI com coordenada enorme em hi/lo.
        let big: i64 = (1 << 40) + 123;
        let coords: [i32; 8] = [
            big as i32,
            (big >> 32) as i32,
            (-7i64) as i32,
            (-7i64 >> 32) as i32,
            3,
            0,
            -4,
            -1,
        ];
        let mut out = [0.0f64; 28];
        let rc = maloria_worldgen_batch(
            42,
            coords.as_ptr(),
            2,
            out.as_mut_ptr(),
            worldgen::DEFAULT_MIN_SETTLEMENT_DIST,
            worldgen::DEFAULT_SETTLEMENT_CHANCE,
        );
        assert_eq!(rc, 2);
        let mut direct = [0.0f64; 14];
        worldgen::generate_chunk(42, big, -7, 8.0, 0.02, &mut direct);
        assert_eq!(&out[..14], &direct[..]);
        assert_eq!(
            maloria_worldgen_batch(42, coords.as_ptr(), 1, out.as_mut_ptr(), -1.0, 0.02),
            -1
        );

        // A* via ABI.
        let costs = vec![1.0f32; 100];
        let mut path = vec![0i32; 100];
        let mut meta = [0i32; 3];
        let len = maloria_astar(
            costs.as_ptr(),
            10,
            10,
            0,
            0,
            9,
            9,
            18.0,
            2600,
            path.as_mut_ptr(),
            100,
            meta.as_mut_ptr(),
        );
        assert_eq!(len, 9);
        assert_eq!(meta[0], 1);
        assert_eq!(meta[2], 99);
    }
}
