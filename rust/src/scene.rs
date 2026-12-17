//! Scene collect: culling de entidades SoA para desenho.
//!
//! Entrada: x/y f32, kind u8, flags u8 por entidade. Regras, na ordem:
//! 1. flag EXCLUDE (bit1) fora sempre; flag FORCE (bit0) dentro sempre
//!    (ignora viewport, keep-fraction e cap — para o que nunca pode sumir);
//! 2. viewport + anel (pad): mesmo teste de `pointInView` do engine-core;
//! 3. keep-fraction por kind: sorteio determinístico por hash de
//!    (seed, índice, kind) — mesma entidade, mesma decisão entre quadros
//!    enquanto índice/kind/seed não mudarem (LOD longe reduz a fração sem
//!    piscar aleatório);
//! 4. cap por kind, aplicado na ordem de entrada (as primeiras que passam
//!    ficam; FORCE não consome cap).
//! Saída: índices ordenados por y crescente (ordem de desenho/pintor),
//! estável: empate de y mantém a ordem de entrada. Contagens por kind.
//!
//! Double-buffer: dois buffers de saída alternados guardados no estado do
//! kernel; cada collect escreve no buffer inativo e só então troca o índice
//! ativo (swap de um inteiro, atômico para o leitor de thread única do
//! WASM). O resultado anterior continua válido até o collect seguinte ao
//! próximo — quem desenha pode ler o ativo enquanto o próximo é montado.

use std::cell::RefCell;

use crate::worldgen::mix32;

pub const FLAG_FORCE: u8 = 1;
pub const FLAG_EXCLUDE: u8 = 2;

#[derive(Default)]
struct SceneState {
    buffers: [Vec<i32>; 2],
    counts: [Vec<u32>; 2],
    active: usize,
}

thread_local! {
    static SCENE: RefCell<SceneState> = RefCell::new(SceneState::default());
}

/// Sorteio determinístico em [0, 1) por (seed, índice, kind).
fn keep_roll(seed: u32, index: usize, kind: u8) -> f64 {
    let mut h = seed ^ 0x9e37_79b1;
    h ^= (index as u32).wrapping_mul(0x85eb_ca6b);
    h = h.wrapping_mul(0xc2b2_ae35);
    h ^= (kind as u32).wrapping_mul(0x27d4_eb2f);
    mix32(h) as f64 / 4_294_967_296.0
}

#[derive(Debug, Clone, Copy)]
pub struct ViewRect {
    pub x0: f32,
    pub y0: f32,
    pub x1: f32,
    pub y1: f32,
}

/// Coleta para o buffer inativo e faz o swap. Devolve o total coletado.
/// `caps`/`keep` têm `num_kinds` entradas; kind >= num_kinds é tratado como
/// cap 0 / keep 0 (só entra se FORCE). keep >= 1 mantém tudo, <= 0 nada.
#[allow(clippy::too_many_arguments)]
pub fn scene_collect(
    xs: &[f32],
    ys: &[f32],
    kinds: &[u8],
    flags: &[u8],
    view: ViewRect,
    pad: f32,
    caps: &[u32],
    keep: &[f32],
    seed: u32,
) -> usize {
    let n = xs.len().min(ys.len()).min(kinds.len()).min(flags.len());
    let num_kinds = caps.len().min(keep.len());
    SCENE.with(|cell| {
        let mut state = cell.borrow_mut();
        let inactive = 1 - state.active;
        // Contagens do buffer inativo zeradas no tamanho pedido.
        state.counts[inactive].clear();
        state.counts[inactive].resize(num_kinds, 0);
        let mut capped = vec![0u32; num_kinds];
        let mut selected: Vec<i32> = Vec::new();
        // Reaproveita a capacidade do buffer inativo como rascunho de seleção.
        std::mem::swap(&mut selected, &mut state.buffers[inactive]);
        selected.clear();

        for i in 0..n {
            let flag = flags[i];
            if flag & FLAG_EXCLUDE != 0 {
                continue;
            }
            let kind = kinds[i] as usize;
            if flag & FLAG_FORCE != 0 {
                selected.push(i as i32);
                if kind < num_kinds {
                    state.counts[inactive][kind] += 1;
                }
                continue;
            }
            let (x, y) = (xs[i], ys[i]);
            if !(x >= view.x0 - pad && x <= view.x1 + pad && y >= view.y0 - pad && y <= view.y1 + pad)
            {
                continue;
            }
            if kind >= num_kinds {
                continue;
            }
            let fraction = keep[kind];
            if fraction < 1.0 && (fraction <= 0.0 || keep_roll(seed, i, kinds[i]) >= fraction as f64)
            {
                continue;
            }
            if capped[kind] >= caps[kind] {
                continue;
            }
            capped[kind] += 1;
            state.counts[inactive][kind] += 1;
            selected.push(i as i32);
        }

        // Ordem do pintor: y crescente, estável (empate = ordem de entrada).
        selected.sort_by(|&a, &b| {
            ys[a as usize]
                .total_cmp(&ys[b as usize])
                .then_with(|| a.cmp(&b))
        });

        let total = selected.len();
        state.buffers[inactive] = selected;
        // Swap atômico do índice ativo: só depois do buffer pronto.
        state.active = inactive;
        total
    })
}

/// Ponteiro/comprimento do buffer ativo (válido até o segundo collect
/// seguinte ou crescimento de memória do módulo).
pub fn scene_active_ptr() -> *const i32 {
    SCENE.with(|cell| cell.borrow().buffers[cell.borrow().active].as_ptr())
}

pub fn scene_active_len() -> usize {
    SCENE.with(|cell| cell.borrow().buffers[cell.borrow().active].len())
}

/// 0 ou 1 — alterna a cada collect (prova do double-buffer).
pub fn scene_active_index() -> usize {
    SCENE.with(|cell| cell.borrow().active)
}

/// Contagem coletada do kind no buffer ativo (0 se kind fora do pedido).
pub fn scene_count_for_kind(kind: usize) -> u32 {
    SCENE.with(|cell| {
        let state = cell.borrow();
        state.counts[state.active].get(kind).copied().unwrap_or(0)
    })
}

/// Cópia do buffer ativo (testes nativos e conveniência).
pub fn scene_active_snapshot() -> Vec<i32> {
    SCENE.with(|cell| {
        let state = cell.borrow();
        state.buffers[state.active].clone()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn collect(
        xs: &[f32],
        ys: &[f32],
        kinds: &[u8],
        flags: &[u8],
        caps: &[u32],
        keep: &[f32],
    ) -> Vec<i32> {
        let view = ViewRect { x0: 0.0, y0: 0.0, x1: 100.0, y1: 100.0 };
        scene_collect(xs, ys, kinds, flags, view, 10.0, caps, keep, 1234);
        scene_active_snapshot()
    }

    #[test]
    fn viewport_mais_anel_e_ordem_por_y_estavel() {
        // y fora de ordem; um fora da viewport+anel; empate de y estável.
        let xs = [50.0, 50.0, 50.0, 500.0, 50.0, -10.0, -10.1];
        let ys = [30.0, 10.0, 20.0, 50.0, 20.0, 50.0, 50.0];
        let kinds = [0u8; 7];
        let flags = [0u8; 7];
        let out = collect(&xs, &ys, &kinds, &flags, &[100], &[1.0]);
        // Dentro: 0,1,2,4,5 (x=-10 é a borda do anel); fora: 3,6.
        // Por y: 1(10), 2(20), 4(20 empate->ordem), 0(30), 5(50).
        assert_eq!(out, vec![1, 2, 4, 0, 5]);
        assert_eq!(scene_count_for_kind(0), 5);
    }

    #[test]
    fn caps_por_kind_na_ordem_de_entrada() {
        let n = 20;
        let xs = vec![50.0; n];
        let ys: Vec<f32> = (0..n).map(|i| i as f32).collect();
        let mut kinds = vec![0u8; n];
        for k in kinds.iter_mut().skip(10) {
            *k = 1;
        }
        let flags = vec![0u8; n];
        let out = collect(&xs, &ys, &kinds, &flags, &[3, 2], &[1.0, 1.0]);
        assert_eq!(out, vec![0, 1, 2, 10, 11]);
        assert_eq!(scene_count_for_kind(0), 3);
        assert_eq!(scene_count_for_kind(1), 2);
        assert_eq!(scene_count_for_kind(9), 0);
    }

    #[test]
    fn keep_fraction_deterministica_e_extremos() {
        let n = 2000;
        let xs = vec![50.0; n];
        let ys = vec![50.0; n];
        let kinds = vec![0u8; n];
        let flags = vec![0u8; n];
        let half_a = collect(&xs, &ys, &kinds, &flags, &[100_000], &[0.5]);
        let half_b = collect(&xs, &ys, &kinds, &flags, &[100_000], &[0.5]);
        assert_eq!(half_a, half_b, "mesma seed = mesma seleção");
        let frac = half_a.len() as f64 / n as f64;
        assert!((0.42..0.58).contains(&frac), "fração fora do esperado: {frac}");
        assert_eq!(collect(&xs, &ys, &kinds, &flags, &[100_000], &[0.0]).len(), 0);
        assert_eq!(collect(&xs, &ys, &kinds, &flags, &[100_000], &[1.0]).len(), n);
        // Seed diferente = outra seleção (quase certamente).
        let view = ViewRect { x0: 0.0, y0: 0.0, x1: 100.0, y1: 100.0 };
        scene_collect(&xs, &ys, &kinds, &flags, view, 10.0, &[100_000], &[0.5], 999);
        assert_ne!(scene_active_snapshot(), half_a);
    }

    #[test]
    fn flags_force_e_exclude() {
        let xs = [500.0, 50.0, 50.0]; // 0 fora da viewport mas FORCE
        let ys = [500.0, 10.0, 20.0];
        let kinds = [0u8, 0, 0];
        let flags = [FLAG_FORCE, FLAG_EXCLUDE, 0];
        // Cap 0 e keep 0: só o FORCE entra (e não consome cap).
        let out = collect(&xs, &ys, &kinds, &flags, &[0], &[0.0]);
        assert_eq!(out, vec![0]);
        assert_eq!(scene_count_for_kind(0), 1);
    }

    #[test]
    fn double_buffer_alterna_e_preserva_anterior() {
        let xs = [50.0, 50.0];
        let ys = [10.0, 20.0];
        let kinds = [0u8, 0];
        let flags = [0u8, 0];
        let view = ViewRect { x0: 0.0, y0: 0.0, x1: 100.0, y1: 100.0 };
        scene_collect(&xs, &ys, &kinds, &flags, view, 0.0, &[10], &[1.0], 1);
        let first_index = scene_active_index();
        let first_ptr = scene_active_ptr();
        let first = scene_active_snapshot();
        scene_collect(&xs, &ys, &kinds, &flags, view, 0.0, &[1], &[1.0], 1);
        assert_eq!(scene_active_index(), 1 - first_index);
        assert_ne!(scene_active_ptr(), first_ptr, "buffer físico diferente");
        // O buffer anterior continua intacto até o próximo collect.
        let prev: Vec<i32> = SCENE.with(|cell| {
            let state = cell.borrow();
            state.buffers[1 - state.active].clone()
        });
        assert_eq!(prev, first);
        assert_eq!(scene_active_len(), 1);
    }

    #[test]
    fn kind_fora_da_tabela_so_entra_com_force() {
        let xs = [50.0, 50.0];
        let ys = [10.0, 20.0];
        let kinds = [7u8, 7];
        let flags = [0u8, FLAG_FORCE];
        let out = collect(&xs, &ys, &kinds, &flags, &[10], &[1.0]);
        assert_eq!(out, vec![1]);
    }
}
