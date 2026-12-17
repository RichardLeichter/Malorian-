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
pub mod scene;
pub mod sim;
pub mod worldgen;

use std::alloc::{alloc, dealloc, Layout};

/// Versão da ABI (o bridge confere e expõe em diagnósticos).
pub const ABI_VERSION: u32 = 1;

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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn abi_alloc_worldgen_e_astar() {
        assert_eq!(maloria_version(), 1);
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
