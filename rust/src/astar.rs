//! A* sobre grade densa de custos, equivalente ao núcleo do `findPathLocal`
//! de `pathfinding.ts` (sem suavização — suavizar continua no TS):
//! - custo 0 (ou negativo/NaN) = bloqueado;
//! - 8 direções, diagonal não corta quina de obstáculo;
//! - passo = cell_size * (1 ou 1.4142) * custo da célula de destino;
//! - heurística octile * cell_size * custo mínimo positivo da grade
//!   (o TS usa 0.32, o custo de estrada; aqui o mínimo real da grade mantém
//!   a heurística admissível para qualquer grade);
//! - teto de nós expandidos; sem rota (ou teto atingido), devolve o caminho
//!   até a célula alcançável de menor heurística (melhor alcançável), como o
//!   TS faz para o NPC andar até a margem e parar.
//!
//! O caminho sai sem a célula inicial e com a célula final (destino ou
//! melhor alcançável), em índices `y * w + x`, do início para o fim.

use std::cell::RefCell;
use std::cmp::Reverse;
use std::collections::BinaryHeap;

#[derive(Debug, Clone, PartialEq)]
pub struct AstarResult {
    /// Índices das células (sem a inicial, com a final).
    pub path: Vec<i32>,
    /// true se o destino foi alcançado (expandido ou descoberto).
    pub reached: bool,
    /// Nós expandidos (fechados) — diagnóstico/orçamento.
    pub expanded: u32,
}

/// Heap ordenado por f crescente; empate pelo menor índice (determinístico).
#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct HeapEntry(Reverse<u64>, i32);

/// Buffers de trabalho reutilizáveis (thread-local: no WASM é a thread
/// única; nos testes nativos cada thread tem o seu). Evita alocar e zerar
/// ~13 bytes/célula a cada rota numa grade grande.
#[derive(Default)]
struct Scratch {
    g_score: Vec<f64>,
    came_from: Vec<i32>,
    closed: Vec<bool>,
    heap: BinaryHeap<HeapEntry>,
}

thread_local! {
    static SCRATCH: RefCell<Scratch> = RefCell::new(Scratch::default());
}

fn f_key(f: f64) -> u64 {
    // f é sempre >= 0 e finito aqui; bits preservam a ordem dos positivos.
    f.to_bits()
}

/// Roda o A*. Devolve `None` só para entrada inválida: dimensões <= 0,
/// grade menor que w*h, início fora da grade ou bloqueado, destino fora da
/// grade, cell_size <= 0/não finito. Destino bloqueado NÃO é inválido:
/// devolve o melhor alcançável com `reached = false`.
#[allow(clippy::too_many_arguments)]
pub fn astar(
    costs: &[f32],
    w: i32,
    h: i32,
    start_x: i32,
    start_y: i32,
    goal_x: i32,
    goal_y: i32,
    cell_size: f32,
    max_nodes: u32,
) -> Option<AstarResult> {
    if w <= 0 || h <= 0 || !cell_size.is_finite() || cell_size <= 0.0 {
        return None;
    }
    let (w_us, h_us) = (w as usize, h as usize);
    let total = w_us.checked_mul(h_us)?;
    if costs.len() < total {
        return None;
    }
    let inside = |x: i32, y: i32| x >= 0 && y >= 0 && x < w && y < h;
    if !inside(start_x, start_y) || !inside(goal_x, goal_y) {
        return None;
    }
    let idx = |x: i32, y: i32| (y as usize) * w_us + (x as usize);
    let walkable = |x: i32, y: i32| {
        let c = costs[idx(x, y)];
        c > 0.0 && c.is_finite()
    };
    if !walkable(start_x, start_y) {
        return None;
    }
    let start = idx(start_x, start_y);
    let goal = idx(goal_x, goal_y);
    if start == goal {
        return Some(AstarResult { path: Vec::new(), reached: true, expanded: 0 });
    }

    // Custo mínimo positivo: escala da heurística admissível.
    let mut min_cost = f64::INFINITY;
    for &c in &costs[..total] {
        if c > 0.0 && c.is_finite() && (c as f64) < min_cost {
            min_cost = c as f64;
        }
    }
    // start é caminhável, então min_cost é finito.
    let cell = cell_size as f64;
    let heuristic = |x: i32, y: i32| -> f64 {
        let dx = (x - goal_x).abs() as f64;
        let dy = (y - goal_y).abs() as f64;
        (dx.max(dy) + 0.4142 * dx.min(dy)) * cell * min_cost
    };

    SCRATCH.with(|scratch_cell| {
        let mut scratch = scratch_cell.borrow_mut();
        scratch.g_score.clear();
        scratch.g_score.resize(total, f64::INFINITY);
        scratch.came_from.clear();
        scratch.came_from.resize(total, -1);
        scratch.closed.clear();
        scratch.closed.resize(total, false);
        scratch.heap.clear();
        let Scratch { g_score, came_from, closed, heap } = &mut *scratch;
        g_score[start] = 0.0;
    heap.push(HeapEntry(Reverse(f_key(heuristic(start_x, start_y))), start as i32));

    let mut expanded: u32 = 0;
    let mut found = false;
    let mut best = start;
    let mut best_h = heuristic(start_x, start_y);

    while let Some(HeapEntry(_, cur_i32)) = heap.pop() {
        if expanded >= max_nodes {
            break;
        }
        let cur = cur_i32 as usize;
        if closed[cur] {
            continue;
        }
        closed[cur] = true;
        expanded += 1;
        let cx = (cur % w_us) as i32;
        let cy = (cur / w_us) as i32;
        let h_cur = heuristic(cx, cy);
        if h_cur < best_h {
            best_h = h_cur;
            best = cur;
        }
        if cur == goal {
            found = true;
            break;
        }
        for dy in -1..=1i32 {
            for dx in -1..=1i32 {
                if dx == 0 && dy == 0 {
                    continue;
                }
                let nx = cx + dx;
                let ny = cy + dy;
                if !inside(nx, ny) || !walkable(nx, ny) {
                    continue;
                }
                let n = idx(nx, ny);
                if closed[n] {
                    continue;
                }
                // Diagonal não corta quina de obstáculo.
                if dx != 0 && dy != 0 && (!walkable(cx + dx, cy) || !walkable(cx, cy + dy)) {
                    continue;
                }
                let diagonal = dx != 0 && dy != 0;
                let step = cell * if diagonal { 1.4142 } else { 1.0 } * costs[n] as f64;
                let tentative = g_score[cur] + step;
                if tentative < g_score[n] {
                    g_score[n] = tentative;
                    came_from[n] = cur as i32;
                    heap.push(HeapEntry(
                        Reverse(f_key(tentative + heuristic(nx, ny))),
                        n as i32,
                    ));
                }
            }
        }
    }

    // Como no TS: destino descoberto (g finito) conta como alcançado mesmo
    // se o teto de nós parou antes de expandi-lo.
    let reached = found || g_score[goal].is_finite();
    let target = if reached { goal } else { best };
    if target == start {
        return Some(AstarResult { path: Vec::new(), reached, expanded });
    }
    let mut path = Vec::new();
    let mut cur = target;
    while cur != start {
        path.push(cur as i32);
        let prev = came_from[cur];
        if prev < 0 {
            break; // não deve acontecer (target foi descoberto via came_from)
        }
        cur = prev as usize;
    }
    path.reverse();
    Some(AstarResult { path, reached, expanded })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn grid(w: usize, h: usize, fill: f32) -> Vec<f32> {
        vec![fill; w * h]
    }

    fn assert_path_valid(costs: &[f32], w: i32, start: (i32, i32), path: &[i32]) {
        let mut prev = start;
        for &cell in path {
            let (x, y) = (cell % w, cell / w);
            assert!(costs[cell as usize] > 0.0, "caminho pisa em bloqueado {x},{y}");
            let dx = (x - prev.0).abs();
            let dy = (y - prev.1).abs();
            assert!(dx <= 1 && dy <= 1 && dx + dy > 0, "salto inválido {prev:?}->{x},{y}");
            if dx == 1 && dy == 1 {
                // sem cortar quina
                assert!(costs[(prev.1 * w + x) as usize] > 0.0);
                assert!(costs[(y * w + prev.0) as usize] > 0.0);
            }
            prev = (x, y);
        }
    }

    #[test]
    fn rota_reta_e_diagonal_em_grade_livre() {
        let costs = grid(10, 10, 1.0);
        let r = astar(&costs, 10, 10, 0, 0, 9, 0, 18.0, 2600).unwrap();
        assert!(r.reached);
        assert_eq!(r.path.len(), 9);
        assert_eq!(*r.path.last().unwrap(), 9);
        assert_path_valid(&costs, 10, (0, 0), &r.path);

        let r = astar(&costs, 10, 10, 0, 0, 9, 9, 18.0, 2600).unwrap();
        assert!(r.reached);
        assert_eq!(r.path.len(), 9, "diagonal pura: 9 passos");
        assert_eq!(*r.path.last().unwrap(), 99);
    }

    #[test]
    fn contorna_parede_pelo_vao() {
        // Parede vertical em x=5, vão só em y=8.
        let mut costs = grid(11, 11, 1.0);
        for y in 0..11 {
            if y != 8 {
                costs[y * 11 + 5] = 0.0;
            }
        }
        let r = astar(&costs, 11, 11, 1, 5, 9, 5, 18.0, 2600).unwrap();
        assert!(r.reached);
        assert_eq!(*r.path.last().unwrap(), 5 * 11 + 9);
        assert!(r.path.contains(&(8 * 11 + 5)), "tem que passar pelo vão");
        assert_path_valid(&costs, 11, (1, 5), &r.path);
    }

    #[test]
    fn sem_rota_devolve_melhor_alcancavel_sem_atravessar() {
        // Parede fechada: destino inalcançável; para na margem (x=4).
        let mut costs = grid(11, 11, 1.0);
        for y in 0..11 {
            costs[y * 11 + 5] = 0.0;
        }
        let r = astar(&costs, 11, 11, 1, 5, 9, 5, 18.0, 2600).unwrap();
        assert!(!r.reached);
        let last = *r.path.last().unwrap();
        assert_eq!(last % 11, 4, "para encostado na parede");
        assert_path_valid(&costs, 11, (1, 5), &r.path);
    }

    #[test]
    fn nao_corta_quina() {
        // (1,0) e (0,1) bloqueados: diagonal (0,0)->(1,1) proibida e não há
        // saída ortogonal — melhor alcançável é a própria origem.
        let mut costs = grid(3, 3, 1.0);
        costs[1] = 0.0; // (1,0)
        costs[3] = 0.0; // (0,1)
        let r = astar(&costs, 3, 3, 0, 0, 2, 2, 18.0, 2600).unwrap();
        assert!(!r.reached);
        assert!(r.path.is_empty());
    }

    #[test]
    fn prefere_estrada_barata_ao_atalho_caro() {
        // Linha reta pelo meio custa 5/célula; contorno custa 0.32.
        let mut costs = grid(21, 7, 0.32);
        for x in 1..20 {
            costs[3 * 21 + x] = 5.0;
        }
        let r = astar(&costs, 21, 7, 0, 3, 20, 3, 18.0, 2600).unwrap();
        assert!(r.reached);
        // Só as pontas podem estar na linha cara; o miolo desvia.
        let expensive = r.path.iter().filter(|&&c| costs[c as usize] > 1.0).count();
        assert!(expensive <= 1, "passou por {expensive} células caras");
    }

    #[test]
    fn teto_de_nos_e_entradas_invalidas() {
        let costs = grid(50, 50, 1.0);
        let r = astar(&costs, 50, 50, 0, 0, 49, 49, 18.0, 5).unwrap();
        assert!(r.expanded <= 5);
        assert!(!r.reached);

        assert!(astar(&costs, 0, 50, 0, 0, 1, 1, 18.0, 10).is_none());
        assert!(astar(&costs, 50, 50, -1, 0, 1, 1, 18.0, 10).is_none());
        assert!(astar(&costs, 50, 50, 0, 0, 50, 1, 18.0, 10).is_none());
        assert!(astar(&costs, 50, 50, 0, 0, 1, 1, 0.0, 10).is_none());
        let mut blocked = grid(5, 5, 1.0);
        blocked[0] = 0.0;
        assert!(astar(&blocked, 5, 5, 0, 0, 4, 4, 18.0, 100).is_none(), "início bloqueado");
        // Destino bloqueado: melhor alcançável, não erro.
        blocked[0] = 1.0;
        blocked[24] = 0.0;
        let r = astar(&blocked, 5, 5, 0, 0, 4, 4, 18.0, 100).unwrap();
        assert!(!r.reached);
        assert!(!r.path.is_empty());
        // start == goal
        let r = astar(&costs, 50, 50, 7, 7, 7, 7, 18.0, 10).unwrap();
        assert!(r.reached && r.path.is_empty());
    }

    #[test]
    fn deterministico() {
        let mut costs = grid(30, 30, 1.0);
        for i in 0..30 {
            if i % 3 != 0 {
                costs[i * 30 + 15] = 0.0;
            }
        }
        let a = astar(&costs, 30, 30, 0, 15, 29, 15, 18.0, 2600).unwrap();
        let b = astar(&costs, 30, 30, 0, 15, 29, 15, 18.0, 2600).unwrap();
        assert_eq!(a, b);
        assert!(a.reached);
    }
}
