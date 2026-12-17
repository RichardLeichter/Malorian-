//! Kernels de tick de simulação em lote (SoA, sem alocação):
//! - partículas: mesmo `ParticlePool.update` do engine-core.ts;
//! - agentes: integração de movimento de NPCs seguindo waypoint.

/// Buffers SoA das partículas (mesmos campos do ParticlePool do TS).
/// `max_life`, `size` e `color` só são movidos no swap-remove.
pub struct ParticleBuffers<'a> {
    pub x: &'a mut [f32],
    pub y: &'a mut [f32],
    pub vx: &'a mut [f32],
    pub vy: &'a mut [f32],
    pub life: &'a mut [f32],
    pub max_life: &'a mut [f32],
    pub size: &'a mut [f32],
    pub kind: &'a mut [u8],
    pub color: &'a mut [u32],
}

/// Avança `count` partículas; devolve o novo count (mortas removidas por
/// swap-remove, iterando de trás para frente como o TS — a partícula movida
/// para a vaga já foi processada neste tick).
///
/// Kinds (PARTICLE_KINDS do TS): 0 rain, 1 leaf, 2 snow, 3 petal, 4 heat,
/// 5 spark (gravidade 260), 6 dust, 7 burst (gravidade 130). Sway lateral
/// `sin(time*2.2 + y*0.05)*16*dt` para todos menos rain (kind 0).
/// `bounds`: quem sai do retângulo morre. dt/time em f64 como no JS; os
/// arrays são f32 e cada escrita arredonda para f32, igual ao TS.
pub fn particles_update(
    p: &mut ParticleBuffers,
    count: usize,
    dt: f64,
    time: f64,
    bounds: Option<(f32, f32, f32, f32)>,
) -> usize {
    let cap = [
        p.x.len(),
        p.y.len(),
        p.vx.len(),
        p.vy.len(),
        p.life.len(),
        p.max_life.len(),
        p.size.len(),
        p.kind.len(),
        p.color.len(),
    ]
    .into_iter()
    .min()
    .unwrap_or(0);
    let mut count = count.min(cap);
    let mut i = count;
    while i > 0 {
        i -= 1;
        p.life[i] = (p.life[i] as f64 - dt) as f32;
        let kind = p.kind[i];
        if kind == 5 {
            p.vy[i] = (p.vy[i] as f64 + 260.0 * dt) as f32; // spark cai
        } else if kind == 7 {
            p.vy[i] = (p.vy[i] as f64 + 130.0 * dt) as f32; // burst cai
        }
        let sway = if kind == 0 {
            0.0
        } else {
            (time * 2.2 + p.y[i] as f64 * 0.05).sin() * 16.0 * dt
        };
        p.x[i] = (p.x[i] as f64 + p.vx[i] as f64 * dt + sway) as f32;
        p.y[i] = (p.y[i] as f64 + p.vy[i] as f64 * dt) as f32;
        let out = match bounds {
            Some((x0, y0, x1, y1)) => p.x[i] < x0 || p.x[i] > x1 || p.y[i] < y0 || p.y[i] > y1,
            None => false,
        };
        if p.life[i] <= 0.0 || out {
            count -= 1;
            if i != count {
                p.x[i] = p.x[count];
                p.y[i] = p.y[count];
                p.vx[i] = p.vx[count];
                p.vy[i] = p.vy[count];
                p.life[i] = p.life[count];
                p.max_life[i] = p.max_life[count];
                p.size[i] = p.size[count];
                p.kind[i] = p.kind[count];
                p.color[i] = p.color[count];
            }
        }
    }
    count
}

/// Integração de movimento em lote: cada agente anda em direção ao alvo com
/// a própria velocidade (unidades/s) por `dt` segundos.
/// - se a distância restante <= passo do tick OU <= `arrive_radius`, encaixa
///   no alvo e marca `arrived[i] = 1` (senão 0);
/// - velocidade <= 0 ou dt <= 0: não anda, mas ainda marca chegada se já
///   estiver dentro do raio;
/// - alvo não finito: agente fica parado, arrived = 0.
/// Devolve quantos chegaram neste tick.
#[allow(clippy::too_many_arguments)]
pub fn agents_step(
    x: &mut [f32],
    y: &mut [f32],
    tx: &[f32],
    ty: &[f32],
    speed: &[f32],
    dt: f32,
    arrive_radius: f32,
    arrived: &mut [u8],
) -> usize {
    let n = [x.len(), y.len(), tx.len(), ty.len(), speed.len(), arrived.len()]
        .into_iter()
        .min()
        .unwrap_or(0);
    let radius = if arrive_radius.is_finite() && arrive_radius > 0.0 {
        arrive_radius
    } else {
        0.0
    };
    let mut arrived_count = 0usize;
    for i in 0..n {
        let dx = tx[i] - x[i];
        let dy = ty[i] - y[i];
        if !dx.is_finite() || !dy.is_finite() {
            arrived[i] = 0;
            continue;
        }
        let dist = dx.hypot(dy);
        let step = if speed[i] > 0.0 && dt > 0.0 {
            speed[i] * dt
        } else {
            0.0
        };
        if dist <= step.max(radius) {
            x[i] = tx[i];
            y[i] = ty[i];
            arrived[i] = 1;
            arrived_count += 1;
        } else if step > 0.0 {
            let scale = step / dist;
            x[i] += dx * scale;
            y[i] += dy * scale;
            arrived[i] = 0;
        } else {
            arrived[i] = 0;
        }
    }
    arrived_count
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Pool {
        x: Vec<f32>,
        y: Vec<f32>,
        vx: Vec<f32>,
        vy: Vec<f32>,
        life: Vec<f32>,
        max_life: Vec<f32>,
        size: Vec<f32>,
        kind: Vec<u8>,
        color: Vec<u32>,
    }

    impl Pool {
        fn buffers(&mut self) -> ParticleBuffers<'_> {
            ParticleBuffers {
                x: &mut self.x,
                y: &mut self.y,
                vx: &mut self.vx,
                vy: &mut self.vy,
                life: &mut self.life,
                max_life: &mut self.max_life,
                size: &mut self.size,
                kind: &mut self.kind,
                color: &mut self.color,
            }
        }
    }

    fn pool(entries: &[(u8, f32, f32, f32, f32, f32)]) -> Pool {
        // (kind, x, y, vx, vy, life)
        Pool {
            x: entries.iter().map(|e| e.1).collect(),
            y: entries.iter().map(|e| e.2).collect(),
            vx: entries.iter().map(|e| e.3).collect(),
            vy: entries.iter().map(|e| e.4).collect(),
            life: entries.iter().map(|e| e.5).collect(),
            max_life: entries.iter().map(|e| e.5).collect(),
            size: vec![2.0; entries.len()],
            kind: entries.iter().map(|e| e.0).collect(),
            color: (0..entries.len() as u32).collect(),
        }
    }

    #[test]
    fn particulas_gravidade_sway_e_morte() {
        // spark(5) e burst(7) ganham vy; rain(0) sem sway; leaf(1) com sway.
        let mut p = pool(&[
            (5, 0.0, 0.0, 0.0, 0.0, 10.0),
            (7, 0.0, 0.0, 0.0, 0.0, 10.0),
            (0, 10.0, 0.0, 5.0, 50.0, 10.0),
            (1, 10.0, 0.0, 0.0, 0.0, 10.0),
        ]);
        let n = particles_update(&mut p.buffers(), 4, 0.1, 0.0, None);
        assert_eq!(n, 4);
        assert!((p.vy[0] - 26.0).abs() < 1e-4, "spark vy {}", p.vy[0]);
        assert!((p.vy[1] - 13.0).abs() < 1e-4, "burst vy {}", p.vy[1]);
        assert!((p.x[2] - 10.5).abs() < 1e-4, "rain sem sway: {}", p.x[2]);
        assert!((p.y[2] - 5.0).abs() < 1e-4);
        // sway da folha em time=0,y=0: sin(0)=0 -> x parado.
        assert!((p.x[3] - 10.0).abs() < 1e-4);
        assert!((p.life[0] - 9.9).abs() < 1e-4);
    }

    #[test]
    fn particulas_swap_remove_e_bounds() {
        // A do meio morre por life, a última sai dos bounds; sobra a primeira
        // e a que foi movida para a vaga (swap-remove de trás p/ frente).
        let mut p = pool(&[
            (1, 0.0, 0.0, 0.0, 0.0, 10.0),
            (1, 1.0, 1.0, 0.0, 0.0, 0.05),
            (1, 2.0, 2.0, 0.0, 0.0, 10.0),
            (1, 999.0, 0.0, 0.0, 0.0, 10.0),
        ]);
        let n = particles_update(&mut p.buffers(), 4, 0.1, 0.0, Some((-10.0, -10.0, 10.0, 10.0)));
        assert_eq!(n, 2);
        // Sobreviventes: índices originais 0 e 2 (cores 0 e 2, em alguma ordem
        // ditada pelo swap-remove: 2 vai para a vaga do 1... mas o 3 morreu
        // primeiro e o count caiu; conferimos o conjunto).
        let mut colors = vec![p.color[0], p.color[1]];
        colors.sort_unstable();
        assert_eq!(colors, vec![0, 2]);
    }

    #[test]
    fn particulas_512_varios_ticks_sem_estourar() {
        let entries: Vec<_> = (0..512)
            .map(|i| ((i % 8) as u8, i as f32, 0.0, 1.0, 1.0, 100.0))
            .collect();
        let mut p = pool(&entries);
        let mut count = 512;
        for tick in 0..1000 {
            count = particles_update(&mut p.buffers(), count, 1.0 / 60.0, tick as f64 / 60.0, None);
        }
        assert_eq!(count, 512);
        assert!(p.x[..count].iter().all(|v| v.is_finite()));
    }

    #[test]
    fn agentes_andam_chegam_e_encaixam() {
        let mut x = vec![0.0, 0.0, 5.0, 0.0];
        let mut y = vec![0.0, 0.0, 5.0, 0.0];
        let tx = vec![30.0, 3.0, 5.0, f32::NAN];
        let ty = vec![40.0, 4.0, 5.0, 0.0];
        let speed = vec![50.0, 50.0, 50.0, 50.0];
        let mut arrived = vec![9u8; 4];
        // dt=0.1, passo=5: agente0 anda 5 de 50; agente1 chega (dist 5);
        // agente2 já no alvo; agente3 alvo NaN fica.
        let n = agents_step(&mut x, &mut y, &tx, &ty, &speed, 0.1, 0.0, &mut arrived);
        assert_eq!(n, 2);
        assert_eq!(arrived, vec![0, 1, 1, 0]);
        assert!((x[0] - 3.0).abs() < 1e-5 && (y[0] - 4.0).abs() < 1e-5);
        assert_eq!((x[1], y[1]), (3.0, 4.0));

        // Raio de chegada encaixa mesmo com passo menor.
        let mut x = vec![0.0];
        let mut y = vec![0.0];
        let mut arrived = vec![0u8];
        let n = agents_step(&mut x, &mut y, &[2.0], &[0.0], &[1.0], 0.1, 2.5, &mut arrived);
        assert_eq!(n, 1);
        assert_eq!(x[0], 2.0);

        // Velocidade 0 não anda nem chega (fora do raio).
        let mut x = vec![0.0];
        let mut y = vec![0.0];
        let mut arrived = vec![0u8];
        let n = agents_step(&mut x, &mut y, &[10.0], &[0.0], &[0.0], 1.0, 0.0, &mut arrived);
        assert_eq!(n, 0);
        assert_eq!(x[0], 0.0);
    }
}
