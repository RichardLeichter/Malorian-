//! Lógica pura portada de `src/game/engine-core.ts` e
//! `src/game/chunk-world.ts` (Maloria): pirâmide de tiles, simulação em
//! camadas, limites de zoom, governador de quadro, utilidade, snap de
//! obra, LOD com histerese, culling, grade, hashes, rebanho visual,
//! polígono, política de zoom-out, atlas blocado, LOD de chunk e
//! orçamento global de bake/upload.
//!
//! Fora do port (de propósito): classes com estado/coleções do TS
//! (SpatialHash, ParticlePool — já em `sim.rs` —, ChunkStreamer,
//! ExploredBitset, ReservationBook, DirtyChunks, ByteLru) e pintura em
//! canvas (`paintTileAtlas`); aqui só entram decisões puras e as duas
//! máquinas de estado pequenas (FrameGovernor, FrameBakeBudget).
//!
//! Fidelidade ao JS:
//! - todo `number` do TS é `f64` aqui, e as fórmulas mantêm a mesma
//!   ordem de operações (mesmo arredondamento IEEE-754);
//! - `Math.round` (empate para +infinito) vira [`js_round`], NÃO
//!   `f64::round` (empate para longe de zero);
//! - `Math.imul`/`|0`/`>>>` viram multiplicação `wrapping` em
//!   `i32`/`u32` e [`to_int32`] — hashes batem bit a bit com o TS;
//! - `Math.min`/`Math.max` propagam NaN (helpers internos), ao
//!   contrário de `f64::min`/`max`;
//! - parâmetros opcionais do TS viram explícitos (sem default em Rust):
//!   `pad = 0`, `detail = 2`, `ring = WORLD_CHUNK`,
//!   `graphicsLayers = 14`, `seed = 0`, `prev = 1` (chunk LOD),
//!   `step = BUILD_GRID_STEP`. Os valores estão nos doc-comments.
//!
//! Desvios documentados (só em entradas degeneradas que o jogo nunca
//! produz): retorno inteiro onde o TS devolveria NaN
//! (`tile_level_for_scale` devolve 0), e `visible_tiles` devolve vazio
//! se algum limite for NaN (no TS o laço simplesmente não roda).

// ------------------------------------------------------------ helpers JS

/// `Math.round` do JS: inteiro mais próximo, empate em direção a
/// +infinito (`js_round(-0.5) == 0.0`, `js_round(2.5) == 3.0`).
/// NaN/infinito passam direto, como no JS.
pub fn js_round(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// `Math.min` do JS (propaga NaN).
fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.min(b)
    }
}

/// `Math.max` do JS (propaga NaN).
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}

/// Conversão `ToInt32` do JS (o `| 0`): trunca em direção a zero e
/// reduz módulo 2^32; NaN/infinito viram 0.
fn to_int32(x: f64) -> i32 {
    if !x.is_finite() {
        return 0;
    }
    let m = x.trunc().rem_euclid(4_294_967_296.0);
    if m >= 2_147_483_648.0 {
        (m - 4_294_967_296.0) as i32
    } else {
        m as i32
    }
}

/// Retângulo em unidades do mundo (viewport, mundo, anel de simulação).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ViewRect {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

// ------------------------------------------------------------ pirâmide de tiles
// Mapa grande estilo JourneyMap/Google Maps: tiles de 256px em níveis
// de detalhe; pan/zoom desenha só os tiles que cruzam a tela no nível
// certo — explorar o mundo inteiro não aumenta o custo por quadro.

pub const TILE_PX: i32 = 256;

/// Nível 0 = mundo inteiro em poucos tiles; cada nível dobra a
/// resolução. `scale` = px de tela por unidade do mundo;
/// `base_units_per_px` = unidades/px do nível 0. Resultado em 0..=4.
/// Entrada NaN devolve 0 (o TS devolveria NaN).
pub fn tile_level_for_scale(scale: f64, base_units_per_px: f64) -> i32 {
    let want = 1.0 / js_max(0.0001, scale); // unidades por px de tela
    let level = js_round((base_units_per_px / want).log2());
    let clamped = js_max(0.0, js_min(4.0, level));
    if clamped.is_nan() {
        0
    } else {
        clamped as i32
    }
}

/// Um tile visível da pirâmide. `id()` reproduz o `"level/tx/ty"` do TS
/// (chave de cache do streamer).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VisibleTile {
    pub level: i32,
    pub tx: i64,
    pub ty: i64,
}

impl VisibleTile {
    pub fn id(&self) -> String {
        format!("{}/{}/{}", self.level, self.tx, self.ty)
    }
}

/// Tiles do nível que cruzam `view`, recortados ao `world`, em ordem
/// de linhas (ty externo, tx interno) — mesma ordem do TS. Tile que só
/// encosta na borda da view entra (floor inclusivo dos dois lados).
/// `tile_world_size` deve ser > 0 e finito, como nos chamadores do TS.
pub fn visible_tiles(
    level: i32,
    tile_world_size: f64,
    view: ViewRect,
    world: ViewRect,
) -> Vec<VisibleTile> {
    let tx0 = js_max(0.0, ((view.x0 - world.x0) / tile_world_size).floor());
    let ty0 = js_max(0.0, ((view.y0 - world.y0) / tile_world_size).floor());
    let tx1 = js_min(
        ((world.x1 - world.x0) / tile_world_size).ceil() - 1.0,
        ((view.x1 - world.x0) / tile_world_size).floor(),
    );
    let ty1 = js_min(
        ((world.y1 - world.y0) / tile_world_size).ceil() - 1.0,
        ((view.y1 - world.y0) / tile_world_size).floor(),
    );
    if tx0.is_nan() || ty0.is_nan() || tx1.is_nan() || ty1.is_nan() {
        return Vec::new();
    }
    let (tx0, ty0, tx1, ty1) = (tx0 as i64, ty0 as i64, tx1 as i64, ty1 as i64);
    let mut out = Vec::new();
    for ty in ty0..=ty1 {
        for tx in tx0..=tx1 {
            out.push(VisibleTile { level, tx, ty });
        }
    }
    out
}

// ------------------------------------------------------------ simulação em camadas
// Perto da câmera: NPC completo a cada quadro. Anel médio: passos de
// ~0,09s. Longe: agregado em passos de ~0,35s seguindo a mesma rota.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SimTier {
    Perto,
    Medio,
    Longe,
}

impl SimTier {
    /// Nome no TS: `"perto" | "medio" | "longe"`.
    pub fn name(self) -> &'static str {
        match self {
            SimTier::Perto => "perto",
            SimTier::Medio => "medio",
            SimTier::Longe => "longe",
        }
    }
    /// Passo de simulação do tier (SIM_STEP do TS); perto = todo quadro.
    pub fn step(self) -> f64 {
        match self {
            SimTier::Perto => 0.0,
            SimTier::Medio => SIM_STEP_MEDIO,
            SimTier::Longe => SIM_STEP_LONGE,
        }
    }
}

pub const SIM_STEP_MEDIO: f64 = 0.09;
pub const SIM_STEP_LONGE: f64 = 0.35;

/// Tier de simulação do ponto: dentro de `view + ring` é perto
/// (bordas inclusivas), dentro de `view + ring*2.6` é médio.
pub fn sim_tier_for(x: f64, y: f64, view: ViewRect, ring: f64) -> SimTier {
    if x >= view.x0 - ring && x <= view.x1 + ring && y >= view.y0 - ring && y <= view.y1 + ring {
        return SimTier::Perto;
    }
    let ring2 = ring * 2.6;
    if x >= view.x0 - ring2 && x <= view.x1 + ring2 && y >= view.y0 - ring2 && y <= view.y1 + ring2
    {
        return SimTier::Medio;
    }
    SimTier::Longe
}

// ------------------------------------------------------------ limites de zoom
// Zoom da câmera principal é zoom de CONSTRUÇÃO, medido em largura de
// mundo visível: afastar mostra no máximo maxViewWidth unidades (no
// celular, menos) e aproximar para em minViewWidth por classe de tela.

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ZoomLimits {
    pub min_zoom: f64,
    pub max_zoom: f64,
    pub max_view_width: f64,
    pub min_view_width: f64,
}

/// Classe de tela só pela largura do viewport (px CSS).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ViewportClass {
    Celular,
    Tablet,
    Pc,
}

impl ViewportClass {
    /// Nome no TS: `"celular" | "tablet" | "pc"`.
    pub fn name(self) -> &'static str {
        match self {
            ViewportClass::Celular => "celular",
            ViewportClass::Tablet => "tablet",
            ViewportClass::Pc => "pc",
        }
    }
}

/// Cortes: celular < 680, tablet < 1280, pc acima.
pub fn viewport_class_for_width(width: f64) -> ViewportClass {
    if width < 680.0 {
        ViewportClass::Celular
    } else if width < 1280.0 {
        ViewportClass::Tablet
    } else {
        ViewportClass::Pc
    }
}

/// Menor largura de mundo visível (zoom máximo) por viewport:
/// celular 300, tablet 240 (1,25x mais perto), pc 200 (1,5x).
pub fn closest_view_width_for_viewport(width: f64) -> f64 {
    match viewport_class_for_width(width) {
        ViewportClass::Celular => 300.0,
        ViewportClass::Tablet => 240.0,
        ViewportClass::Pc => 200.0,
    }
}

/// Limites de zoom da câmera. `coarse_pointer` é mantido só pela
/// assinatura do TS — quem decide é a largura do viewport (toque não
/// rebaixa tablet/PC para o teto do celular).
pub fn camera_zoom_limits(
    view_w: f64,
    view_h: f64,
    world_w: f64,
    world_h: f64,
    coarse_pointer: bool,
) -> ZoomLimits {
    let _ = coarse_pointer;
    let cls = viewport_class_for_width(view_w);
    let max_view_width = if cls == ViewportClass::Celular { 760.0 } else { 980.0 };
    let min_view_width = closest_view_width_for_viewport(view_w);
    let base = js_min(
        view_w / js_max(1.0, world_w),
        view_h / js_max(1.0, world_h),
    );
    let zoom_for_width = |w: f64| (view_w / w) / js_max(0.0001, base);
    let min_zoom = zoom_for_width(max_view_width);
    let max_zoom = js_max(min_zoom * 1.2, zoom_for_width(min_view_width));
    ZoomLimits {
        min_zoom,
        max_zoom,
        max_view_width,
        min_view_width,
    }
}

/// Prende o zoom aos limites (NaN propaga, como no TS).
pub fn clamp_zoom(zoom: f64, limits: &ZoomLimits) -> f64 {
    js_max(limits.min_zoom, js_min(limits.max_zoom, zoom))
}

// ------------------------------------------------------------ governador de quadro
// Orçamento de quadro com histerese: se o quadro estoura de forma
// sustentada, desce degraus (resolução interna, depois detalhe);
// quando folga, sobe de volta devagar. Qualidade manual fixa o teto;
// Automática deixa o governador mandar.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QualityMode {
    Auto,
    Baixa,
    Media,
    Alta,
}

impl QualityMode {
    /// Nome no TS: `"auto" | "baixa" | "media" | "alta"`.
    pub fn name(self) -> &'static str {
        match self {
            QualityMode::Auto => "auto",
            QualityMode::Baixa => "baixa",
            QualityMode::Media => "media",
            QualityMode::Alta => "alta",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct QualityState {
    /// Resolução interna 0.55..1 (na prática o auto para em 0.62).
    pub scale: f64,
    /// 0 = econômico, 2 = cheio.
    pub detail: u8,
    pub dpr_cap: f64,
    pub chunk_budget_ms: f64,
    /// Pré-carga ao redor da tela (unidades do mundo).
    pub ring_pad: f64,
    pub particle_mul: f64,
    /// Teto de chunks de terreno em memória.
    pub cache_cap: u32,
}

const QUALITY_BAIXA: QualityState = QualityState {
    scale: 0.72,
    detail: 0,
    dpr_cap: 1.0,
    chunk_budget_ms: 4.0,
    ring_pad: 0.0,
    particle_mul: 0.35,
    cache_cap: 36,
};
const QUALITY_MEDIA: QualityState = QualityState {
    scale: 0.88,
    detail: 1,
    dpr_cap: 1.25,
    chunk_budget_ms: 6.0,
    ring_pad: 160.0,
    particle_mul: 0.65,
    cache_cap: 56,
};
const QUALITY_ALTA: QualityState = QualityState {
    scale: 1.0,
    detail: 2,
    dpr_cap: 2.0,
    chunk_budget_ms: 9.0,
    ring_pad: 320.0,
    particle_mul: 1.0,
    cache_cap: 80,
};

/// Estado do governador. Nasce em auto, scale 1, detalhe 2, EMA 16ms.
#[derive(Debug, Clone)]
pub struct FrameGovernor {
    mode: QualityMode,
    coarse_pointer: bool,
    ema: f64,
    cooldown: f64,
    auto_scale: f64,
    auto_detail: u8,
}

impl FrameGovernor {
    pub fn new(coarse_pointer: bool) -> Self {
        FrameGovernor {
            mode: QualityMode::Auto,
            coarse_pointer,
            ema: 16.0,
            cooldown: 0.0,
            auto_scale: 1.0,
            auto_detail: 2,
        }
    }

    /// Troca o modo e zera o cooldown (como o TS). O `mode` público do
    /// TS vira getter aqui para não furar esse reset.
    pub fn set_mode(&mut self, mode: QualityMode) {
        self.mode = mode;
        self.cooldown = 0.0;
    }

    pub fn mode(&self) -> QualityMode {
        self.mode
    }

    /// EMA do tempo de quadro (ms), com teto de 80ms por amostra.
    pub fn frame_ema(&self) -> f64 {
        self.ema
    }

    /// Estado de qualidade vigente. Manual devolve o preset (com
    /// dprCap limitado a 1.5 em tela de toque); auto deriva do EMA e
    /// dos degraus atuais. Devolve cópia — no TS o preset manual era
    /// a referência compartilhada, aqui ninguém muta o original.
    pub fn state(&self) -> QualityState {
        if self.mode != QualityMode::Auto {
            let preset = match self.mode {
                QualityMode::Baixa => QUALITY_BAIXA,
                QualityMode::Media => QUALITY_MEDIA,
                _ => QUALITY_ALTA,
            };
            if self.coarse_pointer && preset.dpr_cap > 1.5 {
                return QualityState {
                    dpr_cap: 1.5,
                    ..preset
                };
            }
            return preset;
        }
        QualityState {
            scale: self.auto_scale,
            detail: self.auto_detail,
            dpr_cap: if self.coarse_pointer { 1.5 } else { 1.75 },
            chunk_budget_ms: if self.ema > 22.0 {
                4.0
            } else if self.ema > 18.0 {
                6.0
            } else {
                8.0
            },
            ring_pad: match self.auto_detail {
                2 => 320.0,
                1 => 160.0,
                _ => 0.0,
            },
            particle_mul: match self.auto_detail {
                2 => 1.0,
                1 => 0.65,
                _ => 0.35,
            },
            cache_cap: match self.auto_detail {
                2 => 80,
                1 => 56,
                _ => 36,
            },
        }
    }

    /// Alimenta o governador com o tempo real do quadro; devolve true
    /// se o estado mudou (quem desenha reaplica resolução/cache).
    /// A EMA atualiza sempre, mesmo em modo manual. Degraus: EMA > 24
    /// desce scale de 0.13 até 0.62 (cooldown 2.2s), depois detalhe
    /// (3s); EMA < 13.5 sobe detalhe primeiro, depois scale (4s).
    pub fn update(&mut self, frame_ms: f64, dt_seconds: f64) -> bool {
        self.ema = self.ema * 0.92 + js_min(80.0, frame_ms) * 0.08;
        if self.mode != QualityMode::Auto {
            return false;
        }
        self.cooldown -= dt_seconds;
        if self.cooldown > 0.0 {
            return false;
        }
        if self.ema > 24.0 {
            // estourando: primeiro resolução, depois detalhe
            if self.auto_scale > 0.62 {
                self.auto_scale = js_max(0.62, self.auto_scale - 0.13);
                self.cooldown = 2.2;
                return true;
            }
            if self.auto_detail > 0 {
                self.auto_detail -= 1;
                self.cooldown = 3.0;
                return true;
            }
            return false;
        }
        if self.ema < 13.5 {
            if self.auto_detail < 2 {
                self.auto_detail += 1;
                self.cooldown = 4.0;
                return true;
            }
            if self.auto_scale < 1.0 {
                self.auto_scale = js_min(1.0, self.auto_scale + 0.13);
                self.cooldown = 4.0;
                return true;
            }
        }
        false
    }
}

impl Default for FrameGovernor {
    fn default() -> Self {
        Self::new(false)
    }
}

// ------------------------------------------------------------ IA por utilidade
// Escolha de tarefa do povo: urgência, distância, equipe já reservada,
// capacidade, habilidade e memória (continuar no mesmo lugar vale
// bônus — sem isso o povo troca de alvo a cada decisão).

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct UtilityInput {
    /// 0..3 (fome/obra prioritária/colheita pronta).
    pub urgency: f64,
    /// Unidades do mundo até o alvo.
    pub distance: f64,
    /// Quantos já reservaram este alvo.
    pub crew: f64,
    /// Quantos o alvo comporta bem (mínimo efetivo 1).
    pub capacity: f64,
    /// 0.8..1.25.
    pub skill: f64,
    pub same_as_before: bool,
    /// 0..1, desempate humano.
    pub jitter: f64,
}

/// Pontuação da tarefa; maior vence. Excesso de equipe além da
/// capacidade pesa 520 por cabeça (além dos 95 por reservante).
pub fn utility_score(u: &UtilityInput) -> f64 {
    let over_crew = js_max(0.0, u.crew - js_max(1.0, u.capacity) + 1.0);
    u.urgency * 420.0
        - u.distance
        - u.crew * 95.0
        - over_crew * 520.0
        + (u.skill - 1.0) * 160.0 * (1.0 + u.urgency)
        + if u.same_as_before { 130.0 } else { 0.0 }
        + u.jitter * 55.0
}

// ------------------------------------------------------------ grade de obra
// Obras e retângulos arrastados encaixam em múltiplos de
// BUILD_GRID_STEP a partir de uma origem (na prática, a Casa Central).
// Empate de meio-passo: Math.round arredonda o .5 para cima (em
// direção a +infinito), então origin+20 encaixa em origin+40 e
// origin-20 encaixa na própria origem. Determinístico dos dois lados.

pub const BUILD_GRID_STEP: f64 = 40.0;

/// Encaixa (x, y) na grade de obra a partir da origem. Devolve (x, y)
/// já encaixados, sem -0.
pub fn snap_to_build_grid(x: f64, y: f64, origin_x: f64, origin_y: f64) -> (f64, f64) {
    let snap = |v: f64, origin: f64| {
        origin + js_round((v - origin) / BUILD_GRID_STEP) * BUILD_GRID_STEP + 0.0 // +0 mata o -0
    };
    (snap(x, origin_x), snap(y, origin_y))
}

// ------------------------------------------------------------ culling + LOD
// Decisões puras de desenho compartilhadas pelos renderizadores:
// longe (scale < 0.62) marcador simples; médio (0.62..1.08) sprite
// simples; perto (>= 1.08) detalhe completo. Histerese de ±0.05 em
// volta dos limiares: pinçar devagar na fronteira não pisca de nível.

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u8)]
pub enum LodTier {
    Longe = 0,
    Medio = 1,
    Perto = 2,
}

impl LodTier {
    pub fn as_u8(self) -> u8 {
        self as u8
    }
    pub fn from_u8(v: u8) -> Option<LodTier> {
        match v {
            0 => Some(LodTier::Longe),
            1 => Some(LodTier::Medio),
            2 => Some(LodTier::Perto),
            _ => None,
        }
    }
    /// Nome no TS (LOD_NAMES): `"longe" | "medio" | "perto"`.
    pub fn name(self) -> &'static str {
        match self {
            LodTier::Longe => "longe",
            LodTier::Medio => "medio",
            LodTier::Perto => "perto",
        }
    }
}

pub const LOD_FAR_MAX_SCALE: f64 = 0.62;
pub const LOD_NEAR_MIN_SCALE: f64 = 1.08;
pub const LOD_HYSTERESIS: f64 = 0.05;

/// LOD de entidade por scale (px de tela por unidade), com histerese
/// a partir do nível anterior (`None` = sem memória, limiar seco).
/// Saltos de dois níveis são possíveis (longe direto para perto).
pub fn lod_for_scale(scale: f64, prev: Option<LodTier>) -> LodTier {
    if prev == Some(LodTier::Longe) && scale < LOD_FAR_MAX_SCALE + LOD_HYSTERESIS {
        return LodTier::Longe;
    }
    if prev == Some(LodTier::Perto) && scale >= LOD_NEAR_MIN_SCALE - LOD_HYSTERESIS {
        return LodTier::Perto;
    }
    if prev == Some(LodTier::Medio) {
        if scale < LOD_FAR_MAX_SCALE - LOD_HYSTERESIS {
            return LodTier::Longe;
        }
        if scale >= LOD_NEAR_MIN_SCALE + LOD_HYSTERESIS {
            return LodTier::Perto;
        }
        return LodTier::Medio;
    }
    if scale < LOD_FAR_MAX_SCALE {
        LodTier::Longe
    } else if scale < LOD_NEAR_MIN_SCALE {
        LodTier::Medio
    } else {
        LodTier::Perto
    }
}

/// Ponto dentro da viewport + anel (`pad` em unidades do mundo; TS
/// default 0). Bordas inclusivas. É o teste único de culling.
pub fn point_in_view(x: f64, y: f64, view: ViewRect, pad: f64) -> bool {
    x >= view.x0 - pad && x <= view.x1 + pad && y >= view.y0 - pad && y <= view.y1 + pad
}

/// Retângulo (x, y, w, h) cruzando a viewport + anel; só encostar na
/// borda já conta como visível.
pub fn rect_in_view(x: f64, y: f64, w: f64, h: f64, view: ViewRect, pad: f64) -> bool {
    x + w >= view.x0 - pad && x <= view.x1 + pad && y + h >= view.y0 - pad && y <= view.y1 + pad
}

/// Quantos pontos sobrevivem ao culling (contadores e testes).
pub fn count_in_view(points: &[(f64, f64)], view: ViewRect, pad: f64) -> usize {
    points
        .iter()
        .filter(|&&(x, y)| point_in_view(x, y, view, pad))
        .count()
}

/// Idem, em SoA (para os buffers de entidades do kernel). Se os
/// slices tiverem tamanhos diferentes, vale o menor.
pub fn count_in_view_xy(xs: &[f64], ys: &[f64], view: ViewRect, pad: f64) -> usize {
    xs.iter()
        .zip(ys.iter())
        .filter(|&(&x, &y)| point_in_view(x, y, view, pad))
        .count()
}

/// Linhas da grade que cruzam um intervalo: primeira linha e quantas.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GridLines {
    pub first: f64,
    pub count: i64,
}

/// Linhas da grade de construção que cruzam [min, max] num eixo,
/// alinhadas EXATAMENTE aos cruzamentos de snap: toda linha é
/// origin + k*step. Sem alocar: quem desenha itera em lote.
/// `step` do TS tem default BUILD_GRID_STEP (ver
/// [`grid_lines_in_range_build`]).
pub fn grid_lines_in_range(origin: f64, min: f64, max: f64, step: f64) -> GridLines {
    let first = origin + ((min - origin) / step).ceil() * step;
    if first > max {
        return GridLines { first, count: 0 };
    }
    GridLines {
        first,
        count: ((max - first) / step).floor() as i64 + 1,
    }
}

/// [`grid_lines_in_range`] com o passo da grade de obra (40).
pub fn grid_lines_in_range_build(origin: f64, min: f64, max: f64) -> GridLines {
    grid_lines_in_range(origin, min, max, BUILD_GRID_STEP)
}

/// Hash determinístico 0..1 (posições de rebanho dentro do cercado: o
/// mesmo bicho nasce no mesmo lugar em todo quadro, sem guardar
/// estado). Bit a bit igual ao TS (imul + shifts).
pub fn hash01(seed: f64) -> f64 {
    let mut h = (to_int32((seed * 1000.0).floor()) as u32).wrapping_mul(2_654_435_761);
    h ^= h >> 15;
    h = h.wrapping_mul(2_246_822_519);
    h ^= h >> 13;
    h as f64 / 4_294_967_296.0
}

/// Quantos animais DESENHAR por cabeças reais: raiz quadrada (rebanho
/// grande não vira multidão de sprites), pelo menos 1 se há cabeça,
/// com teto visual por cercado/espécie. Zero cabeça = zero desenho.
/// Entradas inteiras devolvem inteiro (como number no TS).
pub fn visual_herd_count(heads: f64, cap: f64) -> f64 {
    if !(heads > 0.0) || cap <= 0.0 {
        return 0.0;
    }
    js_max(1.0, js_min(cap, (heads.sqrt() * 1.7).ceil()))
}

/// Ponto dentro de polígono (cerca desenhada à mão): ray casting puro.
/// Polígono vazio = fora. Ponto exatamente na aresta segue a regra do
/// algoritmo (assimétrica, igual ao TS): na aresta esquerda do
/// quadrado conta dentro, na direita fora.
pub fn point_in_polygon(x: f64, y: f64, points: &[(f64, f64)]) -> bool {
    let mut inside = false;
    if points.is_empty() {
        return false;
    }
    let mut j = points.len() - 1;
    for i in 0..points.len() {
        let (xi, yi) = points[i];
        let (xj, yj) = points[j];
        if (yi > y) != (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi {
            inside = !inside;
        }
        j = i;
    }
    inside
}

// ------------------------------------------------------------ chunk-world
// Arquitetura de chunks estilo Minecraft + atlas blocado: custo por
// quadro é função da TELA, não do tamanho do mundo.

/// Lado do chunk do mundo, em unidades (WORLD_CHUNK do TS).
pub const WORLD_CHUNK: f64 = 320.0;

// Política de zoom out: tetos que caem com a escala (unidades visíveis
// sobem, detalhe por entidade desce). É o que impede o zoom afastado
// de desenhar milhares de sprites de poucos pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ZoomOutPolicy {
    pub lod: LodTier,
    /// Fração determinística de árvores individuais.
    pub tree_keep: f64,
    /// Marcadores de aldeão por quadro.
    pub agent_cap: u32,
    pub animal_cap: u32,
    pub label_cap: u32,
    pub particle_cap: u32,
    pub shadows: bool,
    /// Cenas episódicas animadas.
    pub scenes: bool,
    pub water_passes: u32,
}

/// Política por scale; `detail` (0..2, TS default 2) só afeta as
/// sombras do nível médio.
pub fn zoom_out_policy(scale: f64, detail: u8) -> ZoomOutPolicy {
    if scale < 0.45 {
        ZoomOutPolicy {
            lod: LodTier::Longe,
            tree_keep: 0.34,
            agent_cap: 90,
            animal_cap: 40,
            label_cap: 8,
            particle_cap: 40,
            shadows: false,
            scenes: false,
            water_passes: 1,
        }
    } else if scale < 0.62 {
        ZoomOutPolicy {
            lod: LodTier::Longe,
            tree_keep: 0.5,
            agent_cap: 140,
            animal_cap: 64,
            label_cap: 14,
            particle_cap: 80,
            shadows: false,
            scenes: false,
            water_passes: 1,
        }
    } else if scale < 1.08 {
        ZoomOutPolicy {
            lod: LodTier::Medio,
            tree_keep: 0.82,
            agent_cap: 240,
            animal_cap: 120,
            label_cap: 28,
            particle_cap: 180,
            shadows: detail > 0,
            scenes: true,
            water_passes: 2,
        }
    } else {
        ZoomOutPolicy {
            lod: LodTier::Perto,
            tree_keep: 1.0,
            agent_cap: 9999,
            animal_cap: 9999,
            label_cap: 64,
            particle_cap: 512,
            shadows: true,
            scenes: true,
            water_passes: 3,
        }
    }
}

/// Amostragem determinística estável (não cintila ao arrastar):
/// mantém a árvore em (x, y) se o hash da posição arredondada cair
/// abaixo de `keep`; `keep >= 1` mantém tudo.
pub fn keep_by_hash(x: f64, y: f64, keep: f64) -> bool {
    keep >= 1.0 || tile_hash(to_int32(js_round(x)), to_int32(js_round(y)), 77) < keep
}

/// Entidade acordada: dentro do anel de simulação detalhada ao redor
/// da view (`ring` TS default WORLD_CHUNK). Fora dele só o macro
/// avança e o render nem coleta. Bordas EXCLUSIVAS (diferente de
/// [`point_in_view`], inclusiva) — igual ao TS.
pub fn entity_awake(x: f64, y: f64, view: ViewRect, ring: f64) -> bool {
    x > view.x0 - ring && x < view.x1 + ring && y > view.y0 - ring && y < view.y1 + ring
}

// ---- Atlas blocado Minecraft/Terraria (desenhado em código) ----
// Tiles 32x32 de pixels com ruído determinístico por pixel: mesma
// textura em qualquer chunk, sem emenda, assada 1x no atlas. Tiles
// aprovados pelo Richard (modelos-textura.png): 4 tons + estrutura,
// cores exatas do modelo. Trocar textura = trocar esta tabela.

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[repr(usize)]
pub enum TileKind {
    Grama = 0,
    Terra,
    Pedra,
    Areia,
    Neve,
    Agua,
    Tabuas,
    Tijolo,
    Telhado,
    Folhas,
    Tronco,
    Pedregulho,
    Ouro,
    Esmeralda,
    Pantano,
    Deserto,
}

/// Ordem do atlas (TILE_KINDS do TS) — o índice define o UV.
pub const TILE_KINDS: [TileKind; 16] = [
    TileKind::Grama,
    TileKind::Terra,
    TileKind::Pedra,
    TileKind::Areia,
    TileKind::Neve,
    TileKind::Agua,
    TileKind::Tabuas,
    TileKind::Tijolo,
    TileKind::Telhado,
    TileKind::Folhas,
    TileKind::Tronco,
    TileKind::Pedregulho,
    TileKind::Ouro,
    TileKind::Esmeralda,
    TileKind::Pantano,
    TileKind::Deserto,
];

impl TileKind {
    /// Nome no TS (`"grama"`, `"tabuas"`, ...). O comprimento entra
    /// na semente do ruído (`seed + kind.length * 31`), como no TS.
    pub fn name(self) -> &'static str {
        match self {
            TileKind::Grama => "grama",
            TileKind::Terra => "terra",
            TileKind::Pedra => "pedra",
            TileKind::Areia => "areia",
            TileKind::Neve => "neve",
            TileKind::Agua => "agua",
            TileKind::Tabuas => "tabuas",
            TileKind::Tijolo => "tijolo",
            TileKind::Telhado => "telhado",
            TileKind::Folhas => "folhas",
            TileKind::Tronco => "tronco",
            TileKind::Pedregulho => "pedregulho",
            TileKind::Ouro => "ouro",
            TileKind::Esmeralda => "esmeralda",
            TileKind::Pantano => "pantano",
            TileKind::Deserto => "deserto",
        }
    }
    pub fn from_name(name: &str) -> Option<TileKind> {
        TILE_KINDS.iter().copied().find(|k| k.name() == name)
    }
    pub fn index(self) -> usize {
        self as usize
    }
    pub fn from_index(i: usize) -> Option<TileKind> {
        TILE_KINDS.get(i).copied()
    }
}

/// Os 4 tons RGB de cada tile, na ordem de TILE_KINDS (TILE_TONES do
/// TS, hex convertido). O tom [3] é o escuro da estrutura.
pub const TILE_TONES: [[[u8; 3]; 4]; 16] = [
    // grama
    [[124, 188, 88], [95, 156, 66], [140, 200, 104], [78, 138, 56]],
    // terra
    [[154, 112, 68], [122, 84, 48], [168, 126, 82], [93, 64, 40]],
    // pedra
    [[157, 162, 168], [125, 130, 136], [173, 178, 184], [106, 111, 118]],
    // areia
    [[238, 220, 174], [213, 190, 134], [246, 232, 188], [201, 174, 116]],
    // neve
    [[255, 255, 255], [226, 232, 238], [246, 249, 251], [210, 218, 226]],
    // agua
    [[79, 176, 224], [47, 140, 188], [106, 194, 236], [189, 234, 247]],
    // tabuas
    [[185, 140, 94], [151, 112, 70], [201, 154, 106], [110, 82, 51]],
    // tijolo
    [[184, 104, 80], [152, 80, 60], [196, 118, 92], [122, 64, 48]],
    // telhado
    [[192, 90, 52], [168, 74, 42], [208, 104, 64], [138, 58, 32]],
    // folhas
    [[93, 156, 68], [63, 120, 48], [111, 174, 78], [47, 100, 40]],
    // tronco
    [[125, 95, 60], [93, 70, 48], [138, 106, 69], [74, 56, 38]],
    // pedregulho
    [[141, 146, 153], [106, 111, 118], [157, 162, 168], [86, 91, 98]],
    // ouro (base pedra, tom escuro = veio dourado)
    [[157, 162, 168], [125, 130, 136], [173, 178, 184], [242, 193, 78]],
    // esmeralda (base pedra, tom escuro = veio verde)
    [[157, 162, 168], [125, 130, 136], [173, 178, 184], [46, 204, 113]],
    // pantano
    [[106, 138, 80], [78, 106, 56], [122, 154, 92], [63, 90, 48]],
    // deserto
    [[242, 214, 156], [220, 184, 120], [248, 226, 174], [201, 168, 106]],
];

/// Os 4 tons do tile.
pub fn tile_tones(kind: TileKind) -> &'static [[u8; 3]; 4] {
    &TILE_TONES[kind.index()]
}

/// Cor base do tile (tom 0; TILE_BASE do TS).
pub fn tile_base(kind: TileKind) -> [u8; 3] {
    TILE_TONES[kind.index()][0]
}

/// Hash determinístico 0..1 por coordenada inteira + sal (TS default
/// salt 0). Bit a bit igual ao TS: a soma dos três `imul` em f64 e o
/// `^`/`>>>` equivalem à soma `wrapping` em i32.
pub fn tile_hash(x: i32, y: i32, salt: i32) -> f64 {
    let h = x
        .wrapping_add(1)
        .wrapping_mul(374_761_393)
        .wrapping_add(y.wrapping_add(1).wrapping_mul(668_265_263))
        .wrapping_add(salt.wrapping_add(1).wrapping_mul(2_246_822_519u32 as i32));
    let h = (h ^ ((h as u32 >> 13) as i32)).wrapping_mul(1_274_126_177);
    (h ^ ((h as u32 >> 16) as i32)) as u32 as f64 / 4_294_967_296.0
}

/// Cor RGB de um pixel do tile: ruído em 4 tons + estrutura (tábua/
/// tijolo/telha têm fileiras; folhas têm buracos escuros; ouro/
/// esmeralda têm veios; água/pântano têm brilho em fileiras).
/// `seed` TS default 0. px/py fora de 0..32 seguem a mesma conta
/// (módulos e shifts com sinal iguais aos do JS).
pub fn tile_pixel(kind: TileKind, px: i32, py: i32, seed: i32) -> [u8; 3] {
    let tones = tile_tones(kind);
    let n = tile_hash(px, py, seed.wrapping_add(kind.name().len() as i32 * 31));
    let mut tone: usize = if n < 0.45 {
        0
    } else {
        (tile_hash(px, py, seed.wrapping_add(7)) * 4.0).floor() as usize
    };
    let dark = 3usize;
    // fileiras horizontais escuras a cada 8px
    if matches!(kind, TileKind::Tabuas | TileKind::Tronco) && py % 8 == 0 {
        tone = dark;
    }
    // juntas verticais das tábuas, desencontradas por fileira
    if kind == TileKind::Tabuas
        && matches!(
            (px, py.div_euclid(8)),
            (8, 0) | (24, 1) | (12, 2) | (28, 3)
        )
    {
        tone = dark;
    }
    if matches!(kind, TileKind::Tijolo | TileKind::Pedregulho) {
        if py % 8 == 0 {
            tone = dark;
        }
        let row = py.div_euclid(8) as i64;
        if (px as i64 + (row % 2) * 8) % 16 == 0 {
            tone = dark;
        }
    }
    if kind == TileKind::Telhado {
        let row = py.div_euclid(6) as i64;
        if py % 6 == 0 || (px as i64 + (row % 2) * 4) % 8 == 0 {
            tone = dark;
        }
    }
    if kind == TileKind::Folhas && tile_hash(px >> 2, py >> 2, seed.wrapping_add(3)) > 0.72 {
        tone = (n * 4.0).floor() as usize;
    }
    if matches!(kind, TileKind::Ouro | TileKind::Esmeralda)
        && tile_hash(px >> 2, py >> 2, seed.wrapping_add(5)) > 0.86
    {
        tone = dark;
    }
    if matches!(kind, TileKind::Agua | TileKind::Pantano)
        && py % 8 == 4
        && (px as i64 + (py % 16) as i64) % 12 < 7
    {
        tone = dark;
    }
    tones[tone]
}

/// Lado do tile no atlas, em px.
pub const ATLAS_TILE: i32 = 32;
/// Colunas da grade do atlas (4x4 para os 16 tiles).
pub const ATLAS_COLS: i32 = 4;

/// Retângulo do tile dentro do atlas (px).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AtlasUv {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

/// UV do kind no atlas (batching: 1 textura para tudo).
pub fn atlas_uv(kind: TileKind) -> AtlasUv {
    let i = kind.index() as i32;
    AtlasUv {
        x: (i % ATLAS_COLS) * ATLAS_TILE,
        y: (i / ATLAS_COLS) * ATLAS_TILE,
        w: ATLAS_TILE,
        h: ATLAS_TILE,
    }
}

/// Estimativa honesta de draw calls: sprites com texturas distintas
/// quebram lote; atlas/chunk = 1 por grupo. `graphics_layers` TS
/// default 14.
pub fn estimate_draw_calls(sprites: i64, distinct_textures: i64, graphics_layers: i64) -> i64 {
    sprites.min(distinct_textures.max(1)) + graphics_layers
}

/// LOD do chunk assado por scale de tela, com histerese (`prev` TS
/// default Medio). O limiar do LOD longe acompanha o LOD de entidade
/// (0,62): no zoom-out máximo do celular (scale ~0,51) o chunk assa
/// em LOD0 (~1:1 com a tela) em vez de LOD1 (3,1x os pixels).
/// Saltos de dois níveis são possíveis, como no TS.
pub fn chunk_lod_for_scale(scale: f64, prev: LodTier) -> LodTier {
    if prev == LodTier::Longe && scale < 0.67 {
        return LodTier::Longe;
    }
    if prev == LodTier::Perto && scale >= 0.8 {
        return LodTier::Perto;
    }
    if prev == LodTier::Medio && scale >= 0.57 && scale < 0.9 {
        return LodTier::Medio;
    }
    if scale < 0.62 {
        LodTier::Longe
    } else if scale < 0.85 {
        LodTier::Medio
    } else {
        LodTier::Perto
    }
}

// Orçamento GLOBAL de bake/upload por quadro (scheduler único): todos
// os sistemas debitam do mesmo orçamento — quem chega depois espera o
// próximo quadro sobre o stale/backdrop, e o total de bake do quadro
// tem teto conhecido. Progresso garantido: o primeiro job do quadro
// sempre pode assar (senão área nova nunca carregaria).
#[derive(Debug, Clone)]
pub struct FrameBakeBudget {
    budget_ms: f64,
    upload_cap: f64,
    pub spent_ms: f64,
    pub uploads: i64,
    pub jobs: i64,
}

impl FrameBakeBudget {
    /// Nasce zerado (orçamento 0): `can_bake` true pelo progresso
    /// garantido, `claim_upload(false)` false até o primeiro `begin`.
    pub fn new() -> Self {
        FrameBakeBudget {
            budget_ms: 0.0,
            upload_cap: 0.0,
            spent_ms: 0.0,
            uploads: 0,
            jobs: 0,
        }
    }

    /// Abre o quadro: fixa orçamento/teto e zera os contadores.
    /// Negativos viram 0; `upload_cap` é truncado (floor) como no TS.
    pub fn begin(&mut self, budget_ms: f64, upload_cap: f64) {
        self.budget_ms = js_max(0.0, budget_ms);
        self.upload_cap = js_max(0.0, upload_cap.floor());
        self.spent_ms = 0.0;
        self.uploads = 0;
        self.jobs = 0;
    }

    pub fn budget_ms(&self) -> f64 {
        self.budget_ms
    }

    pub fn upload_cap(&self) -> f64 {
        self.upload_cap
    }

    pub fn remaining_ms(&self) -> f64 {
        js_max(0.0, self.budget_ms - self.spent_ms)
    }

    /// Pode assar mais um job? Primeiro job sempre pode (progresso).
    pub fn can_bake(&self) -> bool {
        self.jobs == 0 || self.spent_ms < self.budget_ms
    }

    /// Debita um job: soma `ms` se positivo e conta o job sempre
    /// (mesmo ms <= 0 — igual ao TS).
    pub fn charge(&mut self, ms: f64) {
        if ms > 0.0 {
            self.spent_ms += ms;
        }
        self.jobs += 1;
    }

    /// Upload de textura (GPU + mipmap): teto por quadro entre chunk,
    /// entidade e cena. Prioridade (ghost/seleção) fura o teto — e
    /// também conta no total, como no TS.
    pub fn claim_upload(&mut self, priority: bool) -> bool {
        if !priority && self.uploads as f64 >= self.upload_cap {
            return false;
        }
        self.uploads += 1;
        true
    }

    /// Orçamento estourado depois de pelo menos um job.
    pub fn exhausted(&self) -> bool {
        self.jobs > 0 && self.spent_ms >= self.budget_ms
    }
}

impl Default for FrameBakeBudget {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn approx(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }
    const VIEW: ViewRect = ViewRect {
        x0: 0.0,
        y0: 0.0,
        x1: 800.0,
        y1: 600.0,
    };

    #[test]
    fn js_round_empate_para_cima() {
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(js_round(-2.5), -2.0); // f64::round daria -3
        assert_eq!(js_round(-0.5), 0.0);
        assert_eq!(js_round(0.49999999999999994), 0.0);
        assert_eq!(js_round(-0.4), 0.0);
        assert!(js_round(f64::NAN).is_nan());
        assert_eq!(js_round(f64::INFINITY), f64::INFINITY);
        // ToInt32: wrap módulo 2^32, NaN/infinito = 0
        assert_eq!(to_int32(4_294_967_301.0), 5);
        assert_eq!(to_int32(-1.5), -1);
        assert_eq!(to_int32(f64::NAN), 0);
        assert_eq!(to_int32(f64::INFINITY), 0);
    }

    #[test]
    fn tile_level_por_scale() {
        // level = round(log2(base * scale)) para scale >= 0.0001
        assert_eq!(tile_level_for_scale(1.0, 1.0), 0);
        assert_eq!(tile_level_for_scale(2.0, 1.0), 1);
        assert_eq!(tile_level_for_scale(4.0, 1.0), 2);
        assert_eq!(tile_level_for_scale(8.0, 2.0), 4);
        assert_eq!(tile_level_for_scale(64.0, 1.0), 4); // teto
        assert_eq!(tile_level_for_scale(0.5, 1.0), 0); // piso
        assert_eq!(tile_level_for_scale(0.0, 1.0), 0); // scale clampado em 0.0001
        assert_eq!(tile_level_for_scale(-3.0, 1.0), 0);
        assert_eq!(tile_level_for_scale(1.3, 1.0), 0); // log2(1.3)=0.38
        assert_eq!(tile_level_for_scale(1.5, 1.0), 1); // log2(1.5)=0.58
        assert_eq!(tile_level_for_scale(f64::NAN, 1.0), 0); // TS: NaN
        assert_eq!(TILE_PX, 256);
    }

    #[test]
    fn visible_tiles_recorta_e_ordena() {
        let world = ViewRect { x0: 0.0, y0: 0.0, x1: 1000.0, y1: 1000.0 };
        let all = visible_tiles(2, 256.0, world, world);
        assert_eq!(all.len(), 16); // 4x4 (ceil(1000/256)-1 = 3)
        assert_eq!(all[0], VisibleTile { level: 2, tx: 0, ty: 0 });
        assert_eq!(all[1].tx, 1);
        assert_eq!(all[4].ty, 1); // ty externo, tx interno
        assert_eq!(all[15].id(), "2/3/3");
        // view parcial fora do mundo: recorta em 0
        let view = ViewRect { x0: -500.0, y0: -10.0, x1: 300.0, y1: 300.0 };
        let part = visible_tiles(0, 256.0, view, world);
        assert_eq!(part.len(), 4); // tx 0..1, ty 0..1
        assert_eq!(part[0].id(), "0/0/0");
        // encostar na borda inclui o tile vizinho (floor inclusivo)
        let edge = ViewRect { x0: 0.0, y0: 0.0, x1: 256.0, y1: 256.0 };
        assert_eq!(visible_tiles(1, 256.0, edge, world).len(), 4);
        // view totalmente fora / mundo deslocado
        let far = ViewRect { x0: 5000.0, y0: 0.0, x1: 6000.0, y1: 100.0 };
        assert!(visible_tiles(0, 256.0, far, world).is_empty());
        let shifted = ViewRect { x0: -1000.0, y0: -1000.0, x1: 0.0, y1: 0.0 };
        let v = visible_tiles(3, 500.0, shifted, shifted);
        assert_eq!(v.len(), 4);
        assert_eq!(v[3].id(), "3/1/1");
        // NaN não gera tile
        let nan = ViewRect { x0: f64::NAN, ..world };
        assert!(visible_tiles(0, 256.0, nan, world).is_empty());
    }

    #[test]
    fn sim_tier_aneis() {
        let view = ViewRect { x0: 0.0, y0: 0.0, x1: 100.0, y1: 100.0 };
        assert_eq!(sim_tier_for(50.0, 50.0, view, 10.0), SimTier::Perto);
        assert_eq!(sim_tier_for(-10.0, 110.0, view, 10.0), SimTier::Perto); // borda inclusa
        assert_eq!(sim_tier_for(-11.0, 50.0, view, 10.0), SimTier::Medio);
        assert_eq!(sim_tier_for(-26.0, 50.0, view, 10.0), SimTier::Medio); // ring*2.6
        assert_eq!(sim_tier_for(-27.0, 50.0, view, 10.0), SimTier::Longe);
        assert_eq!(sim_tier_for(50.0, 500.0, view, 10.0), SimTier::Longe);
        assert_eq!(SimTier::Perto.step(), 0.0);
        assert_eq!(SimTier::Medio.step(), 0.09);
        assert_eq!(SimTier::Longe.step(), 0.35);
        assert_eq!(SimTier::Medio.name(), "medio");
    }

    #[test]
    fn zoom_por_breakpoint() {
        // espelho de tests/zoom-limits.test.ts
        assert_eq!(viewport_class_for_width(360.0), ViewportClass::Celular);
        assert_eq!(viewport_class_for_width(679.0), ViewportClass::Celular);
        assert_eq!(viewport_class_for_width(680.0), ViewportClass::Tablet);
        assert_eq!(viewport_class_for_width(1024.0), ViewportClass::Tablet);
        assert_eq!(viewport_class_for_width(1279.0), ViewportClass::Tablet);
        assert_eq!(viewport_class_for_width(1280.0), ViewportClass::Pc);
        assert_eq!(viewport_class_for_width(1920.0), ViewportClass::Pc);
        assert_eq!(closest_view_width_for_viewport(390.0), 300.0);
        assert_eq!(closest_view_width_for_viewport(834.0), 240.0);
        assert_eq!(closest_view_width_for_viewport(1600.0), 200.0);
        assert!(approx(300.0 / closest_view_width_for_viewport(834.0), 1.25));
        assert!(approx(300.0 / closest_view_width_for_viewport(1600.0), 1.5));

        let phone = camera_zoom_limits(390.0, 844.0, 2700.0, 1890.0, true);
        let tablet = camera_zoom_limits(1024.0, 768.0, 2700.0, 1890.0, true);
        let pc = camera_zoom_limits(1600.0, 900.0, 2700.0, 1890.0, false);
        assert_eq!(phone.min_view_width, 300.0);
        assert_eq!(phone.max_view_width, 760.0);
        assert_eq!(tablet.min_view_width, 240.0); // toque não rebaixa tablet
        assert_eq!(tablet.max_view_width, 980.0);
        assert_eq!(pc.min_view_width, 200.0);
        assert_eq!(pc.max_view_width, 980.0);
        for limits in [phone, tablet, pc] {
            assert!(limits.max_zoom > limits.min_zoom);
            assert_eq!(clamp_zoom(9999.0, &limits), limits.max_zoom);
            assert_eq!(clamp_zoom(0.0, &limits), limits.min_zoom);
            let mid = (limits.min_zoom + limits.max_zoom) / 2.0;
            assert_eq!(clamp_zoom(mid, &limits), mid);
        }
        // valores fechados: base = min(390/2700, 844/1890) = 390/2700
        assert!(approx(phone.max_zoom, 9.0)); // (390/300) / (390/2700)
        assert!(approx(phone.min_zoom, 2700.0 / 760.0));
        assert!(clamp_zoom(f64::NAN, &phone).is_nan());
        // coarse_pointer não muda nada
        assert_eq!(
            camera_zoom_limits(1024.0, 768.0, 2700.0, 1890.0, true),
            camera_zoom_limits(1024.0, 768.0, 2700.0, 1890.0, false)
        );
    }

    #[test]
    fn governador_presets_e_manual() {
        let mut g = FrameGovernor::new(false);
        let s = g.state();
        assert_eq!(g.mode(), QualityMode::Auto);
        assert_eq!(g.frame_ema(), 16.0);
        assert_eq!(s.scale, 1.0);
        assert_eq!(s.detail, 2);
        assert_eq!(s.dpr_cap, 1.75);
        assert_eq!(s.chunk_budget_ms, 8.0);
        assert_eq!(s.ring_pad, 320.0);
        assert_eq!(s.particle_mul, 1.0);
        assert_eq!(s.cache_cap, 80);
        // toque: dpr auto 1.5
        assert_eq!(FrameGovernor::new(true).state().dpr_cap, 1.5);

        g.set_mode(QualityMode::Baixa);
        assert_eq!(g.state(), QUALITY_BAIXA);
        g.set_mode(QualityMode::Media);
        assert_eq!(g.state(), QUALITY_MEDIA);
        g.set_mode(QualityMode::Alta);
        assert_eq!(g.state(), QUALITY_ALTA);
        // manual com toque: só o preset acima de 1.5 é limitado
        let mut touch = FrameGovernor::new(true);
        touch.set_mode(QualityMode::Alta);
        assert_eq!(touch.state().dpr_cap, 1.5);
        assert_eq!(touch.state().scale, 1.0);
        touch.set_mode(QualityMode::Media);
        assert_eq!(touch.state().dpr_cap, 1.25);
        // manual não adapta, mas a EMA anda
        let mut manual = FrameGovernor::new(false);
        manual.set_mode(QualityMode::Baixa);
        for _ in 0..100 {
            assert!(!manual.update(40.0, 1.0));
        }
        assert!(manual.frame_ema() > 39.0);
        assert_eq!(manual.state(), QUALITY_BAIXA);
    }

    #[test]
    fn governador_desce_e_sobe_com_cooldown() {
        let mut g = FrameGovernor::new(false);
        // amostra gigante tem teto de 80ms na EMA
        assert!(!g.update(1000.0, 0.0));
        assert!(approx(g.frame_ema(), 16.0 * 0.92 + 80.0 * 0.08)); // 21.12
        assert_eq!(g.state().chunk_budget_ms, 6.0); // EMA > 18
        // próximo quadro estoura: desce scale primeiro
        assert!(g.update(80.0, 0.0));
        assert!(approx(g.state().scale, 0.87));
        assert_eq!(g.state().detail, 2);
        assert_eq!(g.state().chunk_budget_ms, 4.0); // EMA > 22
        // cooldown segura mesmo com EMA alta
        assert!(!g.update(80.0, 0.5));
        assert!(approx(g.state().scale, 0.87));
        // dt grande vence o cooldown: desce até o piso de scale, depois detalhe
        let mut changes = 0;
        for _ in 0..20 {
            if g.update(40.0, 10.0) {
                changes += 1;
            }
        }
        assert_eq!(g.state().scale, 0.62);
        assert_eq!(g.state().detail, 0);
        assert_eq!(g.state().ring_pad, 0.0);
        assert_eq!(g.state().particle_mul, 0.35);
        assert_eq!(g.state().cache_cap, 36);
        assert!(changes >= 4); // 0.74, 0.62, detalhe 1, detalhe 0
        assert!(!g.update(40.0, 10.0)); // no fundo, nada muda

        // folga sustentada: sobe detalhe primeiro, depois scale
        let mut seen = Vec::new();
        for _ in 0..30 {
            if g.update(5.0, 10.0) {
                seen.push((g.state().detail, g.state().scale));
            }
        }
        assert_eq!(seen[0].0, 1);
        assert_eq!(seen[1].0, 2);
        assert!(approx(seen[2].1, 0.75));
        assert_eq!(g.state().detail, 2);
        assert_eq!(g.state().scale, 1.0);
        assert!(!g.update(5.0, 10.0)); // no topo, nada muda
        // set_mode zera cooldown: degradar, trocar p/ auto, degrada já
        let mut g2 = FrameGovernor::new(false);
        for _ in 0..50 {
            g2.update(40.0, 0.016);
        }
        assert!(g2.state().scale < 1.0);
        g2.set_mode(QualityMode::Auto);
        assert!(g2.update(40.0, 0.0));
    }

    #[test]
    fn utility_score_contas() {
        let base = UtilityInput {
            urgency: 0.0,
            distance: 0.0,
            crew: 0.0,
            capacity: 1.0,
            skill: 1.0,
            same_as_before: false,
            jitter: 0.0,
        };
        assert_eq!(utility_score(&base), 0.0);
        assert_eq!(utility_score(&UtilityInput { urgency: 3.0, ..base }), 1260.0);
        assert_eq!(utility_score(&UtilityInput { distance: 250.0, ..base }), -250.0);
        // crew 5, capacidade 2: excesso 4 -> -5*95 - 4*520
        assert_eq!(
            utility_score(&UtilityInput { crew: 5.0, capacity: 2.0, ..base }),
            -475.0 - 2080.0
        );
        // capacidade 0 vale 1: crew 1 já é excesso de 1
        assert_eq!(
            utility_score(&UtilityInput { crew: 1.0, capacity: 0.0, ..base }),
            -95.0 - 520.0
        );
        // habilidade rende mais com urgência: 0.25*160*(1+2) = 120
        assert_eq!(
            utility_score(&UtilityInput { urgency: 2.0, skill: 1.25, ..base }),
            840.0 + 120.0
        );
        assert_eq!(
            utility_score(&UtilityInput { same_as_before: true, jitter: 1.0, ..base }),
            185.0
        );
        // urgência vence distância: alvo urgente longe > alvo calmo perto
        let urgent_far = UtilityInput { urgency: 2.0, distance: 600.0, ..base };
        let calm_near = UtilityInput { urgency: 0.0, distance: 50.0, ..base };
        assert!(utility_score(&urgent_far) > utility_score(&calm_near));
    }

    #[test]
    fn snap_grade_de_obra() {
        // espelho de tests/herd-field-grid.test.ts
        assert_eq!(BUILD_GRID_STEP, 40.0);
        let (ox, oy) = (1000.0, 500.0);
        assert_eq!(snap_to_build_grid(ox, oy, ox, oy), (ox, oy));
        assert_eq!(snap_to_build_grid(ox + 39.0, oy + 41.0, ox, oy), (ox + 40.0, oy + 40.0));
        assert_eq!(snap_to_build_grid(ox + 19.0, oy - 19.0, ox, oy), (ox, oy));
        assert_eq!(snap_to_build_grid(ox - 39.0, oy - 41.0, ox, oy), (ox - 40.0, oy - 40.0));
        // meio-passo determinístico: +20 sobe, -20 fica na origem
        assert_eq!(snap_to_build_grid(1020.0, 480.0, 1000.0, 500.0), (1040.0, 500.0));
        assert_eq!(snap_to_build_grid(-20.0, -21.0, 0.0, 0.0), (0.0, -40.0));
        assert_eq!(snap_to_build_grid(-59.0, -61.0, 0.0, 0.0), (-40.0, -80.0));
        assert_eq!(snap_to_build_grid(-1000.0, -500.0, -1000.0, -500.0), (-1000.0, -500.0));
        assert_eq!(snap_to_build_grid(13.0, 27.0, 13.0, 27.0), (13.0, 27.0));
        assert_eq!(snap_to_build_grid(33.0, 47.0, 13.0, 27.0), (53.0, 67.0));
        // sem -0
        let (x, _) = snap_to_build_grid(-20.0, 0.0, 0.0, 0.0);
        assert_eq!(x, 0.0);
        assert!(x.is_sign_positive());
    }

    #[test]
    fn lod_limiares_e_histerese() {
        // espelho de tests/culling-lod.test.ts
        assert_eq!(lod_for_scale(0.5, None), LodTier::Longe);
        assert_eq!(lod_for_scale(0.61, None), LodTier::Longe);
        assert_eq!(lod_for_scale(0.62, None), LodTier::Medio);
        assert_eq!(lod_for_scale(0.9, None), LodTier::Medio);
        assert_eq!(lod_for_scale(1.07, None), LodTier::Medio);
        assert_eq!(lod_for_scale(1.08, None), LodTier::Perto);
        assert_eq!(lod_for_scale(2.4, None), LodTier::Perto);
        assert_eq!(lod_for_scale(0.65, Some(LodTier::Longe)), LodTier::Longe);
        assert_eq!(lod_for_scale(0.68, Some(LodTier::Longe)), LodTier::Medio);
        assert_eq!(lod_for_scale(1.05, Some(LodTier::Perto)), LodTier::Perto);
        assert_eq!(lod_for_scale(1.02, Some(LodTier::Perto)), LodTier::Medio);
        assert_eq!(lod_for_scale(0.6, Some(LodTier::Medio)), LodTier::Medio);
        assert_eq!(lod_for_scale(0.56, Some(LodTier::Medio)), LodTier::Longe);
        assert_eq!(lod_for_scale(1.1, Some(LodTier::Medio)), LodTier::Medio);
        assert_eq!(lod_for_scale(1.14, Some(LodTier::Medio)), LodTier::Perto);
        // celular afastado é longe; desktop afastado é perto
        assert_eq!(lod_for_scale(390.0 / 760.0, None), LodTier::Longe);
        assert_eq!(lod_for_scale(1280.0 / 980.0, None), LodTier::Perto);
        // salto de dois níveis e NaN (comparações falsas, como no TS)
        assert_eq!(lod_for_scale(2.0, Some(LodTier::Longe)), LodTier::Perto);
        assert_eq!(lod_for_scale(0.1, Some(LodTier::Perto)), LodTier::Longe);
        assert_eq!(lod_for_scale(f64::NAN, None), LodTier::Perto);
        assert_eq!(lod_for_scale(f64::NAN, Some(LodTier::Medio)), LodTier::Medio);
        assert_eq!(LodTier::from_u8(1), Some(LodTier::Medio));
        assert_eq!(LodTier::from_u8(3), None);
        assert_eq!(LodTier::Longe.name(), "longe");
    }

    #[test]
    fn culling_viewport_anel() {
        assert!(point_in_view(400.0, 300.0, VIEW, 0.0));
        assert!(!point_in_view(-1.0, 300.0, VIEW, 0.0));
        assert!(point_in_view(-50.0, 300.0, VIEW, 60.0));
        assert!(!point_in_view(-61.0, 300.0, VIEW, 60.0));
        assert!(!point_in_view(400.0, 900.0, VIEW, 60.0));
        assert!(point_in_view(0.0, 0.0, VIEW, 0.0)); // borda inclusa
        assert!(rect_in_view(-100.0, 100.0, 120.0, 80.0, VIEW, 0.0));
        assert!(!rect_in_view(-200.0, 100.0, 120.0, 80.0, VIEW, 0.0));
        assert!(rect_in_view(900.0, 100.0, 120.0, 80.0, VIEW, 150.0));
        assert!(rect_in_view(-120.0, 100.0, 120.0, 80.0, VIEW, 0.0)); // só encosta
        let agents = [
            (100.0, 100.0),
            (700.0, 500.0),
            (-40.0, 300.0),
            (2000.0, 2000.0),
            (-900.0, 300.0),
            (400.0, -800.0),
        ];
        assert_eq!(count_in_view(&agents, VIEW, 60.0), 3);
        assert_eq!(count_in_view(&agents, VIEW, 0.0), 2);
        let xs: Vec<f64> = agents.iter().map(|p| p.0).collect();
        let ys: Vec<f64> = agents.iter().map(|p| p.1).collect();
        assert_eq!(count_in_view_xy(&xs, &ys, VIEW, 60.0), 3);
        assert_eq!(count_in_view(&[], VIEW, 0.0), 0);
        // mundo grande não aumenta o desenhado
        let mut ents = Vec::new();
        let mut x = -2000.0;
        while x <= 2800.0 {
            let mut y = -1500.0;
            while y <= 2100.0 {
                ents.push((x, y));
                y += 100.0;
            }
            x += 100.0;
        }
        let drawn = count_in_view(&ents, VIEW, 110.0);
        assert!(drawn < ents.len() / 8 && drawn > 0);
    }

    #[test]
    fn grid_lines_alinhadas_ao_snap() {
        let (ox, oy) = (137.0, -58.0);
        let xs = grid_lines_in_range_build(ox, ox - 500.0, ox + 500.0);
        assert!(xs.count > 20);
        for i in 0..xs.count {
            let x = xs.first + i as f64 * BUILD_GRID_STEP;
            assert!(approx((x - ox) % BUILD_GRID_STEP, 0.0));
            assert_eq!(snap_to_build_grid(x + 3.0, oy, ox, oy).0, x);
        }
        assert_eq!(grid_lines_in_range_build(0.0, 10.0, 810.0).count, 20); // 40..800
        assert_eq!(grid_lines_in_range_build(0.0, 41.0, 79.0).count, 0);
        assert_eq!(grid_lines_in_range_build(0.0, 40.0, 40.0).count, 1);
        assert_eq!(grid_lines_in_range_build(0.0, 41.0, 79.0).first, 80.0);
        // passo customizado e intervalo negativo
        let g = grid_lines_in_range(5.0, -100.0, 100.0, 25.0);
        assert_eq!(g.first, -95.0);
        assert_eq!(g.count, 8); // -95..80
    }

    #[test]
    fn hash01_exato_e_deterministico() {
        // valores conferidos contra o JS (mesma conta imul/shift)
        assert_eq!(hash01(0.0), 0.0);
        assert_eq!(hash01(1.0), 0.7681635322514921);
        assert_eq!(hash01(2.0), 0.059276707004755735);
        assert_eq!(hash01(42.0), 0.31096402695402503);
        assert_eq!(hash01(1234.5), 0.969158791936934);
        assert_eq!(hash01(98765.0), 0.8495211615227163);
        assert_eq!(hash01(-1.0), 0.3954788218252361);
        assert_eq!(hash01(-42.25), 0.3598623122088611);
        assert_eq!(hash01(0.001), 0.36358023481443524);
        for seed in [1.0, 42.0, 1234.5, 98765.0] {
            let v = hash01(seed);
            assert!((0.0..1.0).contains(&v));
            assert_eq!(hash01(seed), v);
        }
        assert_ne!(hash01(1.0), hash01(2.0));
    }

    #[test]
    fn rebanho_visual_e_poligono() {
        assert_eq!(visual_herd_count(0.0, 7.0), 0.0);
        assert_eq!(visual_herd_count(-3.0, 7.0), 0.0);
        assert_eq!(visual_herd_count(50.0, 0.0), 0.0);
        assert_eq!(visual_herd_count(1.0, 7.0), 2.0); // ceil(1*1.7)
        assert_eq!(visual_herd_count(4.0, 7.0), 4.0);
        assert_eq!(visual_herd_count(100.0, 7.0), 7.0); // teto
        assert_eq!(visual_herd_count(10000.0, 9.0), 9.0);
        assert_eq!(visual_herd_count(f64::NAN, 7.0), 0.0);
        assert!(visual_herd_count(10.0, f64::NAN).is_nan());

        let fence = [
            (0.0, 0.0),
            (200.0, 0.0),
            (200.0, 120.0),
            (60.0, 120.0),
            (60.0, 60.0),
            (0.0, 60.0),
        ];
        assert!(point_in_polygon(100.0, 30.0, &fence));
        assert!(point_in_polygon(30.0, 30.0, &fence));
        assert!(!point_in_polygon(30.0, 90.0, &fence)); // recorte do L
        assert!(!point_in_polygon(300.0, 30.0, &fence));
        assert!(!point_in_polygon(0.0, 0.0, &[]));
        let square = [(0.0, 0.0), (10.0, 0.0), (10.0, 10.0), (0.0, 10.0)];
        assert!(point_in_polygon(5.0, 5.0, &square));
        // aresta: esquerda dentro, direita fora (ray casting do TS)
        assert!(point_in_polygon(0.0, 5.0, &square));
        assert!(!point_in_polygon(10.0, 5.0, &square));
    }

    #[test]
    fn zoom_out_policy_tiers() {
        // espelho de tests/chunk-world.test.ts + perf-zoomout.test.ts
        let far = zoom_out_policy(0.4, 2);
        let near = zoom_out_policy(1.5, 2);
        assert_eq!(far.lod, LodTier::Longe);
        assert!(far.tree_keep < 0.5);
        assert!(far.agent_cap < near.agent_cap / 10);
        assert!(far.label_cap <= 8);
        assert!(far.particle_cap <= 40);
        assert!(!far.shadows && !far.scenes);
        assert_eq!(near.tree_keep, 1.0);
        // celular afastado (390/760 = 0.513): segundo tier
        let phone = zoom_out_policy(390.0 / 760.0, 2);
        assert_eq!(phone.water_passes, 1);
        assert_eq!(phone.animal_cap, 64);
        assert_eq!(phone.particle_cap, 80);
        assert_eq!(phone.agent_cap, 140);
        // fronteiras exatas caem no tier de cima
        assert_eq!(zoom_out_policy(0.45, 2).tree_keep, 0.5);
        assert_eq!(zoom_out_policy(0.62, 2).lod, LodTier::Medio);
        assert_eq!(zoom_out_policy(1.08, 2).lod, LodTier::Perto);
        // detail só mexe nas sombras do médio
        assert!(!zoom_out_policy(0.9, 0).shadows);
        assert!(zoom_out_policy(0.9, 1).shadows);
        assert!(zoom_out_policy(0.9, 0).scenes);
        assert_eq!(zoom_out_policy(0.9, 2).water_passes, 2);
        assert_eq!(zoom_out_policy(2.0, 0).water_passes, 3);
        assert!(zoom_out_policy(2.0, 0).shadows); // perto ignora detail
    }

    #[test]
    fn keep_by_hash_estavel_e_proporcional() {
        let mut kept = 0;
        for i in 0..1000 {
            if keep_by_hash(i as f64 * 37.0, i as f64 * 91.0, 0.34) {
                kept += 1;
            }
        }
        assert_eq!(kept, 337); // mesmo número do JS; TS exige 260..430
        assert_eq!(keep_by_hash(10.0, 20.0, 0.5), keep_by_hash(10.0, 20.0, 0.5));
        assert!(keep_by_hash(10.0, 20.0, 1.0));
        assert!(keep_by_hash(10.0, 20.0, 2.0));
        assert!(!keep_by_hash(10.0, 20.0, 0.0));
        assert!(!keep_by_hash(10.0, 20.0, -0.5));
        assert!(!keep_by_hash(10.0, 20.0, f64::NAN));
        // posição arredonda antes do hash (Math.round, empate p/ cima)
        assert_eq!(
            keep_by_hash(10.4, 20.4, 0.5),
            keep_by_hash(10.0, 20.0, 0.5)
        );
        assert_eq!(
            keep_by_hash(-0.5, -0.5, 0.5),
            keep_by_hash(0.0, 0.0, 0.5)
        );
    }

    #[test]
    fn entity_awake_anel_exclusivo() {
        let view = ViewRect { x0: 0.0, y0: 0.0, x1: 760.0, y1: 1600.0 };
        assert!(entity_awake(100.0, 100.0, view, WORLD_CHUNK));
        assert!(!entity_awake(5000.0, 5000.0, view, WORLD_CHUNK));
        // borda do anel é exclusiva (diferente de point_in_view)
        assert!(!entity_awake(-320.0, 100.0, view, WORLD_CHUNK));
        assert!(entity_awake(-319.0, 100.0, view, WORLD_CHUNK));
        assert!(!entity_awake(760.0 + 320.0, 100.0, view, WORLD_CHUNK));
        assert_eq!(WORLD_CHUNK, 320.0);
    }

    #[test]
    fn tile_hash_exato() {
        // valores conferidos contra o JS
        assert_eq!(tile_hash(0, 0, 0), 0.32419934519566596);
        assert_eq!(tile_hash(3, 5, 0), 0.09541210113093257);
        assert_eq!(tile_hash(10, 20, 77), 0.11288925004191697);
        assert_eq!(tile_hash(-5, -7, 3), 0.32795176142826676);
        assert_eq!(tile_hash(1000, -1000, 31), 0.6637854748405516);
        assert_eq!(tile_hash(31, 31, 155), 0.4875618501100689);
        for x in -50..50 {
            let v = tile_hash(x, x * 3, 7);
            assert!((0.0..1.0).contains(&v));
            assert_eq!(tile_hash(x, x * 3, 7), v);
        }
        assert_ne!(tile_hash(3, 5, 0), tile_hash(3, 5, 1));
    }

    #[test]
    fn atlas_tiles_tons_e_uv() {
        assert_eq!(TILE_KINDS.len(), 16);
        assert_eq!(TileKind::Grama.name(), "grama");
        assert_eq!(TileKind::from_name("pedregulho"), Some(TileKind::Pedregulho));
        assert_eq!(TileKind::from_name("lava"), None);
        assert_eq!(TileKind::from_index(15), Some(TileKind::Deserto));
        assert_eq!(TileKind::from_index(16), None);
        // UV único, grade 4x4 de 32px
        let mut seen = Vec::new();
        for kind in TILE_KINDS {
            let uv = atlas_uv(kind);
            assert_eq!((uv.w, uv.h), (32, 32));
            assert!(!seen.contains(&(uv.x, uv.y)));
            seen.push((uv.x, uv.y));
        }
        assert_eq!(atlas_uv(TileKind::Grama), AtlasUv { x: 0, y: 0, w: 32, h: 32 });
        assert_eq!(atlas_uv(TileKind::Agua), AtlasUv { x: 32, y: 32, w: 32, h: 32 });
        assert_eq!(atlas_uv(TileKind::Deserto), AtlasUv { x: 96, y: 96, w: 32, h: 32 });
        // base = tom 0, cores exatas do modelo aprovado
        assert_eq!(tile_base(TileKind::Grama), [124, 188, 88]);
        assert_eq!(tile_base(TileKind::Neve), [255, 255, 255]);
        assert_eq!(tile_tones(TileKind::Ouro)[3], [242, 193, 78]);
        assert_eq!(tile_tones(TileKind::Esmeralda)[3], [46, 204, 113]);
    }

    #[test]
    fn tile_pixel_deterministico_e_estrutura() {
        // amostras conferidas contra o JS
        assert_eq!(tile_pixel(TileKind::Grama, 3, 5, 0), [124, 188, 88]);
        assert_eq!(tile_pixel(TileKind::Agua, 7, 4, 0), [79, 176, 224]);
        assert_eq!(tile_pixel(TileKind::Folhas, 13, 21, 0), [47, 100, 40]);
        assert_eq!(tile_pixel(TileKind::Ouro, 9, 9, 2), [157, 162, 168]);
        assert_eq!(tile_pixel(TileKind::Telhado, 5, 7, 0), [192, 90, 52]);
        assert_eq!(tile_pixel(TileKind::Esmeralda, 31, 0, 0), [157, 162, 168]);
        assert_eq!(tile_pixel(TileKind::Pantano, 2, 12, 0), [63, 90, 48]);
        assert_eq!(tile_pixel(TileKind::Deserto, 17, 3, 5), [242, 214, 156]);

        for kind in TILE_KINDS {
            assert_eq!(tile_pixel(kind, 3, 5, 0), tile_pixel(kind, 3, 5, 0));
            // todo pixel é um dos 4 tons; textura, não cor chapada
            let mut tones = Vec::new();
            for y in 0..32 {
                for x in 0..32 {
                    let p = tile_pixel(kind, x, y, 0);
                    assert!(tile_tones(kind).contains(&p));
                    if !tones.contains(&p) {
                        tones.push(p);
                    }
                }
            }
            assert!(tones.len() > 2, "{} chapado", kind.name());
        }
        // fileiras escuras da estrutura
        let dark_tabuas = tile_tones(TileKind::Tabuas)[3];
        for x in 0..32 {
            assert_eq!(tile_pixel(TileKind::Tabuas, x, 0, 0), dark_tabuas);
            assert_eq!(tile_pixel(TileKind::Tabuas, x, 8, 0), dark_tabuas);
            assert_eq!(tile_pixel(TileKind::Tijolo, x, 16, 0), tile_tones(TileKind::Tijolo)[3]);
            assert_eq!(tile_pixel(TileKind::Telhado, x, 6, 0), tile_tones(TileKind::Telhado)[3]);
        }
        // junta vertical da tábua: px=8 na fileira 0, px=24 na fileira 1
        assert_eq!(tile_pixel(TileKind::Tabuas, 8, 3, 0), dark_tabuas);
        assert_eq!(tile_pixel(TileKind::Tabuas, 24, 11, 0), dark_tabuas);
        assert_eq!(tile_pixel(TileKind::Tabuas, 12, 19, 0), dark_tabuas);
        assert_eq!(tile_pixel(TileKind::Tabuas, 28, 27, 0), dark_tabuas);
        // semente muda o ruído
        let a: Vec<_> = (0..32).map(|x| tile_pixel(TileKind::Grama, x, 3, 0)).collect();
        let b: Vec<_> = (0..32).map(|x| tile_pixel(TileKind::Grama, x, 3, 9)).collect();
        assert_ne!(a, b);
    }

    #[test]
    fn draw_calls_com_atlas() {
        assert!(estimate_draw_calls(800, 300, 14) > estimate_draw_calls(800, 12, 14) * 5);
        assert_eq!(estimate_draw_calls(800, 300, 14), 314);
        assert_eq!(estimate_draw_calls(800, 12, 14), 26);
        assert_eq!(estimate_draw_calls(0, 5, 14), 14);
        assert_eq!(estimate_draw_calls(10, 0, 14), 15); // mínimo 1 textura
        assert_eq!(estimate_draw_calls(10, 3, 0), 3);
    }

    #[test]
    fn chunk_lod_histerese() {
        // espelho de tests/perf-zoomout.test.ts
        assert_eq!(chunk_lod_for_scale(390.0 / 760.0, LodTier::Medio), LodTier::Longe);
        assert_eq!(chunk_lod_for_scale(0.65, LodTier::Longe), LodTier::Longe);
        assert_eq!(chunk_lod_for_scale(0.68, LodTier::Longe), LodTier::Medio);
        assert_eq!(chunk_lod_for_scale(0.6, LodTier::Medio), LodTier::Medio);
        assert_eq!(chunk_lod_for_scale(0.56, LodTier::Medio), LodTier::Longe);
        assert_eq!(chunk_lod_for_scale(0.63, LodTier::Medio), LodTier::Medio);
        assert_eq!(chunk_lod_for_scale(1.3, LodTier::Medio), LodTier::Perto);
        // fronteiras e saltos
        assert_eq!(chunk_lod_for_scale(0.8, LodTier::Perto), LodTier::Perto);
        assert_eq!(chunk_lod_for_scale(0.79, LodTier::Perto), LodTier::Medio);
        assert_eq!(chunk_lod_for_scale(0.57, LodTier::Medio), LodTier::Medio);
        assert_eq!(chunk_lod_for_scale(0.9, LodTier::Medio), LodTier::Perto);
        assert_eq!(chunk_lod_for_scale(0.67, LodTier::Longe), LodTier::Medio);
        assert_eq!(chunk_lod_for_scale(1.3, LodTier::Longe), LodTier::Perto);
        assert_eq!(chunk_lod_for_scale(0.5, LodTier::Perto), LodTier::Longe);
        assert_eq!(chunk_lod_for_scale(0.85, LodTier::Longe), LodTier::Perto);
    }

    #[test]
    fn frame_bake_budget_global() {
        // espelho de tests/perf-zoomout.test.ts
        let mut b = FrameBakeBudget::new();
        assert!(b.can_bake()); // progresso garantido mesmo sem begin
        assert!(!b.exhausted());
        assert!(!b.claim_upload(false)); // teto 0 antes do begin
        assert!(b.claim_upload(true)); // prioridade fura

        b.begin(6.5, 6.0);
        assert!(b.can_bake());
        b.charge(7.0); // um chunk caro estourou sozinho
        assert!(!b.can_bake());
        assert!(b.exhausted());
        assert_eq!(b.remaining_ms(), 0.0);
        assert_eq!(b.jobs, 1);
        assert_eq!(b.spent_ms, 7.0);
        b.begin(6.5, 6.0); // quadro novo zera
        assert!(b.can_bake());
        assert_eq!(b.uploads, 0);
        b.charge(2.0);
        assert!(b.can_bake());
        assert!(approx(b.remaining_ms(), 4.5));
        assert!(!b.exhausted());

        // upload tem teto global; prioridade fura e conta
        b.begin(6.5, 3.0);
        assert!(b.claim_upload(false));
        assert!(b.claim_upload(false));
        assert!(b.claim_upload(false));
        assert!(!b.claim_upload(false));
        assert!(b.claim_upload(true)); // ghost/seleção
        assert_eq!(b.uploads, 4);

        // begin clampa negativos e trunca o teto
        b.begin(-5.0, 3.9);
        assert_eq!(b.budget_ms(), 0.0);
        assert_eq!(b.upload_cap(), 3.0);
        assert!(b.can_bake()); // primeiro job sempre
        b.charge(0.0); // ms 0 não soma, mas conta o job
        assert_eq!(b.jobs, 1);
        assert_eq!(b.spent_ms, 0.0);
        assert!(!b.can_bake()); // orçamento 0 já estourado
        assert!(b.exhausted());
        b.charge(-2.0);
        assert_eq!(b.spent_ms, 0.0);
        assert_eq!(b.jobs, 2);
    }
}
