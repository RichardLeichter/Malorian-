// Renderer PixiJS do Maloria (Rust + PixiJS) — apresentação refeita
// do zero (2026-12-17): mundo com profundidade (hillshade por
// elevação, sombras longas que giram com o sol, volume em NPCs e
// construções sem tocar nas texturas deles), luz quente/fria por
// hora com grade de cor + vinheta cinematográfica, névoa em degradê
// orgânico, partículas ambiente (pólen/folhas/vagalumes/chuva/neve),
// água com brilho de sol e correnteza, câmera suave com inércia,
// leve inclinação e dolly cinematográfico (grade/construção
// intactas: screenToWorld inverte a inclinação), tela inicial e
// criação cinematográficas em parallax sobre a UI existente,
// transições suaves, feedback de clique/construção/contratação,
// sons sintetizados (UI + ambiente, espírito Dungeons) respeitando
// o setting, e recompensa de loot ao concluir objetivo/subir de era
// (detectado pelo state.nextStep/era e por toast).
//
// O Rust é dono da simulação e dos menus (ops 1-7 via bridge); este
// arquivo é dono da apresentação e da entrada. Mecânicas e save
// intactos. Contrato: startRewrite(root, host), host.call(op, input):
//   1 new 2 tick 3 action 4 ui 5 save 6 load 7 validate.
// Ações especiais aqui: screen:<nome>, speed:<n>, save, load,
// new_game, tool:<...>, close_menu; o resto vai para op3.

import "pixi.js/unsafe-eval";
import {
  Application, CanvasSource, Container, Graphics, Particle,
  ParticleContainer, Rectangle, Sprite, Text, Texture,
} from "pixi.js";
import {
  createTileAtlas, tileForBiome, tileHash,
  type TileAtlas, type TileKind,
} from "./textures";
import {
  RewriteUi, createNodes, dayPhaseForHour, emergencyHudNodes,
  ghostVisible, homeNodes, hourForDayPhase, isMenuScreen,
  nextStepText, placementValidity, randomKingName, randomKingdomName,
  randomSeedText, DAY_LENGTH_SECONDS,
  type CreateDraft, type UiNode, type ViewportInfo,
} from "./ui";
import {
  biomeAt as worldgenBiomeAt, biomeFromClimate as worldgenBiomeFromClimate,
  climateAt as worldgenClimateAt,
  riverAt as worldgenRiverAt, seedHash as worldgenSeedHash,
  type Biome as WorldgenBiome,
} from "./worldgen";
import { exportSaveText, importSaveText } from "./save";

export interface RewriteHost {
  call(op: number, input: unknown): Promise<any>;
  loadSave(): string | null;
  storeSave(save: string): void;
}

// ------------------------------------------------------------ utils
type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Rec : {};
const arr = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const num = (v: unknown, fb: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fb;
const str = (v: unknown, fb = ""): string =>
  typeof v === "string" ? v : fb;
const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

// ------------------------------------------------------- constantes
const CHUNK = 320; // unidades de mundo por chunk (igual ao jogo)
const TILE = 40; // bloco do mundo = grade de construção (40)
const BAKE_PX = 320; // canvas do chunk assado (1px/unidade)
const CHUNK_CACHE_CAP = 96;
const BAKE_PER_FRAME = 3;
const PIXEL_BUDGET = 3_400_000; // teto de backing p/ tela grande
const SPEEDS = [0, 1, 2, 4, 12, 30];
const DAYS_PER_SEC_AT_X1 = 1 / DAY_LENGTH_SECONDS; // 1 dia = 10 min reais no ×1
const CAM_TILT = 0.945; // inclinação leve da câmera (profundidade)
const smooth = (t: number) => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); };
const mixColor = (a: number, b: number, t: number): number => {
  const r = Math.round(lerp((a >> 16) & 255, (b >> 16) & 255, t));
  const g = Math.round(lerp((a >> 8) & 255, (b >> 8) & 255, t));
  const bl = Math.round(lerp(a & 255, b & 255, t));
  return (r << 16) | (g << 8) | bl;
};

/** Luz do reino por hora: sol, sombra longa, quente/frio, noite. */
interface LightRig {
  hour: number; bucket: number; // 0 madrugada 1 manhã 2 meio-dia 3 tarde 4 entardecer 5 noite
  sunX: number; sunY: number; // direção da sombra (unitária aprox.)
  shadowLen: number; shadowAlpha: number;
  warm: number; cool: number; night: number; dusk: number;
  wash: number; washAlpha: number; fogTint: number;
}
function lightForHour(hour: number): LightRig {
  const h = ((hour % 24) + 24) % 24;
  // arco do sol 5h30–19h30: azimute leste->oeste, altura em sino
  const dayT = clamp((h - 5.5) / 14, 0, 1);
  const elev = Math.sin(dayT * Math.PI); // 0 nascer/pôr, 1 meio-dia
  const night = h >= 19.5 || h < 5 ? 1
    : h > 17 ? smooth((h - 17) / 2.5)
    : h < 7.5 ? 1 - smooth((h - 5) / 2.5) : 0;
  const dusk = Math.max(
    h > 16 && h < 20 ? Math.sin(((h - 16) / 4) * Math.PI) : 0,
    h > 4.5 && h < 8.5 ? Math.sin(((h - 4.5) / 4) * Math.PI) : 0,
  );
  const warm = clamp(dusk * 0.9 + (h > 8 && h < 17 ? 0.18 : 0), 0, 1);
  const cool = clamp(night * 0.9 + (h >= 5 && h < 8 ? 0.35 : 0), 0, 1);
  const bucket = night > 0.75 ? 5 : h < 8 ? 0 : h < 11 ? 1
    : h < 15 ? 2 : h < 17.5 ? 3 : 4;
  // sombra aponta p/ longe do sol e alonga com sol baixo
  const az = lerp(-0.92, 0.92, dayT);
  const len = night > 0.75 ? 0.25 : lerp(1.55, 0.42, elev);
  return {
    hour: h, bucket,
    sunX: az, sunY: 0.34 + (1 - elev) * 0.3,
    shadowLen: len,
    shadowAlpha: night > 0.75 ? 0.16 : lerp(0.42, 0.3, elev),
    warm, cool, night, dusk,
    wash: mixColor(0x1a2a5e, 0xff9a4a, warm),
    washAlpha: Math.max(night * 0.46, dusk * 0.16, cool * 0.1),
    fogTint: mixColor(
      mixColor(0xffffff, 0xffd9b0, warm * 0.55),
      0x8fa3c8, night * 0.75),
  };
}

interface BuildingView {
  type: string; x: number; y: number; built: number; level: number;
  id: string;
}
interface FieldView {
  id: number; x: number; y: number; w: number; h: number;
  stage: string; growth: number; crop: string;
}
interface DrawingView {
  kind: string; points: [number, number][];
}
interface ClaimView { cx: number; cy: number; owner: string; biome: string }
interface SettlementView {
  x: number; y: number; name: string; color: number; capital: boolean;
}

/** Leitura defensiva do state Rust (campos podem variar na transição). */
class StateView {
  raw: Rec = {};
  homeX = 700; homeY = 470;
  seedNum = 1;
  /** Hash da seed do worldgen (state.seedHash do Rust): fonte do bioma. */
  seedHashNum = worldgenSeedHash("maloria");
  season = 0; day = 0; year = 1; totalDays = 0;
  pop = 0; weather = "";
  buildings: BuildingView[] = [];
  fields: FieldView[] = [];
  drawings: DrawingView[] = [];
  herds: [string, number][] = [];
  jobs: [string, number][] = [];
  explored = new Map<string, string>(); // "cx,cy" -> bioma ("" se não veio)
  claims: ClaimView[] = [];
  settlements: SettlementView[] = [];
  chunkOffsetX = 0; chunkOffsetY = 0; // origem dos índices de chunk
  nextStep: unknown = null;
  kingdomName = "";
  navRoutes: { role: string; path: [number, number][]; length: number; count: number; home: [number,number]; work: [number,number] }[] = [];
  cohorts: { role:string; count:number; home:[number,number]; mood:number; activity:string; schedule:{wake:number;work:number;lunch:number;end:number;sleep:number} }[] = [];
  needs = { food:70, rest:80, home:70, safety:60, family:60, mood:65 };
  danger = false;
  bridgePoints: [number,number][] = [];
  penPoints: [number, number][] = [];
  penEnclosed = false;

  update(state: unknown): void {
    const s = rec(state);
    this.raw = s;
    const home = rec(s.home ?? s.capital);
    if (typeof s.homeX === "number" || typeof home.x === "number") {
      this.homeX = num(s.homeX ?? home.x, this.homeX);
      this.homeY = num(s.homeY ?? home.y, this.homeY);
    } else if (s.version !== undefined || s.seed !== undefined) {
      // Reescrita Rust: capital na origem (0,0), chunks de 320.
      this.homeX = 0;
      this.homeY = 0;
    }
    const seedRaw = s.worldSeed ?? s.seed ?? s.world_seed;
    this.seedNum = typeof seedRaw === "number"
      ? Math.abs(Math.floor(seedRaw)) % 100000
      : Math.floor(hashString(String(seedRaw ?? "maloria")) * 100000);
    // Bioma/rio: seedHash que o Rust gravou no state (mesmo hash do
    // generate_chunk dele); sem ele, hasheia a seed textual igual.
    this.seedHashNum = typeof s.seedHash === "number"
      ? s.seedHash >>> 0
      : typeof seedRaw === "string" && seedRaw
        ? worldgenSeedHash(seedRaw)
        : worldgenSeedHash("maloria");
    this.season = clamp(Math.floor(num(s.season, 0)), 0, 3);
    this.day = Math.floor(num(s.day, 0));
    this.year = Math.floor(num(s.year, 1));
    this.totalDays = Math.floor(num(s.totalDays ?? s.total_days, 0));
    this.pop = Math.max(0, Math.floor(num(s.pop ?? s.population, 0)));
    this.weather = typeof s.weather === "string"
      ? s.weather
      : str(rec(s.weather).label);
    this.kingdomName = str(s.kingdomName ?? s.kingdom);
    this.nextStep = s.nextStep ?? s.next_step ?? null;

    this.buildings = arr(s.buildings).map((b) => {
      const o = rec(b);
      return {
        type: str(o.type ?? o.id ?? o.kind, "casa"),
        x: num(o.x, this.homeX), y: num(o.y, this.homeY),
        built: clamp(num(o.built ?? o.progress, 1), 0, 1),
        level: clamp(Math.floor(num(o.level, 1)), 1, 3),
        id: typeof o.id === "number" ? String(o.id)
          : str(o.slotId ?? o.id ?? o.type),
      };
    }).filter((b) => Number.isFinite(b.x) && Number.isFinite(b.y));

    this.fields = arr(s.fields).map((f) => {
      const o = rec(f);
      const hasSize = typeof o.w === "number" && typeof o.h === "number";
      const w = Math.max(24, num(o.w, 128));
      const h = Math.max(24, num(o.h, 88));
      return {
        id: num(o.id,-1),
        // Rust guarda o centro do campo; legado guarda o canto.
        x: hasSize ? num(o.x, 0) : num(o.x, 0) - w / 2,
        y: hasSize ? num(o.y, 0) : num(o.y, 0) - h / 2,
        w, h,
        stage: str(o.stage, num(o.growth, 0) >= 1 ? "pronto" : "crescendo"),
        growth: clamp(num(o.growth, 0.5), 0, 1),
        crop: str(o.cropId ?? o.crop),
      };
    });

    const drawings: DrawingView[] = [];
    const pushDrawing = (kind: string, ptsRaw: unknown) => {
      const pts: [number, number][] = [];
      for (const p of arr(ptsRaw)) {
        if (Array.isArray(p) && p.length >= 2) {
          pts.push([num(p[0], 0), num(p[1], 0)]);
        } else {
          const o = rec(p);
          if (typeof o.x === "number" && typeof o.y === "number") {
            pts.push([o.x, o.y]);
          }
        }
      }
      if (pts.length >= 2) drawings.push({ kind, points: pts });
    };
    for (const d of arr(s.drawings)) {
      const o = rec(d);
      pushDrawing(str(o.kind, "estrada"), o.points ?? o.path);
    }
    for (const [key, kind] of [
      ["roads", "estrada"], ["fences", "cerca"], ["walls", "muralha"],
    ] as const) {
      const loose: [number, number][] = [];
      for (const d of arr(s[key])) {
        const o = rec(d);
        if (Array.isArray(d)) pushDrawing(kind, d);
        else if (o.points ?? o.path) pushDrawing(kind, o.points ?? o.path);
        else if (typeof o.x === "number" && typeof o.y === "number") {
          loose.push([o.x, o.y]);
          if (o.gate === true) {
            drawings.push({ kind: "portao", points: [[o.x, o.y], [o.x, o.y]] });
          }
        }
      }
      // Rust: estrada/cerca são pontos a cada ~40 un.; o desenho
      // liga vizinhos próximos (ver redrawGround).
      if (loose.length > 0) drawings.push({ kind: `${kind}-pontos`, points: loose });
    }
    this.drawings = drawings;

    const herdObj = rec(s.herds ?? s.herd);
    const enclosed = rec(herdObj.pen).enclosed !== undefined ? rec(herdObj.pen).enclosed === true : herdObj.enclosed !== false;
    const plural: Record<string, string> = {
      vacas: "vaca", ovelhas: "ovelha", cabras: "cabra",
      porcos: "porco", galinhas: "galinha", cavalos: "cavalo",
    };
    this.herds = enclosed
      ? Object.entries(herdObj)
        .filter(([k]) => k !== "enclosed" && k !== "pen")
        .map(([k, v]) => [plural[k] ?? k,
          Math.max(0, Math.floor(num(v, 0)))] as [string, number])
        .filter(([, n]) => n > 0)
      : [];
    const jobs = rec(s.jobs);
    this.jobs = Object.entries(jobs)
      .map(([k, v]) => [k, Math.max(0, Math.floor(num(v, 0)))] as [string, number])
      .filter(([, n]) => n > 0);
    // Navegação real do Rust: rotas A* por função + pontos do cercado.
    const nav = rec(s.nav);
    this.navRoutes = arr(nav.routes).map((r) => {
      const o = rec(r);
      const path: [number, number][] = [];
      for (const pt of arr(o.path)) {
        if (Array.isArray(pt) && pt.length >= 2) path.push([num(pt[0], 0), num(pt[1], 0)]);
      }
      const pair=(v:unknown,f:[number,number]):[number,number]=>Array.isArray(v)&&v.length>=2?[num(v[0],f[0]),num(v[1],f[1])]:f;
      return { role: str(o.role), path, length: num(o.length, 0), count: Math.max(0, Math.floor(num(o.count, 0))), home: pair(o.home,path[0]!), work: pair(o.work,path[path.length-1]!) };
    }).filter((r) => r.path.length >= 2);
    const pen = rec(herdObj.pen);
    this.penEnclosed = pen.enclosed === true;
    this.penPoints = [];
    for (const pt of arr(pen.points)) {
      if (Array.isArray(pt) && pt.length >= 2) this.penPoints.push([num(pt[0], 0), num(pt[1], 0)]);
    }

    const people=rec(s.people); const needs=rec(people.needs);
    this.needs={food:num(needs.food,70),rest:num(needs.rest,80),home:num(needs.home,70),safety:num(needs.safety,60),family:num(needs.family,60),mood:num(needs.mood,65)};
    this.danger=people.danger===true;
    this.cohorts=arr(people.cohorts).map((c)=>{const o=rec(c);const sch=rec(o.schedule);const home=Array.isArray(o.home)&&o.home.length>=2?[num(o.home[0],this.homeX),num(o.home[1],this.homeY+78)] as [number,number]:[this.homeX,this.homeY+78] as [number,number];return{role:str(o.role),count:num(o.count,0),home,mood:num(o.mood,this.needs.mood),activity:str(o.activity,"rotina"),schedule:{wake:num(sch.wake,6),work:num(sch.work,7),lunch:num(sch.lunch,12),end:num(sch.end,18),sleep:num(sch.sleep,22)}};});
    this.bridgePoints=arr(s.roads).map(rec).filter(o=>o.bridge===true).map(o=>[num(o.x,0),num(o.y,0)] as [number,number]);
    // Chunks explorados/reivindicados: aceita record ou array,
    // em state.exploredChunks, state.geo.claims ou state.claims.
    const geo = rec(s.geo);
    const exploredRaw = s.exploredChunks ?? s.explored_chunks ?? geo.explored;
    this.explored.clear();
    const BIOMES = ["planicie", "floresta", "pantano", "deserto",
      "tundra", "montanha", "costa", "oceano"];
    const biomeName = (v: unknown): string =>
      typeof v === "number" ? (BIOMES[v] ?? "") : str(v);
    const addExplored = (key: string, v: unknown) => {
      const o = rec(v);
      this.explored.set(key,
        biomeName(o.biome ?? (typeof v === "string" ? v : "")));
    };
    if (Array.isArray(exploredRaw)) {
      for (const e of exploredRaw) {
        if (typeof e === "string") addExplored(e, null);
        else {
          const o = rec(e);
          addExplored(str(o.key ?? o.chunk, `${num(o.cx, 0)},${num(o.cy, 0)}`), o);
        }
      }
    } else {
      for (const [k, v] of Object.entries(rec(exploredRaw))) addExplored(k, v);
    }

    const claimsRaw = geo.claims ?? s.claims ?? s.territory;
    this.claims = [];
    const addClaim = (key: string, v: unknown) => {
      const o = rec(v);
      const m = /^(-?\d+),(-?\d+)$/.exec(key);
      const cx = m ? Number(m[1]) : Math.floor(num(o.cx, NaN));
      const cy = m ? Number(m[2]) : Math.floor(num(o.cy, NaN));
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
      this.claims.push({
        cx, cy,
        owner: typeof o.owner === "number" ? String(o.owner)
          : str(o.owner ?? o.kingdom ?? o.ownerId, "coroa"),
        biome: biomeName(o.biome),
      });
      if (!this.explored.has(key)) this.explored.set(key, biomeName(o.biome));
    };
    if (Array.isArray(claimsRaw)) {
      for (const c of claimsRaw) {
        const o = rec(c);
        addClaim(str(o.key ?? o.chunk), c);
      }
    } else {
      for (const [k, v] of Object.entries(rec(claimsRaw))) addClaim(k, v);
    }

    // Origem dos índices: o jogo publicado soma WORLD_OX/OY (1350/940
    // no Médio legado) antes de dividir por 320; a reescrita pode
    // usar índice direto. Detecta pelo chunk da capital presente.
    this.chunkOffsetX = 0;
    this.chunkOffsetY = 0;
    if (this.explored.size > 0 || this.claims.length > 0) {
      const rawKey = `${Math.floor(this.homeX / CHUNK)},${Math.floor(this.homeY / CHUNK)}`;
      const has = (k: string) => this.explored.has(k)
        || this.claims.some((c) => `${c.cx},${c.cy}` === k);
      if (!has(rawKey)) {
        for (const [ox, oy] of [[1350, 940], [650, 455], [2400, 1680], [300, 210]] as const) {
          const k = `${Math.floor((this.homeX + ox) / CHUNK)},${Math.floor((this.homeY + oy) / CHUNK)}`;
          if (has(k)) { this.chunkOffsetX = ox; this.chunkOffsetY = oy; break; }
        }
      }
    }

    // Assentamentos vizinhos / cidades-filhas (se o Rust mandar).
    this.settlements = [];
    const kingdoms = geo.kingdoms ?? s.kingdoms ?? s.neighbors;
    const addSettlement = (o: Rec, capital: boolean) => {
      const x = num(o.x ?? rec(o.capital).x,
        typeof o.cx === "number" ? o.cx * CHUNK + CHUNK / 2 : NaN);
      const y = num(o.y ?? rec(o.capital).y,
        typeof o.cy === "number" ? o.cy * CHUNK + CHUNK / 2 : NaN);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (Math.hypot(x - this.homeX, y - this.homeY) < 60 && !capital) return;
      // Save antigo/assentamento gerado: nunca desenha vila no mar/rio.
      let sx=x, sy=y;
      const wet=(px:number,py:number)=>worldgenBiomeAt(this.seedHashNum,px,py)==="oceano"||worldgenRiverAt(this.seedHashNum,px,py);
      if (wet(sx,sy)) {
        let found=false;
        for(let ring=40;ring<=360&&!found;ring+=40) for(let k=0;k<16;k++){const a=k/16*Math.PI*2;const px=x+Math.cos(a)*ring,py=y+Math.sin(a)*ring;if(!wet(px,py)){sx=px;sy=py;found=true;break;}}
        if(!found) return;
      }
      this.settlements.push({
        x: sx, y: sy,
        name: str(o.name ?? o.kingdomName ?? o.id),
        color: typeof o.color === "string"
          ? parseInt(o.color.replace("#", ""), 16) || 0xb45f3c
          : num(o.color, 0xb45f3c),
        capital,
      });
    };
    if (Array.isArray(kingdoms)) {
      for (const k of kingdoms) addSettlement(rec(k), false);
    } else {
      for (const v of Object.values(rec(kingdoms))) addSettlement(rec(v), false);
    }
    for (const c of arr(geo.daughterCities ?? s.daughterCities)) {
      addSettlement(rec(c), false);
    }
    for (const p of arr(geo.borderPosts ?? s.borderPosts)) {
      const o = rec(p);
      const x = num(o.x, typeof o.cx === "number" ? o.cx * CHUNK + CHUNK / 2 : NaN);
      const y = num(o.y, typeof o.cy === "number" ? o.cy * CHUNK + CHUNK / 2 : NaN);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        this.settlements.push({
          x, y, name: "Posto de fronteira",
          color: 0x8a6844, capital: false,
        });
      }
    }
  }

  chunkKeyAt(x: number, y: number): string {
    return `${Math.floor((x + this.chunkOffsetX) / CHUNK)},${Math.floor((y + this.chunkOffsetY) / CHUNK)}`;
  }
  /** Canto superior-esquerdo (mundo) do chunk de índice cx,cy. */
  chunkOrigin(cx: number, cy: number): [number, number] {
    return [cx * CHUNK - this.chunkOffsetX, cy * CHUNK - this.chunkOffsetY];
  }
}

// --------------------------------------------------------- mundo
// Apresentação lê o MESMO worldgen que decide a regra: bioma e rio
// de climateAt/biomeAt/riverAt (src/rewrite/worldgen.ts, port fiel do
// Rust) com o seedHash do state, no espaço de coordenadas dos
// chunks do Rust (ponto + offset de chunk). Explored/claims do
// state mandam em névoa/território, não em inventar bioma.

interface TileInfo { kind: TileKind; tree: import("./textures").TreeKind | null }

const ROOF_COLORS: Record<string, number> = {
  casa: 0xb45f3c, poco: 0x66707c, celeiro: 0xb08a4e, mercado: 0xc08a3e,
  templo: 0xbfa04e, quartel: 0x8a5a44, torre: 0xb45f3c, forja: 0x6b4a3a,
  taverna: 0xa85638, moinho: 0xb45f3c, hospital: 0xe3d7bd,
  biblioteca: 0x5d6a8a, curral: 0xa07c4e, muralha: 0x8d8474,
  "posto-fronteira": 0x8a6844, "casa-moeda": 0xb08d4a,
  "portao-muralha": 0x6e6258, escola: 0x5d6a8a, farol: 0xb0503f,
};
const JOB_COLORS: Record<string, number> = {
  agricultores: 0x7a9a3c, lenhadores: 0x5d7a3a, mineiros: 0x6a6f76,
  construtores: 0xb07a3c, ferreiros: 0x4e4e58, escribas: 0x5d6a8a,
  sacerdotes: 0xe8dcc0, comerciantes: 0xa84a6a, vaqueiros: 0x8a6844,
  pescadores: 0x4f8a94, soldados: 0x8a3a3a, professores: 0x7a5aa8,
  crianca: 0xe8a8bf,
  ocioso: 0x9a8a72,
};
const ANIMAL_STYLE: Record<string, { color: number; w: number; h: number }> = {
  vaca: { color: 0xe8e0d0, w: 17, h: 11 }, boi: { color: 0x8a6844, w: 18, h: 12 },
  ovelha: { color: 0xf2eee2, w: 13, h: 9 }, cabra: { color: 0xcbb894, w: 12, h: 9 },
  porco: { color: 0xe8a8a8, w: 14, h: 9 }, galinha: { color: 0xffffff, w: 7, h: 6 },
  cavalo: { color: 0x7a5230, w: 18, h: 12 }, pato: { color: 0xf2e2a0, w: 8, h: 6 },
};

function buildingSize(type: string, level: number): [number, number] {
  const big = ["templo", "mercado", "biblioteca", "hospital", "fundicao",
    "ferraria", "casa-moeda", "centro-treinamento", "praca-fonte"];
  const small = ["poco", "barril-chuva", "espantalho", "colmeia", "composteira"];
  if (type === "torre" || type === "farol") return [42, 88];
  if (type === "moinho") return [52, 84];
  if (big.includes(type)) return [84, 62];
  if (small.includes(type)) return [36, 34];
  if (type === "muralha" || type === "portao-muralha") return [76, 44];
  if (type === "curral" || type === "estabulo") return [78, 52];
  const s = 1 + (level - 1) * 0.14;
  return [56 * s, 46 * s];
}

interface ChunkEntry {
  key: string; cx: number; cy: number;
  sprite: Sprite; fogSprite: Sprite;
  texture: Texture | null; fogTexture: Texture | null;
  bakedSig: string; fogSig: string; lastUsed: number;
}

interface ParticlePool {
  container: ParticleContainer;
  parts: Particle[];
  cursor: number;
}
function makePool(
  parent: Container, cap: number, texture: Texture,
): ParticlePool {
  const container = new ParticleContainer({
    dynamicProperties: {
      position: true, color: true, vertex: true, uvs: true, rotation: false,
    },
  });
  container.boundsArea = new Rectangle(-20000, -20000, 40000, 40000);
  const parts: Particle[] = [];
  for (let i = 0; i < cap; i++) {
    const p = new Particle({
      texture, x: -99999, y: -99999, anchorX: 0.5, anchorY: 0.5, alpha: 0,
    });
    parts.push(p);
    container.addParticle(p);
  }
  parent.addChild(container);
  return { container, parts, cursor: 0 };
}
/** Escreve a próxima partícula do pool (zero alocação por quadro). */
function put(
  pool: ParticlePool, texture: Texture, x: number, y: number,
  w: number, h: number, tint: number, alpha: number,
): void {
  if (pool.cursor >= pool.parts.length) return;
  const p = pool.parts[pool.cursor++]!;
  p.texture = texture;
  p.x = x; p.y = y;
  p.scaleX = w / 32; p.scaleY = h / 32;
  p.tint = tint;
  p.alpha = alpha;
}
function flushPool(pool: ParticlePool): void {
  for (let i = pool.cursor; i < pool.parts.length; i++) {
    pool.parts[i]!.alpha = 0;
  }
  pool.cursor = 0;
}

interface BuildingSprite {
  root: Container; shadow: Sprite; rim: Sprite; body: Sprite;
  banner: Sprite; barBg: Sprite; bar: Sprite; sig: string;
  w: number; h: number;
}

class WorldRenderer {
  readonly world = new Container();
  readonly glowWorld = new Container();
  private terrainLayer = new Container();
  private groundGfx = new Graphics();
  private waterGfx = new Graphics();
  private buildingLayer = new Container();
  private buildingSprites = new Container();
  private detailGfx = new Graphics();
  private labelLayer = new Container();
  private fogLayer = new Container();
  readonly ghostGfx = new Graphics();
  private chunks = new Map<string, ChunkEntry>();
  private freeSprites: Sprite[] = [];
  private buildingPool: BuildingSprite[] = [];
  private labelPool: Text[] = [];
  private shadowPool: ParticlePool;
  private npcPool: ParticlePool;
  private animalPool: ParticlePool;
  private glowPool: ParticlePool;
  state = new StateView();
  unlockVersion = 0;
  private unlockPoints: [number, number, number][] = []; // x,y,raio
  private unlockSegments: [number, number, number, number][] = [];
  private unlockRects: [number, number][] = []; // origem do chunk
  private frame = 0;
  private waterAt = 0;
  private jobBag: number[] = [0x9a8a72];
  light: LightRig = lightForHour(9);
  /** Troca a luz; bucket novo reassenta sombras do chão/obras. */
  setLight(hour: number): void {
    const next = lightForHour(hour);
    const bucketChanged = next.bucket !== this.light.bucket;
    this.light = next;
    if (bucketChanged) {
      this.redrawGround();
      this.applyBuildingLight();
    }
  }
  /** Sombra longa + rim quente/frio nas obras (textura intacta). */
  applyBuildingLight(): void {
    const L = this.light;
    for (const b of this.buildingPool) {
      if (!b.root.visible) continue;
      const stretch = 1 + L.shadowLen * 0.85;
      b.shadow.position.set(
        L.sunX * b.h * 0.34 * L.shadowLen, 5 + L.sunY * b.h * 0.1);
      b.shadow.width = b.w * 1.28 * stretch;
      b.shadow.height = 17 + L.shadowLen * 7;
      b.shadow.skew.x = -L.sunX * 0.38 * L.shadowLen;
      b.shadow.alpha = 0.35 + L.shadowAlpha;
      b.rim.alpha = Math.max(L.dusk * 0.34, L.warm * 0.1)
        * (b.body.alpha >= 1 ? 1 : 0.4);
      b.rim.tint = L.night > 0.5 ? 0x9db8ff : 0xffb45e;
      b.rim.position.set(-L.sunX * 3.2, -2.4);
    }
  }

  constructor(private atlas: TileAtlas) {
    this.world.addChild(
      this.terrainLayer, this.groundGfx, this.waterGfx,
      this.buildingLayer, this.detailGfx, this.labelLayer,
      this.fogLayer, this.ghostGfx,
    );
    this.buildingLayer.addChild(this.buildingSprites);
    this.shadowPool = makePool(this.buildingLayer, 430, atlas.util.shadow);
    // ordem: sombras -> obras -> animais -> NPCs (sem sortable:
    // pool de partículas nunca disputa z com sprite de obra)
    this.buildingLayer.setChildIndex(this.shadowPool.container, 0);
    this.buildingLayer.setChildIndex(this.buildingSprites, 1);
    this.animalPool = makePool(this.buildingLayer, 110 * 4, atlas.util.white);
    this.npcPool = makePool(this.buildingLayer, 170 * 9, atlas.util.white);
    this.glowPool = makePool(this.glowWorld, 140, atlas.util.glow);
    this.fogLayer.eventMode = "none";
    this.world.eventMode = "none";
    this.glowWorld.eventMode = "none";
  }

  // ------------------------------------------------------ bioma
  // Fonte única: worldgen fino (climateAt/biomeAt/riverAt) com o
  // seedHash do state — o mesmo que o Rust usa no generate_chunk.
  // Coordenadas do worldgen = ponto do renderer + offset de chunk
  // (na reescrita o offset é 0 e a capital fica na origem).

  /** Bioma que o worldgen decide neste ponto do mapa. */
  biomeAtPoint(x: number, y: number): WorldgenBiome {
    const s = this.state;
    return worldgenBiomeAt(
      s.seedHashNum, x + s.chunkOffsetX, y + s.chunkOffsetY,
    );
  }

  /** Água de regra neste ponto: oceano do bioma ou rio do worldgen. */
  isWaterAt(x: number, y: number): boolean {
    const s = this.state;
    const wx = x + s.chunkOffsetX;
    const wy = y + s.chunkOffsetY;
    if (worldgenBiomeAt(s.seedHashNum, wx, wy) === "oceano") return true;
    return worldgenRiverAt(s.seedHashNum, wx, wy);
  }

  tileAt(x: number, y: number): TileInfo {
    const s = this.state;
    const h = tileHash(Math.floor(x / TILE), Math.floor(y / TILE), s.seedNum);
    const distHome = Math.hypot(x - s.homeX, y - s.homeY);
    const wx = x + s.chunkOffsetX;
    const wy = y + s.chunkOffsetY;
    const climate = worldgenClimateAt(s.seedHashNum, wx, wy);
    const biome = worldgenBiomeFromClimate(climate);
    // Rio do worldgen (crista fina): amostra 2x2 no tile p/ a linha
    // não sumir entre centros; oceano/montanha não têm rio (regra).
    if (biome !== "oceano" && biome !== "montanha") {
      const r = TILE / 4;
      if (worldgenRiverAt(s.seedHashNum, wx - r, wy - r)
        || worldgenRiverAt(s.seedHashNum, wx + r, wy - r)
        || worldgenRiverAt(s.seedHashNum, wx - r, wy + r)
        || worldgenRiverAt(s.seedHashNum, wx + r, wy + r)) {
        return { kind: s.season === 3 && h > 0.8 ? "neve" : "agua", tree: null };
      }
    }
    if (distHome < 52 && biome !== "oceano") {
      // praça da fundação: tábuas em xadrez suave (só apresentação)
      const check = (Math.floor(x / TILE) + Math.floor(y / TILE)) % 2 === 0;
      return { kind: check ? "tabuas" : "terra", tree: null };
    }
    const info = tileForBiome(
      biome, climate, s.season, h, distHome >= 185 && distHome < 460,
    );
    // Clareira organizada: árvore nunca invade prédio, campo,
    // estrada, cerca ou muro — a vila respira e o mapa lê bem.
    if (distHome < 210) info.tree = null;
    if (info.tree) {
      const nearBuilding = s.buildings.some((b) =>
        Math.abs(b.x - x) < 62 && Math.abs(b.y - y) < 58);
      const inField = s.fields.some((f) =>
        x > f.x - 26 && x < f.x + f.w + 26 && y > f.y - 26 && y < f.y + f.h + 26);
      const nearDrawing = s.drawings.some((d) => d.points.some(([px, py]) =>
        Math.abs(px - x) < 34 && Math.abs(py - y) < 34));
      if (nearBuilding || inField || nearDrawing) info.tree = null;
    }
    return info;
  }

  // ------------------------------------------------------- névoa
  // Sem nuvens: campo de distância das áreas desbloqueadas vira
  // degradê suave assado por chunk (1 sprite/chunk, camada única).
  // Recua com estrada (corredor), claims/explorado e era (raio da
  // capital cresce com o tier). Sob névoa densa não assa terreno
  // detalhado nem desenha entidade — esconde o não gerado e poupa GPU.
  private rebuildUnlock(): void {
    const s = this.state;
    const tier = clamp(Math.floor(num(s.raw.tier ?? s.raw.era, 0)), 0, 6);
    this.unlockPoints = [[s.homeX, s.homeY, 305 + tier * 85]];
    for (const b of s.buildings.slice(0, 160)) {
      this.unlockPoints.push([b.x, b.y, 130]);
    }
    for (const st of s.settlements.slice(0, 40)) {
      this.unlockPoints.push([st.x, st.y, 210]);
    }
    this.unlockSegments = [];
    const roadR = 135 + tier * 16;
    for (const d of s.drawings) {
      if (d.kind === "estrada-pontos") {
        for (const [x, y] of d.points.slice(0, 500)) {
          this.unlockPoints.push([x, y, roadR]);
        }
        continue;
      }
      if (d.kind !== "estrada" && d.kind !== "road") continue;
      for (let i = 1; i < d.points.length; i++) {
        const [x0, y0] = d.points[i - 1]!;
        const [x1, y1] = d.points[i]!;
        const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 90));
        for (let k = 0; k < steps; k++) {
          this.unlockSegments.push([
            lerp(x0, x1, k / steps), lerp(y0, y1, k / steps),
            lerp(x0, x1, (k + 1) / steps), lerp(y0, y1, (k + 1) / steps),
          ]);
        }
        if (this.unlockSegments.length > 420) break;
      }
    }
    this.unlockRects = [];
    for (const key of s.explored.keys()) {
      const m = /^(-?\d+),(-?\d+)$/.exec(key);
      if (m) this.unlockRects.push(s.chunkOrigin(Number(m[1]), Number(m[2])));
      if (this.unlockRects.length > 600) break;
    }
    this.unlockVersion++;
  }

  /** Distância (un.) até fora da área desbloqueada; <0 = dentro.
   *  Poda espacial: sem hypot para feature longe (caminho quente). */
  clearanceAt(
    x: number, y: number,
    feat?: {
      points: [number, number, number][];
      segments: [number, number, number, number][];
      rects: [number, number][];
    },
  ): number {
    const points = feat?.points ?? this.unlockPoints;
    const segments = feat?.segments ?? this.unlockSegments;
    const rects = feat?.rects ?? this.unlockRects;
    let best = Infinity;
    for (const [px, py, r] of points) {
      const dx = x - px, dy = y - py;
      const reach = r + 470;
      if (dx > reach || dx < -reach || dy > reach || dy < -reach) continue;
      const d = Math.hypot(dx, dy) - r;
      if (d < best) best = d;
      if (best < -60) return best;
    }
    const tier = clamp(Math.floor(num(this.state.raw.tier ?? this.state.raw.era, 0)), 0, 6);
    const roadR = 135 + tier * 16;
    const segReach = roadR + 470;
    for (const [x0, y0, x1, y1] of segments) {
      if (x < Math.min(x0, x1) - segReach || x > Math.max(x0, x1) + segReach
        || y < Math.min(y0, y1) - segReach || y > Math.max(y0, y1) + segReach) {
        continue;
      }
      const dx = x1 - x0, dy = y1 - y0;
      const len2 = dx * dx + dy * dy || 1;
      const t = clamp(((x - x0) * dx + (y - y0) * dy) / len2, 0, 1);
      const d = Math.hypot(x - (x0 + dx * t), y - (y0 + dy * t)) - roadR;
      if (d < best) best = d;
      if (best < -60) return best;
    }
    for (const [rx, ry] of rects) {
      if (x < rx - 520 || x > rx + CHUNK + 520
        || y < ry - 520 || y > ry + CHUNK + 520) continue;
      const dx = Math.max(rx - x, 0, x - (rx + CHUNK));
      const dy = Math.max(ry - y, 0, y - (ry + CHUNK));
      const inside = dx === 0 && dy === 0
        ? -Math.min(x - rx, rx + CHUNK - x, y - ry, ry + CHUNK - y)
        : Math.hypot(dx, dy);
      const d = inside - 46;
      if (d < best) best = d;
      if (best < -60) return best;
    }
    return best;
  }

  /** Alpha da névoa num ponto: 0 limpo -> ~0.99 denso (longe). */
  fogAlphaAt(
    x: number, y: number,
    feat?: Parameters<WorldRenderer["clearanceAt"]>[2],
  ): number {
    const c = this.clearanceAt(x, y, feat);
    const t = clamp(c / 460, 0, 1);
    const smooth = t * t * (3 - 2 * t);
    return smooth * 0.985;
  }

  private bakeFog(entry: ChunkEntry): void {
    const [ox, oy] = this.state.chunkOrigin(entry.cx, entry.cy);
    const N = 33; // grade de amostras; upscale suaviza o degradê
    const small = document.createElement("canvas");
    small.width = N; small.height = N;
    const sctx = small.getContext("2d");
    if (!sctx) return;
    const img = sctx.createImageData(N, N);
    // só features que alcançam este chunk entram na amostragem
    const near = (fx: number, fy: number, r: number) =>
      fx > ox - r && fx < ox + CHUNK + r && fy > oy - r && fy < oy + CHUNK + r;
    const feat = {
      points: this.unlockPoints.filter(([px, py, r]) => near(px, py, r + 480)),
      segments: this.unlockSegments.filter(([x0, y0, x1, y1]) =>
        near((x0 + x1) / 2, (y0 + y1) / 2, 720)),
      rects: this.unlockRects.filter(([rx, ry]) => near(rx + CHUNK / 2, ry + CHUNK / 2, 700)),
    };
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const x = ox + (i / (N - 1)) * CHUNK;
        const y = oy + (j / (N - 1)) * CHUNK;
        // borda orgânica: ruído de valor suave morde o degradê,
        // névoa respira em fiapos em vez de círculo perfeito
        const n1 = tileHash(Math.floor(x / 150), Math.floor(y / 150), 913);
        const n2 = tileHash(Math.floor(x / 64), Math.floor(y / 64), 517);
        const wisp = (n1 - 0.5) * 0.34 + (n2 - 0.5) * 0.14;
        const base = this.fogAlphaAt(x, y, feat);
        const a = clamp(base + wisp * clamp(base * 2.2, 0, 1)
          * (1 - base), 0, 0.99);
        const o = (j * N + i) * 4;
        // perto: véu perolado; longe: azul-ardósia denso e frio
        img.data[o] = Math.round(lerp(232, 148, a));
        img.data[o + 1] = Math.round(lerp(234, 166, a));
        img.data[o + 2] = Math.round(lerp(228, 188, a));
        img.data[o + 3] = Math.round(Math.pow(a, 0.92) * 255);
      }
    }
    sctx.putImageData(img, 0, 0);
    const canvas = document.createElement("canvas");
    canvas.width = 128; canvas.height = 128;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(small, 0, 0, 128, 128);
    entry.fogTexture?.destroy(true);
    entry.fogTexture = new Texture({
      source: new CanvasSource({
        resource: canvas, scaleMode: "linear",
        autoGenerateMipmaps: true, addressMode: "clamp-to-edge",
        alphaMode: "premultiply-alpha-on-upload",
      }),
    });
    entry.fogSprite.texture = entry.fogTexture;
    entry.fogSprite.tint = 0xffffff;
    entry.fogSig = String(this.unlockVersion);
  }

  // ------------------------------------------------------ chunks
  private obtainSprite(): Sprite {
    const s = this.freeSprites.pop() ?? new Sprite(this.atlas.util.white);
    s.visible = true;
    return s;
  }

  private bakeChunk(entry: ChunkEntry): void {
    const s = this.state;
    const [ox, oy] = s.chunkOrigin(entry.cx, entry.cy);
    const canvas = document.createElement("canvas");
    canvas.width = BAKE_PX; canvas.height = BAKE_PX;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    const atlasCanvas = this.atlas.canvas;
    const trees: { x: number; y: number; kind: NonNullable<TileInfo["tree"]>; h: number }[] = [];
    for (let ty = 0; ty < CHUNK / TILE; ty++) {
      for (let tx = 0; tx < CHUNK / TILE; tx++) {
        const wx = ox + tx * TILE + TILE / 2;
        const wy = oy + ty * TILE + TILE / 2;
        const info = this.tileAt(wx, wy);
        const f = this.atlas.tiles[info.kind].frame;
        ctx.drawImage(
          atlasCanvas, f.x, f.y, f.width, f.height,
          tx * TILE, ty * TILE, TILE + 1, TILE + 1,
        );
        const h = tileHash(tx + entry.cx * 31, ty + entry.cy * 57, s.seedNum + 9);
        // Profundidade: hillshade pela elevação do worldgen —
        // encosta virada p/ o sol clareia, a oposta escurece e a
        // face sul de um degrau vira sombra de barranco.
        const cl = worldgenClimateAt(s.seedHashNum,
          wx + s.chunkOffsetX, wy + s.chunkOffsetY);
        const clS = worldgenClimateAt(s.seedHashNum,
          wx + s.chunkOffsetX, wy + 110 + s.chunkOffsetY);
        const clE = worldgenClimateAt(s.seedHashNum,
          wx + 110 + s.chunkOffsetX, wy + s.chunkOffsetY);
        const shadeAmt = clamp(
          (cl.elev - clS.elev) * 3.4
          + (clE.elev - cl.elev) * 2.6 * this.light.sunX,
          -0.34, 0.3);
        if (info.kind !== "agua") {
          if (shadeAmt > 0.03) {
            ctx.fillStyle = `rgba(255,240,200,${(shadeAmt * 0.5).toFixed(3)})`;
            ctx.fillRect(tx * TILE, ty * TILE, TILE + 1, TILE + 1);
          } else if (shadeAmt < -0.03) {
            ctx.fillStyle = `rgba(16,26,34,${(-shadeAmt * 0.62).toFixed(3)})`;
            ctx.fillRect(tx * TILE, ty * TILE, TILE + 1, TILE + 1);
          }
          if (cl.elev - clS.elev > 0.055) { // face do barranco
            ctx.fillStyle = "rgba(28,32,30,0.42)";
            ctx.fillRect(tx * TILE, ty * TILE + TILE - 7, TILE + 1, 7);
            ctx.fillStyle = "rgba(255,244,210,0.20)";
            ctx.fillRect(tx * TILE, ty * TILE + TILE - 9, TILE + 1, 2);
          }
          // manchas largas de tom (ruído de valor): chão vivo
          const blotch = tileHash(Math.floor(wx / 170), Math.floor(wy / 170), 331);
          if (blotch > 0.62) {
            ctx.fillStyle = blotch > 0.82
              ? "rgba(255,248,205,0.07)" : "rgba(24,44,26,0.08)";
            ctx.fillRect(tx * TILE + 4, ty * TILE + 4, TILE - 8, TILE - 8);
          }
          // relevo miúdo: luz no topo do tile, sombra no pé
          ctx.fillStyle = "rgba(255,250,225,0.06)";
          ctx.fillRect(tx * TILE, ty * TILE, TILE + 1, 3);
          ctx.fillStyle = "rgba(10,20,16,0.09)";
          ctx.fillRect(tx * TILE, ty * TILE + TILE - 3, TILE + 1, 3);
        } else {
          // água com profundidade: véu azul-escuro + brilho de sol
          const deep = clamp(0.16 + (0.42 - cl.elev) * 0.5, 0.1, 0.4);
          ctx.fillStyle = `rgba(10,52,96,${deep.toFixed(3)})`;
          ctx.fillRect(tx * TILE, ty * TILE, TILE + 1, TILE + 1);
          if (h > 0.42) {
            ctx.fillStyle = `rgba(255,246,214,${(0.24 + h * 0.3).toFixed(3)})`;
            ctx.fillRect(tx * TILE + 3 + h * 15, ty * TILE + 6 + h * 13,
              6 + h * 8, 2);
          }
          if (h > 0.78) {
            ctx.fillStyle = "rgba(190,232,255,0.4)";
            ctx.fillRect(tx * TILE + 6 + h * 10, ty * TILE + 20, 7, 2);
          }
        }
        if (h > 0.72 && info.kind !== "agua") {
          ctx.fillStyle = h > 0.86 ? "rgba(255,246,200,0.08)" : "rgba(30,40,20,0.08)";
          ctx.fillRect(tx * TILE, ty * TILE, TILE, TILE);
        }
        // dispersão: pedrinhas e tufos com sombra própria
        if (info.kind === "grama" && h > 0.8) {
          const gx = tx * TILE + 6 + h * 18, gy = ty * TILE + 10 + h * 14;
          ctx.fillStyle = "rgba(20,34,20,0.35)";
          ctx.fillRect(gx + 1, gy + 3, 7, 2);
          ctx.fillStyle = "rgba(70,130,58,0.9)";
          ctx.fillRect(gx, gy - 4, 2, 7);
          ctx.fillRect(gx + 3, gy - 6, 2, 9);
          ctx.fillRect(gx + 6, gy - 3, 2, 6);
        }
        if ((info.kind === "pedra" || info.kind === "pedregulho") && h > 0.66) {
          const gx = tx * TILE + 5 + h * 16, gy = ty * TILE + 12 + h * 12;
          ctx.fillStyle = "rgba(18,22,28,0.4)";
          ctx.fillRect(gx - 3, gy + 3, 14, 4);
          ctx.fillStyle = "rgba(168,174,182,0.95)";
          ctx.fillRect(gx - 6, gy - 5, 13, 10);
          ctx.fillStyle = "rgba(235,240,246,0.8)";
          ctx.fillRect(gx - 4, gy - 4, 6, 4);
        }
        // Margem natural: areia clara onde a água encosta na terra,
        // junco verde onde a terra encosta na água.
        const wetHere = info.kind === "agua";
        const wetN = this.isWaterAt(wx, wy - TILE);
        const wetS = this.isWaterAt(wx, wy + TILE);
        const wetW = this.isWaterAt(wx - TILE, wy);
        const wetE = this.isWaterAt(wx + TILE, wy);
        if (wetHere && (!wetN || !wetS || !wetW || !wetE)) {
          ctx.fillStyle = "rgba(238,220,170,0.55)";
          if (!wetN) ctx.fillRect(tx * TILE, ty * TILE, TILE, 5);
          if (!wetS) ctx.fillRect(tx * TILE, ty * TILE + TILE - 5, TILE, 5);
          if (!wetW) ctx.fillRect(tx * TILE, ty * TILE, 5, TILE);
          if (!wetE) ctx.fillRect(tx * TILE + TILE - 5, ty * TILE, 5, TILE);
        }
        if (!wetHere && (wetN || wetS || wetW || wetE) && h > 0.35) {
          ctx.fillStyle = "rgba(74,122,62,0.8)";
          for (let k = 0; k < 3; k++) {
            const rx = tx * TILE + 5 + ((h * 97 + k * 11) % 22);
            const ry = ty * TILE + 6 + ((h * 57 + k * 13) % 20);
            ctx.fillRect(rx, ry, 2, 7);
            ctx.fillRect(rx + 3, ry + 2, 2, 5);
          }
        }
        // Manchas de grama/terra: quebra o xadrez, mundo natural.
        if (info.kind === "grama" && h > 0.62) {
          ctx.fillStyle = h > 0.85
            ? "rgba(122,84,48,0.16)" : "rgba(255,250,200,0.10)";
          ctx.fillRect(tx * TILE + 6, ty * TILE + 8, TILE - 12, TILE - 16);
        }
        if ((info.kind === "pedra" || info.kind === "pedregulho") && h > 0.6) {
          ctx.fillStyle = "rgba(40,44,52,0.35)";
          ctx.fillRect(tx * TILE, ty * TILE + TILE - 5, TILE, 5); // sombra de encosta
        }
        if (info.kind === "grama" && h > 0.93) {
          ctx.fillStyle = s.season === 0 ? "#f2a8c8" : "#f6e27a";
          ctx.fillRect(tx * TILE + 8, ty * TILE + 12, 3, 3);
          ctx.fillRect(tx * TILE + 20, ty * TILE + 20, 3, 3);
        }
        if (info.tree) {
          trees.push({ x: tx * TILE + TILE / 2, y: ty * TILE + TILE, kind: info.tree, h });
        }
      }
    }
    // Árvores detalhadas assadas no chunk (ordenadas por Y):
    // sombra, tronco e copa em camadas vêm do sprite do atlas;
    // flip/escala/brilho variam por instância sem textura nova.
    trees.sort((a, b) => a.y - b.y);
    const shadowFrame = this.atlas.util.shadow.frame;
    const L = this.light;
    for (const t of trees) {
      const scale = 0.92 + t.h * 0.34;
      const w = 34 * scale;
      const hgt = 62 * scale;
      // sombra longa: elipse esticada na direção oposta ao sol,
      // em duas passadas (penumbra larga + núcleo), gira por bucket
      const shLen = hgt * (0.55 + L.shadowLen * 0.95);
      const shX = t.x + L.sunX * shLen * 0.52;
      const shY = t.y + 2 + L.sunY * shLen * 0.3;
      ctx.save();
      ctx.translate(shX, shY);
      ctx.rotate(Math.atan2(L.sunY * 0.55, L.sunX || 0.001));
      ctx.globalAlpha = 0.34 + L.shadowAlpha * 0.5;
      ctx.drawImage(atlasCanvas, shadowFrame.x, shadowFrame.y, 32, 32,
        -shLen / 2, -8 * scale, shLen, 16 * scale);
      ctx.globalAlpha = 0.3 + L.shadowAlpha * 0.45;
      ctx.drawImage(atlasCanvas, shadowFrame.x, shadowFrame.y, 32, 32,
        -shLen * 0.36, -5 * scale, shLen * 0.72, 10 * scale);
      ctx.restore();
      ctx.globalAlpha = 1;
      const f = this.atlas.trees[t.kind].frame;
      ctx.save();
      ctx.translate(t.x, t.y);
      if (t.h > 0.5) ctx.scale(-1, 1);
      try {
        ctx.filter = `brightness(${(0.93 + t.h * 0.14).toFixed(3)}) saturate(${(0.94 + t.h * 0.12).toFixed(3)})`;
      } catch { /* filtro é só variação; sem ele a árvore segue linda */ }
      ctx.drawImage(
        atlasCanvas, f.x, f.y, f.width, f.height,
        -w / 2, -hgt, w, hgt,
      );
      ctx.restore();
      // contorno de luz na copa (lado do sol), só amanhecer/entardecer
      if (L.dusk > 0.25) {
        ctx.fillStyle = `rgba(255,${L.bucket === 0 ? 196 : 164},96,${(L.dusk * 0.4).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(t.x - L.sunX * w * 0.3, t.y - hgt * 0.78,
          w * 0.2, hgt * 0.2, L.sunX * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    entry.texture?.destroy(true);
    entry.texture = new Texture({
      source: new CanvasSource({
        resource: canvas, scaleMode: "nearest",
        autoGenerateMipmaps: true, maxAnisotropy: 2,
        addressMode: "clamp-to-edge",
        alphaMode: "premultiply-alpha-on-upload",
      }),
    });
    entry.sprite.texture = entry.texture;
    entry.sprite.tint = 0xffffff;
    entry.bakedSig = this.chunkSig();
  }

  private chunkSig(): string {
    const s = this.state;
    // Terreno assado depende de seed/estação e da clareira ao redor
    // de obras/campos/estradas: layout novo reassenta as árvores.
    const layout = [
      ...s.buildings.map((b) => `${b.type}@${Math.round(b.x)},${Math.round(b.y)}`),
      ...s.fields.map((f) => `f@${Math.round(f.x)},${Math.round(f.y)},${Math.round(f.w)}x${Math.round(f.h)}`),
      ...s.drawings.map((d) => `${d.kind}:${d.points.length}`),
    ].join(";");
    return `${s.seedHashNum}|${s.season}|${this.light.bucket}|${Math.round(s.homeX)},${Math.round(s.homeY)}|${s.chunkOffsetX},${s.chunkOffsetY}|${layout}`;
  }

  /**
   * Mantém os chunks visíveis (+margem), assando no máximo
   * BAKE_PER_FRAME por quadro, do centro para fora. Chunk sob
   * névoa densa não assa terreno detalhado (placeholder da cor da
   * névoa) — esconde o não gerado e mantém zoom out/tela grande lisos.
   */
  updateChunks(
    viewX: number, viewY: number, viewW: number, viewH: number,
  ): void {
    this.frame++;
    const s = this.state;
    const cx0 = Math.floor((viewX + s.chunkOffsetX) / CHUNK) - 1;
    const cy0 = Math.floor((viewY + s.chunkOffsetY) / CHUNK) - 1;
    const cx1 = Math.floor((viewX + viewW + s.chunkOffsetX) / CHUNK) + 1;
    const cy1 = Math.floor((viewY + viewH + s.chunkOffsetY) / CHUNK) + 1;
    const centerX = viewX + viewW / 2;
    const centerY = viewY + viewH / 2;
    const pending: { entry: ChunkEntry; dist: number }[] = [];

    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const key = `${cx},${cy}`;
        let entry = this.chunks.get(key);
        if (!entry) {
          const sprite = this.obtainSprite();
          const fogSprite = this.obtainSprite();
          this.terrainLayer.addChild(sprite);
          this.fogLayer.addChild(fogSprite);
          entry = {
            key, cx, cy, sprite, fogSprite,
            texture: null, fogTexture: null,
            bakedSig: "", fogSig: "", lastUsed: this.frame,
          };
          this.chunks.set(key, entry);
        }
        entry.lastUsed = this.frame;
        const [ox, oy] = s.chunkOrigin(cx, cy);
        entry.sprite.position.set(ox, oy);
        entry.sprite.width = CHUNK + 1;
        entry.sprite.height = CHUNK + 1;
        entry.fogSprite.position.set(ox - 1, oy - 1);
        entry.fogSprite.width = CHUNK + 2;
        entry.fogSprite.height = CHUNK + 2;
        const dist = Math.hypot(ox + CHUNK / 2 - centerX, oy + CHUNK / 2 - centerY);
        const fogStale = entry.fogSig !== String(this.unlockVersion);
        const terrainStale = entry.bakedSig !== this.chunkSig();
        if (fogStale || terrainStale) pending.push({ entry, dist });
        if (!entry.texture) {
          // placeholder: cor do bioma/névoa, nunca buraco preto
          entry.sprite.texture = this.atlas.util.white;
          entry.sprite.tint = entry.fogTexture ? 0xb8c2c6 : 0x9db8a4;
        }
        if (!entry.fogTexture) {
          entry.fogSprite.texture = this.atlas.util.fog;
          entry.fogSprite.tint = this.light.fogTint;
          entry.fogSprite.alpha = clamp(
            this.fogAlphaAt(ox + CHUNK / 2, oy + CHUNK / 2), 0, 0.99,
          );
        } else {
          entry.fogSprite.alpha = 1; // alpha já assado no degradê
          entry.fogSprite.tint = this.light.fogTint;
        }
      }
    }

    pending.sort((a, b) => a.dist - b.dist);
    let baked = 0;
    for (const { entry } of pending) {
      if (baked >= BAKE_PER_FRAME) break;
      const [ox, oy] = s.chunkOrigin(entry.cx, entry.cy);
      const fogCenter = this.fogAlphaAt(ox + CHUNK / 2, oy + CHUNK / 2);
      if (entry.fogSig !== String(this.unlockVersion)) {
        this.bakeFog(entry);
        baked++;
        if (baked >= BAKE_PER_FRAME) break;
      }
      if (entry.bakedSig !== this.chunkSig()) {
        if (fogCenter > 0.92 && !s.explored.has(entry.key)) {
          // sob névoa densa: não assa detalhe (desempenho + mistério);
          // marca como pronto p/ esta assinatura e reassará ao recuar
          // porque unlockVersion muda -> fogStale -> volta à fila.
          entry.bakedSig = this.chunkSig();
          entry.sprite.texture = this.atlas.util.white;
          entry.sprite.tint = 0xaebbc0;
          entry.texture?.destroy(true);
          entry.texture = null;
        } else {
          this.bakeChunk(entry);
          baked++;
        }
      }
    }

    // LRU: solta chunks longe da câmera (textura + sprites p/ pool).
    if (this.chunks.size > CHUNK_CACHE_CAP) {
      const sorted = [...this.chunks.values()]
        .sort((a, b) => a.lastUsed - b.lastUsed);
      for (const entry of sorted) {
        if (this.chunks.size <= CHUNK_CACHE_CAP) break;
        if (entry.lastUsed === this.frame) continue;
        entry.texture?.destroy(true);
        entry.fogTexture?.destroy(true);
        entry.sprite.removeFromParent();
        entry.fogSprite.removeFromParent();
        entry.sprite.visible = false;
        entry.fogSprite.visible = false;
        this.freeSprites.push(entry.sprite, entry.fogSprite);
        this.chunks.delete(entry.key);
      }
    }
    // esconde quem saiu da vista mas segue em cache
    for (const entry of this.chunks.values()) {
      const visible = entry.lastUsed === this.frame;
      entry.sprite.visible = visible;
      entry.fogSprite.visible = visible;
    }
  }

  invalidateTerrain(): void {
    for (const entry of this.chunks.values()) entry.bakedSig = "";
  }

  // --------------------------------------------------- chão/território
  redrawGround(): void {
    const s = this.state;
    const g = this.groundGfx;
    g.clear();

    // Território/fronteira: véu da cor do dono + borda onde muda.
    const ownerColor = (owner: string) =>
      owner === "coroa" || owner === "1" || owner === s.kingdomName || owner === "player"
        ? 0xe8b84a
        : [0x5d6a8a, 0x7a6a9a, 0x4f8a6a, 0x3f7d8c, 0x8a7a4a][
          Math.floor(hashString(owner) * 5) % 5
        ]!;
    const claimMap = new Map<string, string>();
    for (const c of s.claims) claimMap.set(`${c.cx},${c.cy}`, c.owner);
    for (const c of s.claims) {
      const [ox, oy] = s.chunkOrigin(c.cx, c.cy);
      const color = ownerColor(c.owner);
      const mine = c.owner === "1" || c.owner === "coroa" || c.owner === "player";
      if (mine) g.rect(ox, oy, CHUNK, CHUNK).fill({ color, alpha: 0.028 });
      const edges: [string, number, number, number, number][] = [
        [`${c.cx},${c.cy - 1}`, ox, oy, ox + CHUNK, oy],
        [`${c.cx},${c.cy + 1}`, ox, oy + CHUNK, ox + CHUNK, oy + CHUNK],
        [`${c.cx - 1},${c.cy}`, ox, oy, ox, oy + CHUNK],
        [`${c.cx + 1},${c.cy}`, ox + CHUNK, oy, ox + CHUNK, oy + CHUNK],
      ];
      for (const [nk, x0, y0, x1, y1] of edges) {
        if (claimMap.get(nk) !== c.owner) {
          g.moveTo(x0, y0).lineTo(x1, y1)
            .stroke({ width: 2, color, alpha: mine ? 0.26 : 0.13 });
        }
      }
    }

    // Mundo em BLOCOS de 40 (mesma grade da construção): fundação,
    // campo/plantação, estrada, cerca, muro, praça e ponte são
    // células quadradas com chanfro luz/sombra e textura própria
    // por bloco — nada de retângulo arredondado ou faixa contínua.
    const L = this.light;
    const BLOCK = 40;
    const snapBlock = (v: number) => Math.floor(v / BLOCK) * BLOCK;
    const blockCell = (
      bx: number, by: number, base: number, light: number, dark: number,
      alpha = 1,
    ) => {
      g.rect(bx, by, BLOCK, BLOCK).fill({ color: base, alpha });
      g.rect(bx, by, BLOCK, 3).fill({ color: light, alpha: alpha * 0.9 });
      g.rect(bx, by, 3, BLOCK).fill({ color: light, alpha: alpha * 0.55 });
      g.rect(bx, by + BLOCK - 3, BLOCK, 3).fill({ color: dark, alpha: alpha * 0.9 });
      g.rect(bx + BLOCK - 3, by, 3, BLOCK).fill({ color: dark, alpha: alpha * 0.65 });
    };
    const blockRect = (
      x: number, y: number, w: number, h: number,
      base: number, light: number, dark: number, alpha = 1,
    ) => {
      for (let by = snapBlock(y); by < y + h; by += BLOCK) {
        for (let bx = snapBlock(x); bx < x + w; bx += BLOCK) {
          blockCell(bx, by, base, light, dark, alpha);
        }
      }
    };
    const longShadow = (cx: number, baseY: number, w: number, hgt: number) => {
      const dx = L.sunX * hgt * L.shadowLen * 0.9;
      const dy = 6 + L.sunY * hgt * 0.22;
      g.poly([
        cx - w / 2, baseY - 4, cx + w / 2, baseY - 4,
        cx + w / 2 + dx, baseY + dy, cx - w / 2 + dx, baseY + dy,
      ]).fill({ color: 0x14241c, alpha: 0.1 + L.shadowAlpha * 0.34 });
    };
    const foundation = (cx: number, baseY: number, w: number, d: number) => {
      const x = cx - w / 2 - 20, y = baseY - d - 12;
      longShadow(cx, baseY + 8, w + 28, d + 34);
      // Plataforma de blocos de terra/pedra sob a construção
      // (textura da construção intacta; só o chão vira bloco).
      blockRect(x, y, w + 40, d + 40, 0x9a7a4e, 0xc9a86a, 0x6e5233, 0.96);
      for (let by = snapBlock(y); by < y + d + 40; by += BLOCK) {
        for (let bx = snapBlock(x); bx < x + w + 40; bx += BLOCK) {
          const hsh = tileHash(bx / BLOCK, by / BLOCK, s.seedNum + 61);
          if (hsh > 0.55) {
            g.rect(bx + 7 + hsh * 18, by + 9 + hsh * 16, 7, 5)
              .fill({ color: 0x8d9299, alpha: 0.75 });
          }
          if (hsh < 0.3) {
            g.rect(bx + 6, by + 26, 3, 9).fill({ color: 0x5d8a46, alpha: 0.9 });
            g.rect(bx + 11, by + 23, 3, 12).fill({ color: 0x6fae4e, alpha: 0.9 });
          }
        }
      }
      // Caminho de blocos da porta para o sul.
      blockRect(cx - 20, baseY + 4, BLOCK, BLOCK, 0xc9a86a, 0xe0c48a, 0x9a7a4e, 0.95);
    };
    foundation(s.homeX, s.homeY + 28, 96, 58);
    for (const b of s.buildings) {
      const [bw, bh] = buildingSize(b.type, b.level);
      if (b.type === "curral" || b.type === "praca-fonte"
        || b.type === "canais" || b.type === "aqueduto") {
        blockRect(b.x - bw / 2, b.y - 20, bw, BLOCK,
          0x8a6a45, 0xb08d5a, 0x5d4630, 0.35);
      } else if (b.type === "muralha" || b.type === "portao-muralha") {
        blockRect(b.x - bw / 2 - 20, b.y - 20, bw + 40, BLOCK,
          0x8a7a5e, 0xb3a37e, 0x5f5340, 0.9);
      } else if (bh <= 36) {
        blockRect(b.x - 20, b.y - 20, BLOCK, BLOCK,
          0x9a7a4e, 0xc9a86a, 0x6e5233, 0.92);
      } else {
        foundation(b.x, b.y + 4, bw, Math.min(52, bh * 0.8));
      }
    }
    for (const st of s.settlements) foundation(st.x, st.y + 18, 92, 52);

    // Plantação em blocos: cada célula de 40 é um bloco de terra
    // arada com sulcos; a cultura cresce por estágio dentro do
    // bloco (muda -> talo -> espiga dourada), como no Minecraft.
    for (const f of s.fields) {
      longShadow(f.x + f.w / 2, f.y + f.h + 2, f.w, 26);
      const ready = f.stage === "pronto";
      const fallow = f.stage === "pousio" || f.stage === "vazio";
      const crop = ready ? 0xe8c84a : fallow ? 0x9a7044 : 0x6fae4e;
      const cropDark = ready ? 0xb8932e : fallow ? 0x7a5430 : 0x4c7d34;
      for (let by = snapBlock(f.y); by < f.y + f.h; by += BLOCK) {
        for (let bx = snapBlock(f.x); bx < f.x + f.w; bx += BLOCK) {
          blockCell(bx, by, 0x7a5430, 0x9a7044, 0x4e3418, 0.98);
          // sulcos do bloco
          for (let r = 0; r < 4; r++) {
            g.rect(bx + 4, by + 6 + r * 9, BLOCK - 8, 3)
              .fill({ color: 0x3a2812, alpha: 0.55 });
            g.rect(bx + 4, by + 9 + r * 9, BLOCK - 8, 2)
              .fill({ color: 0x86603a, alpha: 0.8 });
          }
          if (!fallow) {
            // 4 fileiras de cultura por bloco; altura/cor = estágio
            const tall = 5 + f.growth * 17;
            for (let r = 0; r < 4; r++) {
              for (let c = 0; c < 5; c++) {
                const hsh = tileHash(
                  bx / BLOCK * 5 + c, by / BLOCK * 4 + r, s.seedNum + 31);
                if (hsh < 0.12) continue; // falha natural na fileira
                const px = bx + 6 + c * 7;
                const py = by + 10 + r * 9;
                const hh = tall * (0.75 + hsh * 0.45);
                g.rect(px, py - hh, 3, hh).fill({ color: cropDark, alpha: 0.95 });
                g.rect(px - 2, py - hh - 3, 7, ready ? 6 : 4)
                  .fill({ color: crop, alpha: 0.95 });
                if (ready) {
                  g.rect(px - 1, py - hh - 7, 5, 4)
                    .fill({ color: 0xf6e27a, alpha: 0.95 });
                }
              }
            }
          }
        }
      }
      // postes quadrados nos cantos do canteiro
      for (const [px, py] of [[f.x, f.y], [f.x + f.w, f.y],
        [f.x, f.y + f.h], [f.x + f.w, f.y + f.h]] as const) {
        g.rect(px - 4, py - 12, 8, 16).fill({ color: 0x6e5233 });
        g.rect(px - 4, py - 12, 8, 3).fill({ color: 0xa87e52 });
      }
    }

    // Estrada/cerca/muro em blocos: células de 40 ao longo do traço.
    const roadPts: [number, number][] = [];
    for (const d of s.drawings) {
      if (d.kind.startsWith("estrada") || d.kind === "road") {
        for (const p of d.points) roadPts.push(p);
      }
    }
    const expanded: DrawingView[] = [];
    for (const d of s.drawings) {
      if (!d.kind.endsWith("-pontos")) { expanded.push(d); continue; }
      const base = d.kind.replace("-pontos", "");
      const cell = 72;
      const buckets = new Map<string, [number, number][]>();
      for (const pt of d.points.slice(0, 4000)) {
        const k = `${Math.floor(pt[0] / cell)},${Math.floor(pt[1] / cell)}`;
        const list = buckets.get(k) ?? [];
        list.push(pt);
        buckets.set(k, list);
      }
      for (const pt of d.points.slice(0, 4000)) {
        const bx = Math.floor(pt[0] / cell), by = Math.floor(pt[1] / cell);
        for (let j = -1; j <= 1; j++) {
          for (let i = -1; i <= 1; i++) {
            for (const q of buckets.get(`${bx + i},${by + j}`) ?? []) {
              const dist = Math.hypot(q[0] - pt[0], q[1] - pt[1]);
              if (dist > 4 && dist <= 68
                && (q[0] > pt[0] || (q[0] === pt[0] && q[1] > pt[1]))) {
                expanded.push({ kind: base, points: [pt, q] });
              }
            }
          }
        }
        expanded.push({ kind: `${base}-ponto`, points: [pt, pt] });
      }
    }
    const drawnBlocks = new Set<string>();
    const roadBlock = (cx: number, cy: number) => {
      const bx = snapBlock(cx), by = snapBlock(cy);
      const key = `r${bx},${by}`;
      if (drawnBlocks.has(key)) return;
      drawnBlocks.add(key);
      blockCell(bx, by, 0xc9a86a, 0xe0c48a, 0x8a6a45, 0.98);
      const hsh = tileHash(bx / BLOCK, by / BLOCK, s.seedNum + 83);
      g.rect(bx + 6 + hsh * 20, by + 8 + hsh * 18, 8, 5)
        .fill({ color: 0xa87e52, alpha: 0.85 });
      g.rect(bx + 24 - hsh * 12, by + 26 - hsh * 10, 6, 4)
        .fill({ color: 0x8d9299, alpha: 0.8 });
      // sulcos de carroça do bloco de estrada
      g.rect(bx + 4, by + 11, BLOCK - 8, 3).fill({ color: 0x9a7a4e, alpha: 0.55 });
      g.rect(bx + 4, by + 27, BLOCK - 8, 3).fill({ color: 0x9a7a4e, alpha: 0.55 });
    };
    const fenceBlock = (cx: number, cy: number, wall: boolean) => {
      const bx = snapBlock(cx), by = snapBlock(cy);
      const key = `${wall ? "w" : "f"}${bx},${by}`;
      if (drawnBlocks.has(key)) return;
      drawnBlocks.add(key);
      if (wall) {
        // bloco de muro: pedra com fiadas + ameias no topo
        blockCell(bx, by, 0x8d99a6, 0xb3bfca, 0x48525e, 1);
        g.rect(bx + 3, by + 13, BLOCK - 6, 3).fill({ color: 0x59646e, alpha: 0.9 });
        g.rect(bx + 3, by + 26, BLOCK - 6, 3).fill({ color: 0x59646e, alpha: 0.9 });
        g.rect(bx + 18, by + 3, 3, 10).fill({ color: 0x59646e, alpha: 0.8 });
        g.rect(bx + 8, by + 16, 3, 10).fill({ color: 0x59646e, alpha: 0.8 });
        g.rect(bx + 28, by + 16, 3, 10).fill({ color: 0x59646e, alpha: 0.8 });
        for (const mx of [2, 15, 28]) {
          g.rect(bx + mx, by - 8, 10, 10).fill({ color: 0x7d8288 });
          g.rect(bx + mx, by - 8, 10, 3).fill({ color: 0xb3bfca });
        }
      } else {
        // bloco de cerca: dois trilhos + postes quadrados
        g.rect(bx + 2, by + 13, BLOCK - 4, 5).fill({ color: 0xa87e52 });
        g.rect(bx + 2, by + 25, BLOCK - 4, 5).fill({ color: 0x8a6844 });
        for (const px of [4, 17, 30]) {
          g.rect(bx + px, by + 6, 7, 28).fill({ color: 0x6e5233 });
          g.rect(bx + px, by + 6, 7, 3).fill({ color: 0xa87e52 });
        }
      }
    };
    const blocksAlong = (
      pts: [number, number][], draw: (x: number, y: number) => void,
      skip?: (x: number, y: number) => boolean,
    ) => {
      for (let i = 1; i < pts.length; i++) {
        const [x0, y0] = pts[i - 1]!;
        const [x1, y1] = pts[i]!;
        const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 20));
        for (let k = 0; k <= steps; k++) {
          const x = lerp(x0, x1, k / steps);
          const y = lerp(y0, y1, k / steps);
          if (!skip?.(x, y)) draw(x, y);
        }
      }
      if (pts.length === 1) draw(pts[0]![0], pts[0]![1]);
    };
    for (const d of expanded) {
      const pts = d.points;
      if (d.kind === "estrada" || d.kind === "road") {
        blocksAlong(pts, roadBlock);
      } else if (d.kind === "estrada-ponto") {
        roadBlock(pts[0]![0], pts[0]![1]);
      } else if (d.kind === "cerca-ponto") {
        fenceBlock(pts[0]![0], pts[0]![1], false);
      } else if (d.kind === "portao") {
        const [gx, gy] = pts[0]!;
        g.rect(gx - 20, gy - 24, 10, 30).fill({ color: 0x5d4630 });
        g.rect(gx + 10, gy - 24, 10, 30).fill({ color: 0x5d4630 });
        g.rect(gx - 22, gy - 30, 44, 8).fill({ color: 0x8a6844 });
        g.rect(gx - 22, gy - 30, 44, 3).fill({ color: 0xb08d5a });
      } else if (d.kind === "praca") {
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        blockRect(Math.min(...xs), Math.min(...ys),
          Math.max(...xs) - Math.min(...xs),
          Math.max(...ys) - Math.min(...ys),
          0xc9a86a, 0xe0c48a, 0x8a6a45, 0.9);
      } else {
        const wall = d.kind === "muralha" || d.kind === "wall" || d.kind === "muro";
        // portão: bloco perto de estrada vira abertura com postes
        const gateCells = new Set<string>();
        for (const [rx, ry] of roadPts) {
          gateCells.add(`${snapBlock(rx)},${snapBlock(ry)}`);
        }
        let gateDrawn = false;
        blocksAlong(pts, (x, y) => fenceBlock(x, y, wall), (x, y) => {
          const key = `${snapBlock(x)},${snapBlock(y)}`;
          if (!gateCells.has(key)) return false;
          if (!gateDrawn) {
            gateDrawn = true;
            const bx = snapBlock(x), by = snapBlock(y);
            g.rect(bx + 1, by + 2, 9, 34).fill({ color: wall ? 0x6a6f76 : 0x5d4630 });
            g.rect(bx + BLOCK - 10, by + 2, 9, 34)
              .fill({ color: wall ? 0x6a6f76 : 0x5d4630 });
            g.rect(bx, by - 6, BLOCK, 8).fill({ color: 0x8a6844 });
          }
          return true;
        });
      }
    }
    // Ponte em blocos de tábua sobre a água.
    for (const [x, y] of s.bridgePoints) {
      const bx = snapBlock(x), by = snapBlock(y);
      blockCell(bx, by, 0xb07a42, 0xcb9a5c, 0x5f3f1f, 1);
      for (let i = 0; i < 4; i++) {
        g.rect(bx + 3, by + 4 + i * 9, BLOCK - 6, 3)
          .fill({ color: 0x6e5233, alpha: 0.9 });
      }
      g.rect(bx, by, BLOCK, 5).fill({ color: 0x5d4630 });
      g.rect(bx, by + BLOCK - 5, BLOCK, 5).fill({ color: 0x5d4630 });
    }
    this.redrawDetails();
  }

  private redrawDetails(): void {
    // Detalhes que mudam com o estado (andaime de obra, bandeira da
    // capital) num Graphics único — redesenha só em mudança de estado.
    const s = this.state;
    const g = this.detailGfx;
    g.clear();
    for (const b of s.buildings) {
      if (b.built >= 1) continue;
      const [w, h] = buildingSize(b.type, b.level);
      const x0 = b.x - w / 2 - 6, x1 = b.x + w / 2 + 2;
      const top = b.y - h - 8;
      // postes + travessas horizontais + diagonais (andaime)
      for (const pxv of [x0, x1]) {
        g.rect(pxv, top, 4.5, h + 8).fill({ color: 0x8a6a45 });
        g.rect(pxv, top, 1.8, h + 8).fill({ color: 0xb08d5a });
      }
      for (const t of [0.08, 0.45, 0.82]) {
        g.rect(x0, top + (h + 8) * t, x1 - x0 + 4.5, 3.5)
          .fill({ color: 0xa87e52 });
      }
      g.moveTo(x0 + 2, b.y).lineTo(x1 + 2, top + h * 0.45)
        .stroke({ width: 3, color: 0x96783e });
      g.moveTo(x1 + 2, b.y).lineTo(x0 + 2, top + h * 0.45)
        .stroke({ width: 3, color: 0x96783e });
      // plataforma de tábuas na altura do progresso + material ao pé
      const platY = b.y - h * (0.3 + 0.6 * b.built);
      g.rect(x0 - 3, platY, x1 - x0 + 11, 4).fill({ color: 0xb98c5e });
      g.rect(x1 + 8, b.y - 9, 13, 9).fill({ color: 0x9da2a8 });
      g.rect(x1 + 11, b.y - 16, 10, 7).fill({ color: 0xadb2b8 });
      g.circle(x0 - 6, b.y - 3, 6).fill({ color: 0x9a7044 });
    }
    // Crescimento do campo: barrinha verde/dourada na borda do
    // canteiro, legível sem abrir menu nenhum.
    for (const f of s.fields) {
      if (f.growth >= 1) continue;
      const bw = Math.min(92, Math.max(44, f.w * 0.55));
      const bx = f.x + f.w / 2 - bw / 2;
      const by = f.y - 12;
      g.roundRect(bx - 2, by - 2, bw + 4, 10, 3)
        .fill({ color: 0x10141e, alpha: 0.85 });
      g.roundRect(bx, by, Math.max(4, bw * f.growth), 6, 3)
        .fill({ color: f.growth > 0.8 ? 0xf2c14e : 0x6cc474, alpha: 0.97 });
    }
    // mastro + bandeira da Casa Central
    g.rect(s.homeX - 2, s.homeY - 118, 4, 44).fill({ color: 0x5d4630 });
    g.poly([
      s.homeX + 2, s.homeY - 118,
      s.homeX + 30, s.homeY - 110,
      s.homeX + 2, s.homeY - 101,
    ]).fill({ color: 0xe8b84a });
  }

  // -------------------------------------------------- construções
  private obtainBuilding(): BuildingSprite {
    let b = this.buildingPool.find((x) => !x.root.visible);
    if (!b) {
      if (this.buildingPool.length >= 260) {
        b = this.buildingPool[0]!;
      } else {
        const mk = (tex: Texture, ax = 0.5, ay = 1) => {
          const sp = new Sprite(tex);
          sp.anchor.set(ax, ay);
          return sp;
        };
        const root = new Container();
        const shadow = mk(this.atlas.util.shadow);
        // Corpo: sprite único do atlas (85x96, base em y=90/96),
        // textura atual intacta; rim é a MESMA textura tingida e
        // deslocada p/ o lado do sol (volume, não sprite novo).
        const rim = mk(this.atlas.buildings.casa!, 0.5, 90 / 96);
        rim.alpha = 0;
        const body = mk(this.atlas.buildings.casa!, 0.5, 90 / 96);
        const banner = mk(this.atlas.util.white, 0, 0);
        const barBg = mk(this.atlas.util.white);
        const bar = mk(this.atlas.util.white);
        root.addChild(shadow, rim, body, banner, barBg, bar);
        this.buildingSprites.addChild(root);
        b = { root, shadow, rim, body, banner, barBg, bar, sig: "", w: 56, h: 46 };
        this.buildingPool.push(b);
      }
    }
    b.root.visible = true;
    return b;
  }

  private placeBuilding(
    type: string, x: number, y: number, built: number,
    level: number, roofTint: number, scaleMul = 1,
  ): void {
    const b = this.obtainBuilding();
    const [w0, h0] = buildingSize(type, level);
    const w = w0 * scaleMul;
    const h = h0 * scaleMul;
    const sig = `${type}|${Math.round(x)},${Math.round(y)}|${built.toFixed(2)}|${level}|${roofTint}|${scaleMul}`;
    b.root.position.set(x, y);
    b.root.zIndex = y;
    b.w = w; b.h = h;
    if (sig === b.sig) return;
    b.sig = sig;
    // Sprite do atlas: a arte ocupa ~76% da largura e ~79% da
    // altura da célula; escalar p/ a pegada (w,h) encaixa a obra
    // na fundação sem esticar textura de tile.
    b.body.texture = this.atlas.buildings[type] ?? this.atlas.buildings.casa!;
    b.rim.texture = b.body.texture;
    const grow = built >= 1 ? 1 : 0.38 + 0.62 * built;
    b.body.position.set(0, 0);
    b.body.width = w * 1.3;
    b.body.height = h * 1.26 * grow;
    b.rim.width = b.body.width;
    b.rim.height = b.body.height;
    // Em obra: silhueta sobe com o progresso, cor de canteiro
    // (andaime + barra completam a leitura "construindo").
    b.body.tint = built >= 1 ? 0xffffff : 0xcbb59a;
    b.body.alpha = built >= 1 ? 1 : 0.92;
    // Bandeira da cor do dono na Casa Central/vilas vizinhas.
    b.banner.visible = scaleMul !== 1 && built >= 1;
    if (b.banner.visible) {
      // mastro reaproveita o fundo da barra (ocioso quando pronta)
      b.barBg.visible = true;
      b.barBg.position.set(0, -h * 0.8);
      b.barBg.width = 3; b.barBg.height = h * 0.36;
      b.barBg.tint = 0x5d4630; b.barBg.alpha = 1;
      b.banner.position.set(1.5, -h * 1.16);
      b.banner.width = Math.max(10, w * 0.22);
      b.banner.height = Math.max(6, h * 0.13);
      b.banner.tint = roofTint;
      b.banner.alpha = 0.95;
    }
    b.bar.visible = built < 1;
    if (built < 1) b.barBg.visible = true;
    else if (!b.banner.visible) b.barBg.visible = false;
    if (built < 1) {
      // Barra de progresso em tempo real sobre a obra: trilho
      // escuro com moldura clara implícita e preenchimento
      // verde->dourado conforme aproxima da conclusão.
      b.barBg.position.set(0, -h - 13);
      b.barBg.width = w + 4; b.barBg.height = 10;
      b.barBg.tint = 0x10141e; b.barBg.alpha = 0.88;
      b.bar.position.set(-w / 2 + (w * built) / 2, -h - 13);
      b.bar.width = Math.max(4, w * built);
      b.bar.height = 6;
      b.bar.tint = built > 0.8 ? 0xf2c14e : 0x6cc474;
      b.bar.alpha = 1;
    }
    b.root.alpha = 1;
  }

  private redrawBuildings(): void {
    for (const b of this.buildingPool) b.root.visible = false;
    const s = this.state;
    // Casa Central (cresce com o tier/era)
    const tier = clamp(Math.floor(num(s.raw.tier ?? s.raw.era, 0)), 0, 6);
    this.placeBuilding(
      "casa", s.homeX, s.homeY + 26, 1, 1 + Math.min(2, tier),
      0xc05a34, 1.55 + tier * 0.13,
    );
    for (const b of s.buildings) {
      if (this.fogAlphaAt(b.x, b.y) > 0.9) continue; // sob névoa densa
      this.placeBuilding(
        b.type, b.x, b.y, b.built, b.level,
        ROOF_COLORS[b.type] ?? 0xb45f3c,
      );
    }
    // Vilas/reinos vizinhos: casinhas agrupadas + telhado da cor deles
    for (const st of s.settlements) {
      if (this.fogAlphaAt(st.x, st.y) > 0.9) continue;
      this.placeBuilding("casa", st.x, st.y + 14, 1, 2, st.color, 1.15);
      this.placeBuilding("casa", st.x - 52, st.y + 30, 1, 1, st.color, 0.9);
      this.placeBuilding("casa", st.x + 54, st.y + 32, 1, 1, st.color, 0.85);
    }
    this.buildingSprites.sortableChildren = true;
    this.applyBuildingLight();
  }

  private redrawLabels(scale: number): void {
    const s = this.state;
    const items: { x: number; y: number; text: string; size: number }[] = [];
    if (s.kingdomName) {
      items.push({ x: s.homeX, y: s.homeY - 132, text: s.kingdomName, size: 17 });
    }
    if (scale < 1.15) {
      for (const st of s.settlements) {
        if (!st.name || this.fogAlphaAt(st.x, st.y) > 0.85) continue;
        items.push({ x: st.x, y: st.y - 58, text: st.name, size: 15 });
      }
    }
    items.slice(0, 24).forEach((it, i) => {
      let t = this.labelPool[i];
      if (!t) {
        t = new Text({
          text: "", resolution: 2,
          style: {
            fontFamily: "system-ui, sans-serif", fontSize: 16,
            fontWeight: "700", fill: 0xfff6e0,
            stroke: { color: 0x2e2118, width: 4, alpha: 0.75 },
          },
        });
        t.anchor.set(0.5);
        this.labelLayer.addChild(t);
        this.labelPool.push(t);
      }
      if (t.text !== it.text) t.text = it.text;
      const fs = it.size / Math.max(0.45, scale) * 0.9;
      if (Math.abs(t.style.fontSize - fs) > 0.6) t.style.fontSize = fs;
      t.position.set(it.x, it.y);
      t.visible = true;
    });
    for (let i = items.length; i < this.labelPool.length; i++) {
      this.labelPool[i]!.visible = false;
    }
  }

  /** State novo do Rust: recalcula desbloqueio, chão, obras. */
  onState(state: unknown): void {
    const prevSeason = this.state.season;
    const prevSeed = this.state.seedHashNum;
    this.state.update(state);
    this.rebuildUnlock();
    if (this.state.season !== prevSeason || this.state.seedHashNum !== prevSeed) {
      this.invalidateTerrain();
    }
    this.redrawGround();
    this.redrawBuildings();
    const s = this.state;
    this.jobBag = [];
    for (const [job, n] of s.jobs) {
      const share = Math.round((n / Math.max(1, s.pop)) * 40);
      for (let i = 0; i < share; i++) this.jobBag.push(JOB_COLORS[job] ?? 0x9a8a72);
    }
    if (this.jobBag.length === 0) this.jobBag.push(0x9a8a72, 0x7a9a3c, 0xb07a3c);
  }

  // ----------------------------------------------------- entidades
  /**
   * NPC quadrado simples andando (derivado de pop/empregos),
   * animais menores que humanos (rebanho do cercado) e brilho de
   * tochas — ParticleContainers do atlas único, teto por zoom,
   * pools fixos: nenhum objeto novo por quadro.
   */
  updateEntities(
    time: number, scale: number, nightAlpha: number, hour = 9,
    viewX: number, viewY: number, viewW: number, viewH: number,
  ): void {
    const s = this.state;
    const white = this.atlas.util.white;
    const inView = (x: number, y: number, m = 90) =>
      x > viewX - m && x < viewX + viewW + m
      && y > viewY - m && y < viewY + viewH + m;

    // NPCs com rotina: casa -> trabalho real -> almoço -> retorno ->
    // descanso. Rota A* do Rust evita água/prédio/cerca (ponte passa).
    // Sem rota: fica em casa/praça, nunca anda em círculo nem nada.
    const npcCap = scale < 0.5 ? 42 : scale < 0.85 ? 95 : 165;
    const cohorts = s.cohorts.length ? s.cohorts : [{role:"famílias",count:s.pop,home:[s.homeX,s.homeY+78] as [number,number],mood:s.needs.mood,activity:"rotina",schedule:{wake:6,work:7,lunch:12,end:18,sleep:22}}];
    const totalCohort = Math.max(1, cohorts.reduce((a,c)=>a+c.count,0));
    const npcCount = Math.min(npcCap, Math.max(1, Math.floor(totalCohort)));
    const routeFor = (role:string, idx:number) => {
      const matches=s.navRoutes.filter(r=>r.role===role);
      return matches.length ? matches[idx % matches.length] : null;
    };
    const pointOnPath=(path:[number,number][],dist:number):[number,number]=>{
      let acc=0;
      for(let k=1;k<path.length;k++){const [ax,ay]=path[k-1]!;const [bx,by]=path[k]!;const seg=Math.hypot(bx-ax,by-ay);if(acc+seg>=dist){const f=seg? (dist-acc)/seg:0;return[ax+(bx-ax)*f,ay+(by-ay)*f];}acc+=seg;}
      return path[path.length-1]!;
    };
    let drawnNpc=0;
    for (let ci=0; ci<cohorts.length && drawnNpc<npcCount; ci++) {
      const cohort=cohorts[ci]!;
      const share=Math.max(cohort.count>0?1:0, Math.round(npcCount*cohort.count/totalCohort));
      const route=routeFor(cohort.role,ci);
      for(let j=0;j<share && drawnNpc<npcCount;j++,drawnNpc++){
        const i=drawnNpc;
        const h1=tileHash(i,17,s.seedNum), h2=tileHash(i,29,s.seedNum);
        const sch=cohort.schedule;
        const jitter=(h1-0.5)*0.7;
        const hh=hour+jitter;
        const danger=s.danger || cohort.activity==="abrigo";
        const night=hh>=sch.sleep || hh<sch.wake;
        if(night && cohort.role!=="soldados" && j%5!==0) continue; // dormindo em casa
        let x=cohort.home[0]+(h1-0.5)*22, y=cohort.home[1]+(h2-0.5)*14;
        let moving=false;
        if(route && !danger && !night){
          const total=Math.max(1,route.length);
          const travelH=clamp(total/2600,0.25,1.1);
          let frac:number|null=null; // 0 casa, 1 trabalho
          if(hh>=sch.work && hh<sch.work+travelH) frac=(hh-sch.work)/travelH;
          else if(hh>=sch.work+travelH && hh<sch.lunch) frac=1;
          else if(hh>=sch.lunch && hh<sch.lunch+travelH) frac=1-(hh-sch.lunch)/travelH;
          else if(hh>=sch.lunch+travelH && hh<sch.lunch+1) frac=0;
          else if(hh>=sch.lunch+1 && hh<sch.lunch+1+travelH) frac=(hh-sch.lunch-1)/travelH;
          else if(hh>=sch.lunch+1+travelH && hh<sch.end) frac=1;
          else if(hh>=sch.end && hh<sch.end+travelH) frac=1-(hh-sch.end)/travelH;
          else if(hh>=sch.end+travelH) frac=0;
          if(frac!==null){
            const eased=frac*frac*(3-2*frac);
            [x,y]=pointOnPath(route.path,total*eased);
            moving=frac>0.02&&frac<0.98;
            if(frac>=0.98){
              // trabalhando no destino: passos curtos entre pontos da
              // tarefa (campo/margem/veio/portão), sem órbita.
              const task=Math.floor(time*0.35+h1*8)%4;
              x+=(task-1.5)*7; y+=((task%2)-0.5)*8;
              moving=task%2===0;
            }
            // deslocamento lateral mínimo; se cairia em água/prédio, volta à rota
            const lx=x+(h2-0.5)*5, ly=y+(h1-0.5)*4;
            const inBuilding=s.buildings.some(b=>Math.abs(b.x-lx)<30&&Math.abs(b.y-ly)<24);
            if(!this.isWaterAt(lx,ly)&&!inBuilding){x=lx;y=ly;}
          }
        } else if(danger){
          // clima/perigo: abrigo em casa/capital, soldados patrulham rota
          if(cohort.role==="soldados"&&route){const phase=(time*18+h1*route.length)%Math.max(1,route.length);[x,y]=pointOnPath(route.path,phase);moving=true;}
        }
        if(this.isWaterAt(x,y)) continue; // nunca NPC na água
        if(!inView(x,y)||this.fogAlphaAt(x,y)>0.85) continue;
        const moodSpeed=0.65+cohort.mood/160;
        const swing=moving?Math.sin(time*7*moodSpeed+i*1.7)*3.2:0;
        const bob=moving?Math.abs(Math.sin(time*7*moodSpeed+i*1.7))*1.6:0;
        const child=cohort.role==="famílias"&&j%5===0;
        const elder=cohort.role==="famílias"&&j%11===0;
        const hs=child?0.68:elder?0.9:1;
        const body=JOB_COLORS[cohort.role]??this.jobBag[i%this.jobBag.length]!;
        const L=this.light;
        put(this.shadowPool,this.atlas.util.shadow,x+L.sunX*11*L.shadowLen,y+2+L.sunY*4,(17+15*L.shadowLen)*hs,7,0xffffff,0.4+L.shadowAlpha);
        put(this.npcPool,white,x+2.9*hs,y-11*hs-bob,3.4*hs,9*hs,0x141c26,0.28);
        put(this.npcPool,white,x-2.6*hs+swing*0.5,y-3.5*hs,3.6*hs,7*hs,0x4e4234,1);
        put(this.npcPool,white,x+2.6*hs-swing*0.5,y-3.5*hs,3.6*hs,7*hs,0x3e3428,1);
        put(this.npcPool,white,x,y-11*hs-bob,9.5*hs,9*hs,body,1);
        put(this.npcPool,white,x,y-19*hs-bob,7.6*hs,7.6*hs,0xe8b88a,1);
        put(this.npcPool,white,x,y-23.4*hs-bob,9*hs,3.2*hs,i%4===0?0xd9ba6a:0x5d4630,1);
        if(L.dusk>0.2) put(this.npcPool,white,x-L.sunX*3.6*hs,y-15*hs-bob,2.2*hs,13*hs,0xffb45e,L.dusk*0.5);
        if(night||danger) put(this.glowPool,this.atlas.util.glow,x,y-14,34,34,0xffb45e,0.28);
      }
    }
    flushPool(this.npcPool);

    // Animais do rebanho (só cercado: perto de curral/capital)
    const animalCap = scale < 0.5 ? 26 : scale < 0.85 ? 64 : 108;
    const corral = s.buildings.find(
      (b) => b.type === "curral" || b.type === "estabulo",
    );
    const ax0 = corral ? corral.x : s.homeX + 150;
    const ay0 = corral ? corral.y + 54 : s.homeY + 118;
    let drawn = 0;
    for (const [species, count] of s.herds) {
      const style = ANIMAL_STYLE[species] ?? { color: 0xcbb894, w: 13, h: 9 };
      const n = Math.min(count, Math.ceil(animalCap / Math.max(1, s.herds.length)));
      for (let i = 0; i < n && drawn < animalCap; i++, drawn++) {
        const h1 = tileHash(i * 3 + drawn, 41, s.seedNum);
        const h2 = tileHash(i * 5 + drawn, 53, s.seedNum);
        const t = time * (0.05 + h2 * 0.05) + h1 * 30;
        let x: number, y: number;
        if (s.penPoints.length > 0) {
          // Só dentro do cercado fechado: passeia entre pontos internos.
          const pts = s.penPoints;
          const a = pts[Math.floor(h1 * pts.length) % pts.length]!;
          const b = pts[Math.floor(h2 * pts.length) % pts.length]!;
          const f = 0.5 + 0.5 * Math.sin(t);
          x = a[0] + (b[0] - a[0]) * f;
          y = a[1] + (b[1] - a[1]) * f;
        } else {
          x = ax0 + Math.sin(t) * (34 + h1 * 66) + (h2 - 0.5) * 30;
          y = ay0 + Math.cos(t * 0.9) * (18 + h2 * 34);
        }
        if (!inView(x, y) || this.fogAlphaAt(x, y) > 0.85) continue;
        const graze = Math.sin(time * 0.6 + i * 2.1) > 0.45;
        const flip = Math.cos(t) < 0 ? -1 : 1;
        put(this.shadowPool, this.atlas.util.shadow,
          x + this.light.sunX * 9 * this.light.shadowLen, y + 2,
          style.w * (1.15 + this.light.shadowLen * 0.8), 6,
          0xffffff, 0.38 + this.light.shadowAlpha);
        put(this.animalPool, white, x - style.w * 0.32, y - 2.5, 3, 5, 0x5d4a34, 1);
        put(this.animalPool, white, x + style.w * 0.32, y - 2.5, 3, 5, 0x5d4a34, 1);
        put(this.animalPool, white, x, y - style.h * 0.72, style.w, style.h * 0.82, style.color, 1);
        put(this.animalPool, white,
          x + flip * style.w * 0.62, y - style.h * (graze ? 0.42 : 0.95),
          style.w * 0.42, style.h * 0.55, style.color, 1);
      }
    }
    flushPool(this.animalPool);
    flushPool(this.shadowPool);

    // Tochas: brilho quente tremulante à noite (capital/obras/estrada)
    if (nightAlpha > 0.1) {
      const torchCap = scale < 0.5 ? 30 : 84;
      let ti = 0;
      const torch = (x: number, y: number) => {
        if (ti >= torchCap || !inView(x, y, 160)) return;
        if (this.fogAlphaAt(x, y) > 0.85) return;
        const flicker = 0.86 + Math.sin(time * 9 + ti * 2.4) * 0.1
          + Math.sin(time * 23 + ti) * 0.05;
        const r = 74 * flicker * clamp(nightAlpha + 0.25, 0, 1);
        put(this.glowPool, this.atlas.util.glow, x, y - 16, r * 2, r * 2, 0xffb45e, 0.5);
        put(this.glowPool, this.atlas.util.disc, x, y - 16, 7, 9, 0xffd97a, 0.95);
        ti++;
      };
      torch(s.homeX - 52, s.homeY + 30);
      torch(s.homeX + 52, s.homeY + 30);
      for (const b of s.buildings) torch(b.x + 24, b.y - 6);
      for (const d of s.drawings) {
        if (!d.kind.startsWith("estrada") && d.kind !== "road") continue;
        const step = d.kind.endsWith("-pontos") ? 7 : 3;
        for (let i = 0; i < d.points.length; i += step) {
          torch(d.points[i]![0] + 16, d.points[i]![1] - 8);
        }
      }
    }
    flushPool(this.glowPool);
    this.redrawLabels(scale);
  }

  /**
   * Correnteza leve: brilhos andando sobre a água do worldgen
   * (oceano/rio de isWaterAt), grade com teto de amostras por
   * quadro — nunca sobre rio inventado pela apresentação.
   */
  updateWater(
    time: number, scale: number,
    viewX: number, viewY: number, viewW: number, viewH: number,
  ): void {
    if (time - this.waterAt < 1 / 14) return; // ~14fps basta p/ água
    this.waterAt = time;
    const g = this.waterGfx;
    g.clear();
    if (scale < 0.42) return;
    // passo cresce com a vista: no máximo ~22x16 amostras
    const step = Math.max(56, viewW / 22, viewH / 16);
    const x0 = Math.floor(viewX / step) * step;
    const y0 = Math.floor(viewY / step) * step;
    for (let y = y0; y < viewY + viewH + step; y += step) {
      for (let x = x0; x < viewX + viewW + step; x += step) {
        const h = tileHash(
          Math.floor(x / step), Math.floor(y / step), this.state.seedNum + 77,
        );
        const px = x + h * step * 0.6 + Math.sin(time * 1.3 + h * 9) * 5;
        const py = y + ((h * 7) % 1) * step * 0.6
          + ((time * 22 + h * step) % (step * 0.5));
        if (!this.isWaterAt(px, py)) continue;
        if (this.fogAlphaAt(px, py) > 0.8) continue;
        const L = this.light;
        const glint = Math.pow(Math.abs(Math.sin(time * 2.1 + h * 21)), 3);
        const alpha = 0.16 + 0.5 * glint * (0.35 + L.dusk + L.warm * 0.4);
        const sunTint = L.night > 0.5 ? 0xbdd4ff
          : L.dusk > 0.3 ? 0xffc98a : 0xffffff;
        // Brilho/correnteza em retângulos alinhados ao bloco de 40:
        // a água também lê como grade de blocos, sem traço diagonal.
        const bx = Math.floor(px / 40) * 40;
        const by = Math.floor(py / 40) * 40;
        g.rect(bx + 5, by + 9, 18 + glint * 10, 3)
          .fill({ color: sunTint, alpha });
        g.rect(bx + 12, by + 20, 14, 3)
          .fill({ color: 0xbdeaf7, alpha: alpha * 0.75 });
        const drift = Math.floor(((time * 14 + h * 40) % 18) / 6) * 6;
        g.rect(bx + 7 + drift, by + 30, 12, 3)
          .fill({ color: 0xd8f2ff, alpha: 0.2 + glint * 0.2 });
        if (!this.isWaterAt(px, py - 26) || !this.isWaterAt(px - 26, py)) {
          const foam = 0.3 + 0.3 * Math.sin(time * 1.8 + h * 17);
          g.rect(bx + 3, by + 3, 34, 3)
            .fill({ color: 0xffffff, alpha: Math.max(0.08, foam) });
        }
      }
    }
  }
}

// --------------------------------- tela inicial/criação cinematográfica
// Cena nova do zero, desenhada em Pixi sobre a UI existente: céu em
// degradê índigo->brasa, sol baixo com raios, três cordilheiras em
// parallax com névoa entre elas, rio espelhando o sol, castelo em
// silhueta com janelas acesas, colina de pinheiros no primeiro
// plano, brasas/vagalumes subindo e pássaros ao longe. Câmera com
// deriva lenta; na criação a cena aproxima (dolly) e escurece p/ o
// formulário respirar. Estático redesenha no resize; por quadro só
// parallax + Graphics dinâmico (chamas, brasas, brilho do rio).

class CinematicScene {
  readonly container = new Container();
  private far = new Graphics();
  private mid = new Graphics();
  private near = new Graphics();
  private dyn = new Graphics();
  private torches: [number, number][] = [];
  private sig = "";
  private w = 0;
  private h = 0;
  private mode: "home" | "create" = "home";
  private zoom = 1;

  constructor() {
    this.container.addChild(this.far, this.mid, this.near, this.dyn);
    this.container.eventMode = "none";
    this.container.visible = false;
  }

  setMode(mode: "home" | "create"): void { this.mode = mode; }

  draw(w: number, h: number): void {
    const sig = `${Math.round(w)}x${Math.round(h)}`;
    if (sig === this.sig) return;
    this.sig = sig;
    this.w = w; this.h = h;
    const horizon = h * 0.66;
    const cx = w / 2;
    const u = clamp(Math.min(w, h) / 400, 0.7, 1.7);
    const ridge = (g: Graphics, base: number, amp: number,
      color: number, alpha: number, salt: number) => {
      const pts: number[] = [-80, horizon + 6];
      for (let x = -80; x <= w + 80; x += 26) {
        const n = tileHash(Math.floor(x / 130), salt, 811)
          + tileHash(Math.floor(x / 47), salt + 3, 811) * 0.45;
        pts.push(x, base - n * amp);
      }
      pts.push(w + 80, horizon + 6);
      g.poly(pts).fill({ color, alpha });
    };
    const pine = (g: Graphics, x: number, y: number, s: number,
      color: number, alpha = 1) => {
      g.rect(x - 1.6 * s, y - 9 * s, 3.2 * s, 9 * s).fill({ color, alpha });
      for (let i = 0; i < 3; i++) {
        const tw = (17 - i * 4.4) * s, ty = y - (8 + i * 10) * s;
        g.poly([x - tw / 2, ty, x, ty - 15 * s, x + tw / 2, ty])
          .fill({ color, alpha });
      }
    };

    // --- fundo: céu, estrelas, sol com raios, cordilheira distante
    const f = this.far;
    f.clear();
    const sky: [number, number, number][] = [
      [0x0d, 0x14, 0x33], [0x27, 0x2a, 0x52], [0x5c, 0x3a, 0x5e],
      [0xb0, 0x55, 0x4e], [0xf2, 0x8f, 0x4e], [0xff, 0xc9, 0x7a],
    ];
    const bands = 56;
    for (let i = 0; i < bands; i++) {
      const t = i / (bands - 1);
      const seg = Math.min(sky.length - 2, Math.floor(t * (sky.length - 1)));
      const fr = t * (sky.length - 1) - seg;
      const a = sky[seg]!, b = sky[seg + 1]!;
      const c = (Math.round(lerp(a[0], b[0], fr)) << 16)
        | (Math.round(lerp(a[1], b[1], fr)) << 8)
        | Math.round(lerp(a[2], b[2], fr));
      f.rect(-90, (horizon * i) / bands, w + 180, horizon / bands + 1)
        .fill({ color: c });
    }
    for (let i = 0; i < 90; i++) {
      const sx = tileHash(i, 7, 31) * (w + 120) - 60;
      const sy = tileHash(i, 13, 31) * horizon * 0.42;
      f.circle(sx, sy, 0.7 + tileHash(i, 17, 31) * 1.1).fill({
        color: 0xfff3d8,
        alpha: 0.75 * (1 - sy / (horizon * 0.42)),
      });
    }
    // lua fina no canto
    f.circle(w * 0.85, h * 0.13, 15 * u).fill({ color: 0xf4ecd8, alpha: 0.9 });
    f.circle(w * 0.85 + 8 * u, h * 0.13 - 4 * u, 13 * u)
      .fill({ color: 0x1c2447, alpha: 0.92 });
    const sunX = cx - w * 0.16, sunY = horizon - 30 * u;
    for (let i = 0; i < 9; i++) { // raios de deus
      const ang = -Math.PI * 0.86 + i * 0.21;
      const len = (300 + tileHash(i, 3, 97) * 260) * u;
      f.poly([
        sunX, sunY,
        sunX + Math.cos(ang - 0.028) * len, sunY + Math.sin(ang - 0.028) * len,
        sunX + Math.cos(ang + 0.028) * len, sunY + Math.sin(ang + 0.028) * len,
      ]).fill({ color: 0xffc98a, alpha: 0.05 });
    }
    for (const [r, a] of [[230, 0.07], [165, 0.1], [112, 0.15], [72, 0.2]] as const) {
      f.circle(sunX, sunY, r * u).fill({ color: 0xffb45e, alpha: a });
    }
    f.circle(sunX, sunY, 40 * u).fill({ color: 0xffe3a1 });
    f.circle(sunX, sunY, 33 * u).fill({ color: 0xfff6d8 });
    ridge(f, horizon - 96 * u, 120 * u, 0x3c3a5e, 0.88, 5);
    // névoa entre cordilheiras
    for (let i = 0; i < 7; i++) {
      f.ellipse(tileHash(i, 41, 67) * w, horizon - (58 + i * 7) * u,
        (150 + tileHash(i, 43, 67) * 190) * u, 13 * u)
        .fill({ color: 0xf2c9a8, alpha: 0.13 });
    }
    ridge(f, horizon - 52 * u, 84 * u, 0x2e3350, 0.96, 9);

    // --- meio: vale, rio espelhado, castelo, vila, pinheiros
    const m = this.mid;
    m.clear();
    m.rect(-90, horizon, w + 180, h - horizon).fill({ color: 0x1a2b22 });
    ridge(m, horizon + 26 * u, 44 * u, 0x22382a, 1, 14);
    // rio vindo do sol até o primeiro plano
    m.poly([
      sunX - 15 * u, horizon + 2, sunX + 15 * u, horizon + 2,
      cx - 30 * u, h, cx - 150 * u, h,
    ]).fill({ color: 0x2c4a66, alpha: 0.95 });
    m.poly([
      sunX - 6 * u, horizon + 2, sunX + 6 * u, horizon + 2,
      cx - 74 * u, h, cx - 112 * u, h,
    ]).fill({ color: 0xf2a65e, alpha: 0.5 });
    // castelo em silhueta (direita do sol), janelas acesas
    const sil = 0x14182b, silL = 0x20263f;
    const base = horizon + 8 * u;
    const kx = cx + w * 0.13;
    const tower = (tx: number, tw: number, th: number, roof: number) => {
      m.rect(tx - tw / 2, base - th, tw, th).fill({ color: sil });
      m.rect(tx - tw / 2, base - th, tw * 0.3, th).fill({ color: silL });
      for (let i = 0; i < 4; i++) {
        m.rect(tx - tw / 2 + i * (tw / 4) + 2, base - th - 8 * u,
          tw / 4 - 4, 9 * u).fill({ color: sil });
      }
      m.poly([tx - tw * 0.64, base - th - 7 * u, tx,
        base - th - 7 * u - roof, tx + tw * 0.64, base - th - 7 * u])
        .fill({ color: 0x3d2430 });
      for (const wy of [24, 54, 84]) {
        if (wy * u > th - 22 * u) continue;
        m.roundRect(tx - 4 * u, base - th + wy * u, 8 * u, 12 * u, 4 * u)
          .fill({ color: 0xffd97a, alpha: 0.95 });
      }
    };
    m.rect(kx - 190 * u, base - 54 * u, 380 * u, 54 * u).fill({ color: sil });
    for (let i = 0; i < 14; i++) {
      m.rect(kx - 190 * u + i * 28 * u + 3, base - 64 * u, 14 * u, 11 * u)
        .fill({ color: sil });
    }
    tower(kx - 178 * u, 46 * u, 104 * u, 40 * u);
    tower(kx + 178 * u, 46 * u, 104 * u, 40 * u);
    tower(kx - 84 * u, 56 * u, 152 * u, 52 * u);
    tower(kx + 84 * u, 56 * u, 152 * u, 52 * u);
    m.rect(kx - 66 * u, base - 138 * u, 132 * u, 138 * u).fill({ color: sil });
    m.rect(kx - 66 * u, base - 138 * u, 40 * u, 138 * u).fill({ color: silL });
    for (let i = 0; i < 6; i++) {
      m.rect(kx - 66 * u + i * 22 * u + 3, base - 149 * u, 15 * u, 12 * u)
        .fill({ color: sil });
    }
    m.rect(kx - 2 * u, base - 196 * u, 4 * u, 50 * u).fill({ color: 0x0d1020 });
    m.poly([kx + 2 * u, base - 196 * u, kx + 40 * u, base - 186 * u,
      kx + 2 * u, base - 175 * u]).fill({ color: 0xf07d1a });
    for (const [wx, wy] of [[-46, -112], [-14, -120], [20, -112], [46, -98],
      [-32, -78], [8, -84], [38, -62], [-50, -48], [0, -40]] as const) {
      m.roundRect(kx + wx * u, base + wy * u, 8.5 * u, 13 * u, 4 * u)
        .fill({ color: 0xffd97a, alpha: 0.95 });
    }
    m.roundRect(kx - 21 * u, base - 52 * u, 42 * u, 52 * u, 18 * u)
      .fill({ color: 0x0a0c18 });
    m.roundRect(kx - 13 * u, base - 43 * u, 26 * u, 43 * u, 11 * u)
      .fill({ color: 0xa86a2e, alpha: 0.9 });
    // casinhas da vila com telhado e janela acesa
    for (let i = 0; i < 9; i++) {
      const hx = kx - 250 * u + i * 62 * u + (tileHash(i, 51, 83) - 0.5) * 22 * u;
      const hy = base + (16 + tileHash(i, 53, 83) * 26) * u;
      const hs = (0.75 + tileHash(i, 57, 83) * 0.5) * u;
      if (Math.abs(hx - kx) < 120 * u) continue;
      m.rect(hx - 17 * hs, hy - 20 * hs, 34 * hs, 20 * hs).fill({ color: 0x1c2036 });
      m.poly([hx - 21 * hs, hy - 20 * hs, hx, hy - 36 * hs, hx + 21 * hs, hy - 20 * hs])
        .fill({ color: 0x452a30 });
      m.rect(hx - 4 * hs, hy - 14 * hs, 7 * hs, 8 * hs)
        .fill({ color: 0xffd97a, alpha: 0.92 });
    }
    for (let i = 0; i < 26; i++) {
      const px = -60 + tileHash(i, 61, 89) * (w + 120);
      const py = horizon + (8 + tileHash(i, 67, 89) * 60) * u;
      if (Math.abs(px - kx) < 210 * u && py < base + 30 * u) continue;
      pine(m, px, py, (0.8 + tileHash(i, 71, 89) * 0.9) * u, 0x16281e);
    }
    // tochas do portão (chama dinâmica)
    this.torches = [];
    for (const fx of [-34, 34] as const) {
      const tx = kx + fx * u, ty = base - 34 * u;
      m.rect(tx - 2.5 * u, ty + 5 * u, 5 * u, 30 * u).fill({ color: 0x2c1e14 });
      m.rect(tx - 5.5 * u, ty + 1 * u, 11 * u, 7 * u).fill({ color: 0x452a30 });
      this.torches.push([tx, ty]);
    }

    // --- perto: colina escura, pinheiros grandes, caminho
    const n = this.near;
    n.clear();
    const fgY = h * 0.86;
    const pts: number[] = [-90, h + 4];
    for (let x = -90; x <= w + 90; x += 30) {
      pts.push(x, fgY - tileHash(Math.floor(x / 150), 23, 907) * 34 * u
        - Math.sin((x / w) * Math.PI) * 10 * u);
    }
    pts.push(w + 90, h + 4);
    n.poly(pts).fill({ color: 0x0d1a12 });
    n.poly([kx - 16 * u, base + 4, kx + 16 * u, base + 4,
      cx + 70 * u, h, cx - 10 * u, h])
      .fill({ color: 0x4a3826, alpha: 0.55 });
    for (let i = 0; i < 15; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const px = cx + side * (w * 0.3 + tileHash(i, 73, 911) * w * 0.26);
      const py = h - tileHash(i, 79, 911) * h * 0.1;
      pine(n, px, py, (1.7 + tileHash(i, 83, 911) * 1.5) * u, 0x08130c);
    }
    pine(n, 26 * u, h + 2, 3.1 * u, 0x060f09);
    pine(n, w - 26 * u, h + 2, 3.1 * u, 0x060f09);
    this.dyn.clear();
  }

  /** Parallax + chamas, brasas, brilho do rio e pássaros. */
  update(time: number): void {
    if (!this.container.visible) return;
    const target = this.mode === "create" ? 1.09 : 1;
    this.zoom = lerp(this.zoom, target, 0.045);
    const drift = Math.sin(time * 0.07) * 9;
    const cx = this.w / 2, cy = this.h * 0.62;
    const place = (g: Graphics, depth: number) => {
      g.scale.set(this.zoom);
      g.position.set(
        cx - cx * this.zoom + drift * depth,
        cy - cy * this.zoom + Math.cos(time * 0.05) * 3 * depth,
      );
    };
    place(this.far, 0.25);
    place(this.mid, 0.6);
    place(this.near, 1.15);
    place(this.dyn, 0.6);
    const g = this.dyn;
    g.clear();
    const u = clamp(Math.min(this.w, this.h) / 400, 0.7, 1.7);
    const horizon = this.h * 0.66;
    // brilho tremulante no rio
    for (let i = 0; i < 16; i++) {
      const t = (tileHash(i, 97, 919) + time * 0.03) % 1;
      const ry = horizon + 6 + t * (this.h - horizon - 12);
      const rx = lerp(cx - this.w * 0.16, cx - 92 * u, t)
        + (tileHash(i, 101, 919) - 0.5) * (10 + t * 46) * u;
      const a = 0.14 + 0.3 * Math.abs(Math.sin(time * 2.4 + i * 2.7));
      g.moveTo(rx - (5 + t * 13) * u, ry).lineTo(rx + (5 + t * 13) * u, ry)
        .stroke({ width: 2, color: 0xffc98a, alpha: a });
    }
    // chamas das tochas do portão
    this.torches.forEach(([x, y], i) => {
      const fl = 0.88 + Math.sin(time * 9 + i * 2.4) * 0.1
        + Math.sin(time * 23 + i * 5) * 0.05;
      g.circle(x, y, 30 * u * fl).fill({ color: 0xffb45e, alpha: 0.15 });
      g.circle(x, y, 16 * u * fl).fill({ color: 0xffc873, alpha: 0.22 });
      const sway = Math.sin(time * 6 + i * 1.9) * 2 * u;
      g.poly([x - 5.5 * u, y + 4 * u, x + sway, y - 14 * u * fl, x + 5.5 * u, y + 4 * u])
        .fill({ color: 0xf28a3c, alpha: 0.95 });
      g.poly([x - 2.8 * u, y + 3 * u, x + sway * 0.6, y - 8.5 * u * fl, x + 2.8 * u, y + 3 * u])
        .fill({ color: 0xffd97a });
    });
    // brasas/vagalumes subindo na colina
    for (let i = 0; i < 42; i++) {
      const seed = tileHash(i, 103, 929);
      const rise = (seed + time * (0.012 + seed * 0.02)) % 1;
      const ex = tileHash(i, 107, 929) * this.w
        + Math.sin(time * 0.8 + i * 1.7) * 14;
      const ey = this.h - rise * this.h * 0.42;
      const blink = 0.3 + 0.7 * Math.abs(Math.sin(time * 1.9 + i * 2.3));
      g.circle(ex, ey, (1.1 + seed * 1.6) * u).fill({
        color: i % 3 === 0 ? 0xd8f29a : 0xffb45e,
        alpha: 0.55 * blink * (1 - rise * 0.6),
      });
    }
    // pássaros ao longe
    for (let i = 0; i < 7; i++) {
      const bx = ((tileHash(i, 3, 61) * this.w + time * (10 + i * 2))
        % (this.w + 90)) - 45;
      const by = this.h * (0.15 + i * 0.04) + Math.sin(time * 1.4 + i * 2) * 5;
      const flap = Math.sin(time * 7 + i * 1.7) * 3;
      g.moveTo(bx - 8, by + flap).lineTo(bx, by).lineTo(bx + 8, by + flap)
        .stroke({ width: 2, color: 0x14182b, alpha: 0.7 });
    }
    // criação: véu escuro p/ o formulário respirar
    if (this.mode === "create") {
      g.rect(-90, -40, this.w + 180, this.h + 80)
        .fill({ color: 0x06080f, alpha: 0.34 });
    }
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}

// ------------------------------------------- som sintetizado (Dungeons)
// Sem arquivos: madeira, pedra, moedas, trompa e ambiente gerados
// por osciladores/ruído filtrado. Respeita o setting de som; só
// nasce depois de gesto do jogador (política de autoplay).
type SoundKind = "click" | "confirm" | "cancel" | "build" | "hire"
  | "loot" | "era" | "error" | "coin" | "bell";

class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private ambientNodes: AudioNode[] = [];
  private noiseBuf: AudioBuffer | null = null;
  private chirpTimer = 0;
  enabled = false;
  private scene: "home" | "game" = "home";
  private night = false;
  private raining = false;

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) { this.stopAmbient(); return; }
    this.ensure();
    this.startAmbient();
  }
  /** Chamado em gesto: destrava o contexto se o som estiver ligado. */
  unlock(): void {
    if (!this.enabled) return;
    this.ensure();
    if (this.ctx?.state === "suspended") void this.ctx.resume();
    this.startAmbient();
  }
  setScene(scene: "home" | "game", night: boolean, raining: boolean): void {
    const changed = scene !== this.scene || raining !== this.raining;
    this.scene = scene; this.night = night; this.raining = raining;
    if (changed && this.enabled && this.ctx) {
      this.stopAmbient();
      this.startAmbient();
    }
  }
  private ensure(): void {
    if (this.ctx || typeof AudioContext === "undefined") return;
    try {
      this.ctx = new AudioContext();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.connect(this.ctx.destination);
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(comp);
      const len = this.ctx.sampleRate * 2;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) { // ruído marrom suave
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.2;
      }
    } catch { this.ctx = null; }
  }
  private tone(freq: number, at: number, dur: number, type: OscillatorType,
    vol: number, slideTo?: number): void {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime + at;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  }
  private noise(at: number, dur: number, freq: number, vol: number,
    q = 0.8, type: BiquadFilterType = "bandpass"): void {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    const t = this.ctx.currentTime + at;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    src.playbackRate.value = 0.7 + Math.random() * 0.6;
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t); src.stop(t + dur + 0.05);
  }
  play(kind: SoundKind): void {
    if (!this.enabled) return;
    this.ensure();
    if (!this.ctx) return;
    if (this.ctx.state === "suspended") void this.ctx.resume();
    switch (kind) {
      case "click": // batida de madeira
        this.noise(0, 0.07, 1900, 0.16, 2.2);
        this.tone(340, 0, 0.08, "triangle", 0.1, 210);
        break;
      case "confirm": // corda dedilhada quente
        this.tone(392, 0, 0.32, "triangle", 0.14);
        this.tone(587, 0.07, 0.4, "triangle", 0.13);
        this.noise(0, 0.05, 2600, 0.05, 1.5);
        break;
      case "cancel":
        this.tone(300, 0, 0.18, "triangle", 0.1, 190);
        break;
      case "error":
        this.tone(165, 0, 0.22, "sawtooth", 0.045, 140);
        this.noise(0, 0.12, 500, 0.05, 1);
        break;
      case "build": // pedra + marteladas
        this.noise(0, 0.16, 420, 0.24, 0.7, "lowpass");
        this.tone(96, 0, 0.22, "sine", 0.22, 58);
        for (const at of [0.14, 0.3, 0.47]) {
          this.noise(at, 0.06, 1500, 0.15, 2.4);
          this.tone(520, at, 0.07, "triangle", 0.07, 330);
        }
        break;
      case "hire": // moedas + boas-vindas
        for (const [i, f] of [1319, 1568, 2093].entries()) {
          this.tone(f, i * 0.07, 0.24, "sine", 0.1);
          this.tone(f * 2, i * 0.07, 0.12, "sine", 0.035);
        }
        this.tone(523, 0.2, 0.34, "triangle", 0.12);
        this.tone(659, 0.29, 0.42, "triangle", 0.12);
        break;
      case "coin":
        this.tone(1568, 0, 0.16, "sine", 0.09);
        this.tone(2093, 0.06, 0.22, "sine", 0.09);
        break;
      case "bell":
        this.tone(659, 0, 1.4, "sine", 0.1);
        this.tone(1319, 0, 0.9, "sine", 0.045);
        this.tone(1976, 0, 0.5, "sine", 0.02);
        break;
      case "loot": case "era": { // fanfarra de trompa + baú
        this.noise(0, 0.2, 700, 0.14, 0.8, "lowpass");
        const notes = kind === "era"
          ? [392, 523, 659, 784, 1047] : [523, 659, 784, 1047];
        notes.forEach((f, i) => {
          this.tone(f, 0.08 + i * 0.13, 0.62, "sawtooth", 0.05);
          this.tone(f / 2, 0.08 + i * 0.13, 0.62, "triangle", 0.11);
        });
        for (let i = 0; i < 7; i++) {
          this.tone(1568 + Math.random() * 900, 0.3 + i * 0.09, 0.18,
            "sine", 0.06);
        }
        if (kind === "era") this.play("bell");
        break;
      }
    }
  }
  private startAmbient(): void {
    if (!this.ctx || !this.master || !this.noiseBuf || this.ambientGain) return;
    const ctx = this.ctx;
    this.ambientGain = ctx.createGain();
    this.ambientGain.gain.value = 0;
    this.ambientGain.gain.linearRampToValueAtTime(
      this.scene === "home" ? 0.5 : 0.75, ctx.currentTime + 1.6);
    this.ambientGain.connect(this.master);
    // vento: ruído marrom com respiração lenta
    const wind = ctx.createBufferSource();
    wind.buffer = this.noiseBuf; wind.loop = true;
    const wf = ctx.createBiquadFilter();
    wf.type = "lowpass"; wf.frequency.value = this.raining ? 900 : 420;
    const wg = ctx.createGain();
    wg.gain.value = this.raining ? 0.16 : 0.075;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.035;
    lfo.connect(lfoGain).connect(wg.gain);
    wind.connect(wf).connect(wg).connect(this.ambientGain);
    wind.start(); lfo.start();
    this.ambientNodes.push(wind, lfo);
    if (this.raining) { // chuva: chiado alto contínuo
      const rain = ctx.createBufferSource();
      rain.buffer = this.noiseBuf; rain.loop = true;
      rain.playbackRate.value = 1.7;
      const rf = ctx.createBiquadFilter();
      rf.type = "highpass"; rf.frequency.value = 1800;
      const rg = ctx.createGain(); rg.gain.value = 0.028;
      rain.connect(rf).connect(rg).connect(this.ambientGain);
      rain.start();
      this.ambientNodes.push(rain);
    }
    // pássaros de dia / grilos à noite, esparsos
    const chirp = () => {
      if (!this.enabled || !this.ambientGain) return;
      if (this.night) {
        for (let i = 0; i < 4; i++) {
          this.tone(4200, i * 0.11, 0.06, "sine", 0.012);
        }
      } else if (!this.raining) {
        const base = 2400 + Math.random() * 1400;
        this.tone(base, 0, 0.14, "sine", 0.02, base * 1.35);
        this.tone(base * 1.2, 0.17, 0.11, "sine", 0.016, base * 0.9);
      }
      this.chirpTimer = window.setTimeout(chirp,
        2600 + Math.random() * 5200);
    };
    this.chirpTimer = window.setTimeout(chirp, 900);
  }
  private stopAmbient(): void {
    window.clearTimeout(this.chirpTimer);
    for (const n of this.ambientNodes) {
      try { (n as AudioBufferSourceNode).stop(); } catch { /* já parou */ }
      try { n.disconnect(); } catch { /* idem */ }
    }
    this.ambientNodes = [];
    try { this.ambientGain?.disconnect(); } catch { /* idem */ }
    this.ambientGain = null;
  }
  destroy(): void {
    this.stopAmbient();
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}

// ------------------------------------------------------------ app
type Quality = "auto"|"high"|"balanced"|"performance";
interface GameSettings { quality:Quality; sound:boolean; minimap:boolean; particles:boolean; summaryAuto:boolean; autoSave:boolean }
const SETTINGS_KEY="maloria-rewrite-settings";
function loadSettings(): GameSettings {
  try { const raw=JSON.parse(localStorage.getItem(SETTINGS_KEY)??"{}"); return {quality:["auto","high","balanced","performance"].includes(raw.quality)?raw.quality:"auto",sound:raw.sound===true,minimap:raw.minimap!==false,particles:raw.particles!==false,summaryAuto:raw.summaryAuto!==false,autoSave:raw.autoSave!==false}; } catch { return {quality:"auto",sound:false,minimap:true,particles:true,summaryAuto:true,autoSave:true}; }
}
let activeQuality: Quality = loadSettings().quality;
function resolutionFor(w: number, h: number): number {
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const pixelBudget = activeQuality==="high"?5_200_000:activeQuality==="performance"?1_700_000:activeQuality==="balanced"?2_700_000:PIXEL_BUDGET;
  const budget = Math.sqrt(pixelBudget / Math.max(1, w * h));
  const cap = activeQuality==="performance"?1.15:activeQuality==="balanced"?1.5:2;
  const res = clamp(Math.min(dpr, cap, budget), 0.65, 2);
  return Math.round(res * 20) / 20; // quantiza: resize não pisca
}

function measureSafeArea(root: HTMLElement): ViewportInfo["safe"] {
  const probe = document.createElement("div");
  probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;"
    + "padding-top:env(safe-area-inset-top);padding-right:env(safe-area-inset-right);"
    + "padding-bottom:env(safe-area-inset-bottom);padding-left:env(safe-area-inset-left);";
  root.appendChild(probe);
  const cs = getComputedStyle(probe);
  const safe = {
    top: parseFloat(cs.paddingTop) || 0,
    right: parseFloat(cs.paddingRight) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
    left: parseFloat(cs.paddingLeft) || 0,
  };
  probe.remove();
  return safe;
}

export async function startRewrite(
  root: HTMLElement, host: RewriteHost,
): Promise<void> {
  const holder = root as HTMLElement & { __maloriaRewriteDestroy?: () => void };
  holder.__maloriaRewriteDestroy?.();

  // CAUSA RAIZ da tela marrom: #root não tinha altura; o canvas absoluto
  // (inset:0, height:100%) colapsava para 0px e só sobrava o fundo do body.
  root.style.position = root.style.position || "relative";
  root.style.width = "100%";
  root.style.height = "100dvh";
  root.style.minHeight = "100dvh";
  root.style.overflow = "hidden";
  root.style.touchAction = "none";
  root.style.userSelect = "none";
  root.style.background = "linear-gradient(180deg,#1c2447,#5c3a5e 45%,#0d1a12)";
  root.style.fontFamily = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

  const viewW = () => Math.max(2, root.clientWidth || window.innerWidth);
  const viewH = () => Math.max(2, root.clientHeight || window.innerHeight);

  const app = new Application();
  await app.init({
    width: viewW(),
    height: viewH(),
    background: 0x27304e, // céu/névoa: nunca buraco preto
    backgroundAlpha: 1,
    autoStart: true,
    preference: "webgl",
    powerPreference: "high-performance",
    antialias: resolutionFor(viewW(), viewH()) < 1.5,
    autoDensity: true,
    resolution: resolutionFor(viewW(), viewH()),
  });
  const canvas = app.canvas;
  canvas.style.position = "absolute";
  canvas.style.inset = "0";
  canvas.style.display = "block";
  // Tamanho CSS explícito em px: porcentagem contra root que ainda
  // está assentando já colapsou o canvas p/ 0 no Chrome Android.
  canvas.style.width = `${viewW()}px`;
  canvas.style.height = `${viewH()}px`;
  canvas.style.touchAction = "none";
  canvas.setAttribute("aria-label", "Mapa do reino de Maloria");
  root.appendChild(canvas);

  const atlas = createTileAtlas();
  const world = new WorldRenderer(atlas);
  const weatherLayer = new Container();
  const weatherPool = makePool(weatherLayer, 300, atlas.util.disc);
  const settings = loadSettings();
  activeQuality = settings.quality;
  const minimapGfx = new Graphics();
  minimapGfx.zIndex = 250;
  let bigMap = false;
  const sound = new SoundEngine();
  sound.enabled = settings.sound;
  function saveSettings(): void { try{localStorage.setItem(SETTINGS_KEY,JSON.stringify(settings));}catch{} activeQuality=settings.quality; }

  // ---- grade cinematográfica: vinheta + véu quente/frio + barras
  const gradeLayer = new Container();
  gradeLayer.eventMode = "none";
  const washGfx = new Graphics();
  const vignette = (() => {
    const c = document.createElement("canvas");
    c.width = 256; c.height = 256;
    const ctx = c.getContext("2d")!;
    const grad = ctx.createRadialGradient(128, 118, 62, 128, 128, 178);
    grad.addColorStop(0, "rgba(4,6,12,0)");
    grad.addColorStop(0.62, "rgba(4,6,12,0.06)");
    grad.addColorStop(0.85, "rgba(4,6,12,0.34)");
    grad.addColorStop(1, "rgba(2,3,8,0.62)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
    const sp = new Sprite(new Texture({
      source: new CanvasSource({ resource: c, scaleMode: "linear" }),
    }));
    sp.eventMode = "none";
    return sp;
  })();
  const barsGfx = new Graphics();
  const fadeGfx = new Graphics();
  gradeLayer.addChild(washGfx, vignette, barsGfx, fadeGfx);
  let fadeAlpha = 1; // abre do preto
  let fadeSpeed = 0.85;
  let barAmt = 1; // barras cinematográficas (home/transição)
  function startFade(from: number, speed = 0.9): void {
    fadeAlpha = Math.max(fadeAlpha, from);
    fadeSpeed = speed;
  }
  let lastGradeKey = "";
  function drawGrade(light: LightRig, dt: number): void {
    const w = viewW(), h = viewH();
    vignette.width = w; vignette.height = h;
    const wantBars = isDawnScreen() ? 1 : fadeAlpha > 0.25 ? 0.7 : 0;
    barAmt = lerp(barAmt, wantBars, 1 - Math.exp(-dt * 3.2));
    fadeAlpha = Math.max(0, fadeAlpha - dt * fadeSpeed);
    const key = `${Math.round(light.washAlpha * 60)}|${light.wash}|${w}x${h}`
      + `|${Math.round(barAmt * 40)}|${Math.round(fadeAlpha * 60)}`
      + `|${isDawnScreen() ? 1 : 0}`;
    if (key === lastGradeKey) return;
    lastGradeKey = key;
    washGfx.clear();
    if (!isDawnScreen() && light.washAlpha > 0.012) {
      washGfx.rect(0, 0, w, h)
        .fill({ color: light.wash, alpha: light.washAlpha });
      // céu quente no topo / chão frio embaixo (degradê em faixas)
      const bands = 10;
      for (let i = 0; i < bands; i++) {
        const t = i / (bands - 1);
        washGfx.rect(0, (h * i) / bands, w, h / bands + 1).fill({
          color: mixColor(0xffb45e, 0x16264e, t),
          alpha: (light.dusk * 0.1 * (1 - t)
            + light.night * 0.12 * t),
        });
      }
    }
    barsGfx.clear();
    const barH = Math.round(h * 0.055 * barAmt);
    if (barH > 0) {
      barsGfx.rect(0, 0, w, barH).fill({ color: 0x030408, alpha: 0.96 });
      barsGfx.rect(0, h - barH, w, barH).fill({ color: 0x030408, alpha: 0.96 });
      barsGfx.rect(0, barH, w, 1.5).fill({ color: 0xf07d1a, alpha: 0.5 * barAmt });
      barsGfx.rect(0, h - barH - 1.5, w, 1.5)
        .fill({ color: 0xf07d1a, alpha: 0.5 * barAmt });
    }
    fadeGfx.clear();
    if (fadeAlpha > 0.003) {
      fadeGfx.rect(0, 0, w, h)
        .fill({ color: 0x030408, alpha: Math.min(1, fadeAlpha) });
    }
  }

  // ---- feedback: anéis de clique, poeira de obra, brilho de hire
  const fxLayer = new Container();
  fxLayer.eventMode = "none";
  const fxGfx = new Graphics();
  fxLayer.addChild(fxGfx);
  interface Fx { x: number; y: number; t: number; kind: string; world: boolean }
  const fxList: Fx[] = [];
  function burst(x: number, y: number, kind: string, worldSpace = true): void {
    fxList.push({ x, y, t: 0, kind, world: worldSpace });
    if (fxList.length > 14) fxList.shift();
  }
  function drawFx(dt: number, time: number): void {
    fxGfx.clear();
    for (let i = fxList.length - 1; i >= 0; i--) {
      const fx = fxList[i]!;
      fx.t += dt;
      const life = fx.kind === "click" ? 0.45 : 1.15;
      if (fx.t >= life) { fxList.splice(i, 1); continue; }
      const p = fx.t / life;
      const sx = fx.world ? viewW() / 2 + (fx.x - cam.x) * cam.scale : fx.x;
      const sy = fx.world
        ? viewH() / 2 + (fx.y - cam.y) * cam.scale * CAM_TILT : fx.y;
      const u = fx.world ? cam.scale : 1;
      if (fx.kind === "click") {
        fxGfx.circle(sx, sy, (6 + p * 30) * u)
          .stroke({ width: 2.4, color: 0xffd97a, alpha: (1 - p) * 0.9 });
        fxGfx.circle(sx, sy, 3 * u)
          .fill({ color: 0xffffff, alpha: (1 - p) * 0.8 });
      } else if (fx.kind === "build") {
        fxGfx.ellipse(sx, sy, (18 + p * 64) * u, (7 + p * 24) * u)
          .stroke({ width: 3, color: 0xe8c98a, alpha: (1 - p) * 0.85 });
        for (let k = 0; k < 16; k++) {
          const a = (k / 16) * Math.PI * 2 + k;
          const r = (14 + p * (44 + (k % 5) * 9)) * u;
          fxGfx.circle(sx + Math.cos(a) * r,
            sy + Math.sin(a) * r * 0.42 - p * 26 * u,
            (3.4 - p * 2) * u)
            .fill({ color: k % 3 ? 0xc9a86a : 0x9a7a4e, alpha: (1 - p) * 0.8 });
        }
      } else { // hire/coin: faíscas douradas subindo
        for (let k = 0; k < 14; k++) {
          const a = tileHash(k, 7, 31) * Math.PI * 2;
          const r = (8 + p * 30) * u;
          const px = sx + Math.cos(a) * r;
          const py = sy - p * (52 + (k % 4) * 14) * u
            + Math.sin(time * 6 + k) * 3;
          fxGfx.circle(px, py, (2.6 - p * 1.4) * u)
            .fill({ color: k % 2 ? 0xffd97a : 0xf07d1a, alpha: (1 - p) });
        }
        fxGfx.circle(sx, sy - 18 * u, (10 + p * 26) * u)
          .stroke({ width: 2.4, color: 0xffd97a, alpha: (1 - p) * 0.8 });
      }
    }
  }

  // ---- recompensa de loot (objetivo concluído / nova era)
  const lootLayer = new Container();
  lootLayer.eventMode = "none";
  lootLayer.visible = false;
  const lootGfx = new Graphics();
  const lootTitle = new Text({
    text: "", resolution: 2,
    style: {
      fontFamily: "system-ui, sans-serif", fontSize: 26,
      fontWeight: "800", fill: 0xfff3d8, align: "center",
      stroke: { color: 0x2a1608, width: 5, alpha: 0.9 },
    },
  });
  lootTitle.anchor.set(0.5);
  const lootSub = new Text({
    text: "", resolution: 2,
    style: {
      fontFamily: "system-ui, sans-serif", fontSize: 15,
      fontWeight: "700", fill: 0xffd97a, align: "center",
      stroke: { color: 0x2a1608, width: 4, alpha: 0.9 },
    },
  });
  lootSub.anchor.set(0.5);
  lootLayer.addChild(lootGfx, lootTitle, lootSub);
  let lootT = -1;
  let lootBig = false;
  function celebrateLoot(title: string, sub: string, big: boolean): void {
    lootTitle.text = title;
    lootSub.text = sub;
    lootBig = big;
    lootT = 0;
    lootLayer.visible = true;
    sound.play(big ? "era" : "loot");
    if (big) startFade(0.35, 0.7);
  }
  function drawLoot(dt: number, time: number): void {
    if (lootT < 0) return;
    lootT += dt;
    const life = lootBig ? 4.2 : 3.1;
    if (lootT >= life) { lootT = -1; lootLayer.visible = false; return; }
    const w = viewW(), h = viewH();
    const cx = w / 2, cy = h * 0.34;
    const pop = lootT < 0.45
      ? 0.6 + 0.4 * (1 - Math.pow(1 - lootT / 0.45, 3))
      + Math.sin(Math.min(1, lootT / 0.45) * Math.PI) * 0.08
      : 1;
    const fadeOut = lootT > life - 0.6 ? (life - lootT) / 0.6 : 1;
    lootLayer.alpha = fadeOut;
    const g = lootGfx;
    g.clear();
    // raios girando atrás do baú
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + time * 0.35;
      g.poly([
        cx, cy,
        cx + Math.cos(a - 0.09) * 150 * pop, cy + Math.sin(a - 0.09) * 150 * pop,
        cx + Math.cos(a + 0.09) * 150 * pop, cy + Math.sin(a + 0.09) * 150 * pop,
      ]).fill({ color: 0xffc98a, alpha: 0.1 * fadeOut });
    }
    g.circle(cx, cy, 86 * pop).fill({ color: 0xffb45e, alpha: 0.16 });
    // baú aberto com moedas
    const bw = 104 * pop, bh = 58 * pop;
    const lidOpen = clamp((lootT - 0.25) / 0.4, 0, 1);
    g.roundRect(cx - bw / 2, cy - bh / 2 + 12 * pop, bw, bh, 8 * pop)
      .fill({ color: 0x6e4526 });
    g.roundRect(cx - bw / 2, cy - bh / 2 + 12 * pop, bw, bh * 0.34, 8 * pop)
      .fill({ color: 0x8a5a30 });
    for (const fx of [-0.32, 0.32]) {
      g.rect(cx + fx * bw - 5 * pop, cy - bh / 2 + 12 * pop, 10 * pop, bh)
        .fill({ color: 0x3d3d46 });
    }
    const lidY = cy - bh / 2 + 12 * pop - lidOpen * 30 * pop;
    g.roundRect(cx - bw / 2 - 3 * pop, lidY - 24 * pop, bw + 6 * pop, 28 * pop, 12 * pop)
      .fill({ color: 0x7d5230 });
    g.roundRect(cx - bw / 2 - 3 * pop, lidY - 24 * pop, bw + 6 * pop, 10 * pop, 5 * pop)
      .fill({ color: 0xa8743c });
    // moedas saltando
    for (let i = 0; i < 22; i++) {
      const seed = tileHash(i, 13, 47);
      const t = clamp((lootT - 0.3 - seed * 0.35) / 0.9, 0, 1);
      if (t <= 0) continue;
      const px = cx + (seed - 0.5) * bw * 1.5;
      const py = cy - 8 * pop - Math.sin(t * Math.PI) * (54 + seed * 46) * pop
        + t * 30 * pop;
      g.circle(px, py, (4.6 - t * 1.4) * pop)
        .fill({ color: i % 3 ? 0xf2c14e : 0xffd97a, alpha: 0.95 });
      g.circle(px - 1.4 * pop, py - 1.4 * pop, 1.7 * pop)
        .fill({ color: 0xfff3d8, alpha: 0.9 });
    }
    // fecho dourado
    g.roundRect(cx - 10 * pop, cy - 6 * pop, 20 * pop, 24 * pop, 4 * pop)
      .fill({ color: 0xf2c14e });
    g.circle(cx, cy + 4 * pop, 4 * pop).fill({ color: 0x6e4526 });
    lootTitle.position.set(cx, cy + 92 * pop);
    lootSub.position.set(cx, cy + 126 * pop);
    const fs = clamp(w / 15, 20, 30) * pop;
    if (Math.abs(lootTitle.style.fontSize - fs) > 0.5) {
      lootTitle.style.fontSize = fs;
      lootSub.style.fontSize = fs * 0.58;
    }
  }

  // ---- números flutuantes "juicy" (+15 Ouro, +2 Madeira...)
  const floatLayer = new Container();
  floatLayer.eventMode = "none";
  interface FloatText { text: Text; x: number; y: number; t: number; life: number }
  const floatTexts: FloatText[] = [];
  const floatPool: Text[] = [];
  function spawnFloat(label: string, wx: number, wy: number, color: number, delay = 0): void {
    if (floatTexts.length >= 10) return;
    let text = floatPool.pop();
    if (!text) {
      text = new Text({
        text: "", resolution: 2,
        style: {
          fontFamily: "system-ui, sans-serif", fontSize: 17,
          fontWeight: "800", fill: 0xffffff, align: "center",
          stroke: { color: 0x14100a, width: 4, alpha: 0.9 },
        },
      });
      text.anchor.set(0.5);
      floatLayer.addChild(text);
    }
    text.text = label;
    text.style.fill = color;
    text.visible = delay <= 0;
    text.alpha = 1;
    text.scale.set(0.8);
    floatTexts.push({ text, x: wx, y: wy, t: -delay, life: 1.7 });
  }
  function drawFloats(dt: number): void {
    for (let i = floatTexts.length - 1; i >= 0; i--) {
      const f = floatTexts[i]!;
      f.t += dt;
      if (f.t < 0) { f.text.visible = false; continue; }
      if (f.t >= f.life) {
        f.text.visible = false;
        floatPool.push(f.text);
        floatTexts.splice(i, 1);
        continue;
      }
      const p = f.t / f.life;
      const sx = viewW() / 2 + (f.x - cam.x) * cam.scale;
      const sy = viewH() / 2 + (f.y - cam.y) * cam.scale * CAM_TILT
        - 34 - p * 58;
      f.text.visible = true;
      f.text.position.set(sx, sy);
      const pop = p < 0.16 ? 0.8 + (p / 0.16) * 0.35 : 1.15 - (p - 0.16) * 0.12;
      f.text.scale.set(pop);
      f.text.alpha = p > 0.72 ? Math.max(0, (1 - p) / 0.28) : 1;
    }
  }

  let state: unknown = null;
  let screen = "home";
  let speed = 1;
  let prevSpeed = 1;
  // Relógio do reino: fração do dia (0 = amanhecer 07:00).
  // 1 dia = 600s reais em 1x; velocidades multiplicam o ritmo.
  let dayPhase = 0;
  const clockHour = () => hourForDayPhase(dayPhase);
  let tool = "select";
  let selected: unknown = null;
  let page = 0;
  interface PendingBuild { kind:string; label:string; args:Record<string,unknown>; points?:[number,number][]; rect?:{x:number;y:number;w:number;h:number}; ok:boolean; reason:string }
  let pending: PendingBuild | null = null;
  const BUILD_GRID=40;
  const snap=(v:number)=>Math.round(v/BUILD_GRID)*BUILD_GRID;
  const snapPt=(x:number,y:number):[number,number]=>[snap(x),snap(y)];
  const isBuildTool=()=>tool.startsWith("build:")||["field","road","fence","fence-gate","wall","demolish","found_daughter","border_post"].includes(tool);

  // ---- overlays nunca prendem o jogador -------------------------
  // Toda saída de estado (menu, configurações, mapa grande, home,
  // criação) cancela a interação de construção: grade/ghost/
  // quadrado vermelho só existem DURANTE a interação ativa no
  // mapa do jogo. Fechar overlay: X desenhado, toque fora, Esc e
  // botão voltar (sentinela no history p/ o popstate fechar o
  // overlay em vez de sair do jogo).
  let lastUiNodes: UiNode[] = [];
  let overlayHistoryArmed = false;
  function armOverlayHistory(): void {
    if (overlayHistoryArmed) return;
    try {
      history.pushState({ maloriaOverlay: true }, "");
      overlayHistoryArmed = true;
    } catch { /* file:// ou iframe sem history: Esc/X/fora fecham */ }
  }
  function disarmOverlayHistory(): void {
    if (!overlayHistoryArmed) return;
    overlayHistoryArmed = false;
    try {
      if ((history.state as Rec | null)?.maloriaOverlay) {
        history.replaceState(null, "");
      }
    } catch { /* idem */ }
  }
  function clearBuildInteraction(resetTool = true): void {
    pending = null;
    stroke = null;
    strokeStart = null;
    pointerWorld = null;
    pointerActive = false;
    if (resetTool) tool = "select";
    world.ghostGfx.clear();
  }
  function closeBigMap(fromPop = false): void {
    if (!bigMap) return;
    bigMap = false;
    minimapGfx.clear();
    world.ghostGfx.clear();
    if (fromPop) overlayHistoryArmed = false;
    else if (screen === "game" && !pending) disarmOverlayHistory();
  }
  function openBigMap(): void {
    clearBuildInteraction();
    selected = null;
    bigMap = true;
    screen = "game";
    armOverlayHistory();
    ui.toast("Mapa do reino — feche no X ou tocando fora.");
  }
  function onPopState(): void {
    // Voltar do aparelho/navegador fecha o overlay do topo.
    overlayHistoryArmed = false;
    if (bigMap) { closeBigMap(true); void refreshUi(true); return; }
    if (pending) { clearBuildInteraction(); void refreshUi(true); return; }
    if (isMenuScreen(screen)) void handleUiAction("close_menu", null);
  }
  const draft: CreateDraft = {
    kingdom: randomKingdomName(),
    king: randomKingName(),
    seed: randomSeedText(),
  };
  let destroyed = false;

  const ui = new RewriteUi((action, args) => {
    void handleUiAction(action, args);
  });
  const dawn = new CinematicScene();
  dawn.draw(viewW(), viewH());
  app.stage.addChild(
    world.world, world.glowWorld, dawn.container,
    weatherLayer, gradeLayer, fxLayer, minimapGfx, lootLayer, floatLayer,
    ui.container,
  );
  // Home é a tela inicial: amanhecer visível desde o primeiro frame,
  // sem depender de refreshUi/save/ticker para aparecer.
  dawn.container.visible = true;
  world.world.visible = false;
  world.glowWorld.visible = false;
  app.ticker.start();
  app.render();

  // ---- inputs da criação: HTML sobreposto aos campos Pixi, campo
  // preto chanfrado estilo Dungeons; é o teclado virtual que digita
  // (nunca window.prompt). Fonte 16px evita o zoom automático do iOS.
  const inputLayer = document.createElement("div");
  inputLayer.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:5";
  root.appendChild(inputLayer);
  const fieldInputs = new Map<keyof CreateDraft, HTMLInputElement>();
  const fieldMeta: [keyof CreateDraft, string, string, number][] = [
    ["kingdom", "Nome do reino", "words", 32],
    ["king", "Nome do rei/rainha", "words", 32],
    ["seed", "Seed do mundo", "none", 48],
  ];
  for (const [key, label, capitalize, maxLength] of fieldMeta) {
    const input = document.createElement("input");
    input.type = "text";
    input.value = draft[key];
    input.placeholder = label;
    input.setAttribute("aria-label", label);
    input.autocomplete = "off";
    input.autocapitalize = capitalize;
    input.spellcheck = false;
    input.maxLength = maxLength;
    input.enterKeyHint = key === "seed" ? "go" : "next";
    input.style.cssText = [
      "position:absolute", "display:none", "pointer-events:auto",
      "box-sizing:border-box", "margin:0", "padding:0 14px",
      "border:2px solid rgba(216,221,226,.65)", "border-radius:2px",
      "clip-path:polygon(10px 0,calc(100% - 10px) 0,100% 10px,100% calc(100% - 10px),calc(100% - 10px) 100%,10px 100%,0 calc(100% - 10px),0 10px)",
      "background:rgba(5,6,7,.96)",
      "box-shadow:0 4px 14px rgba(0,0,0,.45)",
      "color:#ffffff", "font:700 16px system-ui,-apple-system,'Segoe UI',Roboto,sans-serif",
      "letter-spacing:.03em",
      "outline:none", "-webkit-tap-highlight-color:transparent",
    ].join(";");
    input.addEventListener("input", () => { draft[key] = input.value; });
    input.addEventListener("focus", () => {
      input.style.borderColor = "#f07d1a";
      input.style.boxShadow = "0 0 0 3px rgba(240,125,26,.4),0 4px 14px rgba(0,0,0,.45)";
    });
    input.addEventListener("blur", () => {
      input.style.borderColor = "rgba(216,221,226,.65)";
      draft[key] = input.value.trim() || draft[key];
      input.value = draft[key];
    });
    input.addEventListener("keydown", (e) => {
      e.stopPropagation(); // espaço/setas são do campo, não do jogo
      if (e.key === "Enter") {
        e.preventDefault();
        draft[key] = input.value.trim() || draft[key];
        const order: (keyof CreateDraft)[] = ["kingdom", "king", "seed"];
        const next = order[order.indexOf(key) + 1];
        if (next) fieldInputs.get(next)?.focus();
        else void handleUiAction("create_confirm", null);
      } else if (e.key === "Escape") {
        input.blur();
      }
    });
    inputLayer.appendChild(input);
    fieldInputs.set(key, input);
  }
  function hideCreateInputs(): void {
    for (const input of fieldInputs.values()) input.style.display = "none";
  }
  /** Posiciona os inputs exatamente sobre os campos field-* Pixi. */
  function syncCreateInputs(nodes: UiNode[]): void {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    for (const [key] of fieldMeta) {
      const input = fieldInputs.get(key)!;
      const node = byId.get(`field-${key}`);
      if (!node) { input.style.display = "none"; continue; }
      input.style.display = "block";
      input.style.left = `${node.x}px`;
      input.style.top = `${node.y}px`;
      input.style.width = `${node.w}px`;
      input.style.height = `${node.h}px`;
      if (document.activeElement !== input && input.value !== draft[key]) {
        input.value = draft[key];
      }
    }
  }
  const isDawnScreen = () => screen === "home" || screen === "create";
  function syncDawn(): void {
    const show = isDawnScreen();
    dawn.setMode(screen === "create" ? "create" : "home");
    dawn.container.visible = show;
    world.world.visible = !show;
    world.glowWorld.visible = !show;
    if (show) dawn.draw(viewW(), viewH());
  }

  // Fundo vivo da tela inicial (substituído pelo state real).
  world.onState({
    homeX: 700, homeY: 470, worldSeed: "maloria", pop: 42, tier: 1,
    kingdomName: "Maloria", season: 0,
    jobs: { agricultores: 14, lenhadores: 8, construtores: 6, comerciantes: 4 },
    buildings: [
      { type: "casa", x: 596, y: 540, built: 1 },
      { type: "casa", x: 806, y: 548, built: 1 },
      { type: "celeiro", x: 636, y: 626, built: 1 },
      { type: "mercado", x: 792, y: 634, built: 1 },
      { type: "poco", x: 700, y: 596, built: 1 },
      { type: "curral", x: 884, y: 620, built: 1 },
    ],
    fields: [{ x: 500, y: 650, w: 150, h: 84, stage: "crescendo", growth: 0.6 }],
    drawings: [{
      kind: "estrada",
      points: [[700, 560], [700, 700], [760, 860], [820, 1040]],
    }],
    herds: { ovelha: 7, vaca: 4 },
  });

  // ------------------------------------------------------ câmera
  // Suave com inércia e leve inclinação (scaleY): o alvo (camT)
  // recebe a entrada, a câmera exibida (cam) persegue com
  // amortecimento exponencial. screenToWorld inverte inclinação e
  // escala da câmera EXIBIDA — grade/construção batem com o pixel.
  const cam = { x: 700, y: 520, scale: 0.9 };
  const camT = { x: 700, y: 520, scale: 0.9 };
  const camVel = { x: 0, y: 0 };
  const minScale = () => clamp(
    Math.max(viewW() / 2600, viewH() / 2350, 0.32), 0.32, 0.85,
  );
  const maxScale = () => (viewW() >= 900 ? 2.9 : 2.25);
  function clampCamera(): void {
    const hx = world.state.homeX, hy = world.state.homeY;
    camT.scale = clamp(camT.scale, minScale(), maxScale());
    camT.x = clamp(camT.x, hx - 2900, hx + 2900);
    camT.y = clamp(camT.y, hy - 2100, hy + 2100);
    cam.scale = clamp(cam.scale, minScale() * 0.6, maxScale());
    cam.x = clamp(cam.x, hx - 3100, hx + 3100);
    cam.y = clamp(cam.y, hy - 2300, hy + 2300);
  }
  function applyCamera(dt = 0): void {
    clampCamera();
    if (dt > 0) {
      // inércia do arrasto decai e empurra o alvo
      if (Math.abs(camVel.x) > 1 || Math.abs(camVel.y) > 1) {
        camT.x += camVel.x * dt;
        camT.y += camVel.y * dt;
        const decay = Math.exp(-dt * 3.4);
        camVel.x *= decay; camVel.y *= decay;
        clampCamera();
      }
      const k = 1 - Math.exp(-dt * 7.5);
      const kz = 1 - Math.exp(-dt * 5.2);
      cam.x = lerp(cam.x, camT.x, k);
      cam.y = lerp(cam.y, camT.y, k);
      cam.scale = Math.exp(lerp(Math.log(cam.scale), Math.log(camT.scale), kz));
    }
    const px = viewW() / 2 - cam.x * cam.scale;
    const py = viewH() / 2 - cam.y * cam.scale * CAM_TILT;
    world.world.position.set(px, py);
    world.world.scale.set(cam.scale, cam.scale * CAM_TILT);
    world.glowWorld.position.set(px, py);
    world.glowWorld.scale.set(cam.scale, cam.scale * CAM_TILT);
  }
  const screenToWorld = (x: number, y: number): [number, number] => [
    cam.x + (x - viewW() / 2) / cam.scale,
    cam.y + (y - viewH() / 2) / (cam.scale * CAM_TILT),
  ];
  function centerHome(scale?: number, cinematic = false): void {
    camT.x = world.state.homeX;
    camT.y = world.state.homeY + 18;
    if (scale) camT.scale = scale;
    camVel.x = 0; camVel.y = 0;
    if (cinematic) {
      // dolly-in: começa afastado e baixo, aproxima deslizando
      cam.x = camT.x;
      cam.y = camT.y + 190;
      cam.scale = camT.scale * 0.52;
    } else {
      cam.x = camT.x; cam.y = camT.y; cam.scale = camT.scale;
    }
    applyCamera();
  }
  centerHome(viewW() < 600 ? 1.12 : viewW() < 1000 ? 1.0 : 0.92);

  let cachedSafe: ViewportInfo["safe"] | null = null;
  const viewportInfo = (): ViewportInfo => ({
    w: viewW(), h: viewH(),
    dpr: window.devicePixelRatio || 1,
    mobile: viewW() < 700,
    tablet: viewW() >= 700 && viewW() < 1200,
    safe: cachedSafe ?? (cachedSafe = measureSafeArea(root)),
  });

  // ------------------------------------------- chamadas ao Rust
  // Fila serial p/ ops que mudam state (tick/ação/save/load/new):
  // nunca duas mutações concorrentes disputando o mesmo state.
  let queue: Promise<unknown> = Promise.resolve();
  function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = queue.then(fn, fn);
    queue = run.then(() => undefined, () => undefined);
    return run;
  }
  const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
    Promise.race([
      p,
      new Promise<T>((_, reject) =>
        setTimeout(() => reject(new Error("timeout")), ms)),
    ]);

  // Recompensa: era subiu ou objetivo (nextStep) foi concluído e a
  // escada avançou — detectado pelo state, sem tocar na mecânica.
  let lastEra = -1;
  let lastStepId = "";
  let prevResources: Record<string, number> | null = null;
  let prevBuilt = new Map<string, number>();
  const URGENCY_STEPS = new Set(["fome", "divida", "obra-parada", "estoque-inverno"]);
  function adoptState(next: unknown, syncClock = false, quietFloats = false): void {
    if (next && typeof next === "object") {
      const prevRes = prevResources;
      const prevB = prevBuilt;
      state = next;
      world.onState(next);
      // Juicy: ganhos reais de recurso sobem sobre a capital/obra;
      // conclusão de prédio ganha o próprio número flutuante.
      const resNow = rec(rec(next).resources);
      const resLabels: [string, string, number][] = [
        ["ouro", "Ouro", 0xffd97a], ["comida", "Comida", 0xa8e6a1],
        ["madeira", "Madeira", 0xe0aa6e], ["pedra", "Pedra", 0xd8dde2],
        ["ferro", "Ferro", 0xffc4a8], ["sementes", "Sementes", 0xb8e986],
      ];
      if (!quietFloats && prevRes && screen !== "home" && screen !== "create") {
        let slot = 0;
        for (const [key, label, color] of resLabels) {
          const gain = Math.floor(num(resNow[key], 0) - (prevRes[key] ?? 0));
          if (gain >= 1 && slot < 5) {
            spawnFloat(`+${gain} ${label}`,
              world.state.homeX + (slot - 1) * 54,
              world.state.homeY - 58 - slot * 10, color, slot * 0.14);
            slot++;
          }
        }
        for (const b of world.state.buildings) {
          const was = prevB.get(b.id);
          if (was !== undefined && was < 1 && b.built >= 1) {
            spawnFloat("Obra pronta!", b.x, b.y - 54, 0x8fd694, slot * 0.14);
            burst(b.x, b.y, "build");
          }
        }
      }
      prevResources = Object.fromEntries(
        resLabels.map(([key]) => [key, num(resNow[key], 0)]));
      prevBuilt = new Map(world.state.buildings.map((b) => [b.id, b.built]));
      if (syncClock) {
        const hour = num(rec(next).hour, NaN);
        if (Number.isFinite(hour)) dayPhase = dayPhaseForHour(hour);
      }
      const era = Math.floor(num(rec(next).era ?? rec(next).tier, 0));
      const stepId = str(rec(rec(next).nextStep).id);
      const inGame = screen !== "home" && screen !== "create";
      if (lastEra >= 0 && era > lastEra && inGame) {
        const names = ["Acampamento", "Aldeia", "Vila", "Cidade", "Capital", "Reino"];
        celebrateLoot(
          `Nova era: ${names[clamp(era, 0, 5)]}!`,
          "O reino cresceu — recompensa da coroa", true);
      } else if (lastStepId && stepId && stepId !== lastStepId
        && !URGENCY_STEPS.has(lastStepId) && !URGENCY_STEPS.has(stepId)
        && inGame) {
        celebrateLoot("Objetivo concluído!",
          nextStepText(world.state.nextStep) || "Novo objetivo no reino",
          false);
      }
      lastEra = era;
      if (stepId) lastStepId = stepId;
    }
  }
  function toastMessages(messages: unknown): void {
    for (const m of arr(messages).slice(0, 2)) {
      const text = typeof m === "string" ? m : str(rec(m).text ?? rec(m).message);
      if (!text) continue;
      ui.toast(text);
      if (/virou|nova era|Objetivo conclu/i.test(text)) {
        if (lootT < 0) celebrateLoot("Recompensa do reino!", text, true);
      } else if (/Obra pronta|constru/i.test(text)) {
        sound.play("build");
        burst(world.state.homeX, world.state.homeY + 30, "build");
      } else if (/Resumo da esta/i.test(text)) {
        sound.play("bell");
      }
    }
  }

  const ERA_NAMES = ["Acampamento", "Aldeia", "Vila", "Cidade", "Capital", "Reino"];
  const SEASON_NAMES = ["Primavera", "Verão", "Outono", "Inverno"];
  function homeInfo() {
    const hasSave = safeLoadSave() !== null;
    const raw = rec(state);
    const kingdom = state ? str(raw.kingdom ?? raw.kingdomName) : "";
    let detail = "";
    if (state && kingdom) {
      const era = ERA_NAMES[clamp(Math.floor(num(raw.era ?? raw.tier, 0)), 0, 5)];
      const season = SEASON_NAMES[world.state.season] ?? "";
      detail = `${era} · ${season}, ano ${world.state.year}, `
        + `dia ${world.state.day} · ${world.state.pop} habitantes`;
    }
    const objective = state
      ? nextStepText(world.state.nextStep)
      : hasSave
        ? "Continue o reino salvo de onde parou."
        : "Funde seu primeiro reino e abra caminho na névoa.";
    return { hasSave, kingdom, detail, objective };
  }

  function setUiNodes(
    nodes: UiNode[], vp: ViewportInfo,
    meta: Parameters<RewriteUi["setNodes"]>[2],
  ): void {
    lastUiNodes = nodes;
    ui.setNodes(nodes, vp, meta);
  }
  let uiSeq = 0;
  let lastUiAt = 0;
  async function refreshUi(force = false): Promise<void> {
    if (destroyed) return;
    const now = performance.now();
    if (!force && now - lastUiAt < 650) return;
    lastUiAt = now;
    const seq = ++uiSeq;
    const vp = viewportInfo();
    const meta = {
      screen,
      nextStep: state ? world.state.nextStep : null,
      hasSave: safeLoadSave() !== null,
    };
    syncDawn();
    // Tela inicial e criação são próprias (Pixi local): amanhecer,
    // card do salvo, objetivo e campos com input sobreposto. O Rust
    // segue dono de HUD/menus do jogo (op4) e da simulação.
    if (screen === "home") {
      hideCreateInputs();
      setUiNodes(homeNodes(vp, homeInfo()), vp, meta);
      return;
    }
    if (screen === "create") {
      const nodes = createNodes(vp, draft);
      setUiNodes([...nodes, ...pendingNodes(vp)], vp, meta);
      syncCreateInputs(nodes);
      return;
    }
    hideCreateInputs();
    try {
      const result = await withTimeout(host.call(4, {
        state,
        screen,
        page,
        hasSave: meta.hasSave,
        viewport: {
          w: vp.w, h: vp.h, width: vp.w, height: vp.h, dpr: vp.dpr,
          mobile: vp.mobile, tablet: vp.tablet, safe: vp.safe,
        },
        selected, settings, clockHour: clockHour(), speed,
      }), 3500);
      if (destroyed || seq !== uiSeq) return;
      const nodesRaw = Array.isArray(result) ? result : arr(rec(result).nodes);
      const nodes = nodesRaw.filter(
        (n) => n && typeof n === "object",
      ) as UiNode[];
      if (nodes.length === 0) throw new Error("ui vazia");
      setUiNodes([...nodes, ...pendingNodes(vp)], vp, meta);
    } catch {
      if (destroyed || seq !== uiSeq) return;
      // Emergência local: HUD mínimo jogável, nunca tela preta.
      if (!state) {
        screen = "home";
        closeBigMap();
        clearBuildInteraction();
        selected = null;
        minimapGfx.clear();
        disarmOverlayHistory();
        syncDawn();
        setUiNodes(homeNodes(vp, homeInfo()), vp, { ...meta, screen });
      } else {
        if (isMenuScreen(screen)) screen = "game";
        setUiNodes(emergencyHudNodes(vp, speed, tool), vp,
          { ...meta, screen });
      }
    }
  }

  function safeLoadSave(): string | null {
    try { return host.loadSave(); } catch { return null; }
  }

  async function doSave(quiet = false): Promise<void> {
    if (!state) { if (!quiet) ui.toast("Nenhum reino para salvar ainda."); return; }
    await enqueue(async () => {
      const toSave = state && typeof state === "object"
        ? { ...(state as Record<string, unknown>), hour: clockHour(),
            dayPhase, dayLengthSeconds: DAY_LENGTH_SECONDS }
        : state;
      const result = await host.call(5, { state: toSave });
      const save = typeof result === "string" ? result : rec(result).save;
      if (typeof save === "string" && save) {
        host.storeSave(save);
        if (!quiet) ui.toast("Reino salvo.");
      } else if (!quiet) {
        ui.toast("Não consegui salvar agora.");
      }
    }).catch(() => { if (!quiet) ui.toast("Não consegui salvar agora."); });
  }

  async function doNewGame(args: unknown): Promise<void> {
    const a = rec(args);
    // Campo vazio não trava a fundação: sorteia um nome/seed.
    const kingdom = str(a.kingdom ?? a.kingdomName).trim()
      || randomKingdomName();
    const king = str(a.king ?? a.kingName).trim() || randomKingName();
    const seed = str(a.seed).trim() || randomSeedText();
    hideCreateInputs();
    await enqueue(async () => {
      const result = await host.call(1, { seed, kingdom, king });
      adoptState(rec(result).state ?? result, true, true);
    });
    screen = "game";
    speed = 1;
    closeBigMap();
    clearBuildInteraction();
    selected = null;
    disarmOverlayHistory();
    centerHome(viewW() < 600 ? 1.12 : viewW() < 1000 ? 1.0 : 0.92, true);
    startFade(0.92, 0.62);
    sound.play("bell");
    burst(world.state.homeX, world.state.homeY + 20, "hire");
    ui.toast("Reino fundado. Boa sorte, majestade!");
    await refreshUi(true);
    void doSave(true);
  }

  /**
   * Espia o save no boot (op6 em silêncio) p/ o card da tela inicial
   * mostrar reino/objetivo reais. Não avança o tempo nem salva por
   * cima; se o save não abrir, a home mostra o card genérico.
   */
  async function peekSavedWorld(): Promise<void> {
    if (state) return;
    const save = safeLoadSave();
    if (!save) return;
    try {
      await withTimeout(enqueue(async () => {
        const result = await host.call(6, { save });
        adoptState(rec(result).state ?? result, true, true);
      }), 3500);
      centerHome(viewW() < 600 ? 1.12 : viewW() < 1000 ? 1.0 : 0.92);
    } catch {
      state = null; // save ilegível: home genérica, Continuar avisa
    }
  }

  async function doLoad(): Promise<void> {
    const save = safeLoadSave();
    if (!save) { ui.toast("Nenhum save encontrado."); return; }
    await enqueue(async () => {
      const result = await host.call(6, { save });
      adoptState(rec(result).state ?? result, false, true);
    });
    screen = "game";
    speed = 1;
    closeBigMap();
    clearBuildInteraction();
    selected = null;
    disarmOverlayHistory();
    centerHome(viewW() < 600 ? 1.12 : viewW() < 1000 ? 1.0 : 0.92, true);
    startFade(0.85, 0.7);
    sound.play("confirm");
    ui.toast("Reino carregado.");
    await refreshUi(true);
  }

  async function doAction(kind: string, args: unknown): Promise<void> {
    if (!state) { ui.toast("Funde um reino primeiro."); return; }
    try {
      await enqueue(async () => {
        const result = await host.call(3, {
          state, action: { kind, args: args ?? {} },
        });
        const r = rec(result);
        adoptState(r.state ?? (r.buildings ? result : state));
        const message = str(r.message);
        if (message) ui.toast(message);
        else if (r.ok === false) ui.toast("Não foi possível fazer isso.");
        if (r.ok !== false) {
          if (kind === "hire") {
            sound.play("hire");
            burst(world.state.homeX, world.state.homeY + 44, "hire");
          } else if (["build", "field", "road", "fence", "wall",
            "found_daughter", "border_post"].includes(kind)) {
            sound.play("build");
            const ax = num(rec(args).x, world.state.homeX);
            const ay = num(rec(args).y, world.state.homeY + 30);
            burst(ax, ay, "build");
          } else if (/trade|sell|buy|market|tax|loan/i.test(kind)) {
            sound.play("coin");
          }
        } else {
          sound.play("error");
        }
        toastMessages(r.messages);
      });
    } catch {
      ui.toast("O reino não respondeu a essa ordem.");
    }
    await refreshUi(true);
  }

  async function setScreen(next: string): Promise<void> {
    if ((next === "game" || next === "hud" || next === "map") && !state) {
      await doNewGame(draft).catch(() => ui.toast("Não consegui fundar o reino."));
      return;
    }
    const prevScreen = screen;
    screen = next === "hud" || next === "map" ? "game" : next;
    if (screen !== prevScreen) {
      startFade(isDawnScreen() || prevScreen === "home" || prevScreen === "create"
        ? 0.55 : 0.22, 1.5);
      sound.play(screen === "game" ? "confirm" : "click");
    }
    if (screen !== "game") {
      // Sair do mapa cancela a construção por inteiro (ferramenta
      // inclusa) e fecha o mapa grande: nada vaza p/ menu,
      // configurações, home ou criação, nem reaparece ao voltar.
      closeBigMap();
      clearBuildInteraction();
      if (isDawnScreen()) { selected = null; minimapGfx.clear(); }
      if (isMenuScreen(screen)) armOverlayHistory();
      else disarmOverlayHistory();
    } else {
      disarmOverlayHistory();
    }
    page = 0;
    await refreshUi(true);
  }
  function setTool(next: string): void {
    closeBigMap();
    clearBuildInteraction(false);
    tool = next === "build:campo" ? "field"
      : next === "build:cerca" ? "fence" : next;
    const hints: Record<string, string> = {
      select: "Toque numa construção para selecionar.",
      road: "Arraste no mapa para desenhar a estrada.",
      field: "Arraste para marcar o campo.",
      fence: "Arraste para levantar a cerca.",
      "fence-gate": "Arraste a cerca; o primeiro trecho vira portão.",
      demolish: "Toque no que quer demolir.",
      found_daughter: "Toque num chunk seu para fundar a cidade-filha.",
      border_post: "Toque dentro do seu território para erguer o posto.",
    };
    ui.toast((hints[tool] ?? "Toque no mapa para construir.")+" Grade 40: confirme ou cancele.");
  }

  function pendingNodes(vp: ViewportInfo): UiNode[] {
    if(!pending || screen!=="game") return [];
    const w=Math.min(vp.w-20,560), x=(vp.w-w)/2;
    const h=118, y=Math.max(130, vp.h-vp.safe.bottom-86-64-h-8);
    return [
      {id:"selection-confirm",kind:"panel",x,y,w,h,label:"",style:"inventory"},
      {id:"selection-confirm-title",kind:"label",x:x+14,y:y+8,w:w-28,h:28,label:pending.label,style:{name:"bold",fontSize:16,align:"left"}},
      {id:"selection-confirm-reason",kind:"label",x:x+14,y:y+36,w:w-28,h:28,label:pending.ok?`✓ ${pending.reason}`:`✕ ${pending.reason}`,style:{name:"small",fontSize:13,align:"left",color:pending.ok?"#7ed37e":"#ff9a86"}},
      {id:"selection-confirm-yes",kind:"button",x:x+14,y:y+h-58,w:(w-38)/2,h:52,label:"✓ Confirmar",action:"build_confirm",enabled:pending.ok,style:"primary"},
      {id:"selection-confirm-no",kind:"button",x:x+24+(w-38)/2,y:y+h-58,w:(w-38)/2,h:52,label:"✕ Cancelar",action:"build_cancel",style:"danger"},
    ];
  }
  async function validatePending(): Promise<void> {
    if(!pending || !state) return;
    const p=pending;
    try{
      const kind=p.kind==="build"?str(p.args.type):p.kind==="field"?"campo":p.kind;
      const r=rec(await host.call(7,{state,kind,type:kind,x:num(p.args.x,0),y:num(p.args.y,0),w:num(p.args.w,160),h:num(p.args.h,80),points:p.points}));
      if(pending!==p) return;
      p.ok=r.ok===true;
      const cost=rec(r.cost); const costText=Object.entries(cost).filter(([,v])=>num(v,0)>0).map(([k,v])=>`${Math.round(num(v,0))} ${k}`).join(" · ");
      p.reason=`${str(r.message,p.ok?"Pode construir aqui.":"Não pode aqui.")}${costText?` · Custo: ${costText}`:""}`;
    }catch{ p.reason="Validação indisponível — confirme para o reino decidir."; }
    await refreshUi(true);
  }
  function setPending(p:PendingBuild): void { pending=p; selected=null; armOverlayHistory(); void refreshUi(true); void validatePending(); }
  async function confirmPending(): Promise<void> {
    if(!pending) return;
    if(!pending.ok){ui.toast(pending.reason);return;}
    const p=pending; pending=null; disarmOverlayHistory(); sound.play("confirm");
    await doAction(p.kind,p.args);
    if(p.kind==="found_daughter"||p.kind==="border_post") tool="select";
    await refreshUi(true);
  }

  async function takePhoto(): Promise<void> {
    const prevUi=ui.container.visible, prevMap=minimapGfx.visible;
    ui.container.visible=false; minimapGfx.visible=false; app.render();
    try{
      const blob=await new Promise<Blob|null>((resolve)=>canvas.toBlob(resolve,"image/png"));
      if(blob){const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=`maloria-${world.state.kingdomName||"reino"}.png`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),4000);ui.toast("Foto do reino salva em PNG.");}
    }finally{ui.container.visible=prevUi;minimapGfx.visible=prevMap;await refreshUi(true);}
  }
  async function exportSaveFile(): Promise<void> {
    await doSave(true);
    const text=exportSaveText();
    if(!text){ui.toast("Nenhum save para exportar.");return;}
    const blob=new Blob([text],{type:"application/json"});const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="maloria-save.json";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),4000);ui.toast("Save exportado.");
  }
  function importSaveFile(): void {
    const input=document.createElement("input");input.type="file";input.accept=".json,.txt,application/json,text/plain";
    input.onchange=async()=>{const file=input.files?.[0];if(!file)return;const text=await file.text();const result=importSaveText(text);if(!result.ok){ui.toast(result.error??"Save inválido.");return;}await doLoad().catch(()=>ui.toast("Save importado, mas não abriu."));};
    input.click();
  }

  async function handleUiAction(action: string, args: unknown): Promise<void> {
    if (destroyed || !action) return;
    sound.unlock();
    if (!action.startsWith("screen") && action !== "setting:sound"
      && action !== "build_confirm") sound.play("click");
    const a = rec(args);
    // Formas do contrato: screen:<nome>, speed:<n>, tool:<...>
    if (action.startsWith("screen:")) {
      await setScreen(action.slice("screen:".length) || "game");
      return;
    }
    if (action.startsWith("speed:")) {
      const v = Number(action.slice("speed:".length));
      if (SPEEDS.includes(v)) { speed = v; if (v > 0) prevSpeed = v; }
      await refreshUi(true);
      return;
    }
    if (action.startsWith("tool:")) {
      setTool(action.slice("tool:".length) || "select");
      screen = "game";
      disarmOverlayHistory();
      await refreshUi(true);
      return;
    }
    if (action.startsWith("field:")) {
      // Toque no campo Pixi foca o input HTML sobreposto (teclado
      // virtual do celular) — sem window.prompt.
      const id = action.slice("field:".length);
      const key: keyof CreateDraft = id === "field-kingdom" ? "kingdom"
        : id === "field-king" ? "king" : "seed";
      if (screen !== "create") await setScreen("create");
      fieldInputs.get(key)?.focus();
      return;
    }
    if (action.startsWith("random_name:")) {
      const key = action.slice("random_name:".length);
      if (key === "kingdom") draft.kingdom = randomKingdomName(draft.kingdom);
      else if (key === "king") draft.king = randomKingName(draft.king);
      await refreshUi(true);
      return;
    }
    switch (action) {
      case "screen":
        await setScreen(str(a.screen, "game"));
        return;
      case "build_confirm": await confirmPending(); return;
      case "build_cancel":
        clearBuildInteraction();
        disarmOverlayHistory();
        ui.toast("Obra cancelada."); await refreshUi(true); return;
      case "setting:quality": {
        const order:Quality[]=["auto","high","balanced","performance"];
        settings.quality=order[(order.indexOf(settings.quality)+1)%order.length]!; saveSettings();
        app.renderer.resize(viewW(),viewH(),resolutionFor(viewW(),viewH())); ui.toast(`Qualidade: ${settings.quality}`); await refreshUi(true); return;
      }
      case "setting:sound": settings.sound=!settings.sound; saveSettings(); sound.setEnabled(settings.sound); if(settings.sound) sound.play("confirm"); await refreshUi(true); return;
      case "setting:minimap": settings.minimap=!settings.minimap; saveSettings(); await refreshUi(true); return;
      case "setting:particles": settings.particles=!settings.particles; saveSettings(); await refreshUi(true); return;
      case "setting:summary": settings.summaryAuto=!settings.summaryAuto; saveSettings(); await refreshUi(true); return;
      case "setting:autoSave":
      case "setting:autosave": settings.autoSave=!settings.autoSave; saveSettings(); ui.toast(settings.autoSave?"Auto-save ligado.":"Auto-save desligado — salve manualmente."); await refreshUi(true); return;
      case "map_big":
        // Abrir pelas configurações fecha o menu e cancela a
        // construção; fechar volta ao mapa limpo. X/toque fora/
        // Esc/voltar também fecham (ver pointerdown/onKey/popstate).
        if (bigMap) closeBigMap(); else openBigMap();
        await refreshUi(true); return;
      case "photo": await takePhoto(); return;
      case "export_save": await exportSaveFile(); return;
      case "import_save": importSaveFile(); return;
      case "speed": {
        const v = num(a.value ?? a.speed, NaN);
        if (SPEEDS.includes(v)) { speed = v; if (v > 0) prevSpeed = v; }
        await refreshUi(true);
        return;
      }
      case "tool": {
        const t = str(a.tool, "select");
        setTool(t === "build" && a.type ? `build:${String(a.type)}` : t);
        screen = "game";
        disarmOverlayHistory();
        await refreshUi(true);
        return;
      }
      case "action":
        await doAction(str(a.kind), a.args ?? {});
        return;
      case "close":
      case "close_menu":
        closeBigMap();
        screen = state ? "game" : "home";
        clearBuildInteraction();
        selected = null;
        disarmOverlayHistory();
        await refreshUi(true);
        return;
      case "deselect":
        selected = null;
        world.ghostGfx.clear();
        await refreshUi(true);
        return;
      case "page":
        page = Math.max(0, Math.floor(num(a.page, 0)));
        await refreshUi(true);
        return;
      case "next_step": {
        const target = str(a.target, "build");
        if (target === "road" || target === "fence") {
          setTool(target);
          screen = "game";
          disarmOverlayHistory();
          await refreshUi(true);
        } else if (["build", "kingdom", "world", "cards", "more", "economy", "settings"].includes(target)) {
          await setScreen(target);
        } else {
          await setScreen("build");
        }
        return;
      }
      case "continue":
        if (state) await setScreen("game");
        else await doLoad().catch(() => ui.toast("Save não abriu."));
        return;
      case "save":
        await doSave();
        await refreshUi(true);
        return;
      case "load":
        await doLoad().catch(() => ui.toast("Save não abriu."));
        return;
      case "new_game":
        // Sem nomes/seed explícitos, abre a tela de criação própria.
        if (a.kingdom || a.kingdomName || a.seed) {
          await doNewGame(args).catch(() => ui.toast("Não consegui fundar o reino."));
        } else {
          await setScreen("create");
        }
        return;
      case "random_seed":
        draft.seed = randomSeedText();
        await refreshUi(true);
        return;
      case "create_confirm": {
        for (const [key, input] of fieldInputs) {
          draft[key] = input.value.trim() || draft[key];
        }
        await doNewGame(draft).catch(() => ui.toast("Não consegui fundar o reino."));
        return;
      }
      case "noop":
        return;
      default:
        await doAction(action, args);
    }
  }

  // Geometria do minimapa/mapa grande: desenho e toque leem daqui.
  function minimapRect(): { x: number; y: number; size: number } | null {
    if (!state || screen !== "game" || (!settings.minimap && !bigMap)) {
      return null;
    }
    const vp = viewportInfo();
    const size = bigMap
      ? Math.max(180, Math.min(vp.w - 32, vp.h - 190, 620))
      : Math.min(88, vp.w * 0.24);
    return {
      x: bigMap ? (vp.w - size) / 2 : vp.w - vp.safe.right - size - 8,
      y: bigMap ? Math.max(vp.safe.top + 64, 72) : vp.safe.top + (vp.w < 600 ? 196 : 122),
      size,
    };
  }
  /** Botão X do mapa grande (alvo >= 52px, canto do painel). */
  function bigMapCloseRect(): { x: number; y: number; w: number; h: number } | null {
    const r = minimapRect();
    if (!r || !bigMap) return null;
    return { x: r.x + r.size - 26, y: r.y - 26, w: 52, h: 52 };
  }
  const inRect = (
    x: number, y: number,
    r: { x: number; y: number; w: number; h: number },
  ) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

  // ------------------------------------------------------- entrada
  const pointers = new Map<number, { x: number; y: number }>();
  let dragMoved = 0;
  let dragStart: { x: number; y: number; t: number } | null = null;
  let pinchDist = 0;
  let pinchActive=false;
  let pointerWorld: [number, number] | null = null;
  let pointerActive = false;
  let pointerType = "";
  let lastPointerMoveAt = 0;
  let stroke: [number, number][] | null = null;
  let strokeStart: [number, number] | null = null;

  const isStrokeTool = () =>
    tool === "road" || tool === "field" || tool === "fence"
    || tool === "fence-gate" || tool === "wall";

  function nearestBuilding(x: number, y: number): BuildingView | null {
    let best: BuildingView | null = null;
    let bestD = 78;
    for (const b of world.state.buildings) {
      const d = Math.hypot(b.x - x, b.y - y);
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  async function tapWorld(rawX: number, rawY: number): Promise<void> {
    if (!state || screen !== "game" || bigMap) return;
    burst(rawX, rawY, "click");
    sound.play("click");
    const [x,y]=isBuildTool()?snapPt(rawX,rawY):[rawX,rawY];
    if (tool.startsWith("build:")) {
      const type=tool.slice("build:".length);
      const [w]=buildingSize(type,1);
      setPending({kind:"build",label:`Construir ${type} em (${x}, ${y})`,args:{type,building:type,buildingType:type,x,y},rect:{x:x-w/2,y:y-40,w,h:44},ok:true,reason:"Conferindo terra, território e custo…"});
      return;
    }
    if (tool==="demolish") {
      const b=nearestBuilding(x,y);
      const f=world.state.fields.find(fd=>x>=fd.x&&x<=fd.x+fd.w&&y>=fd.y&&y<=fd.y+fd.h);
      setPending({kind:"demolish",label:b?`Demolir ${b.type}?`:f?"Remover campo?":"Demolir trecho aqui?",args:{x,y,id:b?Number(b.id):f&&f.id>=0?f.id:undefined,type:b?.type},rect:{x:x-40,y:y-40,w:80,h:80},ok:true,reason:"Conferindo alvo…"});
      return;
    }
    if(tool==="found_daughter"||tool==="border_post"){
      setPending({kind:tool,label:tool==="found_daughter"?"Fundar cidade-filha aqui?":"Erguer posto de fronteira aqui?",args:{x,y,cx:Math.floor(x/CHUNK),cy:Math.floor(y/CHUNK)},rect:{x:Math.floor(x/CHUNK)*CHUNK,y:Math.floor(y/CHUNK)*CHUNK,w:CHUNK,h:CHUNK},ok:true,reason:"Conferindo se há terra firme aqui…"});
      return;
    }
    const b=nearestBuilding(rawX,rawY);
    const f=world.state.fields.find(fd=>rawX>=fd.x&&rawX<=fd.x+fd.w&&rawY>=fd.y&&rawY<=fd.y+fd.h);
    const biome=world.biomeAtPoint(rawX,rawY);
    selected=b?{kind:"building",id:Number(b.id),type:b.type,x:b.x,y:b.y,label:`${b.type} · nível ${b.level}`,desc:b.built<1?`Em obra: ${Math.round(b.built*100)}%. Construtores trabalham todo dia.`:`Pronta e trabalhando. Bioma: ${biome}.`,detail:`Posição (${Math.round(b.x)}, ${Math.round(b.y)}) · grade 40 · toque Demolir para remover com reembolso parcial.`}
      :f?{kind:"field",id:f.id,x:f.x+f.w/2,y:f.y+f.h/2,label:`Campo de ${f.crop||"cultura"}`,desc:`Crescimento ${Math.round(f.growth*100)}% · ${f.stage}. Bioma: ${biome}.`,detail:`Área ${Math.round(f.w)}×${Math.round(f.h)} · agricultores cuidam e colhem.`}
      :{kind:"place",x:snap(rawX),y:snap(rawY),label:`Terreno · ${biome}`,desc:world.isWaterAt(rawX,rawY)?"Água: pescador trabalha na margem; estrada vira ponte sobre rio, oceano não.":"Terra firme. Use Construir com grade e confirmação.",detail:`Chunk (${Math.floor(rawX/CHUNK)}, ${Math.floor(rawY/CHUNK)}) · posição (${snap(rawX)}, ${snap(rawY)})`};
    await refreshUi(true);
  }

  async function finishStroke(): Promise<void> {
    if(!stroke||!strokeStart||!state||screen!=="game"||bigMap){
      stroke=null;strokeStart=null;world.ghostGfx.clear();return;
    }
    const pts=stroke.map(([x,y])=>snapPt(x,y)).filter((pt,i,a)=>i===0||pt[0]!==a[i-1]![0]||pt[1]!==a[i-1]![1]);
    const start=snapPt(strokeStart[0],strokeStart[1]);
    stroke=null;strokeStart=null;
    if(tool==="field"){
      const end=pts[pts.length-1]??start;
      const x0=Math.min(start[0],end[0]),y0=Math.min(start[1],end[1]);
      const w=clamp(Math.abs(end[0]-start[0]),80,200),h=clamp(Math.abs(end[1]-start[1]),80,160);
      setPending({kind:"field",label:`Demarcar campo ${w}×${h}`,args:{crop:"trigo",x:x0+w/2,y:y0+h/2,w,h},rect:{x:x0,y:y0,w,h},ok:true,reason:"Conferindo fertilidade, água e sobreposição…"});
      return;
    }
    if(pts.length<2){disarmOverlayHistory();ui.toast("Arraste um trecho maior na grade.");return;}
    const kind=tool==="road"?"road":tool==="wall"?"wall":"fence";
    const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
    setPending({kind,label:kind==="road"?"Abrir estrada/ponte neste traço?":kind==="wall"?"Levantar muro neste traço?":"Levantar cerca neste traço?",args:{gate:tool==="fence-gate",points:pts,path:pts.map(([x,y])=>({x,y}))},points:pts,rect:{x:Math.min(...xs),y:Math.min(...ys),w:Math.max(...xs)-Math.min(...xs),h:Math.max(...ys)-Math.min(...ys)},ok:true,reason:"Conferindo traço, água e custo…"});
  }

  const canvasPos = (e: PointerEvent): [number, number] => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  canvas.addEventListener("pointerdown", (e) => {
    const [x, y] = canvasPos(e);
    sound.unlock();
    camVel.x = 0; camVel.y = 0;
    // Mapa grande: X fecha, toque fora fecha, dentro só consome —
    // nunca vaza p/ câmera/construção atrás do overlay.
    if (bigMap) {
      const close = bigMapCloseRect();
      const panel = minimapRect();
      if ((close && inRect(x, y, close))
        || (panel && !inRect(x, y,
          { x: panel.x - 6, y: panel.y - 6, w: panel.size + 12, h: panel.size + 12 }))) {
        closeBigMap();
        void refreshUi(true);
      }
      pointerActive = false;
      pointerWorld = null;
      return;
    }
    if (ui.hitTest(x, y)) return; // botão Pixi cuida do toque
    if (isDawnScreen()) return; // amanhecer: sem câmera/toque no mundo
    if (screen !== "game") {
      // Painel lateral/dock de obras: o reino continua vivo e
      // clicável ao fundo — arrastar fora do painel move a câmera,
      // toque curto fora fecha, toque dentro só consome.
      const inside = lastUiNodes.some((n) => n.w > 0 && n.h > 0
        && inRect(x, y, n));
      pointerWorld = null;
      if (inside || isDawnScreen()) {
        pointerActive = false;
        return;
      }
      pointerActive = true;
      pointerType = e.pointerType || "";
      lastPointerMoveAt = performance.now();
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x, y });
      dragMoved = 0;
      dragStart = { x, y, t: performance.now() };
      return;
    }
    // Toque no minimapa pequeno abre o mapa grande.
    const mini = minimapRect();
    if (mini && inRect(x, y,
      { x: mini.x - 4, y: mini.y - 4, w: mini.size + 8, h: mini.size + 8 })) {
      openBigMap();
      void refreshUi(true);
      return;
    }
    // Painel de confirmação/HUD: toque no painel não é toque no mundo.
    if (lastUiNodes.some((n) => n.kind === "panel" && inRect(x, y, n))) {
      pointerActive = false;
      pointerWorld = null;
      return;
    }
    pointerActive = true;
    pointerType = e.pointerType || "";
    lastPointerMoveAt = performance.now();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x, y });
    dragMoved = 0;
    dragStart = { x, y, t: performance.now() };
    pointerWorld = screenToWorld(x, y);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchDist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      pinchActive=true; // pinça preserva desenho/preview pendente
    } else if (isStrokeTool() && state && screen === "game" && !bigMap) {
      const snapped=snapPt(pointerWorld[0],pointerWorld[1]);
      stroke=[snapped];strokeStart=snapped;pending=null;
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    if (bigMap) {
      pointerWorld = null; // hover não acende ghost atrás de overlay
      return;
    }
    if (screen !== "game") {
      // Arrastar fora do painel lateral move a câmera (reino vivo
      // ao fundo), sem acender ghost nem construir atrás do menu.
      pointerWorld = null;
      const prevMenu = pointers.get(e.pointerId);
      if (!prevMenu || isDawnScreen()) return;
      const [mx, my] = canvasPos(e);
      pointers.set(e.pointerId, { x: mx, y: my });
      const mdx = mx - prevMenu.x;
      const mdy = my - prevMenu.y;
      dragMoved += Math.abs(mdx) + Math.abs(mdy);
      if (dragMoved > 6) {
        camT.x -= mdx / camT.scale;
        camT.y -= mdy / (camT.scale * CAM_TILT);
        camVel.x = -mdx / camT.scale * 42;
        camVel.y = -mdy / (camT.scale * CAM_TILT) * 42;
        applyCamera();
      }
      return;
    }
    pointerType = e.pointerType || pointerType;
    lastPointerMoveAt = performance.now();
    const [x, y] = canvasPos(e);
    const mini = minimapRect();
    pointerWorld = ui.hitTest(x, y)
      || (mini && inRect(x, y,
        { x: mini.x - 4, y: mini.y - 4, w: mini.size + 8, h: mini.size + 8 }))
      || lastUiNodes.some((n) => n.kind === "panel" && inRect(x, y, n))
      ? null
      : screenToWorld(x, y);
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    pointers.set(e.pointerId, { x, y });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      const midX = (a!.x + b!.x) / 2;
      const midY = (a!.y + b!.y) / 2;
      if (pinchDist > 0) {
        camVel.x = 0; camVel.y = 0;
        const anchor: [number, number] = [
          camT.x + (midX - viewW() / 2) / camT.scale,
          camT.y + (midY - viewH() / 2) / (camT.scale * CAM_TILT),
        ];
        camT.scale = clamp(camT.scale * (dist / pinchDist),
          minScale(), maxScale());
        camT.x = anchor[0] - (midX - viewW() / 2) / camT.scale;
        camT.y = anchor[1]
          - (midY - viewH() / 2) / (camT.scale * CAM_TILT);
        applyCamera();
      }
      pinchDist = dist;
      dragMoved += 10;
      return;
    }
    const dx = x - prev.x;
    const dy = y - prev.y;
    dragMoved += Math.abs(dx) + Math.abs(dy);
    if (stroke && pointerWorld) {
      const snapped=snapPt(pointerWorld[0],pointerWorld[1]);
      const last = stroke[stroke.length - 1]!;
      if (snapped[0]!==last[0]||snapped[1]!==last[1]) stroke.push(snapped);
      return;
    }
    if (dragMoved > 6) {
      camT.x -= dx / camT.scale;
      camT.y -= dy / (camT.scale * CAM_TILT);
      camVel.x = -dx / camT.scale * 42;
      camVel.y = -dy / (camT.scale * CAM_TILT) * 42;
      applyCamera();
    }
  });

  const endPointer = (e: PointerEvent) => {
    pointerActive = false;
    if (e.pointerType !== "mouse") pointerWorld = null;
    const wasStroke = stroke !== null;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchDist = 0;
    if (pointers.size > 0) return;
    if(pinchActive){pinchActive=false;if(wasStroke)void finishStroke();dragStart=null;return;}
    const [x, y] = canvasPos(e);
    if (screen !== "game" && isMenuScreen(screen)) {
      // Toque curto fora do painel fecha; arrasto foi câmera.
      if (dragStart && dragMoved <= 8
        && performance.now() - dragStart.t < 600) {
        void handleUiAction("close_menu", null);
      }
      dragStart = null;
      return;
    }
    if (wasStroke) {
      void finishStroke();
    } else if (dragStart && dragMoved <= 8
      && performance.now() - dragStart.t < 600
      && !ui.hitTest(x, y) && !isDawnScreen()) {
      const [wx, wy] = screenToWorld(x, y);
      void tapWorld(wx, wy);
    }
    dragStart = null;
  };
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);
  canvas.addEventListener("pointerleave", () => {
    pointerActive = false;
    pointerWorld = null;
    world.ghostGfx.clear();
  });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (isDawnScreen() || bigMap) return;
    const [x, y] = canvasPos(e as unknown as PointerEvent);
    if (screen !== "game" && ui.hitTest(x, y)) return;
    camVel.x = 0; camVel.y = 0;
    const anchor: [number, number] = [
      camT.x + (x - viewW() / 2) / camT.scale,
      camT.y + (y - viewH() / 2) / (camT.scale * CAM_TILT),
    ];
    camT.scale = clamp(
      camT.scale * Math.exp(-e.deltaY * 0.0012), minScale(), maxScale(),
    );
    camT.x = anchor[0] - (x - viewW() / 2) / camT.scale;
    camT.y = anchor[1] - (y - viewH() / 2) / (camT.scale * CAM_TILT);
    applyCamera();
  }, { passive: false });
  canvas.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (bigMap) closeBigMap();
    clearBuildInteraction();
    selected = null;
    disarmOverlayHistory();
    void refreshUi(true);
  });

  const onKey = (e: KeyboardEvent) => {
    if (destroyed) return;
    // Digitando num campo da criação: teclas são do input.
    if (e.target instanceof HTMLInputElement) return;
    const pan = 110 / camT.scale;
    const worldKeys = screen === "game" && !bigMap;
    if (e.key === " ") {
      e.preventDefault();
      speed = speed === 0 ? prevSpeed : 0;
      void refreshUi(true);
    } else if (e.key === "Escape") {
      if (bigMap) { closeBigMap(); void refreshUi(true); }
      else if (pending || stroke) {
        clearBuildInteraction();
        disarmOverlayHistory();
        void refreshUi(true);
      } else if (isMenuScreen(screen)) {
        void handleUiAction("close_menu", null);
      } else if (tool !== "select" || selected) {
        clearBuildInteraction();
        selected = null;
        void refreshUi(true);
      }
    } else if (["1", "2", "3", "4", "5"].includes(e.key)) {
      speed = [1, 2, 4, 12, 30][Number(e.key) - 1]!;
      prevSpeed = speed;
      void refreshUi(true);
    } else if (worldKeys && (e.key === "ArrowLeft" || e.key === "a")) { camT.x -= pan; applyCamera(); }
    else if (worldKeys && (e.key === "ArrowRight" || e.key === "d")) { camT.x += pan; applyCamera(); }
    else if (worldKeys && (e.key === "ArrowUp" || e.key === "w")) { camT.y -= pan; applyCamera(); }
    else if (worldKeys && (e.key === "ArrowDown" || e.key === "s")) { camT.y += pan; applyCamera(); }
    else if (worldKeys && (e.key === "+" || e.key === "=")) { camT.scale *= 1.18; applyCamera(); }
    else if (worldKeys && e.key === "-") { camT.scale /= 1.18; applyCamera(); }
  };
  window.addEventListener("keydown", onKey);
  window.addEventListener("popstate", onPopState);

  // ------------------------------------------------- ghost/seleção
  // Ghost pintado conforme a validação local (placementValidity):
  // verde = pode, âmbar + X = não pode (chunk alheio,
  // água do worldgen, sobreposição). O toque continua indo p/ o
  // Rust, que é a autoridade final e explica a recusa.
  // Validação autoritativa do Rust (op 7) com cache por célula de
  // 10 un.: o ghost pinta verde/âmbar pelo Rust, sem chamar a
  // cada quadro. Enquanto a resposta não vem, usa a checagem local.
  const validateCache = new Map<string, boolean>();
  function rustValidate(type: string, x: number, y: number): boolean | null {
    const key = `${type}:${Math.round(x / 10)}:${Math.round(y / 10)}:${world.state.totalDays}`;
    const hit = validateCache.get(key);
    if (hit !== undefined) return hit;
    if (validateCache.size > 400) validateCache.clear();
    validateCache.set(key, true); // placeholder otimista até responder
    void host.call(7, { state, type, x, y })
      .then((r: any) => { validateCache.set(key, r?.ok === true); })
      .catch(() => { validateCache.delete(key); });
    return null;
  }
  function ghostCheck(
    kind: "build" | "field" | "road" | "fence" | "demolish",
    x: number, y: number, w: number, h: number,
  ) {
    const s = world.state;
    const cx = x + w / 2;
    const cy = y + h / 2;
    let claimed: boolean | null = null;
    if (s.claims.length > 0) {
      const key = s.chunkKeyAt(cx, cy);
      claimed = s.claims.some((c) =>
        `${c.cx},${c.cy}` === key
        && (c.owner === "1" || c.owner === "coroa"
          || c.owner === "player" || c.owner === s.kingdomName));
    }
    const insetX = Math.min(14, w / 4);
    const insetY = Math.min(14, h / 4);
    const water = world.isWaterAt(cx, cy)
      || world.isWaterAt(x + insetX, y + insetY)
      || world.isWaterAt(x + w - insetX, y + insetY)
      || world.isWaterAt(x + insetX, y + h - insetY)
      || world.isWaterAt(x + w - insetX, y + h - insetY);
    const obstacles = [
      ...s.buildings.map((b) => {
        const [bw] = buildingSize(b.type, b.level);
        return { x: b.x - bw / 2, y: b.y - 34, w: bw, h: 40 };
      }),
      ...s.fields.map((f) => ({ x: f.x, y: f.y, w: f.w, h: f.h })),
    ];
    return placementValidity({
      kind, x, y, w, h, claimed, water, obstacles,
      hasTarget: kind === "demolish"
        ? nearestBuilding(cx, cy) !== null : undefined,
    });
  }

  function drawGhost(time: number): void {
    const g=world.ghostGfx;g.clear();
    // Portão único e estrito: fora do mapa do jogo (HUD é o jogo;
    // menu, configurações, mapa grande, home, criação não são)
    // nada de grade/ghost/seleção — nem resíduo de quadro anterior.
    if(screen!=="game"||bigMap||!state) return;
    const sel=rec(selected);
    if(tool==="select"&&typeof sel.x==="number"&&typeof sel.y==="number"&&!pending&&!stroke){
      const pulse=1+Math.sin(time*3.2)*0.06;
      const sr=44*pulse;
      g.rect(sel.x-sr,sel.y-14-sr,sr*2,sr*2)
        .stroke({width:3.5,color:0xe8b84a,alpha:0.95});
    }
    // Grade/ghost SÓ durante a interação ativa de construção
    // (arrastar, confirmar, tocar ou mouse pairando com ferramenta
    // de obra). Ferramenta selecionar nunca acende grade.
    const showGhost = isBuildTool() && ghostVisible({
      screen, tool, stroke: stroke !== null, pending: pending !== null,
      pointerActive, pointerType,
      msSinceMove: performance.now() - lastPointerMoveAt,
      pointerOverUi: pointerWorld === null && !pending && !stroke,
      pointerInside: pointerWorld !== null || pending !== null || stroke !== null,
    });
    if (!showGhost) return;
    // Grade alinhada ao snap (40) só ao redor da interação
    // (ponteiro/traço/confirmação), nunca a tela inteira: contida
    // visualmente e mais barata de desenhar a cada quadro.
    const focus: [number, number] | null = pending?.rect
      ? [pending.rect.x + pending.rect.w / 2, pending.rect.y + pending.rect.h / 2]
      : stroke && stroke.length
        ? stroke[stroke.length - 1]!
        : pointerWorld;
    if(focus){
      const R=340;
      const vw=viewW()/cam.scale,vh=viewH()/(cam.scale*CAM_TILT);
      const x0=Math.max(Math.floor((cam.x-vw/2)/40)*40,Math.floor((focus[0]-R)/40)*40);
      const x1=Math.min(cam.x+vw/2,focus[0]+R);
      const y0=Math.max(Math.floor((cam.y-vh/2)/40)*40,Math.floor((focus[1]-R)/40)*40);
      const y1=Math.min(cam.y+vh/2,focus[1]+R);
      for(let x=x0;x<=x1;x+=40){const major=((x%200)+200)%200===0;g.moveTo(x,y0).lineTo(x,y1).stroke({width:major?2:1,color:major?0xe8b84a:0xffffff,alpha:major?0.38:0.15});}
      for(let y=y0;y<=y1;y+=40){const major=((y%200)+200)%200===0;g.moveTo(x0,y).lineTo(x1,y).stroke({width:major?2:1,color:major?0xe8b84a:0xffffff,alpha:major?0.38:0.15});}
    }
    const cross=(cx:number,cy:number,r:number)=>{g.moveTo(cx-r,cy-r).lineTo(cx+r,cy+r).stroke({width:5,color:0xf59a23});g.moveTo(cx+r,cy-r).lineTo(cx-r,cy+r).stroke({width:5,color:0xf59a23});};
    const rectPreview=(r:{x:number;y:number;w:number;h:number},ok:boolean)=>{
      for(let by=Math.floor(r.y/40)*40;by<r.y+Math.max(40,r.h);by+=40)
        for(let bx=Math.floor(r.x/40)*40;bx<r.x+Math.max(40,r.w);bx+=40){
          g.rect(bx,by,40,40).fill({color:ok?0x8cc868:0xf59a23,alpha:0.3});
          g.rect(bx,by,40,40).stroke({width:2.5,color:ok?0x3f7d2e:0xb86a0a,alpha:0.98});
        }
      if(!ok)cross(r.x+r.w/2,r.y+r.h/2,16);
    };
    if(pending){
      if(pending.rect)rectPreview(pending.rect,pending.ok);
      if(pending.points&&pending.points.length>1){
        g.moveTo(pending.points[0]![0],pending.points[0]![1]);
        for(const [x,y] of pending.points.slice(1))g.lineTo(x,y);
        g.stroke({width:pending.kind==="road"?22:pending.kind==="wall"?15:8,color:pending.ok?(pending.kind==="road"?0xd8bc8a:0xa87e52):0xf59a23,alpha:0.9});
        for(const [x,y] of pending.points)g.rect(x-5,y-5,10,10).fill({color:pending.ok?0xe8b84a:0xf59a23});
      }
      return;
    }
    if(!pointerWorld)return;
    const [rawX,rawY]=pointerWorld;const [x,y]=isBuildTool()?snapPt(rawX,rawY):[rawX,rawY];
    if(tool.startsWith("build:")){
      const type=tool.slice(6);const [w,h]=buildingSize(type,1);
      const local=ghostCheck("build",x-w/2,y-40,w,44);const rust=rustValidate(type,x,y);
      const ok=rust===null?local.ok:rust&&local.ok;
      rectPreview({x:x-w/2,y:y-40,w,h:44},ok);
      g.rect(x-w/2,y-h,w,h).fill({color:ok?0x8cc868:0xf59a23,alpha:0.28});
      g.poly([x-w*0.58,y-h*0.62,x,y-h-12,x+w*0.58,y-h*0.62]).fill({color:ok?0xc05a34:0x8a5a1e,alpha:0.5});
    }else if(tool==="demolish"){
      const check=ghostCheck("demolish",x-40,y-40,80,80);rectPreview({x:x-40,y:y-40,w:80,h:80},check.ok);
    }
    if(stroke&&stroke.length){
      const pts=stroke.map(([px,py])=>snapPt(px,py));
      if(tool==="field"&&strokeStart){
        const end=pts[pts.length-1]!;const x0=Math.min(strokeStart[0],end[0]),y0=Math.min(strokeStart[1],end[1]);
        const w=clamp(Math.abs(end[0]-strokeStart[0]),80,200),h=clamp(Math.abs(end[1]-strokeStart[1]),80,160);
        rectPreview({x:x0,y:y0,w,h},ghostCheck("field",x0,y0,w,h).ok);
      }else{
        const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
        const kind=tool==="road"?"road":"fence";
        const check=ghostCheck(kind,Math.min(...xs),Math.min(...ys),Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys));
        g.moveTo(pts[0]![0],pts[0]![1]);for(const [px,py] of pts.slice(1))g.lineTo(px,py);
        g.stroke({width:tool==="road"?22:tool==="wall"?15:8,color:!check.ok?0xf59a23:tool==="road"?0xd8bc8a:0xa87e52,alpha:0.9});
        for(const [px,py] of pts)g.rect(px-5,py-5,10,10).fill({color:check.ok?0xe8b84a:0xf59a23});
      }
    }
  }

  function drawMinimap(): void {
    const g=minimapGfx;g.clear();
    // Só no mapa do jogo: em menu/configurações/home/criação o
    // minimapa (e o mapa grande) não desenham nada.
    const rect=minimapRect();
    if(!rect)return;
    const vp=viewportInfo();
    const {x,y,size}=rect;
    if(bigMap){
      // Fundo escurecido: deixa claro que é overlay e que tocar
      // fora fecha. X desenhado e clicável no canto do painel.
      g.rect(0,0,vp.w,vp.h).fill({color:0x050607,alpha:0.62});
    }
    const range=bigMap?5200:2600;
    const sx=(wx:number)=>x+size/2+(wx-world.state.homeX)/range*size;
    const sy=(wy:number)=>y+size/2+(wy-world.state.homeY)/range*size;
    g.rect(x-5,y-5,size+10,size+10).fill({color:0x0b0d0f,alpha:0.92});
    g.rect(x-5,y-5,size+10,size+10).stroke({width:1.6,color:0xd8dde2,alpha:0.65});
    g.rect(x,y,size,size).fill({color:0x87b06a,alpha:0.98});
    for(const [key,biome] of world.state.explored){
      const [cx,cy]=key.split(",").map(Number);if(!Number.isFinite(cx)||!Number.isFinite(cy))continue;
      const px=sx(cx!*CHUNK),py=sy(cy!*CHUNK),cell=size*CHUNK/range;
      if(px<x-cell||py<y-cell||px>x+size||py>y+size)continue;
      const color=biome==="oceano"?0x4a86c8:biome==="montanha"?0x9aa0a3:biome==="deserto"?0xe3c98a:biome==="floresta"?0x4c8a42:biome==="pantano"?0x6f9274:biome==="tundra"?0xeef3f5:biome==="costa"?0xe8d49a:0x8fc46a;
      const rx=Math.max(x,px),ry=Math.max(y,py);
      g.rect(rx,ry,Math.min(cell,x+size-rx),Math.min(cell,y+size-ry)).fill({color,alpha:0.95});
    }
    for(const c of world.state.claims){
      const px=sx(c.cx*CHUNK),py=sy(c.cy*CHUNK),cell=size*CHUNK/range;
      g.rect(px,py,cell,cell).stroke({width:c.owner==="1"?1.8:1,color:c.owner==="1"?0xf59a23:0x8fa3c8,alpha:0.85});
    }
    for(const st of world.state.settlements)g.circle(sx(st.x),sy(st.y),2.6).fill({color:0x8fa3c8}).stroke({width:1,color:0xffffff,alpha:0.9});
    g.circle(sx(world.state.homeX),sy(world.state.homeY),4).fill({color:0xf07d1a}).stroke({width:1.5,color:0xffffff});
    const vw=viewW()/cam.scale,vh=viewH()/(cam.scale*CAM_TILT);
    g.rect(sx(cam.x-vw/2),sy(cam.y-vh/2),vw/range*size,vh/range*size).stroke({width:1.8,color:0xffffff,alpha:0.95});
    g.rect(x,y,size,size).stroke({width:1.6,color:0xd8dde2,alpha:0.7});
    g.rect(x,y,size,3).fill({color:0xf07d1a,alpha:0.95});
    if(bigMap){
      const close=bigMapCloseRect()!;
      const ccx=close.x+close.w/2, ccy=close.y+close.h/2;
      g.poly([ccx-17,ccy-24,ccx+17,ccy-24,ccx+24,ccy-17,ccx+24,ccy+17,ccx+17,ccy+24,ccx-17,ccy+24,ccx-24,ccy+17,ccx-24,ccy-17]).fill({color:0x232a3c,alpha:0.97});
      g.poly([ccx-17,ccy-24,ccx+17,ccy-24,ccx+24,ccy-17,ccx+24,ccy+17,ccx+17,ccy+24,ccx-17,ccy+24,ccx-24,ccy+17,ccx-24,ccy-17]).stroke({width:2,color:0xf59a23,alpha:0.95});
      g.moveTo(ccx-9,ccy-9).lineTo(ccx+9,ccy+9)
        .stroke({width:4.5,color:0xffffff,alpha:1});
      g.moveTo(ccx+9,ccy-9).lineTo(ccx-9,ccy+9)
        .stroke({width:4.5,color:0xffffff,alpha:1});
    }
  }

  // -------------------------------------- partículas ambiente/clima
  // Pólen e poeira dourada de dia, folhas no outono, vagalumes à
  // noite, chuva/neve com vento — profundidade por tamanho/alpha,
  // teto por qualidade e pelo setting de partículas.
  const MAX_WEATHER = 300;
  const wx = new Float32Array(MAX_WEATHER);
  const wy = new Float32Array(MAX_WEATHER);
  const wv = new Float32Array(MAX_WEATHER);
  const wz = new Float32Array(MAX_WEATHER); // profundidade 0 longe 1 perto
  for (let i = 0; i < MAX_WEATHER; i++) {
    wx[i] = Math.random();
    wy[i] = Math.random();
    wv[i] = 0.5 + Math.random();
    wz[i] = Math.random();
  }
  function updateWeather(dt: number, time: number, light: LightRig): void {
    const w = viewW(), h = viewH();
    const weather = world.state.weather.toLowerCase();
    const raining = weather.includes("chuva") || weather.includes("tempestade");
    const snowing = weather.includes("neve") || weather.includes("nevasca")
      || (world.state.season === 3 && weather.includes("frio"));
    const qualityMul = settings.quality === "performance" ? 0.45
      : settings.quality === "high" ? 1 : 0.75;
    const cap = !settings.particles ? 20 : Math.min(
      MAX_WEATHER, Math.floor((w * h) / 7800),
      Math.floor((raining || snowing ? 250 : 130) * qualityMul),
    );
    const gust = Math.sin(time * 0.23) * 0.5 + Math.sin(time * 0.71) * 0.3;
    for (let i = 0; i < cap; i++) {
      const depth = 0.45 + wz[i]! * 0.9;
      const fall = raining ? 1.6 : snowing ? 0.17
        : light.night > 0.4 ? 0.012 : 0.03;
      wy[i] = (wy[i]! + dt * fall * wv[i]! * depth + 1) % 1;
      wx[i] = (wx[i]! + dt * ((raining ? 0.16 : 0.018)
        + gust * 0.02) * wv[i]! * depth
        + Math.sin(time * (0.6 + wz[i]!) + i * 1.3) * 0.0006 + 1) % 1;
      const x = wx[i]! * w;
      const y = wy[i]! * h;
      if (raining) {
        put(weatherPool, atlas.util.white, x, y, 1.6 + depth, 13 * depth,
          0xa8cfe8, 0.34 + depth * 0.3);
      } else if (snowing) {
        put(weatherPool, atlas.util.disc, x, y, 4.5 * depth, 4.5 * depth,
          0xffffff, 0.5 + depth * 0.4);
      } else if (light.night > 0.35) {
        const blink = Math.pow(
          Math.abs(Math.sin(time * 1.6 + i * 2.3)), 2);
        put(weatherPool, atlas.util.glow, x, y, 15 * depth, 15 * depth,
          0xd8f29a, 0.55 * blink * depth);
      } else if (world.state.season === 2) { // folhas de outono
        const sway = Math.sin(time * 2.2 + i * 1.9) * 6;
        put(weatherPool, atlas.util.disc, x + sway, y,
          6.5 * depth, 4.2 * depth,
          i % 3 ? 0xcf6e30 : 0xe8a83c, 0.4 + depth * 0.4);
      } else { // pólen/poeira dourada na luz
        const tint = light.dusk > 0.3 ? 0xffc98a
          : world.state.season === 0 ? 0xf0c8d8 : 0xffe9a8;
        put(weatherPool, atlas.util.glow, x, y, 8 * depth, 8 * depth,
          tint, (0.16 + light.warm * 0.3) * depth);
      }
    }
    flushPool(weatherPool);
  }

  // ---------------------------------------------------- tempo/noite
  let tickInFlight = false;
  let lastClockUiAt = 0;
  let autosaveAt = performance.now() + 25000;
  let dirtyDays = 0;

  async function runTick(days: number): Promise<void> {
    if (!state || tickInFlight || days <= 0) return;
    tickInFlight = true;
    try {
      await enqueue(async () => {
        const result = await host.call(2, { state, days });
        const r = rec(result);
        adoptState(r.state ?? result);
        toastMessages(r.messages);
      });
      dirtyDays += days;
      void refreshUi();
    } catch {
      // tick falhou: pausa p/ não martelar o bridge; jogador retoma
      speed = 0;
      ui.toast("O tempo parou — toque em ▶ para continuar.");
      void refreshUi(true);
    } finally {
      tickInFlight = false;
    }
  }

  // --------------------------------------------------------- loop
  let elapsed = 0;
  app.ticker.add((ticker) => {
    if (destroyed) return;
    const dt = Math.min(0.1, ticker.deltaMS / 1000);
    elapsed += dt;
    const now = performance.now();

    if (state && screen !== "home" && screen !== "create" && speed > 0) {
      // 1 dia = 600s em 1x (x4=150s, x12=50s, x30=20s por dia).
      dayPhase += dt * speed * DAYS_PER_SEC_AT_X1;
      if (dayPhase >= 1) {
        const days = Math.min(30, Math.floor(dayPhase));
        dayPhase -= days;
        if (!tickInFlight) void runTick(days);
      }
      // Relógio da HUD anda sem esperar o tick do dia.
      if (screen === "game" && now - lastClockUiAt > 5000) {
        lastClockUiAt = now;
        void refreshUi();
      }
    }
    if (settings.autoSave && state && dirtyDays > 0 && now >= autosaveAt) {
      autosaveAt = now + 25000;
      dirtyDays = 0;
      void doSave(true);
    }

    const hour = clockHour();
    const light = lightForHour(isDawnScreen() ? 6.4 : hour);
    world.setLight(light.hour);
    drawGrade(light, dt);
    drawFx(dt, elapsed);
    drawLoot(dt, elapsed);
    sound.setScene(isDawnScreen() ? "home" : "game",
      light.night > 0.5,
      /chuva|tempestade/.test(world.state.weather.toLowerCase()));

    if (isDawnScreen()) {
      // Amanhecer: só chama das tochas + clima leve; mundo dorme
      // (sem assar chunk nem entidade atrás do menu). Ghost e
      // minimapa são apagados p/ não sobrar resíduo sobre a home.
      world.ghostGfx.clear();
      minimapGfx.clear();
      dawn.update(elapsed);
      updateWeather(dt, elapsed, light);
      drawFloats(dt);
      ui.update(now);
      return;
    }
    applyCamera(dt);
    const viewWorldW = viewW() / cam.scale;
    const viewWorldH = viewH() / (cam.scale * CAM_TILT);
    const viewX = cam.x - viewWorldW / 2;
    const viewY = cam.y - viewWorldH / 2;
    world.updateChunks(viewX, viewY, viewWorldW, viewWorldH);
    world.updateEntities(
      elapsed, cam.scale, light.night * 0.52, hour,
      viewX, viewY, viewWorldW, viewWorldH,
    );
    drawMinimap();
    world.updateWater(elapsed, cam.scale, viewX, viewY, viewWorldW, viewWorldH);
    drawGhost(elapsed);
    updateWeather(dt, elapsed, light);
    drawFloats(dt);
    ui.update(now);
  });

  // -------------------------------------------------------- resize
  let resizeTimer = 0;
  let lastW = viewW(), lastH = viewH();
  const onResize = () => {
    const w = viewW(), h = viewH();
    if (Math.abs(w - lastW) < 2 && Math.abs(h - lastH) < 2) return;
    lastW = w; lastH = h;
    cachedSafe = null;
    // sem piscar: mesmo canvas, só backing/transform mudam
    app.renderer.resize(w, h, resolutionFor(w, h));
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    lastGradeKey = "";
    dawn.draw(w, h);
    applyCamera();
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => { void refreshUi(true); }, 140);
  };
  const resizeObserver = typeof ResizeObserver !== "undefined"
    ? new ResizeObserver(onResize) : null;
  resizeObserver?.observe(root);
  window.addEventListener("resize", onResize);
  window.addEventListener("orientationchange", onResize);

  const onVisibility = () => {
    if (document.visibilityState === "hidden" && state && settings.autoSave) void doSave(true);
  };
  document.addEventListener("visibilitychange", onVisibility);
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    ui.toast("A tela piscou — restaurando o reino…");
  });
  canvas.addEventListener("webglcontextrestored", () => {
    app.renderer.resize(viewW(), viewH(), resolutionFor(viewW(), viewH()));
    dawn.draw(viewW(), viewH());
    void refreshUi(true);
    app.render();
  });

  holder.__maloriaRewriteDestroy = () => {
    destroyed = true;
    resizeObserver?.disconnect();
    window.removeEventListener("resize", onResize);
    window.removeEventListener("orientationchange", onResize);
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("popstate", onPopState);
    disarmOverlayHistory();
    document.removeEventListener("visibilitychange", onVisibility);
    inputLayer.remove();
    sound.destroy();
    dawn.destroy();
    ui.destroy();
    atlas.destroy();
    try { app.destroy(true, { children: true }); } catch { /* já caiu */ }
  };

  // Home pinta já, sem esperar save/WASM de espiada; depois o card
  // ganha reino/objetivo reais e repinta.
  await refreshUi(true);
  app.render();
  await peekSavedWorld();
  await refreshUi(true);
  app.ticker.start();
  app.render();
  // Contrato é Promise<void>; devolver o dispose como bônus p/ o
  // main.ts conseguir limpar num re-boot no mesmo root.
  return holder.__maloriaRewriteDestroy as unknown as void;
}
