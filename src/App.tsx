import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
BookOpen, CalendarDays, Church, Coins, Crown, Download, Droplets,
Flower2, GraduationCap, Hammer, Handshake, Heart, Home,
Leaf, Minus, Mountain, Pause, Pickaxe, Play, Plus, RotateCcw, Save,
ScrollText, Search, Shield, Snowflake, Sprout, Store, Sun, Swords,
ThermometerSun, TreePine, Users, Wheat, X, ZoomIn, ZoomOut, Maximize,
FlaskConical, Landmark, Beef, Grape, Carrot, Fish, Egg, ShieldAlert,
Tent, Coffee, Fence, Wind, Globe2, Bell, Package, Ship,
Camera, Hand, Route, Crop, CloudRain, CloudFog, CloudSun, Axe, Trash2, Beer,
TrendingUp, BellRing, Eye, EyeOff, LocateFixed, ChevronDown, Volume2, VolumeX,
Flame, PartyPopper, Flag, Undo2, Upload, Layers, ThumbsUp,
Mail, MailOpen, CheckCheck, Compass, Sparkles, PanelRightClose, PanelRightOpen, Check, Dices, MapPin,
Grid3x3, Moon, Sunrise, Sunset, Lock, Map as MapIcon, Minimize2, Navigation, Pencil, Copy,
History, Gauge, ArchiveRestore, Gem, Anvil,
Cloud, CloudSnow, Waves, Footprints, DoorOpen, Music, Baby
} from "lucide-react";
import { api } from "./api";
import {
ANIMALS, BUILDING_CATS, BUILDINGS, CONTINENTS, CROPS, EVENTS, LAWS, NEIGHBORS,
OBJECTIVES, REGIONS, RESOURCES, SEASONS, SEASON_DAYS, TECHS, TERRAIN_LABELS, WORLD, WORLD_H, WORLD_OX, WORLD_OY, WORLD_W,
CAPITAL, generateWorld, randomSeedText, worldRaster, worldRasterRegion, buildingById, pathRuns,
continentById, cropById, lawById, regionById, resourceById, techById, threatById,
WORLD_SIZES, worldSizeDef, POI_LABELS, activeNeighbors, activeRegions, resourceNodes,
RESOURCE_NODE_LABELS, ORE_DEFS, oreDef, caves, type WorldSizeId
} from "./game/data";
import {
BUILD_GRID_STEP, ChunkStreamer, ExploredBitset, snapToBuildGrid, tileLevelForScale, visibleTiles,
} from "./game/engine-core";
import {
CENTRAL_LEVELS, DECREES, DISASTER_LABELS, FIELD_LEVELS, JOB_HINTS, JOB_LABELS, JOB_TIER, TIERS, WEATHER_LABELS,
addDrawing, addPraca, applyDecree, bridgeCount, buildingNearRoad, canUpgradeCentral, celebrateFestival,
centralName, centralUpgradeCost, claimRegion, clearLand, createCustomField, customFieldCheck, customFieldCost,
enclosuresOf, herdWaitingTotal,
demolishBuilding, dispatchCaravan, drawingCost, drawingCostForPoints, escortCaravan, fieldNearRoad,
houseFamily, houseUpgradeCost, longestRoad, objectiveProgress, placementError, plantGrove,
removeLandRect, respondDisaster, rewardLabel, territoryRadius, undoLastDrawing, upgradeCentral, upgradeHouse,
economySummary, fieldArea, jobCap, nextTierReqs, placeBuilding, renameField,
storageCap, tierName,
buyAnimals, buyGoods, continentBuyPrice, continentDiplomacy,
continentSellPrice, defensePower, diplomacy, fertilizeField, fightThreat,
foodCap, forecast, foundVillage, hasLaw, hasTech, herdCap,
herdTotal, hireSpecialist, housingCap, idleWorkers, improveField,
improveFieldCost, marketBuyPrice, marketPrice, migrateSave, newGame,
openRoute, payThreat, plantCrop, resolveEventChoice, sellAnimals, sellGoods,
removeCustomField, removeDrawing, sendShipment, setFieldRest, signLaw,
buildingNeeds, coverageAt, COVERAGE_LABELS, fertilityAt, fertilityLabel, fieldNeeds, houseNeeds, islandAccess,
approval, approvalLabel, buildingEtaDays, centralUpgradeEta, distributeIdle, houseUpgradeReqs, aldeoes, shelterInfo,
collectForage, dismissRequest, fishCatch, friendshipHearts, fulfillRequest,
requestNeedLabel, requestStock, FISH_CASTS_PER_DAY, FORAGE_LABELS,
EXPLORE_CELL, exploreCols, exploreRows, addWaypoint, exploredAt, exploredShare,
isDiscovered, removeWaypoint,
toggleBuildingPaused, toggleBuildingPriority,
slaughterAnimals, soldierCap,
startResearch, talkNpc, toggleIrrigation, waterCap, workforce,
FOREST_MODES, breakWellIce, coverWell, firewoodCap, logisticsSummary,
moistureLabel, rainOutlook, rainReserveCap, setForestMode, supplyStatus,
wellFlow, wellFrozen, type ForestMode,
extractionDemand, reserveTargets, setReserveTarget, resetReserveTargets,
forgeRecipe, FORGE_ITEMS, TOOL_LABELS, TOOL_TIER_NAMES, queueForge,
removeForgeOrder, toggleForgePriority, autoQueueForge, equipmentCoverage,
addZone, removeZone, toggleMarkNode, prospectNode, nodeDepleted,
resourceForecast, ZONE_LABELS, progressionState, sellOre, suggestKingdomName, suggestKingName,
type GameState, type JobId, type ToolKind, type ZoneKind,
} from "./game/engine";
import * as engineFase2 from "./game/engine";
import { Renderer, FISHING_SPOTS, type AgentInfo, type MapLayer, type QualityMode } from "./game/render";
import { advanceGameDays, isSimTickPending, runPlayerCommand, simDiagnostics, warmSimWorker } from "./game/sim-client";
import { AmbientSound } from "./game/sound";
import { clampPopoverPosition, classifyFeedback, popoverWidth } from "./ui-menus";

// Ritmo de senhorio de verdade: 1 dia completo (madrugada, amanhecer,
// manhã, tarde, entardecer e noite) = 10 minutos reais no 1x — a estação
// de 30 dias dura ≈ 5 horas reais. 2x/4x agilizam, 12x atravessa a espera
// e 30x (dia de 20s, estação de ~10min) atravessa a estação inteira.
const DAY_SECONDS = 600;
type Speed = 0 | 1 | 2 | 4 | 12 | 30;
// Todas as velocidades num lugar só: o popover "Ritmo do reino"
// (igual em celular, tablet e PC) lê daqui — nenhuma opção some.
const SPEED_OPTIONS: { value: Speed; label: string; hint: string; aria: string; title: string }[] = [
  { value: 0, label: "Pausa", hint: "tempo parado", aria: "Pausar o tempo", title: "Pausar (espaço)" },
  { value: 1, label: "1x", hint: "dia de 10min", aria: "Velocidade normal: um dia a cada 10 minutos reais, estação de cerca de 5 horas", title: "1x · dia = 10min, estação ≈ 5h (tecla 1)" },
  { value: 2, label: "2x", hint: "dia de 5min", aria: "Velocidade dupla: dia de 5 minutos, estação de cerca de 2 horas e meia", title: "2x · dia = 5min, estação ≈ 2h30 (tecla 2)" },
  { value: 4, label: "4x", hint: "dia de 2min30", aria: "Velocidade quádrupla: dia de 2 minutos e meio, estação de cerca de 1 hora e 15", title: "4x · dia = 2min30, estação ≈ 1h15 (tecla 3)" },
  { value: 12, label: "12x", hint: "dia de 50s", aria: "Velocidade alta: dia de 50 segundos, estação de cerca de 25 minutos", title: "12x · dia = 50s, estação ≈ 25min (tecla 4)" },
  { value: 30, label: "30x", hint: "estação em ~10min", aria: "Velocidade máxima: dia de 20 segundos, estação de cerca de 10 minutos, para atravessar a estação", title: "30x · dia = 20s, estação ≈ 10min (tecla 5)" },
];
// Zoom máximo de aproximação por breakpoint (construir com precisão em
// tablet/PC; celular mantém o teto atual). Câmera principal: o limite
// mora na lógica pura do engine (cameraZoomLimits/clampZoom em
// engine-core, via renderer.zoomAt/centerOn — ponto único, pinça, roda,
// botões e zoom-para-seleção passam por ele e o resize do renderer
// reclampa sem salto). Aqui fica só o teto do mapa grande (JourneyMap),
// cuja escala é px por unidade de mundo: celular 1.8 (atual), tablet
// 2.6, PC 3.4. Grade/snap/ghost trabalham em unidades de mundo
// (snapToBuildGrid/worldFromScreen), então a precisão não muda com o zoom.
function journeyMaxScale(viewportWidth: number): number {
  if (viewportWidth >= 1280) return 3.4;
  if (viewportWidth >= 680) return 2.6;
  return 1.8;
}

// Fase do dia a partir da hora do reino (0..24)
function dayPhase(hour: number): { name: string; icon: "moon" | "sunrise" | "sun" | "sunset" } {
  if (hour < 5.5) return { name: "Madrugada", icon: "moon" };
  if (hour < 7) return { name: "Amanhecer", icon: "sunrise" };
  if (hour < 12) return { name: "Manhã", icon: "sun" };
  if (hour < 13.2) return { name: "Almoço", icon: "sun" };
  if (hour < 17.8) return { name: "Tarde", icon: "sun" };
  if (hour < 19.4) return { name: "Entardecer", icon: "sunset" };
  if (hour < 21.5) return { name: "Noite", icon: "moon" };
  return { name: "Noite fechada", icon: "moon" };
}
// símbolo quadradinho da estação no chip do canto: flor, trigo, folha, floco
const SEASON_ICONS = [Flower2, Wheat, Leaf, Snowflake];
const SEASON_ICON_COLORS = ["#f2a8c8", "#e8c476", "#e08a4a", "#cfe4f2"];
const JOB_ICONS: Record<JobId, typeof Sprout> = {
  agricultores: Sprout, lenhadores: TreePine, mineiros: Pickaxe,
  construtores: Hammer, ferreiros: Flame, escribas: GraduationCap, sacerdotes: Church,
  comerciantes: Store, vaqueiros: Beef, pescadores: Fish,
};
const CROP_ICONS: Record<string, typeof Wheat> = {
  trigo: Wheat, cevada: Wheat, milho: Sun, legumes: Carrot,
  vinhedo: Grape, ervas: Leaf, pastagem: Beef, arroz: Wheat,
  batata: Carrot, mandioca: Leaf, sorgo: Wheat, algodao: Flower2,
  cana: Sprout, cafe: Coffee, olival: Leaf, girassol: Sun, tamaras: Sun,
};
const ANIMAL_ICONS: Record<string, typeof Beef> = {
  vacas: Beef, ovelhas: Egg, cabras: Mountain, porcos: Heart,
  galinhas: Egg, cavalos: Wind,
};

interface AutoPause { threat: boolean; disaster: boolean; season: boolean; central: boolean }
const DEFAULT_AUTOPAUSE: AutoPause = { threat: true, disaster: true, season: false, central: true };
function loadAutoPause(): AutoPause {
  try {
    const raw = localStorage.getItem("reino-autopause");
    if (raw) return { ...DEFAULT_AUTOPAUSE, ...(JSON.parse(raw) as Partial<AutoPause>) };
  } catch { /* preferência ilegível volta ao padrão */ }
  return DEFAULT_AUTOPAUSE;
}
// Tela cheia imersiva (celular): entra pelo gesto do jogador ao tocar em
// Continuar/Começar ou no botão próprio; se o navegador bloquear, o jogo
// segue normal, sem erro na tela. Áreas seguras continuam respeitadas.
function isFullscreen(): boolean {
  return typeof document !== "undefined" && Boolean(document.fullscreenElement);
}
function enterFullscreen() {
  try {
    if (isFullscreen()) return;
    const el = document.documentElement;
    const req = el.requestFullscreen?.bind(el);
    if (req) {
      const p = req({ navigationUI: "hide" } as FullscreenOptions) as unknown as Promise<void> | undefined;
      p?.catch(() => { try { void el.requestFullscreen(); } catch { /* segue sem tela cheia */ } });
    }
  } catch { /* navegador não deixou: jogo continua normal */ }
}
function exitFullscreen() {
  try { void document.exitFullscreen?.(); } catch { /* já estava fora */ }
}
function useFullscreenState(): boolean {
  const [fs, setFs] = useState(isFullscreen);
  useEffect(() => {
    const on = () => setFs(isFullscreen());
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  return fs;
}
// Grade de quadrados de construção: preferência do jogador, salva no
// aparelho — sempre ligada, só ao construir, ou desligada (tecla G gira).
type GridMode = "sempre" | "construir" | "desligada";
const GRID_LABELS: Record<GridMode, string> = {
  sempre: "sempre ligada",
  construir: "só ao construir",
  desligada: "desligada",
};
function loadGridMode(): GridMode {
  try {
    const v = localStorage.getItem("malorian-grade");
    if (v === "sempre" || v === "construir" || v === "desligada") return v;
    const old = localStorage.getItem("reino-grade");
    if (old === "1") return "sempre";
    if (old === "0") return "desligada";
  } catch { /* vale o padrão */ }
  return "construir";
}
type Tab = "reino" | "terra" | "mundo" | "decretos" | "leis" | "ciencia" | "diplomacia" | "cronica" | "menu";
// Central de cartas do sino: tudo que o reino quer contar vira carta aqui,
// sem pipocar na tela. Só o retorno direto das suas ações aparece rapidinho.
type NoticeKind = "urgente" | "pedido" | "colheita" | "obra" | "mercado" | "reino";
interface Notice { id: number; text: string; kind: NoticeKind; when: string; read: boolean }
function classifyNotice(text: string): NoticeKind {
  const low = text.toLowerCase();
  if (/🔥|🤒|🌊|batedores|ameaça|incêndio|doença|enchente|morreu|revolta|fome|inimigo|assaltad|ladr|roub|furt|saque/.test(low)) return "urgente";
  if (/carta no sino|pedido|entrega/.test(low)) return "pedido";
  if (/colheita|semeado|pronto para colher|coleta|pesc/.test(low)) return "colheita";
  if (/obra pronta|casa central|constru|ponte|estrada/.test(low)) return "obra";
  if (/mercado|ouro|caravana|rota|preço|alerta/.test(low)) return "mercado";
  return "reino";
}
function loadNotices(): Notice[] {
  try {
    const raw = localStorage.getItem("reino-inbox-v1");
    if (raw) {
      const parsed = JSON.parse(raw) as Notice[];
      if (Array.isArray(parsed)) return parsed.slice(0, 60);
    }
  } catch { /* caixa ilegível começa vazia */ }
  return [];
}


// =====================================================================
// Fase 2 (UI/SOM) — consumo DEFENSIVO das APIs novas do engine (v19).
// A outra frente adiciona weatherForecast, riverState, people,
// personById, familyOf, ruinExpedition, soldierRanks, patrolStrength,
// recruitSoldiers, dispatchScout, caveInterior, caveExpedition,
// seasonSummary e dismissSeasonSummary. Importar esses nomes direto
// quebraria o typecheck enquanto eles não existem; por isso o acesso é
// via namespace (engineFase2) com normalização tolerante de formato:
// quando a API existe, ela manda; quando ainda não existe (ou devolve
// formato inesperado), a UI cai num fallback honesto a partir do estado
// atual (clima/frente, veios da caverna, soldados/defesa, relatório da
// estação) e as ações explicam que a expedição ainda não partiu —
// nunca inventam recompensa nem travam a tela.
// =====================================================================
const fase2 = engineFase2 as unknown as Record<string, unknown>;
type Fase2Record = Record<string, unknown>;
const asRecord = (v: unknown): Fase2Record | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? v as Fase2Record : null;
const asArray = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const fase2Str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;
const fase2Num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;
function fase2Fn(name: string): ((...args: unknown[]) => unknown) | null {
  const fn = fase2[name];
  return typeof fn === "function" ? fn as (...args: unknown[]) => unknown : null;
}
function callFase2(name: string, ...args: unknown[]): unknown {
  const fn = fase2Fn(name);
  if (!fn) return null;
  try { return fn(...args); } catch { return null; }
}
const fase2Has = (name: string): boolean => fase2Fn(name) !== null;
// constante numérica exportada (ex.: custo do batedor), se existir
function fase2Const(pattern: RegExp): number | undefined {
  for (const [key, value] of Object.entries(fase2)) {
    if (pattern.test(key) && typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}
// mensagem de retorno de uma ação da fase 2 (string ou {message/text})
function fase2Message(result: unknown, fallback: string): string {
  if (typeof result === "string" && result.trim()) return result;
  const rec = asRecord(result);
  const msg = fase2Str(rec?.message) ?? fase2Str(rec?.text) ?? fase2Str(rec?.result);
  return msg ?? fallback;
}

// ------------------------------------------------------- previsão e rio
type WeatherKind = "sol" | "chuva" | "neve" | "neblina" | "vento" | "calor" | "nublado" | "muda";
const WEATHER_SHORT: Record<WeatherKind, string> = {
  sol: "Sol", chuva: "Chuva", neve: "Neve", neblina: "Neblina",
  vento: "Vento", calor: "Calor", nublado: "Nublado", muda: "Mudando",
};
function weatherKind(raw: unknown): WeatherKind {
  const t = String(raw ?? "").toLowerCase();
  if (/chuva|rain|temporal|aguaceiro/.test(t)) return "chuva";
  if (/neve|nevasca|snow|geada|frost|gelo/.test(t)) return "neve";
  if (/neblina|fog|névoa|nevoa|bruma/.test(t)) return "neblina";
  if (/vento|wind|tempestade|areia/.test(t)) return "vento";
  if (/calor|heat|quente/.test(t)) return "calor";
  if (/nublado|cloud|encoberto/.test(t)) return "nublado";
  if (/sol|sun|limpo|claro/.test(t)) return "sol";
  return "muda";
}
interface ForecastDayUI { kind: WeatherKind; label: string; when: string; effect?: string }
function forecastUI(s: GameState): ForecastDayUI[] {
  const whens = ["Hoje", "Amanhã", "+2 dias"];
  const raw = callFase2("weatherForecast", s, 3);
  const list = asArray(raw).length ? asArray(raw)
    : asArray(asRecord(raw)?.days).length ? asArray(asRecord(raw)?.days)
    : asArray(asRecord(raw)?.forecast);
  const days: ForecastDayUI[] = list.slice(0, 3).map((entry, i) => {
    if (typeof entry === "string") {
      const kind = weatherKind(entry);
      return { kind, label: WEATHER_SHORT[kind], when: whens[i] ?? `+${i} dias` };
    }
    const rec = asRecord(entry) ?? {};
    const kind = weatherKind(rec.weather ?? rec.kind ?? rec.id ?? rec.label ?? rec.name);
    const offset = fase2Num(rec.inDays) ?? fase2Num(rec.dayOffset) ?? fase2Num(rec.offset) ?? i;
    return {
      kind,
      label: fase2Str(rec.shortLabel) ?? WEATHER_SHORT[kind],
      when: fase2Str(rec.when) ?? whens[offset] ?? `+${offset} dias`,
      effect: fase2Str(rec.effect) ?? fase2Str(rec.desc) ?? fase2Str(rec.hint),
    };
  });
  if (days.length >= 3) return days;
  // Fallback sem a API: a frente atual dura weatherDaysLeft; depois
  // disso o céu "muda" — a UI não finge saber o que vem.
  const left = Math.max(1, s.weatherDaysLeft ?? 1);
  const cur = weatherKind(s.season === 3 && s.weather === "chuva" ? "neve" : s.weather);
  return whens.map((when, i) => i < left
    ? { kind: cur, label: WEATHER_SHORT[cur], when, effect: WEATHER_LABELS[s.weather]?.effect }
    : { kind: "muda" as WeatherKind, label: WEATHER_SHORT.muda, when, effect: "A frente atual termina: o céu pode virar." });
}
interface RiverUI { level: number; label: string; alert: boolean; flood: boolean; note: string }
function riverUI(s: GameState): RiverUI {
  const raw = callFase2("riverState", s);
  const rec = asRecord(raw);
  if (rec || typeof raw === "number" || typeof raw === "string") {
    const rawLevel = fase2Num(rec?.level) ?? fase2Num(rec?.nivel) ?? fase2Num(rec?.height)
      ?? (typeof raw === "number" ? raw : undefined) ?? 0.72;
    const flood = rec?.flood === true || rec?.cheia === true || rec?.flooding === true || rawLevel >= 1.28;
    const level = Math.max(0, Math.min(1, rawLevel / 1.6));
    const risk = fase2Num(rec?.floodRisk) ?? fase2Num(rec?.riscoCheia) ?? 0;
    const label = fase2Str(rec?.label) ?? fase2Str(rec?.name) ?? fase2Str(rec?.status)
      ?? (typeof raw === "string" ? raw : undefined)
      ?? (flood ? "Cheia do rio" : rawLevel >= 1.05 ? "Rio cheio" : rawLevel <= 0.45 ? "Rio baixo" : "Rio normal");
    return {
      level,
      label: label.charAt(0).toUpperCase() + label.slice(1),
      flood,
      alert: flood || rawLevel >= 1.22 || risk >= 0.6,
      note: fase2Str(rec?.note) ?? fase2Str(rec?.desc) ?? fase2Str(rec?.hint)
        ?? (flood
          ? "Cheia no rio: pesca e moinho rendem, mas margem e ponte pedem cuidado."
          : rawLevel >= 1.05
            ? "Rio cheio: peixe sobe e o moinho gira forte; de olho na margem."
            : rawLevel <= 0.45
              ? "Rio baixo: pesca magra e moinho preguiçoso até a próxima chuva."
              : "Nível tranquilo para pesca, moinho e travessia."),
    };
  }
  // Fallback heurístico do clima atual (documentado, sem fingir medição)
  const raining = s.weather === "chuva";
  const level = raining && s.season === 0 ? 0.74 : raining ? 0.62
    : (s.dryDays ?? 0) > 10 ? 0.26 : 0.45;
  return {
    level, flood: false, alert: level >= 0.78,
    label: level >= 0.72 ? "Rio cheio" : level <= 0.3 ? "Rio baixo" : raining ? "Rio subindo" : "Rio calmo",
    note: raining
      ? "Chuva alimenta o rio: peixe e moinho agradecem; margem baixa pede olho."
      : level <= 0.3
        ? "Seca longa baixou o rio: pesca magra até chover de novo."
        : "Nível tranquilo para pesca, moinho e travessia.",
  };
}

// ------------------------------------------------- pessoas e famílias
interface PersonUI {
  id: string; name: string; age?: number; job?: string; mood?: string;
  family?: string; spouse?: string; children: string[]; memory?: string;
}
function personNameOf(v: unknown): string | undefined {
  if (typeof v === "string") return v.trim() || undefined;
  const rec = asRecord(v);
  return fase2Str(rec?.name) ?? fase2Str(rec?.nome);
}
function normalizePerson(raw: unknown, peopleById: Map<string, Fase2Record>): PersonUI | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const name = fase2Str(rec.name) ?? fase2Str(rec.nome);
  if (!name) return null;
  const resolve = (v: unknown): string | undefined => {
    const direct = personNameOf(v);
    if (direct && !peopleById.has(direct)) return direct;
    const byId = typeof v === "string" ? peopleById.get(v) : undefined;
    return byId ? fase2Str(byId.name) ?? fase2Str(byId.nome) : direct;
  };
  const childRaw = asArray(rec.children).length ? asArray(rec.children)
    : asArray(rec.filhos).length ? asArray(rec.filhos) : asArray(rec.childrenIds);
  const memoryRaw = rec.memory ?? rec.memoria ?? rec.memories ?? rec.lastEvent ?? rec.lembranca;
  const memory = typeof memoryRaw === "string" ? memoryRaw
    : asArray(memoryRaw).map((m) => personNameOf(m) ?? fase2Str(asRecord(m)?.text)).filter(Boolean).join(" · ") || undefined;
  const moodNum = fase2Num(rec.mood) ?? fase2Num(rec.happiness);
  const jobRaw = fase2Str(rec.jobLabel) ?? fase2Str(rec.job) ?? fase2Str(rec.trade)
    ?? fase2Str(rec.oficio) ?? fase2Str(rec.role);
  const jobSpecial: Record<string, string> = {
    crianca: "criança", aposentado: "aposentado(a)", ocioso: "sem ofício fixo",
    soldado: "soldado da guarda", batedor: "batedor da coroa",
  };
  return {
    id: String(rec.id ?? name),
    name,
    age: fase2Num(rec.ageYears) ?? fase2Num(rec.age) ?? fase2Num(rec.idade),
    job: jobRaw ? (JOB_LABELS[jobRaw as JobId] ?? jobSpecial[jobRaw] ?? jobRaw) : undefined,
    mood: fase2Str(rec.humor)
      ?? (moodNum !== undefined
        ? `${moodNum >= 70 ? "radiante" : moodNum >= 50 ? "tranquilo(a)" : moodNum >= 32 ? "cansado(a)" : "abatido(a)"} (${Math.round(moodNum)}/100)`
        : undefined),
    family: fase2Str(rec.familyName) ?? fase2Str(rec.surname) ?? fase2Str(rec.familia) ?? fase2Str(rec.family),
    spouse: resolve(rec.spouse ?? rec.spouseId ?? rec.partner ?? rec.partnerId ?? rec.conjuge),
    children: childRaw.map(resolve).filter((c): c is string => Boolean(c)),
    memory,
  };
}
function peopleRecords(s: GameState): Fase2Record[] {
  const fromFn = callFase2("people", s);
  const list = asArray(fromFn).length ? asArray(fromFn)
    : asArray((s as unknown as Fase2Record).people);
  return list.map(asRecord).filter((r): r is Fase2Record => r !== null);
}
// Resolve o aldeão tocado (agente do render) para a pessoa do engine:
// personById pelo id/nome, depois people() por id/nome, e familyOf
// completa cônjuge/filhos quando a ficha vem enxuta.
function resolvePersonUI(s: GameState, agentId: string, agentName: string, agentRole?: string): PersonUI | null {
  const records = peopleRecords(s);
  const byId = new Map(records.map((r) => [String(r.id ?? ""), r]));
  let raw: unknown = callFase2("personById", s, agentId)
    ?? callFase2("personById", s, agentName);
  if (!asRecord(raw)) {
    // o agente do render não carrega personId: casa pelo primeiro nome
    // ("Ana · Agricultor(a)") preferindo quem tem o mesmo ofício
    const firstName = agentName.split("·")[0]?.trim() ?? agentName;
    const roleJob: Record<string, string> = {
      agricultor: "agricultores", lenhador: "lenhadores", mineiro: "mineiros",
      construtor: "construtores", ferreiro: "ferreiros", escriba: "escribas",
      sacerdote: "sacerdotes", comerciante: "comerciantes", vaqueiro: "vaqueiros",
      pescador: "pescadores", soldado: "soldado", crianca: "crianca",
    };
    const wantedJob = agentRole ? roleJob[agentRole] : undefined;
    const candidates = records.filter((r) => String(r.id ?? "") === agentId
      || fase2Str(r.name) === agentName || fase2Str(r.nome) === agentName
      || (fase2Str(r.name)?.split(" ")[0] === firstName));
    raw = candidates.find((r) => wantedJob && fase2Str(r.job) === wantedJob)
      ?? candidates[0] ?? null;
  }
  const person = normalizePerson(raw, byId);
  if (!person) return null;
  if (!person.spouse || person.children.length === 0 || !person.family) {
    const famRaw = callFase2("familyOf", s, person.id) ?? callFase2("familyOf", s, person.name);
    const fam = asRecord(famRaw);
    const members = asArray(famRaw).length ? asArray(famRaw) : asArray(fam?.members);
    if (fam) {
      person.spouse ??= personNameOf(fam.spouse ?? fam.partner ?? fam.conjuge)
        ?? (() => { const r = byId.get(String(fam.spouseId ?? "")); return r ? fase2Str(r.name) : undefined; })();
      if (person.children.length === 0) {
        person.children = asArray(fam.children ?? fam.filhos)
          .map((c) => personNameOf(c) ?? (() => { const r = byId.get(String(c)); return r ? fase2Str(r.name) : undefined; })())
          .filter((c): c is string => Boolean(c));
      }
      person.family ??= fase2Str(fam.familyName) ?? fase2Str(fam.surname) ?? fase2Str(fam.name);
    }
    if (members.length) {
      const memberRecs = members.map(asRecord).filter((r): r is Fase2Record => r !== null);
      if (!person.family) {
        const surnames = memberRecs.map((m) => fase2Str(m.familyName) ?? fase2Str(m.surname)).filter(Boolean);
        if (surnames[0]) person.family = surnames[0];
      }
      if (!person.spouse) {
        const partner = memberRecs.find((m) =>
          String(m.id ?? "") !== person.id
          && (String(m.partnerId ?? "") === person.id
            || memberRecs.some((x) => String(x.id ?? "") === person.id && String(x.partnerId ?? "") === String(m.id ?? ""))));
        if (partner) person.spouse = fase2Str(partner.name);
      }
      if (person.children.length === 0) {
        person.children = memberRecs
          .filter((m) => String(m.id ?? "") !== person.id
            && fase2Str(m.name) !== person.spouse
            && ((fase2Num(m.ageYears) ?? 99) < 18 || fase2Str(m.job) === "crianca"))
          .map((m) => fase2Str(m.name))
          .filter((c): c is string => Boolean(c));
      }
    }
  }
  return person;
}

// ------------------------------------------- guarda, patrulha, batedor
interface GuardUI {
  recruits: number; soldiers: number; guards: number; veterans?: number;
  patrol: number; patrolLabel: string; cap: number;
}
function guardUI(s: GameState): GuardUI {
  const ranksRaw = callFase2("soldierRanks", s)
    ?? (s as unknown as Fase2Record).soldierRanks;
  const ranks = asRecord(ranksRaw);
  const fromArray = (pattern: RegExp): number | undefined => {
    for (const entry of asArray(ranksRaw)) {
      const rec = asRecord(entry);
      const label = `${fase2Str(rec?.rank) ?? ""} ${fase2Str(rec?.name) ?? ""} ${fase2Str(rec?.id) ?? ""}`;
      if (pattern.test(label)) return fase2Num(rec?.count) ?? fase2Num(rec?.qty) ?? fase2Num(rec?.n);
    }
    return undefined;
  };
  const patrolRaw = callFase2("patrolStrength", s);
  const patrolRec = asRecord(patrolRaw);
  const patrol = fase2Num(patrolRec?.strength) ?? fase2Num(patrolRec?.power)
    ?? (typeof patrolRaw === "number" ? patrolRaw : undefined)
    ?? Math.round(defensePower(s));
  return {
    recruits: fase2Num(ranks?.recruits) ?? fase2Num(ranks?.recrutas) ?? fromArray(/recrut/i) ?? 0,
    soldiers: fase2Num(ranks?.soldiers) ?? fase2Num(ranks?.soldados) ?? fromArray(/soldado/i) ?? s.soldiers,
    guards: fase2Num(ranks?.guardasReais) ?? fase2Num(ranks?.guards) ?? fase2Num(ranks?.guardas) ?? fromArray(/guarda/i) ?? 0,
    veterans: fase2Num(ranks?.veterans) ?? fase2Num(ranks?.veteranos) ?? fromArray(/veteran/i),
    patrol,
    patrolLabel: fase2Str(patrolRec?.label) ?? fase2Str(patrolRec?.desc)
      ?? (patrol >= 60 ? "patrulha forte nas estradas" : patrol >= 25 ? "patrulha presente" : patrol > 0 ? "patrulha fina" : "sem patrulha: estradas por conta própria"),
    cap: soldierCap(s),
  };
}
const scoutCostLabel = (): string => {
  const gold = fase2Const(/scout.*(cost|gold)|batedor.*(custo|ouro)/i);
  return gold !== undefined ? ` · ${gold} ouro` : " · 18 ouro · 12 comida";
};

// ------------------------------------------------- caverna por dentro
interface CaveDepthUI { depth: number; label: string; risk: string; reward: string }
interface CaveVeinUI { oreId: string; name: string; color: string; accent: string }
interface CaveUI { name: string; depths: CaveDepthUI[]; veins: CaveVeinUI[]; note?: string; cooldownDaysLeft: number; extracted: number }
function caveUI(s: GameState, caveId: string): CaveUI {
  const cave = caves().find((c) => c.id === caveId);
  const raw = callFase2("caveInterior", s, caveId);
  const rec = asRecord(raw);
  const depthList = asArray(rec?.depths).length ? asArray(rec?.depths) : asArray(rec?.levels);
  const fallbackDepths: CaveDepthUI[] = [
    { depth: 1, label: "Rasa", risk: "risco baixo", reward: "veios da entrada e gemas comuns" },
    { depth: 2, label: "Funda", risk: "risco médio: pedra solta e morcegos", reward: "gemas boas e chance de diamante" },
    { depth: 3, label: "Abismo", risk: "risco alto: desmoronamento e feridos", reward: "diamante e relíquia da montanha" },
  ];
  const riskByDepth = asRecord(rec?.riskByDepth);
  const depths = depthList.length
    ? depthList.slice(0, 3).map((entry, i) => {
        const d = asRecord(entry) ?? {};
        return {
          depth: fase2Num(d.depth) ?? fase2Num(d.level) ?? i + 1,
          label: fase2Str(d.label) ?? fase2Str(d.name) ?? fallbackDepths[i]?.label ?? `Nível ${i + 1}`,
          risk: fase2Str(d.risk) ?? fase2Str(d.risco)
            ?? (fase2Num(d.riskPct) !== undefined ? `risco de ${Math.round(fase2Num(d.riskPct)!)}%` : fallbackDepths[i]?.risk ?? ""),
          reward: fase2Str(d.reward) ?? fase2Str(d.recompensa) ?? fase2Str(d.desc) ?? fallbackDepths[i]?.reward ?? "",
        };
      })
    : fallbackDepths.map((d) => {
        const risk = fase2Num(riskByDepth?.[String(d.depth)]);
        return risk !== undefined
          ? { ...d, risk: `risco de desabamento ${Math.round(risk * 100)}%` }
          : d;
      });
  const veinList = asArray(rec?.veins).length ? asArray(rec?.veins) : asArray(rec?.veios);
  let veins: CaveVeinUI[] = veinList.map((entry) => {
    const v = asRecord(entry) ?? {};
    const oreId = fase2Str(v.ore) ?? fase2Str(v.oreId) ?? fase2Str(v.id) ?? "diamante";
    const def = ORE_DEFS.find((o) => o.id === oreId);
    return {
      oreId,
      name: fase2Str(v.name) ?? def?.name ?? oreId,
      color: fase2Str(v.color) ?? def?.color ?? "#eaf6ff",
      accent: fase2Str(v.accent) ?? def?.accent ?? "#9fd8ff",
    };
  });
  if (veins.length === 0) {
    // fallback: os veios reais que a seed plantou nesta caverna
    veins = resourceNodes()
      .filter((n) => n.caveId === caveId && n.ore)
      .map((n) => {
        const def = oreDef(n.ore!);
        return { oreId: def.id, name: def.name, color: def.color, accent: def.accent };
      });
    if (veins.length === 0) {
      const def = oreDef("diamante");
      veins = [{ oreId: def.id, name: def.name, color: def.color, accent: def.accent }];
    }
  }
  return {
    name: fase2Str(rec?.name) ?? cave?.name ?? "Caverna descoberta",
    depths, veins,
    note: fase2Str(rec?.note) ?? fase2Str(rec?.desc),
    cooldownDaysLeft: fase2Num(rec?.cooldownDaysLeft) ?? 0,
    extracted: fase2Num(rec?.extracted) ?? 0,
  };
}

// ------------------------------------------------ resumo da estação
interface SeasonSummaryUI { title: string; subtitle?: string; lines: string[]; key: string }
function seasonSummaryUI(s: GameState, manual = false): SeasonSummaryUI | null {
  const raw = callFase2("seasonSummary", s)
    ?? (s as unknown as Fase2Record).seasonSummary;
  const rec = asRecord(raw);
  if (rec || (Array.isArray(raw) && raw.length)) {
    const rawLines = Array.isArray(raw) ? raw
      : asArray(rec?.lines).length ? asArray(rec?.lines)
      : asArray(rec?.items).length ? asArray(rec?.items) : asArray(rec?.stats);
    const lines = rawLines.map((entry) => {
      if (typeof entry === "string") return entry;
      const r = asRecord(entry) ?? {};
      const label = fase2Str(r.label) ?? fase2Str(r.name) ?? "";
      const value = fase2Str(r.value) ?? (fase2Num(r.value) !== undefined ? String(fase2Num(r.value)) : "");
      return label && value ? `${label}: ${value}` : label || value;
    }).filter(Boolean);
    const text = fase2Str(rec?.text) ?? fase2Str(rec?.body);
    if (text && lines.length === 0) lines.push(text);
    if (lines.length === 0 && rec && fase2Num(rec.born) !== undefined) {
      const signed = (n: number) => `${n >= 0 ? "+" : ""}${Math.round(n)}`;
      lines.push(
        `Povo: ${fase2Num(rec.born) ?? 0} nascimentos/chegadas, ${fase2Num(rec.died) ?? 0} mortes/partidas. População ${fase2Num(rec.pop) ?? s.pop}.`,
        `Colheita: ${fase2Num(rec.harvested) ?? 0} de comida dos campos em ${fase2Num(rec.harvests) ?? 0} colheita(s). Comida: entraram ${fase2Num(rec.foodIn) ?? 0}, saíram ${fase2Num(rec.foodOut) ?? 0}.`,
        `Ouro: ${signed(fase2Num(rec.goldDelta) ?? 0)} na estação (entraram ${fase2Num(rec.goldIn) ?? 0}, saíram ${fase2Num(rec.goldOut) ?? 0}).`,
        ...(fase2Str(rec.eraName) ? [`Era do reino: ${fase2Str(rec.eraName)}.`] : []),
        ...(fase2Str(rec.nextGoal) ? [`Próximo passo: ${fase2Str(rec.nextGoal)}`] : []),
        ...(fase2Str(rec.forecastLabel) ? [`Céu e rio à frente: ${fase2Str(rec.forecastLabel)}`] : []),
      );
    }
    if (lines.length) {
      const title = fase2Str(rec?.title) ?? "Resumo da estação";
      return {
        title,
        subtitle: fase2Str(rec?.subtitle)
          ?? (fase2Str(rec?.season)
            ? `${fase2Str(rec?.season)} do ano ${fase2Num(rec?.year) ?? s.year} terminou · ${s.kingdomName}`
            : `${SEASONS[s.season]} · ano ${s.year} · ${s.kingdomName}`),
        lines,
        key: `${s.year}-${s.season}-${title}-${lines.join("|").length}`,
      };
    }
  }
  if (s.report && s.report.length) {
    return {
      title: "Resumo da estação",
      subtitle: `${SEASONS[s.season]} · ano ${s.year} · ${s.kingdomName}`,
      lines: s.report,
      key: `${s.year}-${s.season}-report-${s.report.join("|").length}`,
    };
  }
  if (!manual) return null;
  const st = s.seasonStats;
  return {
    title: "Resumo da estação",
    subtitle: `${SEASONS[s.season]} · ano ${s.year} · dia ${s.day + 1} de ${SEASON_DAYS} · ${s.kingdomName}`,
    lines: [
      `A estação ainda está andando: faltam ${SEASON_DAYS - s.day} dias para ${(SEASONS[(s.season + 1) % 4] ?? "").toLowerCase()}.`,
      `Comida: entraram ${Math.round(st?.foodIn ?? 0)}, saíram ${Math.round(st?.foodOut ?? 0)} (${st?.harvests ?? 0} colheitas).`,
      `Ouro: entraram ${Math.round(st?.goldIn ?? 0)}, saíram ${Math.round(st?.goldOut ?? 0)}.`,
      `Povo: ${st?.births ?? 0} chegadas/nascimentos, ${st?.deaths ?? 0} mortes. População ${s.pop}.`,
      `Esperança ${Math.round(s.hope)} · descontentamento ${Math.round(s.discontent)} · ${forecast(s)}.`,
    ],
    key: `manual-${s.year}-${s.season}-${s.day}`,
  };
}

const fmt = (n: number) => Math.floor(n).toLocaleString("pt-BR");
const clampPct = (v: number) => Math.max(0, Math.min(100, v * 100));

// ------------------------------------------------- menus flutuantes (padrão único)
// Todo popover ancorado num botão do HUD/mapa passa por aqui: posição
// fixed calculada do retângulo REAL do botão + tamanho real do painel,
// clampada nas 4 bordas (src/ui-menus.ts) — nunca cortado, nunca ancorado
// num contêiner deslocado. Fecha com toque fora (backdrop), Esc e X (de
// quem chama); escolher uma opção fecha no onClick da opção. Um menu
// flutuante por vez é garantido pelo closeFloating do GameScreen: abrir
// Ritmo fecha Construir/Mapa/Despensa/seleção/gaveta e vice-versa.
// Renderize FORA de contêineres com transform/filter/z-index (header,
// coluna do minimapa) para a escala de z do theme.css valer de verdade.
function AnchoredPopover(props: {
  anchorRef: React.RefObject<HTMLElement | null>;
  width: number;
  label: string;
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const panelRef = useRef<HTMLElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const width = typeof window !== "undefined"
    ? popoverWidth(props.width, window.innerWidth)
    : props.width;
  useLayoutEffect(() => {
    const place = () => {
      const anchorEl = props.anchorRef.current;
      const panel = panelRef.current;
      if (!anchorEl || !panel) return;
      const a = anchorEl.getBoundingClientRect();
      // âncora sem tamanho (layout ainda não mediu): clamp encosta na
      // margem em vez de fechar o menu na cara do jogador
      setPos(clampPopoverPosition(
        { left: a.left, right: a.right, top: a.top, bottom: a.bottom },
        { width: panel.offsetWidth, height: panel.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
      ));
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("orientationchange", place);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("orientationchange", place);
    };
  }, [props.anchorRef, width]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") props.onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props]);
  return (
    <>
      <button type="button" aria-label={`Fechar: ${props.label}`} onClick={props.onClose}
        className="fixed inset-0 z-[39] cursor-default" />
      <section
        ref={panelRef}
        role="dialog" aria-label={props.label}
        className={`floating-popover glass-panel modal-in fixed z-40 ${props.className ?? ""}`}
        style={{
          left: pos?.left ?? 8,
          top: pos?.top ?? 8,
          width,
          maxHeight: "calc(100dvh - 16px)",
          visibility: pos ? "visible" : "hidden",
        }}
      >
        {props.children}
      </section>
    </>
  );
}

// ------------------------------------------------- trilha de progressão
// A cadeia Acampamento → … → Reino numa olhada: etapa atual destacada,
// requisitos da próxima com x/y e barra, desbloqueios, gargalo e o
// próximo objetivo curto. Os Objetivos da coroa (lista completa, mais
// abaixo na aba Reino) alimentam o "próximo passo" daqui — sem duplicar.
function ProgressionTrail(props: { snap: GameState }) {
  const { snap } = props;
  const prog = progressionState(snap);
  const stageIdx = Math.max(0, Math.min(TIERS.length - 1, prog.stage));
  const nextObjective = OBJECTIVES.find((o) => !snap.objectivesDone.includes(o.id));
  const nextPr = nextObjective ? objectiveProgress(snap, nextObjective.id) : null;
  return (
    <section aria-label="Trilha de progressão do reino"
      className="trail-card rounded-2xl bg-[linear-gradient(165deg,rgba(92,66,38,0.5),rgba(48,34,20,0.55))] p-3">
      <h3 className="font-display flex flex-wrap items-center gap-x-2 gap-y-0.5 font-bold leading-tight">
        <Crown className="h-5 w-5 shrink-0 text-[var(--accent-bright)]" aria-hidden />
        <span className="whitespace-nowrap">Trilha do reino</span>
        <span className="whitespace-nowrap text-[var(--accent-bright)]">· {prog.stageName}</span>
        {prog.nextStageName ? (
          <span className="ml-auto whitespace-nowrap text-[12px] font-bold text-[var(--dim)]">→ {prog.nextStageName}</span>
        ) : null}
      </h3>
      <ol className="mt-2.5 grid grid-cols-6 gap-1" aria-label={`Etapa atual: ${prog.stageName}, ${stageIdx + 1} de ${TIERS.length}`}>
        {TIERS.map((t, i) => {
          const done = i < stageIdx;
          const current = i === stageIdx;
          return (
            <li key={t.name} aria-current={current ? "step" : undefined}
              className="flex min-w-0 flex-col items-center gap-1 text-center">
              <span aria-hidden className={`grid h-7 w-7 place-items-center rounded-full border text-[11px] font-black ${
                current
                  ? "border-[var(--gold-soft)] bg-[linear-gradient(180deg,var(--moss-1),var(--moss-3))] text-[#fdf6da] shadow-[0_0_0_2px_rgba(240,205,130,0.55)]"
                  : done
                    ? "border-[rgba(232,196,118,0.7)] bg-[rgba(201,151,63,0.35)] text-[var(--accent-bright)]"
                    : "border-[rgba(232,196,118,0.25)] bg-black/30 text-[var(--dim)]"
              }`}>
                {done ? "✓" : i + 1}
              </span>
              <span className={`w-full whitespace-nowrap text-[9px] font-bold leading-tight tracking-tight min-[400px]:text-[10.5px] sm:text-[11px] ${
                current ? "text-[var(--accent-bright)]" : done ? "text-[var(--parchment-dim)]" : "text-[var(--dim)]"
              }`}>
                {t.name}
              </span>
            </li>
          );
        })}
      </ol>
      {prog.reqs.length > 0 && (
        <div className="mt-3">
          <p className="text-[13px] font-black">
            Para virar {prog.nextStageName ?? "a próxima etapa"}:
          </p>
          <ul className="mt-1.5 space-y-1.5">
            {prog.reqs.map((r) => (
              <li key={r.id} className="text-[13px]">
                <span className="flex items-baseline justify-between gap-2">
                  <span className={r.done ? "font-bold text-[var(--hope)]" : "font-semibold"}>
                    {r.done ? "✓ " : "○ "}{r.label}
                  </span>
                  <span className="shrink-0 font-black tabular-nums text-[var(--parchment-dim)]">
                    {fmt(r.current)}/{fmt(r.target)}
                  </span>
                </span>
                <span className="mt-0.5 block h-1.5 overflow-hidden rounded-full bg-black/45"
                  role="progressbar" aria-label={`${r.label}: ${fmt(r.current)} de ${fmt(r.target)}`}
                  aria-valuenow={Math.min(r.current, r.target)} aria-valuemin={0} aria-valuemax={r.target}>
                  <span className={`block h-full rounded-full transition-all ${r.done ? "bg-[var(--hope)]" : "bg-[var(--accent-bright)]"}`}
                    style={{ width: `${r.target > 0 ? Math.min(100, (r.current / r.target) * 100) : 100}%` }} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {prog.unlocks.length > 0 && (
        <p className="mt-2.5 text-[12.5px] leading-snug text-[var(--parchment-dim)]">
          <strong className="text-[var(--text)]">Desbloqueia:</strong> {prog.unlocks.join(" · ")}
        </p>
      )}
      {prog.bottleneck ? (
        <p className="mt-2 rounded-xl border border-[#e8a37a]/50 bg-[#5a2c12]/55 px-3 py-2 text-[12.5px] font-semibold leading-snug text-[#ffe9dc]" role="status">
          Gargalo agora: {prog.bottleneck}
        </p>
      ) : null}
      <div className="mt-2 rounded-xl bg-black/30 px-3 py-2">
        <p className="text-[13px] font-black leading-snug">
          <Sparkles className="mr-1 inline h-4 w-4 text-[var(--accent-bright)]" aria-hidden />
          Próximo objetivo: {prog.shortGoal}
        </p>
        {nextObjective && (
          <p className="mt-0.5 text-[12px] font-semibold leading-snug text-[var(--dim)]">
            Objetivo da coroa: {nextObjective.title}
            {nextPr ? ` · ${nextPr.cur}/${nextPr.target}` : ""} — {nextObjective.hint}
          </p>
        )}
      </div>
    </section>
  );
}

// ------------------------------------------------- estoque de minérios
// Os 15 minérios com a cor real de cada um: quantidade, raridade, onde
// nasce, para que serve e venda (1 ou todos) pelo preço do def. O
// estoque antigo (barras, gemas, minérios legados) continua visível na
// Despensa da coroa — aqui é a vitrine vendável da aba Terra.
function OreStockPanel(props: {
  snap: GameState;
  doAction: (fn: (g: GameState) => string) => void;
}) {
  const { snap, doAction } = props;
  const caves = snap.cavesFound?.length ?? 0;
  return (
    <section aria-label="Minérios do reino">
      <h3 className="font-display mb-1 flex items-center gap-2 font-bold">
        <Gem className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> Minérios e gemas
      </h3>
      <p className="mb-2 text-[13px] leading-snug text-[var(--dim)]">
        Mineiros tiram dos veios o que a meta pede; gema e metal raro valem
        ouro de verdade — venda aqui quando o cofre apertar.
        {caves > 0
          ? ` Cavernas descobertas: ${caves} (marcadas com discrição no minimapa).`
          : " Cavernas ainda não descobertas não aparecem em mapa nenhum."}
      </p>
      <ul className="grid gap-1.5 sm:grid-cols-2">
        {ORE_DEFS.map((def) => {
          const qty = Math.floor(snap.oreStock?.[def.id] ?? 0);
          const gated = snap.tier < def.minTier;
          return (
            <li key={def.id} className={`rounded-xl bg-black/20 p-2.5 ${qty === 0 ? "opacity-70" : ""}`}>
              <p className="flex items-center gap-2 text-[13.5px] font-bold leading-tight">
                <span aria-hidden className="h-3.5 w-3.5 shrink-0 rounded-full border border-black/60"
                  style={{ background: def.color, boxShadow: `inset 0 0 0 2px ${def.accent}` }} />
                <span className="min-w-0 flex-1 truncate">{def.name}</span>
                <span className="shrink-0 text-[15px] font-black tabular-nums">{fmt(qty)}</span>
              </p>
              <p className="mt-0.5 text-[11.5px] font-medium leading-snug text-[var(--dim)]">
                {def.rarity} · {def.where} · {def.use}
                {gated ? ` · libera ao virar ${TIERS[def.minTier]?.name ?? "etapa maior"}` : ""}
              </p>
              <div className="mt-1.5 flex gap-1.5">
                <button type="button" disabled={qty < 1}
                  onClick={() => doAction((g) => sellOre(g, def.id, 1))}
                  aria-label={`Vender 1 de ${def.name} por ${def.price} de ouro`}
                  className="btn-ghost min-h-11 flex-1 rounded-lg px-2 py-1.5 text-[12px] font-bold disabled:opacity-40">
                  Vender 1 · {def.price} ouro
                </button>
                <button type="button" disabled={qty < 1}
                  onClick={() => doAction((g) => sellOre(g, def.id, qty))}
                  aria-label={`Vender todos os ${qty} de ${def.name} por ${qty * def.price} de ouro`}
                  className="btn-ghost min-h-11 flex-1 rounded-lg px-2 py-1.5 text-[12px] font-bold disabled:opacity-40">
                  Vender todos · {fmt(qty * def.price)}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}


// Qualidade/distância de renderização: preferência do aparelho, padrão
// Automática (o governador de quadro decide conforme o celular aguenta).
const QUALITY_OPTIONS: { id: QualityMode; label: string; hint: string }[] = [
  { id: "auto", label: "Automática", hint: "ajusta sozinha para não travar" },
  { id: "baixa", label: "Baixa", hint: "mais leve: celular fraco voa" },
  { id: "media", label: "Média", hint: "equilíbrio" },
  { id: "alta", label: "Alta", hint: "tudo no máximo" },
];
export type RenderMode = "pixi" | "canvas";
function loadRenderMode(): RenderMode {
  try {
    const q = new URLSearchParams(window.location.search).get("render");
    if (q === "canvas" || q === "pixi") return q;
    const v = localStorage.getItem("malorian-renderizador");
    if (v === "canvas" || v === "pixi") return v;
  } catch { /* vale o padrão */ }
  return "pixi";
}
function loadQuality(): QualityMode {
  try {
    const v = localStorage.getItem("malorian-qualidade");
    if (v === "baixa" || v === "media" || v === "alta" || v === "auto") return v;
  } catch { /* vale o padrão */ }
  return "auto";
}
// Medidor de desempenho: amostras agregadas em EMA, escritas pelo laço
// do jogo e lidas só quando o painel está aberto nas Configurações.
const perfStore = {
  fps: 0, drawMs: 0, drawWorstMs: 0, simMs: 0, simWorstMs: 0,
  lastSaveMs: 0, lastLoadMs: 0, saveBytes: 0,
};
let activeRenderer: Renderer | null = null;

// Cópia local de emergência do save: escrita síncrona a cada ação e ao
// esconder/fechar a aba. Se o servidor não confirmar a tempo, a tela
// inicial oferece recuperar esta cópia — progresso não some no ar.
// Chave antiga mantida: a cópia de emergência de quem já joga está nela.
const LOCAL_SAVE_KEY = "malorian-save-backup-v1";
interface LocalSaveCopy {
  worldId: number | null; name: string; state: string;
  summary: string; savedAt: number;
}
function writeLocalSave(copy: LocalSaveCopy) {
  try { localStorage.setItem(LOCAL_SAVE_KEY, JSON.stringify(copy)); } catch { /* aparelho sem espaço: o servidor continua sendo a fonte */ }
}
function readLocalSave(): LocalSaveCopy | null {
  try {
    const raw = localStorage.getItem(LOCAL_SAVE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as LocalSaveCopy;
    return v && typeof v.state === "string" && typeof v.savedAt === "number" ? v : null;
  } catch { return null; }
}
function clearLocalSave() {
  try { localStorage.removeItem(LOCAL_SAVE_KEY); } catch { /* ok */ }
}
// Um save só abre se tiver a forma de um reino de verdade; arquivo
// corrompido vira tela de recuperação, nunca mundo apagado.
function validSaveShape(v: unknown): v is GameState {
  if (!v || typeof v !== "object") return false;
  const g = v as Record<string, unknown>;
  return typeof g.kingdomName === "string" && g.kingdomName.trim().length > 0
    && typeof g.pop === "number" && Number.isFinite(g.pop)
    && typeof g.totalDays === "number" && Number.isFinite(g.totalDays)
    && Array.isArray(g.buildings) && Array.isArray(g.fields)
    && typeof g.jobs === "object" && g.jobs !== null;
}

interface WorldMeta {
  id: number; name: string; summary: string;
  thumbnail: string | null; updatedAt: string;
}
// Resumo do mundo na lista de saves (sem seed: seed é configuração do
// mundo criado, não vitrine da tela principal).
function worldSummary(g: GameState): string {
  return `${SEASONS[g.season]} do ano ${g.year} · ${aldeoes(g.pop)} · ${tierName(g)} · mundo ${worldSizeDef(g.worldSize).label.toLowerCase()}`;
}

export function App() {
  const queryClient = useQueryClient();
  const worldsQuery = useQuery({ queryKey: ["worlds"], queryFn: () => api.listWorlds({}) });
  const activeWorldIdRef = useRef<number | null>(null);
  const activeWorldNameRef = useRef<string | null>(null);
  const [quality, setQualityState] = useState<QualityMode>(loadQuality);
  const [renderMode, setRenderModeState] = useState<RenderMode>(loadRenderMode);
  const setRenderMode = useCallback((mode: RenderMode) => {
    setRenderModeState(mode);
    try { localStorage.setItem("malorian-renderizador", mode); } catch { /* vale na visita */ }
  }, []);
  const setQuality = useCallback((mode: QualityMode) => {
    setQualityState(mode);
    try { localStorage.setItem("malorian-qualidade", mode); } catch { /* vale na visita */ }
  }, []);
  const [screen, setScreen] = useState<"menu" | "game">("menu");
  const gameRef = useRef<GameState | null>(null);
  const [snap, setSnap] = useState<GameState | null>(null);
  const [speed, setSpeedState] = useState<Speed>(1);
  // despausar volta à velocidade anterior (não sempre 1x): quem estava
  // no 12x e pausou para olhar um problema retoma o 12x no play/espaço.
  const lastSpeedRef = useRef<Speed>(1);
  const setSpeed = useCallback((next: Speed) => {
    if (next > 0) lastSpeedRef.current = next;
    setSpeedState(next);
  }, []);
  const resumeSpeed = useCallback(() => setSpeed(lastSpeedRef.current), [setSpeed]);
  const [tab, setTab] = useState<Tab>("reino");
  const [panelOpen, setPanelOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [notices, setNotices] = useState<Notice[]>(loadNotices);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ id: number; text: string } | null>(null);
  // pulso discreto no HUD quando uma ação rotineira dá certo (sem popup)
  const [feedbackPulse, setFeedbackPulse] = useState(0);
  const [saveNote, setSaveNote] = useState("");
  const [autoPause, setAutoPauseState] = useState<AutoPause>(loadAutoPause);
  const setAutoPause = useCallback((next: AutoPause) => {
    setAutoPauseState(next);
    try { localStorage.setItem("reino-autopause", JSON.stringify(next)); } catch { /* sem armazenamento, vale na visita */ }
  }, []);
  const noticeId = useRef(0);
  const inboxSeeded = useRef(false);

  // Cartas do reino: vão para a central do sino, com selo de não lida.
  const notify = useCallback((texts: string[]) => {
    if (!texts.length) return;
    const g = gameRef.current;
    const when = g ? `${SEASONS[g.season]} · ano ${g.year} · dia ${g.day + 1}` : "Carta da coroa";
    setNotices((prev) => {
      const next = [...prev];
      for (const text of texts) {
        if (next.some((n) => !n.read && n.text === text)) continue;
        noticeId.current += 1;
        next.unshift({ id: Date.now() + noticeId.current, text, kind: classifyNotice(text), when, read: false });
      }
      return next.slice(0, 60);
    });
  }, []);
  // Retorno do que VOCÊ fez, sem popup inferior a cada ação
  // (classifyFeedback em ui-menus.ts): rotineiro só pulsa o HUD,
  // importante vira carta no sino, e só erro bloqueante/essencial
  // mostra a pílula enxuta — uma por vez, substituindo a anterior.
  const pushToasts = useCallback((texts: string[]) => {
    const letters: string[] = [];
    let warning: string | null = null;
    let quiet = false;
    for (const text of texts) {
      const kind = classifyFeedback(text);
      if (kind === "carta") letters.push(text);
      else if (kind === "aviso") warning = text;
      else quiet = true;
    }
    if (letters.length) notify(letters);
    if (warning) {
      noticeId.current += 1;
      setFeedback({ id: noticeId.current, text: warning });
    } else if (quiet) {
      setFeedbackPulse((n) => n + 1);
    }
  }, [notify]);
  useEffect(() => {
    if (!feedback) return;
    const t = setTimeout(() => setFeedback(null), 4200);
    return () => clearTimeout(t);
  }, [feedback]);
  useEffect(() => {
    try { localStorage.setItem("reino-inbox-v1", JSON.stringify(notices.slice(0, 60))); } catch { /* sem armazenamento */ }
  }, [notices]);
  const unreadCount = notices.filter((n) => !n.read).length;

  const refreshSnap = useCallback(() => {
    if (gameRef.current) setSnap(structuredClone(gameRef.current));
  }, []);

  // Fila de saves serializada: um salvar por vez, pedidos novos durante
  // o envio coalescem para o estado mais recente. O primeiro save de um
  // mundo novo define o id antes de qualquer outro — nada de duplicar
  // mundo nem sobrescrever o reino errado. O estado é fotografado
  // (string) no pedido, então o jogo pode continuar andando.
  const saveBusyRef = useRef(false);
  const savePendingRef = useRef<{ state: string; name: string; summary: string; thumbnail?: string | null } | null>(null);
  const saveWaitersRef = useRef<((ok: boolean) => void)[]>([]);
  const quickSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const snapshotForSave = useCallback((thumbnail?: string | null) => {
    const g = gameRef.current;
    if (!g) return null;
    const state = JSON.stringify(g);
    const name = activeWorldNameRef.current ?? g.kingdomName;
    const summary = worldSummary(g);
    writeLocalSave({ worldId: activeWorldIdRef.current, name, state, summary, savedAt: Date.now() });
    return { state, name, summary, thumbnail };
  }, []);

  const runSaveQueue = useCallback(async (): Promise<boolean> => {
    if (saveBusyRef.current) {
      return new Promise<boolean>((resolve) => { saveWaitersRef.current.push(resolve); });
    }
    saveBusyRef.current = true;
    let ok = true;
    try {
      while (savePendingRef.current) {
        const job = savePendingRef.current;
        savePendingRef.current = null;
        setSaveNote("Salvando…");
        const t0 = performance.now();
        try {
          const res = await api.saveWorld({
            id: activeWorldIdRef.current ?? undefined,
            name: job.name,
            state: job.state,
            summary: job.summary,
            thumbnail: job.thumbnail ?? undefined,
          });
          activeWorldIdRef.current = res.id;
          perfStore.lastSaveMs = performance.now() - t0;
          perfStore.saveBytes = job.state.length;
          setSaveNote(`Salvo às ${new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`);
          void queryClient.invalidateQueries({ queryKey: ["worlds"] });
        } catch {
          ok = false;
          setSaveNote("Não consegui salvar neste aparelho — a cópia de emergência guarda o progresso. Tento de novo no próximo autosave.");
        }
      }
    } finally {
      saveBusyRef.current = false;
      const waiters = saveWaitersRef.current;
      saveWaitersRef.current = [];
      for (const w of waiters) w(ok);
    }
    return ok;
  }, [queryClient]);

  const autosave = useCallback((thumbnail?: string | null): Promise<boolean> => {
    const snapSave = snapshotForSave(thumbnail);
    if (!snapSave) return Promise.resolve(false);
    savePendingRef.current = snapSave;
    return runSaveQueue();
  }, [runSaveQueue, snapshotForSave]);

  // Ação do jogador: cópia local na hora + salvar rápido com debounce
  // curto, em vez de esperar o autosave de 25s.
  const scheduleQuickSave = useCallback(() => {
    snapshotForSave();
    if (quickSaveTimer.current) clearTimeout(quickSaveTimer.current);
    quickSaveTimer.current = setTimeout(() => { void autosave(); }, 1500);
  }, [autosave, snapshotForSave]);

  const startGame = useCallback((g: GameState, fresh = false) => {
    warmSimWorker(g); // acorda o Worker e gera o mundo da seed lá dentro
    gameRef.current = g;
    setSnap(structuredClone(g));
    setScreen("game");
    setSpeed(1);
    setSelected(null);
    setPanelOpen(false); // mapa livre: a gaveta só abre quando o jogador pede
    setInboxOpen(false);
    if (fresh || !inboxSeeded.current) {
      inboxSeeded.current = true;
      setNotices((prev) => (!fresh && prev.length) ? prev : [
        { id: 3, kind: "pedido", when: "Carta da coroa", read: false,
          text: "Os moradores deixam pedidos aqui no sino. Entregue o que pedem e ganhe ouro e corações de amizade." },
        { id: 2, kind: "colheita", when: "Carta da coroa", read: false,
          text: "Pontinhos brilhantes no mapa são coleta da estação e argolas na água são pontos de pesca. Toque para aproveitar." },
        { id: 1, kind: "reino", when: "Carta da coroa", read: false,
          text: `Bem-vindo a ${g.kingdomName}! Tudo que acontecer no reino chega nesta central — nada mais pipoca na sua tela.` },
      ]);
    }
  }, []);

  const doAction = useCallback((fn: (g: GameState) => string) => {
    // Durante os milissegundos de um tick no Worker, a ordem espera na
    // fila e roda sobre o estado já avançado — nunca é sobrescrita.
    runPlayerCommand(() => {
      const g = gameRef.current;
      if (!g) return;
      const msg = fn(g);
      if (msg) pushToasts([msg]);
      refreshSnap();
      scheduleQuickSave();
    });
  }, [pushToasts, refreshSnap, scheduleQuickSave]);

  // Alerta de preço do mercado vivo
  useEffect(() => {
    if (!snap) return;
    try {
      const raw = localStorage.getItem("reino-price-alert");
      if (!raw) return;
      const alert = JSON.parse(raw) as { resId: string; target: number; dir: "acima" | "abaixo" };
      const price = marketPrice(snap, alert.resId);
      const hit = alert.dir === "acima" ? price >= alert.target : price <= alert.target;
      if (hit) {
        localStorage.removeItem("reino-price-alert");
        const name = resourceById(alert.resId)?.name ?? alert.resId;
        notify([`Alerta de mercado: ${name} está a ${price} ouro na capital (alvo ${alert.target}). Hora de especular!`]);
      }
    } catch { /* alerta inválido é ignorado */ }
  }, [snap?.totalDays]); // eslint-disable-line react-hooks/exhaustive-deps

  // Autosave periódico + ao esconder/fechar: cópia local síncrona
  // primeiro (pagehide), depois a fila tenta confirmar no servidor.
  useEffect(() => {
    if (screen !== "game") return;
    const t = setInterval(() => { void autosave(); }, 25000);
    const onHide = () => { if (document.hidden) void autosave(); };
    const onPageHide = () => { snapshotForSave(); void autosave(); };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [screen, autosave, snapshotForSave]);

  const [openingId, setOpeningId] = useState<number | null>(null);
  const [openError, setOpenError] = useState<{ id: number; name: string } | null>(null);
  const playWorld = useCallback(async (id: number) => {
    if (openingId !== null) return;
    setOpeningId(id);
    const t0 = performance.now();
    try {
      const res = await api.loadWorld({ id });
      if (!res.world) {
        pushToasts(["Esse mundo não existe mais na lista."]);
        void queryClient.invalidateQueries({ queryKey: ["worlds"] });
        return;
      }
      const parsed: unknown = JSON.parse(res.world.state);
      if (!validSaveShape(parsed)) throw new Error("formato");
      const g = migrateSave(parsed);
      activeWorldIdRef.current = res.world.id;
      activeWorldNameRef.current = res.world.name;
      perfStore.lastLoadMs = performance.now() - t0;
      perfStore.saveBytes = res.world.state.length;
      startGame(g);
      pushToasts([`Bem-vindo de volta a ${g.kingdomName}, Majestade.`]);
    } catch {
      const meta = worldsQuery.data?.worlds.find((w) => w.id === id);
      setOpenError({ id, name: meta?.name ?? "Mundo salvo" });
    } finally {
      setOpeningId(null);
    }
  }, [openingId, pushToasts, queryClient, startGame, worldsQuery.data]);

  const newWorldGame = useCallback((g: GameState) => {
    // reino novo/importado vira um mundo NOVO da lista: o anterior
    // continua salvo, intocado, esperando na tela inicial
    activeWorldIdRef.current = null;
    activeWorldNameRef.current = g.kingdomName;
    startGame(g, true);
    setTimeout(() => { void autosave(); }, 400);
  }, [startGame, autosave]);

  const exportWorld = useCallback(async (id: number) => {
    try {
      const res = await api.loadWorld({ id });
      if (!res.world) return;
      const blob = new Blob([res.world.state], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${res.world.name.toLowerCase().replace(/\s+/g, "-")}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      pushToasts([`Mundo ${res.world.name} exportado em JSON.`]);
    } catch {
      pushToasts(["Não consegui exportar esse mundo agora."]);
    }
  }, [pushToasts]);

  const importWorldFile = useCallback((file: File) => {
    void file.text().then(async (text) => {
      try {
        const parsed: unknown = JSON.parse(text);
        if (!validSaveShape(parsed)) throw new Error("formato");
        const g = migrateSave(parsed);
        await api.saveWorld({
          name: g.kingdomName,
          state: JSON.stringify(g),
          summary: worldSummary(g),
        });
        void queryClient.invalidateQueries({ queryKey: ["worlds"] });
        pushToasts([`Mundo ${g.kingdomName} importado para a lista: ano ${g.year}, ${aldeoes(g.pop)}.`]);
      } catch {
        pushToasts(["Esse arquivo não é um save válido do reino."]);
      }
    });
  }, [pushToasts, queryClient]);

  if (screen === "menu") {
    return (
      <>
        <MenuScreen
          worlds={worldsQuery.data?.worlds ?? []}
          loading={worldsQuery.isPending}
          openingId={openingId}
          onPlay={(id) => void playWorld(id)}
          onNew={newWorldGame}
          onRename={(id, name) => {
            void api.renameWorld({ id, name }).then(() => {
              if (activeWorldIdRef.current === id) activeWorldNameRef.current = name;
              void queryClient.invalidateQueries({ queryKey: ["worlds"] });
              pushToasts([`Mundo renomeado para ${name}.`]);
            }).catch(() => pushToasts(["Não consegui renomear agora."]));
          }}
          onDuplicate={(id) => {
            void api.duplicateWorld({ id }).then(() => {
              void queryClient.invalidateQueries({ queryKey: ["worlds"] });
              pushToasts(["Cópia criada na lista: experimente sem risco."]);
            }).catch(() => pushToasts(["Não consegui duplicar agora."]));
          }}
          onDelete={(id) => {
            void api.deleteWorld({ id }).then(() => {
              void queryClient.invalidateQueries({ queryKey: ["worlds"] });
              pushToasts(["Mundo excluído da lista."]);
            }).catch(() => pushToasts(["Não consegui excluir agora."]));
          }}
          onExport={(id) => void exportWorld(id)}
          onImport={importWorldFile}
          onToast={pushToasts}
          onWorldsChanged={() => void queryClient.invalidateQueries({ queryKey: ["worlds"] })}
          onRecoverLocal={(copy) => {
            void (async () => {
              try {
                const parsed: unknown = JSON.parse(copy.state);
                if (!validSaveShape(parsed)) throw new Error("formato");
                const g = migrateSave(parsed);
                const exists = copy.worldId !== null
                  && (worldsQuery.data?.worlds ?? []).some((w) => w.id === copy.worldId);
                activeWorldIdRef.current = exists ? copy.worldId : null;
                activeWorldNameRef.current = copy.name;
                const res = await api.saveWorld({
                  id: exists && copy.worldId !== null ? copy.worldId : undefined,
                  name: copy.name,
                  state: JSON.stringify(g),
                  summary: worldSummary(g),
                });
                activeWorldIdRef.current = res.id;
                clearLocalSave();
                void queryClient.invalidateQueries({ queryKey: ["worlds"] });
                startGame(g);
                pushToasts([`Progresso recuperado da cópia deste aparelho: bem-vindo de volta a ${g.kingdomName}.`]);
              } catch {
                pushToasts(["A cópia de emergência também não abriu. Exporte o arquivo dela e guarde — nada foi apagado."]);
              }
            })();
          }}
        />
        {openError && (
          <OpenErrorPanel
            worldId={openError.id}
            name={openError.name}
            onClose={() => setOpenError(null)}
            onExport={() => void exportWorld(openError.id)}
            onRestored={() => {
              const id = openError.id;
              setOpenError(null);
              void queryClient.invalidateQueries({ queryKey: ["worlds"] });
              void playWorld(id);
            }}
            onToast={pushToasts}
          />
        )}
        <FeedbackPill feedback={feedback} />
      </>
    );
  }

  return (
    <>
      <GameScreen
        snap={snap}
        gameRef={gameRef}
        speed={speed}
        setSpeed={setSpeed}
        resumeSpeed={resumeSpeed}
        feedbackPulse={feedbackPulse}
        tab={tab}
        setTab={setTab}
        panelOpen={panelOpen}
        setPanelOpen={setPanelOpen}
        selected={selected}
        setSelected={setSelected}
        doAction={doAction}
        pushToasts={pushToasts}
        refreshSnap={refreshSnap}
        autosave={autosave}
        saveNote={saveNote}
        autoPause={autoPause}
        setAutoPause={setAutoPause}
        onExitToMenu={() => { setScreen("menu"); void queryClient.invalidateQueries({ queryKey: ["worlds"] }); }}
        onNewGame={newWorldGame}
        notify={notify}
        quality={quality}
        setQuality={setQuality}
        renderMode={renderMode}
        setRenderMode={setRenderMode}
        unreadCount={unreadCount}
        onOpenInbox={() => setInboxOpen(true)}
      />
      {inboxOpen && snap && (
        <InboxPanel
          snap={snap} notices={notices} doAction={doAction}
          onClose={() => setInboxOpen(false)}
          onMarkRead={(id) => setNotices((p) => p.map((n) => n.id === id ? { ...n, read: true } : n))}
          onMarkAll={() => setNotices((p) => p.map((n) => ({ ...n, read: true })))}
          onClearRead={() => setNotices((p) => p.filter((n) => !n.read))}
          onGoTab={(tabId) => { setTab(tabId); setPanelOpen(true); setInboxOpen(false); }}
        />
      )}
      <FeedbackPill feedback={feedback} />
    </>
  );
}

function FeedbackPill({ feedback }: { feedback: { id: number; text: string } | null }) {
  if (!feedback) return null;
  return (
    <div
      key={feedback.id}
      className="toast-pill toast-in pointer-events-none fixed bottom-[calc(148px+env(safe-area-inset-bottom))] left-1/2 z-[70] flex w-max max-w-[min(92vw,430px)] -translate-x-1/2 items-center gap-2 py-2.5 pl-3 pr-4 md:bottom-6"
      role="status" aria-live="polite"
    >
      <ShieldAlert className="h-4 w-4 shrink-0 text-[#e8a37a]" aria-hidden />
      <span className="line-clamp-3 text-[13px] font-semibold leading-snug text-[#f6ead0]">{feedback.text}</span>
    </div>
  );
}

// --------------------------------------------------------------------- menu
// Pinta o mapa gerado de uma seed num canvas (fundo da tela inicial,
// prévia e minimapa usam o mesmo desenho: bioma + relevo da grade).
function paintWorldMap(
  canvas: HTMLCanvasElement,
  world: ReturnType<typeof generateWorld>,
  opts: { season?: number; scale?: number; marker?: boolean; cover?: boolean } = {},
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  const raster = worldRaster(world, opts.season ?? 0, opts.scale ?? 2);
  const off = document.createElement("canvas");
  off.width = raster.width;
  off.height = raster.height;
  const octx = off.getContext("2d");
  if (!octx) return false;
  octx.putImageData(new ImageData(raster.data as Uint8ClampedArray<ArrayBuffer>, raster.width, raster.height), 0, 0);
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = "#e3cf9f"; // pergaminho fora do mundo desenhado
  ctx.fillRect(0, 0, W, H);
  const k = opts.cover
    ? Math.max(W / raster.width, H / raster.height) * 1.24 // zoom p/ enquadrar a vila
    : Math.min(W / raster.width, H / raster.height);
  const dw = raster.width * k, dh = raster.height * k;
  // no fundo (cover), enquadra o ponto da vila no terço superior — longe
  // do título e dos botões, que moram embaixo
  const clampOff = (v: number, size: number, drawn: number) =>
    drawn <= size ? (size - drawn) / 2 : Math.min(0, Math.max(size - drawn, v));
  const sx = ((world.start.x + world.ox) / world.width) * dw;
  const sy = ((world.start.y + world.oy) / world.height) * dh;
  const dx = opts.cover ? clampOff(W * 0.5 - sx, W, dw) : (W - dw) / 2;
  const dy = opts.cover ? clampOff(H * 0.26 - sy, H, dh) : (H - dh) / 2;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(off, dx, dy, dw, dh);
  if (opts.marker) {
    const mx = dx + ((world.start.x + world.ox) / world.width) * dw;
    const my = dy + ((world.start.y + world.oy) / world.height) * dh;
    const glow = ctx.createRadialGradient(mx, my, 2, mx, my, 26);
    glow.addColorStop(0, "rgba(199,154,63,0.8)");
    glow.addColorStop(1, "rgba(199,154,63,0)");
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(mx, my, 26, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#f7ecd2";
    ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.arc(mx, my, 9, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = "#c79a3f"; // dourado envelhecido
    ctx.beginPath(); ctx.arc(mx, my, 5.2, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#4a3220"; // tinta marrom
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  return true;
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

// Fundo da tela inicial — Pergaminho Ilustrado: mapa antigo pintado à
// mão em SVG inline leve e determinístico (sem imagem externa, sem
// canvas, sem custo por quadro): papel envelhecido, rio turquesa com
// correnteza contínua (dashoffset em loop exato, sem salto), vila de
// telhados terracota, montanhas de atlas com hachura, campos retalhos,
// florestas, castelo na colina e rosa dos ventos a tinta marrom.
// Fixo na viewport: o menu rola por cima e a composição (celular,
// tablet e PC) não muda com o tamanho da lista de mundos.
const HOME_FIELDS: Array<[string, string]> = [
  ["0,640 300,600 360,760 60,820 0,780", "#c9cf8e"],
  ["60,820 360,760 430,920 120,1000 0,1000 0,900", "#a9bd76"],
  ["300,600 520,640 560,780 360,760", "#e0d193"],
  ["1180,700 1420,660 1600,720 1600,900 1300,880", "#b7c47e"],
  ["1300,880 1600,900 1600,1000 1180,1000 1160,920", "#d8c98d"],
  ["0,430 210,470 250,600 0,640", "#b9c98b"],
  ["1420,430 1600,400 1600,560 1460,600 1380,520", "#c4cd8f"],
];
const HOME_MOUNTAINS: Array<[number, number, number, number]> = [
  // x da base, y da base, largura, altura
  [40, 300, 300, 250], [250, 320, 240, 190], [470, 300, 190, 140],
  [1120, 290, 220, 165], [1440, 300, 260, 210],
];
const HOME_HOUSES: Array<[number, number, number, number, string]> = [
  // x, y (base), largura, altura da parede, cor do telhado
  [596, 512, 74, 52, "#c65f33"], [678, 536, 86, 58, "#b5502a"],
  [632, 452, 66, 46, "#cf6c3a"], [706, 470, 60, 44, "#c65f33"],
  [560, 566, 92, 60, "#b5502a"], [664, 596, 78, 52, "#cf6c3a"],
  [756, 548, 70, 48, "#c65f33"], [540, 486, 54, 40, "#cf6c3a"],
];
// Florestas determinísticas (sem sorteio): pinheiros e copas redondas
// espalhados pelas bordas e colinas, longe do centro do menu.
const HOME_PINES: Array<[number, number, number]> = Array.from({ length: 64 }, (_, i) => {
  const t = i / 63;
  const side = i % 3;
  const x = side === 0 ? 30 + ((i * 67) % 330) : side === 1 ? 1210 + ((i * 83) % 350) : 420 + ((i * 97) % 760);
  const y = side === 2 ? 640 + ((i * 53) % 300) : 300 + t * 640 + ((i * 29) % 40);
  return [x, y, 0.75 + ((i * 37) % 50) / 80];
});
const HOME_TREES: Array<[number, number, number]> = Array.from({ length: 42 }, (_, i) => {
  const side = i % 2;
  const x = side === 0 ? 60 + ((i * 89) % 430) : 1090 + ((i * 71) % 450);
  const y = 360 + ((i * 61) % 560);
  return [x, y, 0.8 + ((i * 43) % 45) / 70];
});

function HomePine({ x, y, s }: { x: number; y: number; s: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <rect x="-3" y="-14" width="6" height="16" fill="#6b4a2e" />
      <path d="M0 -78 L22 -34 L10 -34 L28 -6 L-28 -6 L-10 -34 L-22 -34 Z"
        fill="#3f6b35" stroke="#4a3220" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M0 -78 L22 -34 L10 -34 L28 -6 L0 -6 Z" fill="#527f3e" opacity="0.75" />
    </g>
  );
}

function HomeTree({ x, y, s }: { x: number; y: number; s: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M-3 0 C-2 -18 -6 -26 -14 -36 M3 0 C2 -20 7 -28 15 -38 M0 0 L0 -30"
        fill="none" stroke="#6b4a2e" strokeWidth="5" strokeLinecap="round" />
      <circle cx="-17" cy="-42" r="21" fill="#6d9a4a" stroke="#4a3220" strokeWidth="2.2" />
      <circle cx="17" cy="-44" r="23" fill="#7fa653" stroke="#4a3220" strokeWidth="2.2" />
      <circle cx="0" cy="-60" r="25" fill="#86ad57" stroke="#4a3220" strokeWidth="2.2" />
      <circle cx="-8" cy="-66" r="9" fill="#a9c47a" opacity="0.8" />
    </g>
  );
}

function HomeHouse({ x, y, w, h, roof }: { x: number; y: number; w: number; h: number; roof: string }) {
  return (
    <g stroke="#4a3220" strokeWidth="2.4" strokeLinejoin="round">
      <rect x={x} y={y - h} width={w} height={h} fill="#f3e2bc" />
      <path d={`M${x - 8} ${y - h} L${x + w / 2} ${y - h - w * 0.42} L${x + w + 8} ${y - h} Z`} fill={roof} />
      <path d={`M${x + w / 2} ${y - h - w * 0.42} L${x + w + 8} ${y - h} L${x + w / 2} ${y - h} Z`} fill="#00000022" stroke="none" />
      <rect x={x + w * 0.4} y={y - h * 0.52} width={w * 0.2} height={h * 0.52} fill="#6b4a2e" />
      <rect x={x + w * 0.12} y={y - h * 0.72} width={w * 0.16} height={h * 0.24} fill="#7a5c38" />
      <rect x={x + w * 0.72} y={y - h * 0.72} width={w * 0.16} height={h * 0.24} fill="#7a5c38" />
    </g>
  );
}

function IllustratedMapBackdrop() {
  const ink = "#6b4a2e";
  return (
    <div className="home-map" aria-hidden="true">
      <svg className="home-map-svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" focusable="false">
        <defs>
          <radialGradient id="home-paper" cx="50%" cy="38%" r="85%">
            <stop offset="0%" stopColor="#f6e8c4" />
            <stop offset="55%" stopColor="#eed9ab" />
            <stop offset="100%" stopColor="#dfc28d" />
          </radialGradient>
          <linearGradient id="home-river" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#2ea8a4" />
            <stop offset="50%" stopColor="#4fc6bd" />
            <stop offset="100%" stopColor="#2b9a9e" />
          </linearGradient>
        </defs>

        <rect width="1600" height="1000" fill="url(#home-paper)" />
        {/* envelhecimento do papel: manchas únicas e contínuas, sem
            textura repetida nem emenda em nenhum breakpoint */}
        <ellipse cx="180" cy="90" rx="340" ry="150" fill="#d9b978" opacity="0.22" />
        <ellipse cx="1430" cy="130" rx="300" ry="170" fill="#d9b978" opacity="0.2" />
        <ellipse cx="820" cy="960" rx="560" ry="170" fill="#cfa963" opacity="0.18" />
        <ellipse cx="90" cy="900" rx="260" ry="190" fill="#d9b978" opacity="0.2" />
        <ellipse cx="1540" cy="880" rx="280" ry="200" fill="#cfa963" opacity="0.16" />
        {/* colinas aquareladas */}
        <ellipse cx="300" cy="560" rx="430" ry="250" fill="#b5c47e" opacity="0.55" />
        <ellipse cx="1280" cy="540" rx="470" ry="270" fill="#a9bd76" opacity="0.5" />
        <ellipse cx="800" cy="900" rx="720" ry="240" fill="#c2c98a" opacity="0.45" />
        <ellipse cx="800" cy="180" rx="760" ry="210" fill="#e9dcb4" opacity="0.6" />

        {/* campos retalhos com linhas de plantio */}
        {HOME_FIELDS.map(([points, fill], i) => (
          <g key={i}>
            <polygon points={points} fill={fill} stroke={ink} strokeWidth="2" strokeDasharray="7 5" opacity="0.92" />
          </g>
        ))}

        {/* montanhas de atlas: contorno de tinta, neve e hachura */}
        {HOME_MOUNTAINS.map(([x, y, w, h], i) => (
          <g key={i} stroke={ink} strokeWidth="2.6" strokeLinejoin="round">
            <path d={`M${x} ${y} L${x + w * 0.38} ${y - h} L${x + w * 0.58} ${y - h * 0.62} L${x + w * 0.74} ${y - h * 0.8} L${x + w} ${y} Z`}
              fill={i % 2 ? "#aebfc6" : "#9db2bd"} />
            <path d={`M${x + w * 0.38} ${y - h} L${x + w * 0.58} ${y - h * 0.62} L${x + w * 0.74} ${y - h * 0.8} L${x + w} ${y} L${x + w * 0.52} ${y} Z`}
              fill="#879fae" opacity="0.8" />
            <path d={`M${x + w * 0.3} ${y - h * 0.82} L${x + w * 0.38} ${y - h} L${x + w * 0.47} ${y - h * 0.8} L${x + w * 0.42} ${y - h * 0.72} L${x + w * 0.36} ${y - h * 0.78} Z`}
              fill="#fdf6e0" />
            <path d={`M${x + w * 0.2} ${y - h * 0.3} l26 -14 M${x + w * 0.26} ${y - h * 0.18} l26 -14 M${x + w * 0.62} ${y - h * 0.34} l24 -12`}
              fill="none" strokeWidth="2" opacity="0.55" />
          </g>
        ))}

        {/* nuvens de atlas e pássaros */}
        <g className="home-clouds" fill="#fdf3d8" stroke={ink} strokeWidth="2" opacity="0.85">
          <path d="M150 120 q34 -30 74 -14 q16 -26 52 -18 q34 7 36 30 q22 8 12 24 q-10 15 -44 12 l-108 0 q-34 -4 -32 -20 q2 -12 10 -14 Z" />
          <path d="M1180 96 q28 -24 62 -12 q14 -22 44 -15 q29 6 30 25 q19 7 10 20 q-9 13 -37 10 l-90 0 q-29 -3 -27 -17 q2 -10 8 -11 Z" />
        </g>
        <g className="home-birds" fill="none" stroke="#4a3220" strokeWidth="3" strokeLinecap="round" opacity="0.75">
          <path d="M1046 150 q10 -10 20 0 q10 -10 20 0" />
          <path d="M1108 182 q8 -8 16 0 q8 -8 16 0" />
          <path d="M430 132 q8 -8 16 0 q8 -8 16 0" />
        </g>

        {/* castelo na colina (tablet/PC) com cachoeira para o rio */}
        <g stroke={ink} strokeWidth="2.6" strokeLinejoin="round">
          <path d="M1240 470 L1330 330 L1500 330 L1560 470 Z" fill="#8fae6a" />
          <rect x="1336" y="252" width="128" height="92" fill="#e8dcc0" />
          <rect x="1318" y="196" width="42" height="148" fill="#efe3c6" />
          <rect x="1440" y="182" width="46" height="162" fill="#efe3c6" />
          <rect x="1382" y="168" width="40" height="96" fill="#f3e8cc" />
          <path d="M1310 198 L1339 140 L1368 198 Z" fill="#5d7186" />
          <path d="M1432 184 L1463 118 L1494 184 Z" fill="#5d7186" />
          <path d="M1376 170 L1402 116 L1428 170 Z" fill="#6b8098" />
          <path d="M1402 116 l0 -22 l24 7 l-24 7" fill="#c65f33" />
          <path d="M1388 344 v-38 a12 12 0 0 1 24 0 v38 Z" fill="#6b4a2e" />
          <rect x="1332" y="228" width="12" height="20" fill="#7a5c38" />
          <rect x="1456" y="216" width="12" height="20" fill="#7a5c38" />
          <rect x="1396" y="196" width="11" height="18" fill="#7a5c38" />
        </g>
        <path d="M1286 356 C1260 430 1180 470 1110 520" fill="none" stroke="#7fd4cc" strokeWidth="13" strokeLinecap="round" opacity="0.9" />
        <path className="home-river-flow home-river-flow--thin" d="M1286 356 C1260 430 1180 470 1110 520"
          fill="none" stroke="#eafaf2" strokeWidth="3.5" strokeLinecap="round" />

        {/* rio turquesa serpenteando pelo centro-direita */}
        <path d="M1015 -40 C940 120 1090 220 1018 372 C950 516 1112 612 1036 772 C982 886 1076 960 1018 1040"
          fill="none" stroke="#8a6a42" strokeWidth="86" strokeLinecap="round" opacity="0.35" />
        <path d="M1015 -40 C940 120 1090 220 1018 372 C950 516 1112 612 1036 772 C982 886 1076 960 1018 1040"
          fill="none" stroke="url(#home-river)" strokeWidth="72" strokeLinecap="round" />
        <path d="M1015 -40 C940 120 1090 220 1018 372 C950 516 1112 612 1036 772 C982 886 1076 960 1018 1040"
          fill="none" stroke="#8fe0d4" strokeWidth="34" strokeLinecap="round" opacity="0.55" />
        <path className="home-river-flow" d="M1002 -40 C928 120 1076 220 1006 372 C940 516 1098 612 1024 772 C972 886 1062 960 1006 1040"
          fill="none" stroke="#eafaf2" strokeWidth="5" strokeLinecap="round" opacity="0.85" />
        <path className="home-river-flow home-river-flow--slow" d="M1032 -40 C958 120 1106 220 1034 372 C968 516 1128 612 1052 772 C1000 886 1092 960 1034 1040"
          fill="none" stroke="#d9f4ea" strokeWidth="3.5" strokeLinecap="round" opacity="0.7" />

        {/* ponte de pedra sobre o rio */}
        <g fill="none" strokeLinecap="round">
          <path d="M918 636 Q1018 574 1118 640" stroke="#6b4a2e" strokeWidth="26" />
          <path d="M918 636 Q1018 574 1118 640" stroke="#c9b896" strokeWidth="18" />
          <path d="M918 630 Q1018 568 1118 634" stroke="#8a6a42" strokeWidth="3" strokeDasharray="10 8" />
        </g>

        {/* trilhas pontilhadas de mapa antigo */}
        <path d="M700 620 C640 730 520 800 380 880 C300 926 220 950 130 972"
          fill="none" stroke="#8a6a42" strokeWidth="5" strokeLinecap="round" strokeDasharray="1 16" opacity="0.8" />
        <path d="M760 560 C840 600 880 616 930 628" fill="none" stroke="#8a6a42" strokeWidth="5"
          strokeLinecap="round" strokeDasharray="1 16" opacity="0.8" />
        <path d="M420 300 C480 380 540 430 610 470" fill="none" stroke="#8a6a42" strokeWidth="5"
          strokeLinecap="round" strokeDasharray="1 16" opacity="0.65" />

        {/* vila de telhados terracota + torre da igreja */}
        <ellipse cx="668" cy="590" rx="215" ry="118" fill="#9fba72" opacity="0.65" />
        {HOME_HOUSES.map(([x, y, w, h, roof], i) => (
          <HomeHouse key={i} x={x} y={y} w={w} h={h} roof={roof} />
        ))}
        <g stroke={ink} strokeWidth="2.6" strokeLinejoin="round">
          <rect x="722" y="352" width="52" height="168" fill="#f0e0ba" />
          <path d="M714 354 L748 258 L782 354 Z" fill="#5d7186" />
          <path d="M748 258 l0 -26 M736 244 h24" fill="none" stroke="#8a6a42" strokeWidth="4" />
          <path d="M738 420 v-30 a10 10 0 0 1 20 0 v30 Z" fill="#7a5c38" />
          <circle cx="748" cy="372" r="11" fill="#fdf3d8" />
          <path d="M748 372 l0 -8 M748 372 l6 4" fill="none" strokeWidth="2.4" />
        </g>

        {/* florestas */}
        {HOME_TREES.map(([x, y, s], i) => <HomeTree key={`t${i}`} x={x} y={y} s={s} />)}
        {HOME_PINES.map(([x, y, s], i) => <HomePine key={`p${i}`} x={x} y={y} s={s} />)}

        {/* rosa dos ventos a tinta marrom e dourado envelhecido */}
        <g className="home-compass home-compass--wide" transform="translate(1218 742)" stroke={ink} fill="none">
          <circle r="104" fill="#f3e2bc" opacity="0.55" stroke="none" />
          <circle r="104" strokeWidth="2" strokeDasharray="4 7" opacity="0.7" />
          <circle r="82" strokeWidth="2.4" opacity="0.85" />
          <circle r="58" strokeWidth="1.6" opacity="0.6" />
          <g className="home-compass-star">
            {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
              <path key={deg} transform={`rotate(${deg})`}
                d={deg % 90 === 0 ? "M0 -96 L13 0 L0 22 L-13 0 Z" : "M0 -64 L9 0 L0 16 L-9 0 Z"}
                fill={deg % 90 === 0 ? "#c9973f" : "#8a6a42"} strokeWidth="2" strokeLinejoin="round" />
            ))}
          </g>
          <circle r="15" fill="#e8c476" strokeWidth="2.4" />
          <circle r="5" fill="#6b4a2e" stroke="none" />
          <text y="-116" textAnchor="middle" fontFamily="Cinzel, Georgia, serif" fontSize="30"
            fontWeight="700" fill="#4a3220" stroke="none">N</text>
        </g>
        <g className="home-compass home-compass--narrow" transform="translate(912 228)" stroke={ink} fill="none">
          <circle r="66" fill="#f3e2bc" opacity="0.72" stroke="none" />
          <circle r="64" strokeWidth="2" strokeDasharray="4 7" opacity="0.75" />
          <circle r="50" strokeWidth="2.2" opacity="0.9" />
          <g className="home-compass-star">
            {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
              <path key={deg} transform={`rotate(${deg})`}
                d={deg % 90 === 0 ? "M0 -58 L8 0 L0 14 L-8 0 Z" : "M0 -40 L6 0 L0 10 L-6 0 Z"}
                fill={deg % 90 === 0 ? "#c9973f" : "#8a6a42"} strokeWidth="1.8" strokeLinejoin="round" />
            ))}
          </g>
          <circle r="10" fill="#e8c476" strokeWidth="2.2" />
          <circle r="3.6" fill="#6b4a2e" stroke="none" />
          <text y="-72" textAnchor="middle" fontFamily="Cinzel, Georgia, serif" fontSize="24"
            fontWeight="700" fill="#4a3220" stroke="none">N</text>
        </g>
        <g transform="translate(238 214)" stroke={ink} fill="none" opacity="0.55">
          <circle r="56" strokeWidth="2" strokeDasharray="4 7" />
          {[0, 90, 180, 270].map((deg) => (
            <path key={deg} transform={`rotate(${deg})`} d="M0 -52 L8 0 L0 13 L-8 0 Z"
              fill="#8a6a42" strokeWidth="1.8" strokeLinejoin="round" />
          ))}
          <circle r="8" fill="#c9973f" strokeWidth="2" />
        </g>
      </svg>
    </div>
  );
}

// Logotipo do jogo: placa de madeira em arco (celular) / banner largo
// (tablet e PC) com coroa dourada, louros e MALORIA em fonte de blocos
// dourada — como nos mockups aprovados da tela inicial.
function MaloriaLogo() {
  const laurel = (side: "left" | "right") => (
    <svg className={`maloria-laurel maloria-laurel-${side}`} viewBox="0 0 44 96" aria-hidden="true" focusable="false">
      <path d="M34 92 C16 70 10 42 16 8" fill="none" stroke="#c9973f" strokeWidth="3" strokeLinecap="round" />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <ellipse key={i} cx={26 - i * 2.4} cy={80 - i * 13} rx="13" ry="5.5"
          transform={`rotate(${-38 - i * 7} ${26 - i * 2.4} ${80 - i * 13})`}
          fill={i % 2 ? "#a8842f" : "#c9973f"} stroke="#6e4a1e" strokeWidth="1.4" />
      ))}
    </svg>
  );
  return (
    <div className="maloria-logo">
      <span className="maloria-crown" aria-hidden="true">
        <svg viewBox="0 0 72 46" focusable="false">
          <defs>
            <linearGradient id="maloria-crown-gold" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffe9a8" />
              <stop offset="55%" stopColor="#e8b64c" />
              <stop offset="100%" stopColor="#a6762f" />
            </linearGradient>
          </defs>
          <path d="M8 38 L12 12 L26 26 L36 6 L46 26 L60 12 L64 38 Z"
            fill="url(#maloria-crown-gold)" stroke="#6e4a1e" strokeWidth="2.4" strokeLinejoin="round" />
          <rect x="8" y="36" width="56" height="7" rx="2.5"
            fill="url(#maloria-crown-gold)" stroke="#6e4a1e" strokeWidth="2.4" />
          <circle cx="12" cy="10" r="4" fill="#e8c476" stroke="#6e4a1e" strokeWidth="1.8" />
          <circle cx="36" cy="5" r="4.6" fill="#e8c476" stroke="#6e4a1e" strokeWidth="1.8" />
          <circle cx="60" cy="10" r="4" fill="#e8c476" stroke="#6e4a1e" strokeWidth="1.8" />
          <circle cx="36" cy="29" r="4.4" fill="#b03a2e" stroke="#6e4a1e" strokeWidth="1.6" />
          <circle cx="21" cy="32" r="3.2" fill="#3a6ea8" stroke="#6e4a1e" strokeWidth="1.4" />
          <circle cx="51" cy="32" r="3.2" fill="#3a6ea8" stroke="#6e4a1e" strokeWidth="1.4" />
        </svg>
      </span>
      <div className="maloria-plaque">
        {laurel("left")}
        <div className="maloria-plaque-text">
          <h1 className="maloria-name">MALORIA</h1>
          <p className="maloria-tagline">Um reino, quatro estações</p>
        </div>
        {laurel("right")}
      </div>
    </div>
  );
}

// Backups automáticos de um mundo (últimas cópias guardadas pelo
// servidor antes de cada sobrescrita espaçada). Restaurar guarda antes
// o estado atual como novo backup: voltar atrás nunca apaga o presente.
function BackupsList(props: {
  worldId: number; worldName: string;
  onToast: (texts: string[]) => void;
  onRestored: () => void;
}) {
  const [backups, setBackups] = useState<{ id: number; summary: string; createdAt: string }[] | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    void api.listBackups({ worldId: props.worldId })
      .then((res) => { if (alive) setBackups(res.backups); })
      .catch(() => { if (alive) setBackups([]); });
    return () => { alive = false; };
  }, [props.worldId]);
  if (backups === null) {
    return <p className="mt-2 text-[12.5px] font-semibold text-[var(--dim)]">Carregando backups…</p>;
  }
  if (backups.length === 0) {
    return (
      <p className="home-backups-box mt-2 rounded-lg bg-black/30 p-2 text-[12.5px] font-medium leading-snug text-[var(--parchment-dim)]">
        Ainda sem backups de {props.worldName}: eles nascem sozinhos conforme você joga e o mundo salva.
      </p>
    );
  }
  return (
    <div className="home-backups-box mt-2 space-y-1.5 rounded-lg bg-black/30 p-2">
      <p className="text-[12px] font-black uppercase tracking-wide text-[var(--dim)]">
        Backups automáticos
      </p>
      {backups.map((b) => (
        <div key={b.id} className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 text-[12.5px] font-semibold leading-snug">
            {new Date(b.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
            <span className="block break-words font-medium text-[var(--parchment-dim)]">{b.summary}</span>
          </span>
          {confirmId === b.id ? (
            <>
              <button type="button" disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void api.restoreBackup({ worldId: props.worldId, backupId: b.id })
                    .then((res) => {
                      if (res.ok) {
                        props.onToast([`Backup restaurado em ${props.worldName}. O estado anterior virou um novo backup.`]);
                        props.onRestored();
                      } else {
                        props.onToast(["Esse backup não pôde ser restaurado. Nada foi alterado."]);
                      }
                    })
                    .catch(() => props.onToast(["Não consegui restaurar agora. Nada foi alterado."]))
                    .finally(() => setBusy(false));
                }}
                className="btn-block shrink-0 px-3 py-2 text-[12.5px]">
                Restaurar mesmo
              </button>
              <button type="button" onClick={() => setConfirmId(null)}
                className="btn-block-ghost shrink-0 px-3 py-2 text-[12.5px]">Cancelar</button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirmId(b.id)}
              aria-label={`Restaurar backup de ${props.worldName} de ${new Date(b.createdAt).toLocaleString("pt-BR")}`}
              className="btn-ghost flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-3 py-2 text-[12.5px] font-bold">
              <ArchiveRestore className="h-3.5 w-3.5" aria-hidden /> Restaurar
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

// Mundo que não abriu: erro claro, nada apagado, caminhos de volta —
// exportar o arquivo bruto ou restaurar um backup automático.
function OpenErrorPanel(props: {
  worldId: number; name: string;
  onClose: () => void; onExport: () => void;
  onRestored: () => void; onToast: (texts: string[]) => void;
}) {
  return (
    <div className="modal-safe fixed inset-0 z-[66] flex items-end justify-center bg-black/65 backdrop-blur-[2px] sm:items-center"
      role="dialog" aria-modal="true" aria-label={`Recuperar o mundo ${props.name}`}>
      <div className="modal-in panel-leather max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto p-4 scroll-thin">
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-display text-lg font-bold">Não consegui abrir {props.name}</h2>
          <button type="button" aria-label="Fechar" onClick={props.onClose}
            className="btn-ghost grid h-11 w-11 shrink-0 place-items-center rounded-lg"><X className="h-5 w-5" aria-hidden /></button>
        </div>
        <p className="mt-1.5 text-[14px] font-medium leading-snug text-[var(--parchment-dim)]">
          O arquivo salvo parece incompleto ou corrompido. <strong className="text-[var(--text)]">Nada foi apagado</strong>:
          você pode exportar o arquivo bruto para guardar, ou restaurar um dos backups
          automáticos abaixo e abrir o mundo de novo.
        </p>
        <button type="button" onClick={props.onExport}
          className="btn-block-ghost mt-3 flex w-full items-center justify-center gap-2 px-4 py-3 text-[15px]">
          <Download className="h-5 w-5" aria-hidden /> Exportar arquivo bruto
        </button>
        <BackupsList
          worldId={props.worldId}
          worldName={props.name}
          onToast={props.onToast}
          onRestored={props.onRestored}
        />
        <button type="button" onClick={props.onClose}
          className="btn-block mt-3 w-full px-4 py-3 text-[15px]">
          Voltar à lista de mundos
        </button>
      </div>
    </div>
  );
}


// Card que substitui o antigo manual: o essencial de como o mundo de
// Maloria funciona, em poucas linhas, no mesmo design da tela inicial.
function AboutMaloriaCard() {
  const rows: [typeof Crown, string, string][] = [
    [Crown, "Você governa", "um reino vivo que anda pelas estações — cada uma muda o que a terra dá e o que o povo precisa."],
    [Users, "O povo trabalha", "aldeões plantam, colhem, constroem, caçam e trazem pedidos para você decidir."],
    [Sprout, "Construa a vila", "demarque campos, levante casas e feche um cercado: animais só moram dentro dele, e os vaqueiros capturam os selvagens."],
    [Coins, "Cuide das contas", "comida, madeira e ouro sustentam o reino — celeiro cheio no outono é inverno tranquilo."],
    [Mail, "Ouça as cartas", "pedidos, problemas e festas chegam na Central de Cartas, no sino."],
    [CalendarDays, "O ano gira", "primavera planta, verão cresce, outono colhe, inverno cobra. E o reino segue, estação após estação."],
  ];
  return (
    <section aria-label="Como o mundo de Maloria funciona" className="menu-card about-card home-card p-4">
      <h2 className="flex items-center gap-2 px-0.5 font-display text-[15px] font-bold uppercase tracking-[0.08em]">
        <BookOpen className="h-4.5 w-4.5 shrink-0 text-[var(--accent-bright)]" aria-hidden />
        Como Maloria funciona
      </h2>
      <div className="home-card-rule" aria-hidden="true"><span /></div>
      <ul className="mt-2.5 space-y-2">
        {rows.map(([Icon, title, text]) => (
          <li key={title} className="flex items-start gap-2.5">
            <span className="about-icon" aria-hidden><Icon className="h-4 w-4" /></span>
            <p className="min-w-0 text-[13px] font-medium leading-snug text-[var(--parchment-dim)]">
              <strong className="font-black text-[var(--text)]">{title}: </strong>{text}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Tela inicial Pergaminho Ilustrado: placa/banner MALORIA sobre o mapa
// antigo ilustrado, continuar o mundo mais recente, criar, importar, a
// lista de mundos salvos (miniatura, nome, resumo e última vez jogado)
// e o card Como Maloria funciona. Sem seed à vista: seed mora nas
// configurações do mundo já criado (aba Menu) e, na criação, só dentro
// das opções avançadas recolhidas.
function MenuScreen(props: {
  worlds: WorldMeta[];
  loading: boolean;
  openingId: number | null;
  onPlay: (id: number) => void;
  onNew: (g: GameState) => void;
  onRename: (id: number, name: string) => void;
  onDuplicate: (id: number) => void;
  onDelete: (id: number) => void;
  onExport: (id: number) => void;
  onImport: (file: File) => void;
  onToast: (texts: string[]) => void;
  onWorldsChanged: () => void;
  onRecoverLocal: (copy: LocalSaveCopy) => void;
}) {
  // sem nome padrão fixo: cada criação nasce com uma sugestão variada
  // (dado ao lado do campo sorteia outra; campo vazio também sorteia)
  const [kingdom, setKingdom] = useState(() => suggestKingdomName());
  const [king, setKing] = useState(() => suggestKingName());
  const [difficulty, setDifficulty] = useState<GameState["difficulty"]>("normal");
  const [startPos, setStartPos] = useState<GameState["startPos"]>("aleatorio");
  const [worldSize, setWorldSize] = useState<WorldSizeId>("medio");
  const [seed, setSeed] = useState(() => randomSeedText());
  const [showNew, setShowNew] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameText, setRenameText] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [backupsFor, setBackupsFor] = useState<number | null>(null);
  const [localCopy, setLocalCopy] = useState<LocalSaveCopy | null>(() => readLocalSave());
  // cópia de emergência mais nova que o servidor = progresso que não
  // confirmou (aba fechada no meio): oferece recuperar, sem apagar nada
  const localNewer = (() => {
    if (!localCopy || props.loading) return null;
    const world = localCopy.worldId !== null
      ? props.worlds.find((w) => w.id === localCopy.worldId) : undefined;
    if (!world) return localCopy;
    return localCopy.savedAt > new Date(world.updatedAt).getTime() + 4000 ? localCopy : null;
  })();
  // fundo: mapa ilustrado fixo (IllustratedMapBackdrop), igual para
  // todos — sem foto de mundo, sem seed e sem gerar mundo só p/ abrir
  const debouncedSeed = useDebounced(seed, 480);
  const latest = props.worlds[0] ?? null;
  const fs = useFullscreenState();
  const immersive = () => {
    try {
      if (window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 900) enterFullscreen();
    } catch { /* segue sem tela cheia */ }
  };
  const begin = () => {
    if (generating) return;
    immersive();
    setGenerating(true);
    // deixa a tela pintar "Gerando o mundo…" antes da geração síncrona
    setTimeout(() => {
      props.onNew(newGame({ kingdomName: kingdom.trim() || suggestKingdomName(), kingName: king.trim() || suggestKingName(), difficulty, startPos, seed, worldSize }));
    }, 70);
  };
  const lastPlayed = (iso: string) =>
    new Date(iso).toLocaleString("pt-BR", {
      day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
    });

  return (
    <div className="home-screen relative flex min-h-dvh flex-col overflow-x-hidden">
      <IllustratedMapBackdrop />
      <button type="button"
        onClick={() => (fs ? exitFullscreen() : enterFullscreen())}
        aria-label={fs ? "Sair da tela cheia" : "Jogar em tela cheia imersiva, escondendo as barras do navegador"}
        aria-pressed={fs}
        className="btn-block-ghost home-fullscreen-btn flex w-fit items-center gap-2 px-3 py-2 text-[12px]">
        {fs ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize className="h-4 w-4" aria-hidden />}
        {fs ? "Sair" : "Tela cheia"}
      </button>
      <header className="home-header relative z-10">
        <MaloriaLogo />
      </header>
      <div className="menu-column relative z-10 mx-auto flex w-full flex-1 flex-col px-3 sm:px-4">
        <div className="home-menu-inner">
          <div className={`home-scene-spacer${showNew ? " home-scene-spacer--compact" : ""}`} aria-hidden="true" />

          {props.loading && (
            <p className="home-loading mx-auto mt-2 w-fit px-4 py-2.5 text-center font-semibold">Carregando seus mundos…</p>
          )}

          {!showNew && !props.loading && (
            <div className="relative space-y-3">
              {localNewer && (
                <section aria-label="Recuperar progresso deste aparelho"
                  className="menu-card home-card p-3.5">
                  <p className="flex items-center gap-2 text-[14px] font-black">
                    <ArchiveRestore className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden />
                    Progresso guardado neste aparelho
                  </p>
                  <p className="mt-1 text-[13px] font-medium leading-snug text-[var(--parchment-dim)]">
                    {localNewer.name} · {localNewer.summary} · guardado às{" "}
                    {new Date(localNewer.savedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}.
                    Parece mais novo que o save confirmado — recuperar?
                  </p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" onClick={() => props.onRecoverLocal(localNewer)}
                      className="btn-block flex-1 px-3 py-2.5 text-[14px]">
                      Recuperar e jogar
                    </button>
                    <button type="button"
                      onClick={() => { clearLocalSave(); setLocalCopy(null); }}
                      className="btn-block-ghost px-3 py-2.5 text-[14px]">
                      Descartar cópia
                    </button>
                  </div>
                </section>
              )}
              {latest && (
                <button type="button" disabled={props.openingId !== null}
                  onClick={() => { immersive(); props.onPlay(latest.id); }}
                  className="btn-block flex w-full items-center gap-3.5 px-5 py-4 text-left text-[15px] leading-tight disabled:opacity-70 sm:text-[17px]"
                  aria-label={`Continuar o reinado de ${latest.name}: ${latest.summary.replace(/\balmas\b/g, "aldeões")}`}>
                  <span className="btn-block-icon" aria-hidden><Play className="h-5 w-5" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words uppercase leading-tight tracking-wide">{props.openingId === latest.id ? "Abrindo…" : `Continuar · ${latest.name}`}</span>
                    <span className="btn-block-sub mt-0.5 block text-[13px] font-semibold leading-snug opacity-90">
                      {latest.summary.replace(/\balmas\b/g, "aldeões")}
                    </span>
                    <span className="btn-block-sub block text-[12px] font-medium leading-snug opacity-75">
                      Última vez jogado: {lastPlayed(latest.updatedAt)}
                    </span>
                  </span>
                </button>
              )}

              <button type="button" onClick={() => setShowNew(true)}
                className={`${latest ? "btn-block-ghost" : "btn-block"} flex w-full items-center gap-3.5 px-5 py-4 text-left text-[15px] uppercase leading-tight tracking-wide sm:text-[17px]`}>
                <span className="btn-block-icon" aria-hidden><Pickaxe className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1 break-words">{latest ? "Criar mundo novo" : "Começar a governar"}</span>
              </button>
              <label className="btn-leather font-block flex min-h-[56px] w-full cursor-pointer items-center justify-center gap-3 py-3.5 pl-14 pr-4 text-center text-[14px] font-bold uppercase leading-tight tracking-wide sm:text-[15px]">
                <span className="btn-block-icon" aria-hidden><Download className="h-5 w-5" /></span>
                <span className="min-w-0">Importar mundo</span>
                <input type="file" accept="application/json,.json" className="sr-only"
                  aria-label="Importar mundo de arquivo JSON para a lista"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) props.onImport(f);
                    e.target.value = "";
                  }} />
              </label>
              {props.worlds.length > 0 && (
                <section aria-label="Seus mundos salvos" className="menu-card home-card p-3.5">
                  <h2 className="flex items-center gap-2 px-1 font-display text-[15px] font-bold uppercase tracking-[0.08em]">
                    <Landmark className="h-4.5 w-4.5 shrink-0 text-[var(--accent-bright)]" aria-hidden />
                    Seus mundos <span className="text-[var(--dim)]">({props.worlds.length})</span>
                  </h2>
                  <div className="home-card-rule" aria-hidden="true"><span /></div>
                  <ul className="scroll-thin max-h-[42dvh] space-y-2 overflow-y-auto pr-0.5 sm:max-h-[36dvh]">
                    {props.worlds.map((world) => (
                      <li key={world.id} className="world-row p-2.5">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
                          {world.thumbnail ? (
                            <img src={world.thumbnail} alt={`Foto do mundo ${world.name}`}
                              className="world-thumb h-20 w-[124px] shrink-0 object-cover sm:h-[72px] sm:w-[116px]" />
                          ) : (
                            <span aria-hidden className="world-thumb grid h-20 w-[124px] shrink-0 place-items-center bg-[linear-gradient(160deg,#a8b87a,#5f7a3a_55%,#e3cf9f)] sm:h-[72px] sm:w-[116px]">
                              <Globe2 className="h-6 w-6 text-[#f7ecd2]" />
                            </span>
                          )}
                          <span className="min-w-[150px] flex-1 basis-[150px]">
                            <span className="block break-words text-[16px] font-black leading-tight">{world.name}</span>
                            <span className="mt-0.5 block text-[13px] font-semibold leading-snug text-[var(--parchment-dim)]">{world.summary.replace(/\balmas\b/g, "aldeões")}</span>
                            <span className="mt-0.5 block text-[12px] font-medium leading-snug text-[var(--dim)]">
                              Última vez jogado: {lastPlayed(world.updatedAt)}
                            </span>
                          </span>
                          <button type="button" disabled={props.openingId !== null}
                            onClick={() => { immersive(); props.onPlay(world.id); }}
                            aria-label={`Jogar no mundo ${world.name}`}
                            className="btn-play flex w-full shrink-0 items-center justify-center gap-1.5 px-5 py-3 text-[14px] uppercase disabled:opacity-70 min-[520px]:w-auto">
                            <Play className="h-4 w-4" aria-hidden /> {props.openingId === world.id ? "Abrindo…" : "Jogar"}
                          </button>
                        </div>
                        {renamingId === world.id ? (
                          <form className="mt-2 flex gap-2"
                            onSubmit={(e) => {
                              e.preventDefault();
                              const name = renameText.trim();
                              if (name) props.onRename(world.id, name.slice(0, 60));
                              setRenamingId(null);
                            }}>
                            <input aria-label={`Novo nome do mundo ${world.name}`} value={renameText}
                              maxLength={60} autoFocus
                              onChange={(e) => setRenameText(e.target.value)}
                              className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-black/40 px-3 py-2 text-[15px] text-[var(--text)] outline-none focus:border-[var(--accent-bright)]" />
                            <button type="submit" className="btn-block shrink-0 px-3 py-2 text-[13px]">Salvar</button>
                            <button type="button" onClick={() => setRenamingId(null)}
                              className="btn-block-ghost shrink-0 px-3 py-2 text-[13px]">Cancelar</button>
                          </form>
                        ) : confirmDeleteId === world.id ? (
                          <div className="home-confirm mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--danger)]/60 bg-black/40 p-2">
                            <span className="min-w-0 flex-1 text-[13px] font-semibold">
                              Excluir {world.name} para sempre?
                            </span>
                            <button type="button"
                              onClick={() => { props.onDelete(world.id); setConfirmDeleteId(null); }}
                              aria-label={`Confirmar exclusão do mundo ${world.name}`}
                              className="btn-danger shrink-0 px-3 py-2 text-[13px]">Excluir</button>
                            <button type="button" onClick={() => setConfirmDeleteId(null)}
                              className="btn-block-ghost shrink-0 px-3 py-2 text-[13px]">Cancelar</button>
                          </div>
                        ) : (
                          <div className="mt-2.5 grid grid-cols-3 gap-1.5 min-[520px]:flex min-[520px]:flex-wrap">
                            <button type="button"
                              onClick={() => { setRenamingId(world.id); setRenameText(world.name); }}
                              aria-label={`Renomear o mundo ${world.name}`}
                              className="btn-ghost flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-[12.5px] font-bold">
                              <Pencil className="h-3.5 w-3.5" aria-hidden /> Renomear
                            </button>
                            <button type="button" onClick={() => props.onDuplicate(world.id)}
                              aria-label={`Duplicar o mundo ${world.name}`}
                              className="btn-ghost flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-[12.5px] font-bold">
                              <Copy className="h-3.5 w-3.5" aria-hidden /> Duplicar
                            </button>
                            <button type="button" onClick={() => props.onExport(world.id)}
                              aria-label={`Exportar o mundo ${world.name} em arquivo JSON`}
                              className="btn-ghost flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-[12.5px] font-bold">
                              <Download className="h-3.5 w-3.5" aria-hidden /> Exportar
                            </button>
                            <button type="button"
                              onClick={() => setBackupsFor(backupsFor === world.id ? null : world.id)}
                              aria-expanded={backupsFor === world.id}
                              aria-label={`Backups automáticos do mundo ${world.name}`}
                              className="btn-ghost flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-[12.5px] font-bold">
                              <History className="h-3.5 w-3.5" aria-hidden /> Backups
                            </button>
                            <button type="button" onClick={() => setConfirmDeleteId(world.id)}
                              aria-label={`Excluir o mundo ${world.name}`}
                              className="btn-ghost col-span-2 flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-[12.5px] font-bold text-[#e8a37a] min-[520px]:col-span-1">
                              <Trash2 className="h-3.5 w-3.5" aria-hidden /> Excluir
                            </button>
                          </div>
                        )}
                        {backupsFor === world.id && (
                          <BackupsList
                            worldId={world.id}
                            worldName={world.name}
                            onToast={props.onToast}
                            onRestored={() => { props.onWorldsChanged(); setBackupsFor(null); }}
                          />
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <AboutMaloriaCard />
            </div>
          )}

          {showNew && (
            <section className="panel-leather modal-in home-create p-4" aria-label="Novo reino">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="font-display text-lg font-bold">Criar mundo novo</h2>
                <button type="button" aria-label="Voltar" onClick={() => setShowNew(false)}
                  className="btn-ghost grid h-11 w-11 shrink-0 place-items-center rounded-lg">
                  <X className="h-5 w-5" aria-hidden />
                </button>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[13px] font-semibold text-[var(--parchment-dim)]" htmlFor="novo-reino-nome">Nome do reino</label>
                  <div className="flex gap-1.5">
                    <input id="novo-reino-nome" aria-label="Nome do reino" value={kingdom} maxLength={28}
                      placeholder="Um nome digno de crônica…"
                      onChange={(e) => setKingdom(e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-black/30 px-3 py-2.5 text-base text-[var(--text)] outline-none focus:border-[var(--accent-bright)]" />
                    <button type="button" onClick={() => setKingdom(suggestKingdomName())}
                      aria-label="Sortear outro nome de reino" title="Sortear outro nome"
                      className="btn-ghost grid min-h-11 w-11 shrink-0 place-items-center rounded-lg">
                      <Dices className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden />
                    </button>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-[13px] font-semibold text-[var(--parchment-dim)]" htmlFor="novo-reino-rei">Seu nome</label>
                  <div className="flex gap-1.5">
                    <input id="novo-reino-rei" aria-label="Nome do soberano" value={king} maxLength={28}
                      placeholder="Como a crônica vai te chamar?"
                      onChange={(e) => setKing(e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-black/30 px-3 py-2.5 text-base text-[var(--text)] outline-none focus:border-[var(--accent-bright)]" />
                    <button type="button" onClick={() => setKing(suggestKingName())}
                      aria-label="Sortear outro nome de soberano" title="Sortear outro nome"
                      className="btn-ghost grid min-h-11 w-11 shrink-0 place-items-center rounded-lg">
                      <Dices className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden />
                    </button>
                  </div>
                </div>
              </div>
              <div className="mt-3">
                <span className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold text-[var(--parchment-dim)]">
                  <Globe2 className="h-4 w-4 text-[var(--accent-bright)]" aria-hidden />
                  Tamanho do mundo
                </span>
                <div className="flex gap-2" role="group" aria-label="Tamanho do mundo: pequeno, médio ou grande">
                  {WORLD_SIZES.map((size) => (
                    <button key={size.id} type="button" aria-pressed={worldSize === size.id}
                      onClick={() => setWorldSize(size.id)}
                      aria-label={`Mundo ${size.label.toLowerCase()}, ${size.width} por ${size.height}: ${size.desc}`}
                      className="btn-ghost flex-1 rounded-xl px-2 py-2.5 text-[13.5px] font-semibold">
                      {size.label}
                      <span className="block text-[11px] font-medium opacity-75">
                        {size.width}×{size.height} · {size.neighborCount} reinos · {size.regionCount} regiões
                      </span>
                    </button>
                  ))}
                </div>
                <p className="mt-1 text-[12px] font-medium text-[var(--dim)]">
                  {worldSizeDef(worldSize).desc}
                </p>
              </div>
              <div className="mt-3">
                <span className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold text-[var(--parchment-dim)]">
                  <MapPin className="h-4 w-4 text-[var(--accent-bright)]" aria-hidden />
                  Onde a vila nasce
                </span>
                <div className="grid grid-cols-4 gap-1.5 sm:gap-2" role="group" aria-label="Onde a vila nasce">
                  {([["aleatorio", "Aleatório"], ["delta", "Delta"], ["costa", "Costa"], ["montanha", "Montanha"]] as const).map(([id, name]) => (
                    <button key={id} type="button" aria-pressed={startPos === id} onClick={() => setStartPos(id)}
                      className="btn-ghost rounded-xl px-1 py-2.5 text-[12.5px] font-semibold sm:text-[13.5px]">
                      {name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="mt-2 flex gap-2" role="group" aria-label="Dificuldade">
                {([["facil", "Fácil"], ["normal", "Normal"], ["dificil", "Difícil"]] as const).map(([id, name]) => (
                  <button key={id} type="button" aria-pressed={difficulty === id} onClick={() => setDifficulty(id)}
                    className="btn-ghost flex-1 rounded-xl px-3 py-2.5 font-semibold">
                    {name}
                  </button>
                ))}
              </div>
              <button type="button" aria-expanded={advanced} onClick={() => setAdvanced((v) => !v)}
                className="btn-ghost mt-3 flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13.5px] font-bold">
                <span className="flex items-center gap-1.5">
                  <Dices className="h-4 w-4 text-[var(--accent-bright)]" aria-hidden />
                  Opções avançadas
                </span>
                <ChevronDown className={`h-4 w-4 transition-transform ${advanced ? "rotate-180" : ""}`} aria-hidden />
              </button>
              {advanced && (
                <div className="mt-2">
                  <label className="mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[13px] font-semibold text-[var(--parchment-dim)]">
                    <span>Seed do mundo</span>
                    <span className="font-medium text-[var(--dim)]">número ou palavra · mesma seed + tamanho, mesmo mundo</span>
                  </label>
                  <div className="flex gap-2">
                    <input aria-label="Seed do mundo: texto que gera o mapa e o lugar de início"
                      value={seed} maxLength={48} autoCapitalize="off" autoCorrect="off" spellCheck={false}
                      onChange={(e) => setSeed(e.target.value)}
                      placeholder="ex.: -4829103847561029384"
                      className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-black/30 px-3 py-2.5 font-mono text-[15px] text-[var(--text)] outline-none focus:border-[var(--accent-bright)]" />
                    <button type="button" onClick={() => setSeed(randomSeedText())}
                      aria-label="Sortear outra seed e outro mundo"
                      className="btn-ghost flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2.5 font-bold">
                      <Dices className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> Sortear
                    </button>
                  </div>
                  <SeedPreview seed={debouncedSeed} startPos={startPos} worldSize={worldSize} />
                </div>
              )}
              <button type="button" onClick={begin} disabled={generating}
                className="btn-block mt-4 flex w-full items-center justify-center gap-3 px-5 py-3.5 text-[17px]">
                <span className="btn-block-icon" aria-hidden><Play className="h-5 w-5" /></span>
                {generating ? "Gerando o mundo…" : "Começar a governar"}
              </button>
              {props.worlds.length > 0 && (
                <p className="mt-2 text-center text-[12px] font-medium text-[var(--dim)]">
                  Seus outros mundos continuam salvos na lista.
                </p>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}


// Prévia da seed: o mapa de verdade que ela gera (bioma + relevo da
// grade), com o ponto de fundação e os biomas dominantes. É a mesma
// geração que vai para o jogo — não uma ilustração.
function SeedPreview(props: { seed: string; startPos: GameState["startPos"]; worldSize: WorldSizeId }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const world = useMemo(
    () => generateWorld(props.seed.trim() || "classico", props.startPos, undefined, props.worldSize),
    [props.seed, props.startPos, props.worldSize],
  );
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) paintWorldMap(canvas, world, { scale: 2, marker: true });
  }, [world]);
  const topBiomes = world.biomeShares.filter((b) => b.id !== "oceano").slice(0, 5);
  return (
    <figure className="mt-2 overflow-hidden rounded-2xl border border-[rgba(201,151,63,0.5)] bg-black/30">
      <canvas ref={canvasRef} width={720} height={360} className="block h-[150px] w-full"
        role="img"
        aria-label={`Prévia do mundo da seed ${props.seed || "classico"}: a vila nasce em ${world.startLabel.toLowerCase()} (${world.startBiome.toLowerCase()}), ${world.startTraits.join(", ")}. Biomas: ${topBiomes.map((b) => b.name).join(", ")}`} />
      <figcaption className="px-3 py-2">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] font-semibold">
          <MapPin className="h-4 w-4 shrink-0 text-[var(--accent-bright)]" aria-hidden />
          <span>{world.startLabel}</span>
          <span className="font-medium text-[var(--dim)]">
            mundo {worldSizeDef(world.sizeId).label.toLowerCase()} {world.width}×{world.height} · {world.startTraits.join(" · ")}
          </span>
        </span>
        <span className="mt-1.5 flex flex-wrap gap-1.5" aria-label="Biomas deste mundo">
          {topBiomes.map((b) => (
            <span key={b.id} className="inline-flex items-center gap-1.5 rounded-full bg-black/35 px-2 py-0.5 text-[11px] font-bold text-[var(--parchment-dim)]">
              <span className="h-2.5 w-2.5 rounded-full border border-black/40" style={{ background: b.color }} aria-hidden />
              {b.name} {Math.round(b.share * 100)}%
            </span>
          ))}
          <span className="inline-flex items-center gap-1 rounded-full bg-black/35 px-2 py-0.5 text-[11px] font-bold text-[var(--parchment-dim)]">
            {world.rivers.length} rios · {world.peaks.length} picos · {world.neighborIds.length - 1} reinos e {world.regionIds.length - 1} regiões no continente + Ilha Longínqua
          </span>
        </span>
      </figcaption>
    </figure>
  );
}

// ------------------------------------------------------- central de cartas
const NOTICE_META: Record<NoticeKind, { label: string; icon: typeof Bell; color: string }> = {
  urgente: { label: "Urgente", icon: ShieldAlert, color: "#e06a4a" },
  pedido: { label: "Pedidos", icon: Mail, color: "#e8a8bf" },
  colheita: { label: "Terra", icon: Wheat, color: "#8fbf5a" },
  obra: { label: "Obras", icon: Hammer, color: "#d9a441" },
  mercado: { label: "Mercado", icon: Coins, color: "#e8c85a" },
  reino: { label: "Reino", icon: Crown, color: "#a8c8e8" },
};
function InboxPanel(props: {
  snap: GameState; notices: Notice[];
  doAction: (fn: (g: GameState) => string) => void;
  onClose: () => void;
  onMarkRead: (id: number) => void;
  onMarkAll: () => void;
  onClearRead: () => void;
  onGoTab: (tab: Tab) => void;
}) {
  const { snap } = props;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") props.onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props]);
  const [filter, setFilter] = useState<NoticeKind | "tudo">("tudo");
  const shown = props.notices.filter((n) => filter === "tudo" || n.kind === filter);
  const unread = props.notices.filter((n) => !n.read).length;
  const hearts = friendshipHearts(snap);
  return (
    <div className="fixed inset-0 z-[60] flex justify-end bg-black/45 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label="Central de cartas do reino">
      <button type="button" aria-label="Fechar central de cartas" onClick={props.onClose} className="absolute inset-0 cursor-default" />
      <section className="inbox-drawer modal-in panel-leather relative flex h-full w-[min(430px,100vw)] flex-col sm:w-[min(430px,94vw)]">
        <header className="inbox-head shrink-0 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <div className="flex items-center gap-2.5">
          <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[rgba(217,164,65,0.22)]">
            <Bell className="h-6 w-6 text-[var(--accent-bright)]" aria-hidden />
            {unread > 0 && (
              <span className="absolute -right-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-[#c0392b] px-1 text-[11px] font-black text-white">
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <h2 className="font-display truncate text-[19px] font-black leading-tight">Central de cartas</h2>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12.5px] font-semibold text-[var(--dim)]">
              {unread > 0 ? `${unread} não lida${unread > 1 ? "s" : ""}` : "Tudo lido, Majestade"} ·
              <span className="inline-flex items-center gap-0.5" aria-label={`Amizade do povo: ${hearts} de 10 corações`}>
                {Array.from({ length: 5 }, (_, i) => (
                  <Heart key={i} className={`h-3.5 w-3.5 ${i < Math.ceil(hearts / 2) ? "fill-[#e06a8a] text-[#e06a8a]" : "text-[var(--dim)]"}`} aria-hidden />
                ))}
                {hearts}/10
              </span>
            </p>
          </div>
          <button type="button" onClick={props.onClose} aria-label="Fechar central de cartas"
            className="btn-ghost grid h-11 w-11 shrink-0 place-items-center rounded-xl">
            <X className="h-5 w-5" aria-hidden />
          </button>
          </div>
          <button type="button" onClick={props.onMarkAll} aria-label="Marcar todas as cartas como lidas"
            className="btn-ghost mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-[13px] font-bold">
            <CheckCheck className="h-4.5 w-4.5" aria-hidden /> Marcar todas como lidas
          </button>
        </header>

        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
          {/* pedidos abertos: o coração da central */}
          {(snap.requests ?? []).length > 0 && (
            <section aria-label="Pedidos dos moradores" className="mb-4">
              <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-black uppercase tracking-wide text-[#f0c8d8]">
                <Mail className="h-4 w-4" aria-hidden /> Pedidos do povo
              </h3>
              <div className="flex flex-col gap-2">
                {(snap.requests ?? []).map((r) => {
                  const have = requestStock(snap, r);
                  const can = have >= r.qty;
                  const daysLeft = Math.max(0, r.expiresDay - snap.totalDays);
                  return (
                    <article key={r.id} className="rounded-2xl border border-[#e8a8bf]/35 bg-[#3a2430]/80 p-3 shadow">
                      <p className="flex items-baseline justify-between gap-2">
                        <strong className="text-[14px]">{r.from}</strong>
                        <span className="shrink-0 rounded-full bg-black/35 px-2 py-0.5 text-[11px] font-bold text-[#f0c8d8]">
                          vence em {daysLeft}d
                        </span>
                      </p>
                      <p className="mt-1 text-[13px] leading-snug text-[var(--parchment)]">“{r.text}”</p>
                      <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[12.5px] font-bold">
                        <span className={`rounded-full px-2 py-0.5 ${can ? "bg-[rgba(143,191,90,0.3)] text-[#d8f2b8]" : "bg-[rgba(224,106,74,0.28)] text-[#ffd8c8]"}`}>
                          Precisa: {requestNeedLabel(r)} · você tem {have}
                        </span>
                        <span className="rounded-full bg-[rgba(217,164,65,0.28)] px-2 py-0.5 text-[#ffe9b8]">
                          Paga {r.rewardGold} ouro + ♥
                        </span>
                      </p>
                      <div className="mt-2.5 flex gap-1.5">
                        <button type="button" disabled={!can}
                          onClick={() => props.doAction((g) => fulfillRequest(g, r.id))}
                          aria-label={`Entregar ${requestNeedLabel(r)} para ${r.from}`}
                          className="btn-play flex flex-1 items-center justify-center gap-1.5 px-3 py-3 text-[13px]">
                          <Check className="h-4 w-4" aria-hidden /> Entregar
                        </button>
                        <button type="button"
                          onClick={() => props.doAction((g) => dismissRequest(g, r.id))}
                          aria-label={`Retirar pedido de ${r.from} do quadro`}
                          className="btn-ghost rounded-xl px-3 py-2.5 text-[13px] font-bold">
                          Agora não
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* ações esperando decisão, sem ocupar o mapa */}
          {(snap.festivalOffer || (snap.caravans ?? []).length > 0 || snap.threat || snap.disaster) && (
            <section aria-label="Decisões esperando" className="mb-4">
              <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-black uppercase tracking-wide text-[var(--accent-bright)]">
                <Sparkles className="h-4 w-4" aria-hidden /> Esperando você
              </h3>
              <div className="flex flex-col gap-2">
                {snap.threat && (
                  <div className="rounded-2xl border border-[#e06a4a]/60 bg-[#5a1e12]/80 p-3">
                    <p className="flex items-center gap-1.5 text-[13.5px] font-bold">
                      <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />
                      {threatById(snap.threat.id)?.name} — força {snap.threat.strength}, chegam em {snap.threat.daysLeft} dias. Sua defesa: {defensePower(snap)}.
                    </p>
                    <div className="mt-2 flex gap-1.5">
                      <button type="button" onClick={() => props.doAction((g) => fightThreat(g))}
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#b83a32] px-3 py-2.5 text-[13px] font-bold text-white">
                        <Swords className="h-4 w-4" aria-hidden /> Sair e lutar
                      </button>
                      <button type="button" onClick={() => props.doAction((g) => payThreat(g))}
                        className="flex-1 rounded-xl bg-black/35 px-3 py-2.5 text-[13px] font-bold">
                        Pagar {Math.round(snap.threat.strength * 1.7)} ouro
                      </button>
                    </div>
                  </div>
                )}
                {snap.disaster && (
                  <div className="rounded-2xl border border-[#e8a37a]/60 bg-[#5a2c12]/80 p-3">
                    <p className="flex items-center gap-1.5 text-[13.5px] font-bold">
                      <Flame className="h-4 w-4 shrink-0" aria-hidden />
                      {DISASTER_LABELS[snap.disaster.kind].name} — gravidade {snap.disaster.severity}, {snap.disaster.daysLeft} dias restantes
                    </p>
                    <p className="mt-0.5 text-[12px] leading-snug text-[#f2d3b8]">{DISASTER_LABELS[snap.disaster.kind].help}</p>
                    <button type="button" onClick={() => props.doAction((g) => respondDisaster(g))}
                      className="mt-2 w-full rounded-xl bg-[#b85c32] px-3 py-2.5 text-[13px] font-bold text-white"
                      aria-label={`Responder ao desastre: ${DISASTER_LABELS[snap.disaster.kind].name}`}>
                      {snap.disaster.kind === "incendio" ? "Apagar o fogo (baldes e poço)"
                        : snap.disaster.kind === "doenca" ? "Tratar e conter o surto"
                        : "Sacos de areia contra a enchente"}
                    </button>
                  </div>
                )}
                {snap.festivalOffer && (
                  <div className="glass flex items-center gap-2 rounded-2xl p-3">
                    <PartyPopper className="h-5 w-5 shrink-0 text-[var(--accent-bright)]" aria-hidden />
                    <span className="min-w-0 flex-1 text-[13px] font-semibold leading-tight">
                      O povo pede a {snap.festivalOffer.name} (restam {snap.festivalOffer.expiresIn}d)
                    </span>
                    <button type="button" onClick={() => props.doAction((g) => celebrateFestival(g))}
                      className="btn-royal shrink-0 rounded-xl px-3 py-2 text-[13px]"
                      aria-label={`Celebrar a ${snap.festivalOffer.name}`}>
                      Celebrar
                    </button>
                  </div>
                )}
                {(snap.caravans ?? []).map((c) => (
                  <div key={c.id} className="glass flex items-center gap-2 rounded-2xl p-3">
                    <Route className="h-5 w-5 shrink-0 text-[var(--accent-bright)]" aria-hidden />
                    <span className="min-w-0 flex-1 text-[13px] font-semibold leading-tight">
                      {c.name} · {Math.round(c.progress * 100)}% do caminho · ~{c.cargo} ouro
                      {c.robbed ? " · assaltada" : c.escort ? " · escoltada" : ""}
                    </span>
                    {!c.escort && (
                      <button type="button" onClick={() => props.doAction((g) => escortCaravan(g, c.id))}
                        className="btn-royal shrink-0 rounded-xl px-3 py-2 text-[13px]"
                        aria-label={`Escoltar a ${c.name} por 18 ouro`}>
                        Escoltar · 18
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* filtros */}
          <div className="mb-2.5 flex flex-wrap gap-1.5" role="group" aria-label="Filtrar cartas">
            <button type="button" aria-pressed={filter === "tudo"} onClick={() => setFilter("tudo")}
              className="btn-ghost rounded-full px-3.5 py-2.5 text-[12.5px] font-bold">
              Tudo ({props.notices.length})
            </button>
            {(Object.keys(NOTICE_META) as NoticeKind[]).map((kind) => {
              const count = props.notices.filter((n) => n.kind === kind).length;
              if (!count) return null;
              const Meta = NOTICE_META[kind];
              return (
                <button key={kind} type="button" aria-pressed={filter === kind} onClick={() => setFilter(kind)}
                  className="btn-ghost flex items-center gap-1 rounded-full px-3.5 py-2.5 text-[12.5px] font-bold">
                  <Meta.icon className="h-3.5 w-3.5" style={{ color: Meta.color }} aria-hidden />
                  {Meta.label} ({count})
                </button>
              );
            })}
          </div>

          {shown.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-[var(--border)] p-6 text-center">
              <MailOpen className="mx-auto h-9 w-9 text-[var(--dim)]" aria-hidden />
              <p className="mt-2 text-[14px] font-bold">Caixa vazia por aqui</p>
              <p className="mt-1 text-[12.5px] leading-snug text-[var(--dim)]">
                Colheitas, obras, pedidos e perigos chegam como cartas nesta central.
              </p>
            </div>
          ) : (
            <ul className="flex flex-col gap-1.5" aria-label="Cartas do reino">
              {shown.map((n) => {
                const Meta = NOTICE_META[n.kind];
                const goTab: Tab | null = n.kind === "colheita" ? "terra"
                  : n.kind === "mercado" ? "mundo"
                  : n.kind === "pedido" ? null : "reino";
                return (
                  <li key={n.id}
                    className={`rounded-2xl border transition ${
                      n.read
                        ? "border-transparent bg-black/18 opacity-80"
                        : "border-[rgba(232,217,176,0.32)] bg-[rgba(232,217,176,0.1)] shadow"
                    }`}>
                    <button type="button" onClick={() => props.onMarkRead(n.id)}
                      aria-label={`${n.read ? "Carta lida" : "Carta não lida"}: ${n.text}`}
                      className="flex w-full items-start gap-2.5 p-3 pb-2 text-left">
                      <span className="relative mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-black/30">
                        <Meta.icon className="h-4.5 w-4.5" style={{ color: Meta.color }} aria-hidden />
                        {!n.read && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-[#e06a4a] ring-2 ring-[#2b2118]" aria-hidden />}
                      </span>
                      <span className={`min-w-0 flex-1 text-[13.5px] leading-snug ${n.read ? "font-medium" : "font-bold"}`}>{n.text}</span>
                    </button>
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 pb-2.5 pl-[58px]">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--dim)]">
                        {Meta.label} · {n.when}
                      </span>
                      {goTab && (
                        <button type="button"
                          onClick={() => { props.onMarkRead(n.id); props.onGoTab(goTab); }}
                          aria-label={`Ir ao problema desta carta: ${n.text}`}
                          className="btn-ghost flex items-center gap-1 rounded-lg px-2.5 py-2 text-[12px] font-bold">
                          <Navigation className="h-3.5 w-3.5" aria-hidden /> Ir ao problema
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="mt-4 flex gap-1.5">
            <button type="button" onClick={props.onClearRead}
              className="btn-ghost flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-[12.5px] font-bold">
              <Trash2 className="h-4 w-4" aria-hidden /> Limpar lidas
            </button>
            <button type="button" onClick={() => props.onGoTab("cronica")}
              className="btn-ghost flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-[12.5px] font-bold">
              <BookOpen className="h-4 w-4" aria-hidden /> Abrir a crônica
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- tela do jogo
interface GameScreenProps {
  snap: GameState | null;
  gameRef: React.RefObject<GameState | null>;
  speed: Speed;
  setSpeed: (s: Speed) => void;
  resumeSpeed: () => void;
  feedbackPulse: number;
  onOpenSpeedMenu?: () => void;
  tab: Tab;
  setTab: (t: Tab) => void;
  panelOpen: boolean;
  setPanelOpen: (v: boolean) => void;
  selected: string | null;
  setSelected: (v: string | null) => void;
  doAction: (fn: (g: GameState) => string) => void;
  pushToasts: (texts: string[]) => void;
  refreshSnap: () => void;
  autosave: (thumbnail?: string | null) => Promise<boolean>;
  quality: QualityMode;
  setQuality: (mode: QualityMode) => void;
  renderMode: RenderMode;
  setRenderMode: (mode: RenderMode) => void;
  saveNote: string;
  onExitToMenu: () => void;
  onNewGame: (g: GameState) => void;
  autoPause: AutoPause;
  setAutoPause: (next: AutoPause) => void;
  notify: (texts: string[]) => void;
  unreadCount: number;
  onOpenInbox: () => void;
  // fase 2 (UI/SOM): preenchidos pelo GameScreen ao montar os painéis
  onEnterCave?: (caveId: string) => void;
  sound?: AmbientSound | null;
  soundOn?: boolean;
  onSoundOnChange?: (on: boolean) => void;
  onOpenPhoto?: () => void;
  onOpenSeasonSummary?: () => void;
}

// Identidade PERGAMINHO ILUSTRADO dos mapas (frente C): papel creme,
// tinta marrom, musgo aquarelado, terracota, dourado envelhecido e rio
// turquesa. Bioma/relevo/rio do raster vêm de data.ts (outra frente);
// aqui moram véu de papel, névoa como papel envelhecido, marcadores de
// tinta, filete duplo e rosa dos ventos — sem custo novo por quadro
// (névoa/tiles continuam em cache; o resto é traço em canvas 2D).
const MAP_INK = "#4a3220";
const MAP_CREAM = "#f7ecd2";
const MAP_GOLD = "#c79a3f";
const MAP_MOSS = "#5f7a3a";
const MAP_TERRACOTTA = "#b85c38";
const MAP_TURQUOISE = "#2e7d8c";
// papel envelhecido da névoa: dois tons quentes alternados (nunca o
// azul-noite de antes) — o não explorado é folha ainda em branco
const MAP_FOG_A = "#d8c094";
const MAP_FOG_B = "#c9ae7e";
function parchmentWash(ctx: CanvasRenderingContext2D, W: number, H: number) {
  // véu de aquarela sobre o raster: puxa qualquer bioma p/ o papel
  ctx.fillStyle = "rgba(243,227,188,0.14)";
  ctx.fillRect(0, 0, W, H);
}
function parchmentFrame(ctx: CanvasRenderingContext2D, W: number, H: number) {
  // filete duplo de tinta dos mapas antigos
  ctx.strokeStyle = "rgba(74,50,32,0.75)";
  ctx.lineWidth = 2;
  ctx.strokeRect(2, 2, W - 4, H - 4);
  ctx.strokeStyle = "rgba(74,50,32,0.4)";
  ctx.lineWidth = 1;
  ctx.strokeRect(6.5, 6.5, W - 13, H - 13);
}
function compassRose(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  // rosa dos ventos discreta: estrela de tinta/dourado/musgo + N
  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.strokeStyle = "rgba(74,50,32,0.55)";
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    const len = i % 2 === 0 ? r : r * 0.55;
    const wdt = r * 0.16;
    const pxv = Math.cos(a + Math.PI / 2) * wdt, pyv = Math.sin(a + Math.PI / 2) * wdt;
    ctx.fillStyle = i % 2 === 0 ? MAP_GOLD : MAP_MOSS;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
    ctx.lineTo(cx + pxv, cy + pyv);
    ctx.lineTo(cx - pxv, cy - pyv);
    ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = MAP_INK;
  ctx.font = `700 ${Math.max(8, r * 0.62)}px Cinzel, Georgia, serif`;
  ctx.textAlign = "center";
  ctx.fillText("N", cx, cy - r - 3);
  ctx.restore();
}
let minimapCache: { key: string; canvas: HTMLCanvasElement } | null = null;
let minimapFogCache: { key: string; canvas: HTMLCanvasElement } | null = null;
function drawMinimap(canvas: HTMLCanvasElement | null, renderer: Renderer, g?: GameState | null) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const W = canvas.width, H = canvas.height;
  const sx = W / WORLD_W, sy = H / WORLD_H;
  const ox = WORLD_OX * sx, oy = WORLD_OY * sy;
  const season = g?.season ?? 0;
  const cacheKey = `${WORLD.seedText}|${WORLD.sizeId}|${season}`;
  if (!minimapCache || minimapCache.key !== cacheKey) {
    const off = document.createElement("canvas");
    off.width = 460;
    off.height = 322;
    // continente inteiro: overlays usam coords do mundo. Só cacheia se
    // pintou — contexto negado pelo navegador tenta de novo no próximo tick.
    if (paintWorldMap(off, WORLD, { season, scale: 2 })) {
      minimapCache = { key: cacheKey, canvas: off };
    } else {
      minimapCache = null;
      return;
    }
  }
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(minimapCache.canvas, 0, 0, W, H);
  parchmentWash(ctx, W, H);
  if (g) {
    // névoa de exploração em canvas próprio, reconstruída só quando a
    // exploração muda (hash do bitset): o minimapa redesenha a ~5fps
    // sem varrer a grade inteira a cada vez
    const cols = exploreCols(), rows = exploreRows();
    const bits = new ExploredBitset(cols, rows, g.explored ?? "");
    const fogKey = `${WORLD.sizeId}|${bits.hash()}|${W}x${H}`;
    if (!minimapFogCache || minimapFogCache.key !== fogKey) {
      const fog = document.createElement("canvas");
      fog.width = W; fog.height = H;
      const fctx = fog.getContext("2d");
      if (fctx) {
        const cw = W / cols, ch = H / rows;
        for (let cy = 0; cy < rows; cy++) {
          for (let cx = 0; cx < cols; cx++) {
            if (bits.get(cx, cy)) continue;
            fctx.fillStyle = (cx + cy) % 2 === 0 ? MAP_FOG_A : MAP_FOG_B;
            fctx.fillRect(cx * cw, cy * ch, cw + 0.6, ch + 0.6);
            // manchinha de papel envelhecido (determinística, no cache)
            if ((cx * 31 + cy * 17) % 7 === 0) {
              fctx.fillStyle = "rgba(122,90,54,0.18)";
              fctx.beginPath();
              fctx.arc(cx * cw + cw * 0.5, cy * ch + ch * 0.5, Math.max(1, cw * 0.32), 0, Math.PI * 2);
              fctx.fill();
            }
          }
        }
        minimapFogCache = { key: fogKey, canvas: fog };
      }
    }
    if (minimapFogCache) ctx.drawImage(minimapFogCache.canvas, 0, 0);
    // território (tracejado de tinta dourada), estradas com contorno de
    // tinta (pontes em dourado), obras e aldeias do jogador
    ctx.strokeStyle = "rgba(160,116,44,0.9)";
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.ellipse(ox + CAPITAL.x * sx, oy + CAPITAL.y * sy, territoryRadius(g) * sx, territoryRadius(g) * sy * 0.88, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    for (const d of g.drawings ?? []) {
      if (d.kind === "praca") continue;
      const trace = () => {
        ctx.beginPath();
        d.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(ox + x * sx, oy + y * sy) : ctx.lineTo(ox + x * sx, oy + y * sy)));
        ctx.stroke();
      };
      if (d.kind === "estrada") {
        ctx.strokeStyle = "rgba(74,50,32,0.55)";
        ctx.lineWidth = 2.6;
        trace();
      }
      ctx.strokeStyle = d.kind === "estrada" ? ((d.bridges ?? 0) > 0 ? MAP_GOLD : "#e9d4a2") : "rgba(122,90,54,0.9)";
      ctx.lineWidth = d.kind === "estrada" ? 1.6 : 1;
      trace();
    }
    ctx.fillStyle = MAP_TERRACOTTA; // telhadinhos de terracota
    for (const b of g.buildings) {
      ctx.fillRect(ox + b.x * sx - 1.1, oy + b.y * sy - 1.1, 2.2, 2.2);
    }
    for (const regionId of g.villages) {
      const def = REGIONS.find((r) => r.id === regionId);
      if (!def) continue;
      ctx.fillStyle = MAP_MOSS;
      ctx.beginPath(); ctx.arc(ox + def.x * sx, oy + def.y * sy, 2.6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = MAP_INK; ctx.lineWidth = 0.8; ctx.stroke();
    }
    ctx.fillStyle = MAP_GOLD;
    for (const f of g.forage ?? []) {
      if (!exploredAt(g, f.x, f.y)) continue;
      ctx.beginPath(); ctx.arc(ox + f.x * sx, oy + f.y * sy, 1.9, 0, Math.PI * 2); ctx.fill();
    }
    ctx.strokeStyle = MAP_TURQUOISE; // argolas de pesca no rio turquesa
    ctx.lineWidth = 1.1;
    for (const spot of FISHING_SPOTS) {
      if (!exploredAt(g, spot.x, spot.y)) continue;
      ctx.beginPath(); ctx.arc(ox + spot.x * sx, oy + spot.y * sy, 2.6, 0, Math.PI * 2); ctx.stroke();
    }
    // só lugares descobertos ganham marcador
    for (const r of activeRegions()) {
      if (g.villages.includes(r.id) || !isDiscovered(g, r.id)) continue;
      ctx.fillStyle = MAP_CREAM;
      ctx.beginPath(); ctx.arc(ox + r.x * sx, oy + r.y * sy, 2, 0, Math.PI * 2); ctx.fill();
    }
    for (const n of activeNeighbors()) {
      if (!isDiscovered(g, n.id)) continue;
      ctx.fillStyle = n.island ? MAP_GOLD : MAP_TERRACOTTA;
      ctx.fillRect(ox + n.x * sx - 2.2, oy + n.y * sy - 2.2, 4.4, 4.4);
      ctx.strokeStyle = MAP_INK; ctx.lineWidth = 0.8;
      ctx.strokeRect(ox + n.x * sx - 2.2, oy + n.y * sy - 2.2, 4.4, 4.4);
    }
    // ruínas/lugares antigos já explorados: losango dourado (apagado
    // quando o tesouro já foi recolhido)
    for (const poi of WORLD.pois ?? []) {
      if (!exploredAt(g, poi.x, poi.y)) continue;
      const claimed = (g.poisClaimed ?? []).includes(poi.id);
      ctx.fillStyle = claimed ? "rgba(199,154,63,0.45)" : MAP_GOLD;
      const cxp = ox + poi.x * sx, cyp = oy + poi.y * sy;
      ctx.beginPath();
      ctx.moveTo(cxp, cyp - 3.4); ctx.lineTo(cxp + 2.8, cyp);
      ctx.lineTo(cxp, cyp + 3.4); ctx.lineTo(cxp - 2.8, cyp);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = MAP_INK; ctx.lineWidth = 0.8; ctx.stroke();
    }
    for (const wp of g.waypoints ?? []) {
      ctx.fillStyle = wp.color;
      ctx.beginPath();
      ctx.moveTo(ox + wp.x * sx, oy + wp.y * sy - 3.6);
      ctx.lineTo(ox + wp.x * sx + 3, oy + wp.y * sy + 2.4);
      ctx.lineTo(ox + wp.x * sx - 3, oy + wp.y * sy + 2.4);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = MAP_INK; ctx.lineWidth = 0.8; ctx.stroke();
    }
    // cavernas: só as descobertas (cavesFound) ganham marcador discreto —
    // caverna/diamante não descoberto não vaza para mapa nenhum
    {
      const seenCaves = new Set<string>();
      for (const node of resourceNodes()) {
        if (!node.caveId || seenCaves.has(node.caveId)) continue;
        if (!(g.cavesFound ?? []).includes(node.caveId)) continue;
        seenCaves.add(node.caveId);
        const cxp = ox + node.x * sx, cyp = oy + node.y * sy;
        ctx.fillStyle = "#3a2a1c"; // boca da caverna a tinta
        ctx.strokeStyle = "rgba(199,154,63,0.9)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cxp, cyp + 1.6, 3.2, Math.PI, 0);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    }
    if (g.disaster) {
      ctx.fillStyle = "#c14e32";
      ctx.beginPath(); ctx.arc(ox + g.disaster.x * sx, oy + g.disaster.y * sy, 3.4, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = MAP_INK; ctx.lineWidth = 0.8; ctx.stroke();
    }
  }
  ctx.fillStyle = MAP_GOLD;
  ctx.beginPath(); ctx.arc(ox + CAPITAL.x * sx, oy + CAPITAL.y * sy, 3.4, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = MAP_INK;
  ctx.lineWidth = 1;
  ctx.stroke();
  const view = renderer.viewportWorld();
  // janela da câmera: tinta por fora, creme por dentro
  ctx.strokeStyle = MAP_INK;
  ctx.lineWidth = 2.6;
  ctx.strokeRect(
    Math.max(0, view.x * sx), Math.max(0, view.y * sy),
    Math.min(W, view.w * sx), Math.min(H, view.h * sy),
  );
  ctx.strokeStyle = MAP_CREAM;
  ctx.lineWidth = 1.2;
  ctx.strokeRect(
    Math.max(0, view.x * sx), Math.max(0, view.y * sy),
    Math.min(W, view.w * sx), Math.min(H, view.h * sy),
  );
  compassRose(ctx, W - 16, 20, 9);
  parchmentFrame(ctx, W, H);
}


// ---------------------------------------------------------------- mapa grande
// Mapa em tela cheia estilo JourneyMap: grade, coordenadas, névoa
// quadriculada sobre o não explorado e marcadores só do que já foi
// descoberto. O mapa abre conforme estradas, caravanas e expedições
// avançam — descobrir reino novo é aventura, não zoom.
// Pirâmide de tiles do mapa grande: níveis de detalhe (LOD) com tiles
// de 256px em cache LRU e orçamento de construção por quadro. Abrir,
// arrastar e aproximar desenha só os tiles que cruzam a tela no nível
// certo — explorar o mundo inteiro não aumenta o custo por quadro, e
// nenhum canvas do mundo inteiro é criado (antes: raster 1350×945 fixo,
// maior ainda no mundo Grande).
const journeyTiles = new ChunkStreamer<HTMLCanvasElement>(96);
const journeyFogTiles = new ChunkStreamer<HTMLCanvasElement>(96);
const TILE_BASE_UPP = 8; // unidades do mundo por pixel no nível 0
const tileWorldSize = (level: number) => 256 * (TILE_BASE_UPP / 2 ** level);
function buildJourneyTile(level: number, tx: number, ty: number, season: number): HTMLCanvasElement | null {
  const tw = tileWorldSize(level);
  const cellX = Math.floor((tx * tw) / 10);
  const cellY = Math.floor((ty * tw) / 10);
  const cells = Math.ceil(tw / 10);
  // raster no máximo na resolução de sempre (5px por célula de 10)
  const rasterScale = Math.max(1, Math.min(5, Math.round(256 / cells)));
  const raster = worldRasterRegion(WORLD, season, cellX, cellY, cells, cells, rasterScale);
  const c = document.createElement("canvas");
  c.width = raster.width;
  c.height = raster.height;
  const cctx = c.getContext("2d");
  if (!cctx) return null;
  cctx.putImageData(new ImageData(raster.data as Uint8ClampedArray<ArrayBuffer>, raster.width, raster.height), 0, 0);
  return c;
}
function buildJourneyFogTile(
  level: number, tx: number, ty: number, bits: ExploredBitset,
): HTMLCanvasElement | null {
  const tw = tileWorldSize(level);
  const c = document.createElement("canvas");
  c.width = 256; c.height = 256;
  const cctx = c.getContext("2d");
  if (!cctx) return null;
  const pxPerUnit = 256 / tw;
  const cellPx = EXPLORE_CELL * pxPerUnit;
  const cx0 = Math.floor((tx * tw) / EXPLORE_CELL);
  const cy0 = Math.floor((ty * tw) / EXPLORE_CELL);
  const cx1 = Math.ceil(((tx + 1) * tw) / EXPLORE_CELL);
  const cy1 = Math.ceil(((ty + 1) * tw) / EXPLORE_CELL);
  for (let cy = cy0; cy < cy1; cy++) {
    for (let cx = cx0; cx < cx1; cx++) {
      if (bits.get(cx, cy)) continue;
      // névoa = papel envelhecido ainda em branco, com manchinhas
      cctx.fillStyle = (cx + cy) % 2 === 0 ? MAP_FOG_A : MAP_FOG_B;
      cctx.fillRect(
        (cx * EXPLORE_CELL - tx * tw) * pxPerUnit,
        (cy * EXPLORE_CELL - ty * tw) * pxPerUnit,
        cellPx + 0.7, cellPx + 0.7,
      );
      if ((cx * 31 + cy * 17) % 7 === 0) {
        cctx.fillStyle = "rgba(122,90,54,0.16)";
        cctx.beginPath();
        cctx.arc(
          (cx * EXPLORE_CELL - tx * tw) * pxPerUnit + cellPx * 0.5,
          (cy * EXPLORE_CELL - ty * tw) * pxPerUnit + cellPx * 0.5,
          Math.max(1, cellPx * 0.3), 0, Math.PI * 2,
        );
        cctx.fill();
      }
    }
  }
  return c;
}
// Fronteira do conhecido pré-calculada por mudança de exploração.
let journeyFrontierCache: {
  key: string;
  segs: { x0: number; y0: number; x1: number; y1: number }[];
} | null = null;

function JourneyMap(props: {
  snap: GameState;
  view: { x: number; y: number; w: number; h: number } | null;
  onClose: () => void;
  onGo: (x: number, y: number) => void;
  doAction: (fn: (g: GameState) => string) => void;
}) {
  const { snap } = props;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [cam, setCam] = useState<{ cx: number; cy: number; scale: number } | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);
  const [showResources, setShowResources] = useState(false);
  const [addMode, setAddMode] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [selected, setSelected] = useState<{ x: number; y: number } | null>(null);
  const [, setTileTick] = useState(0); // redesenha quando tile novo nasce
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const dragRef = useRef<{ x: number; y: number; moved: boolean; pinch: number } | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.max(1, r.width), h: Math.max(1, r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // abertura: mundo inteiro enquadrado (o escuro é o que falta descobrir)
  useEffect(() => {
    if (size.w > 0 && !cam) {
      const scale = Math.min(size.w / WORLD_W, size.h / WORLD_H) * 0.98;
      setCam({ cx: WORLD_W / 2 - WORLD_OX, cy: WORLD_H / 2 - WORLD_OY, scale });
    }
  }, [size, cam]);

  const clampCam = useCallback((c: { cx: number; cy: number; scale: number }) => {
    const fit = Math.min(size.w / WORLD_W, size.h / WORLD_H) * 0.9;
    const scale = Math.max(fit, Math.min(journeyMaxScale(size.w), c.scale));
    return {
      scale,
      cx: Math.max(-WORLD_OX - 200, Math.min(WORLD_W - WORLD_OX + 200, c.cx)),
      cy: Math.max(-WORLD_OY - 200, Math.min(WORLD_H - WORLD_OY + 200, c.cy)),
    };
  }, [size]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !cam || size.w === 0) return;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    canvas.width = Math.round(size.w * dpr);
    canvas.height = Math.round(size.h * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { scale } = cam;
    const px = (x: number) => (x - cam.cx) * scale + size.w / 2;
    const py = (y: number) => (y - cam.cy) * scale + size.h / 2;
    ctx.fillStyle = "#dcc491"; // folha de pergaminho fora do mundo
    ctx.fillRect(0, 0, size.w, size.h);
    // tiles visíveis no nível certo (pirâmide LOD): pede os que faltam,
    // constrói com orçamento e desenha o que já existe; tile que ainda
    // não nasceu aparece no próximo quadro (fundo escuro cobre).
    const level = tileLevelForScale(scale, TILE_BASE_UPP);
    const tw = tileWorldSize(level);
    const viewWorld = {
      x0: cam.cx - size.w / 2 / scale, y0: cam.cy - size.h / 2 / scale,
      x1: cam.cx + size.w / 2 / scale, y1: cam.cy + size.h / 2 / scale,
    };
    const worldBounds = { x0: -WORLD_OX, y0: -WORLD_OY, x1: WORLD_W - WORLD_OX, y1: WORLD_H - WORLD_OY };
    const tiles = visibleTiles(level, tw, viewWorld, worldBounds);
    const bits = new ExploredBitset(exploreCols(), exploreRows(), snap.explored ?? "");
    const fogHash = bits.hash();
    let queued = false;
    for (const t of tiles) {
      const tileId = `${WORLD.seedText}|${WORLD.sizeId}|${snap.season}|${t.id}`;
      if (!journeyTiles.has(tileId)) {
        queued = true;
        const { tx, ty } = t;
        journeyTiles.request(tileId, Math.hypot(tx * tw - cam.cx, ty * tw - cam.cy),
          () => buildJourneyTile(level, tx, ty, snap.season));
      }
      const fogId = `${WORLD.sizeId}|${fogHash}|${t.id}`;
      if (!journeyFogTiles.has(fogId)) {
        queued = true;
        const { tx, ty } = t;
        journeyFogTiles.request(fogId, Math.hypot(tx * tw - cam.cx, ty * tw - cam.cy),
          () => buildJourneyFogTile(level, tx, ty, bits));
      }
    }
    if (queued) {
      journeyTiles.pump(8);
      journeyFogTiles.pump(4);
      if (journeyTiles.stats().queued > 0 || journeyFogTiles.stats().queued > 0) {
        requestAnimationFrame(() => setTileTick((v) => v + 1));
      }
    }
    ctx.imageSmoothingEnabled = scale < 0.5;
    for (const t of tiles) {
      const tile = journeyTiles.get(`${WORLD.seedText}|${WORLD.sizeId}|${snap.season}|${t.id}`);
      const x = px(t.tx * tw - WORLD_OX), y = py(t.ty * tw - WORLD_OY);
      const drawn = tw * scale;
      if (tile) ctx.drawImage(tile, x, y, drawn + 0.7, drawn + 0.7);
    }
    parchmentWash(ctx, size.w, size.h);
    // névoa de papel envelhecido em tiles sobre o não explorado
    for (const t of tiles) {
      const fog = journeyFogTiles.get(`${WORLD.sizeId}|${fogHash}|${t.id}`);
      const x = px(t.tx * tw - WORLD_OX), y = py(t.ty * tw - WORLD_OY);
      const drawn = tw * scale;
      if (fog) ctx.drawImage(fog, x, y, drawn + 0.7, drawn + 0.7);
      else { ctx.fillStyle = MAP_FOG_A; ctx.fillRect(x, y, drawn + 0.7, drawn + 0.7); }
    }
    // fronteira do conhecido a tinta tracejada: segmentos
    // pré-calculados, só os da tela
    const frontierKey = `${WORLD.sizeId}|${fogHash}`;
    if (!journeyFrontierCache || journeyFrontierCache.key !== frontierKey) {
      journeyFrontierCache = { key: frontierKey, segs: bits.frontier() };
    }
    ctx.strokeStyle = "rgba(107,74,44,0.6)";
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    for (const seg of journeyFrontierCache.segs) {
      const x0 = seg.x0 * EXPLORE_CELL - WORLD_OX, y0 = seg.y0 * EXPLORE_CELL - WORLD_OY;
      const x1 = seg.x1 * EXPLORE_CELL - WORLD_OX, y1 = seg.y1 * EXPLORE_CELL - WORLD_OY;
      if (Math.max(x0, x1) < viewWorld.x0 || Math.min(x0, x1) > viewWorld.x1
        || Math.max(y0, y1) < viewWorld.y0 || Math.min(y0, y1) > viewWorld.y1) continue;
      ctx.moveTo(px(x0), py(y0));
      ctx.lineTo(px(x1), py(y1));
    }
    ctx.stroke();
    ctx.setLineDash([]);
    // grade de coordenadas (de 200 em 200, forte de 1000 em 1000)
    if (showGrid) {
      const step = scale < 0.16 ? 400 : 200;
      const x0 = cam.cx - size.w / 2 / scale, x1 = cam.cx + size.w / 2 / scale;
      const y0 = cam.cy - size.h / 2 / scale, y1 = cam.cy + size.h / 2 / scale;
      ctx.lineWidth = 1;
      for (let gx = Math.ceil((x0 - CAPITAL.x) / step) * step + CAPITAL.x; gx <= x1; gx += step) {
        const major = Math.round(gx - CAPITAL.x) % 1000 === 0;
        ctx.strokeStyle = major ? "rgba(74,50,32,0.38)" : "rgba(74,50,32,0.16)";
        ctx.beginPath(); ctx.moveTo(px(gx), 0); ctx.lineTo(px(gx), size.h); ctx.stroke();
      }
      for (let gy = Math.ceil((y0 - CAPITAL.y) / step) * step + CAPITAL.y; gy <= y1; gy += step) {
        const major = Math.round(gy - CAPITAL.y) % 1000 === 0;
        ctx.strokeStyle = major ? "rgba(74,50,32,0.38)" : "rgba(74,50,32,0.16)";
        ctx.beginPath(); ctx.moveTo(0, py(gy)); ctx.lineTo(size.w, py(gy)); ctx.stroke();
      }
    }
    if (showMarkers) {
      // estradas do jogador: caminho de areia com contorno de tinta
      for (const d of snap.drawings ?? []) {
        if (d.kind !== "estrada") continue;
        ctx.lineJoin = "round";
        const trace = () => {
          ctx.beginPath();
          d.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(px(x), py(y)) : ctx.lineTo(px(x), py(y))));
          ctx.stroke();
        };
        ctx.strokeStyle = "rgba(74,50,32,0.5)";
        ctx.lineWidth = Math.max(2.6, scale * 10);
        trace();
        ctx.strokeStyle = (d.bridges ?? 0) > 0 ? MAP_GOLD : "#e9d4a2";
        ctx.lineWidth = Math.max(1.4, scale * 7);
        trace();
      }
      const label = (x: number, y: number, text: string, color: string) => {
        if (scale < 0.2) return;
        ctx.font = "700 11px Cinzel, Georgia, serif";
        ctx.textAlign = "center";
        // plaquinha de pergaminho com filete de tinta
        ctx.fillStyle = "rgba(247,236,210,0.92)";
        const wText = ctx.measureText(text).width + 10;
        ctx.fillRect(px(x) - wText / 2, py(y) + 7, wText, 15);
        ctx.strokeStyle = "rgba(74,50,32,0.55)";
        ctx.lineWidth = 1;
        ctx.strokeRect(px(x) - wText / 2, py(y) + 7, wText, 15);
        ctx.fillStyle = color;
        ctx.fillText(text, px(x), py(y) + 18.5);
      };
      for (const r of activeRegions()) {
        const founded = snap.villages.includes(r.id);
        if (!founded && !isDiscovered(snap, r.id)) continue;
        ctx.fillStyle = founded ? MAP_MOSS : MAP_CREAM;
        ctx.beginPath(); ctx.arc(px(r.x), py(r.y), founded ? 5 : 4, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = MAP_INK; ctx.lineWidth = 1.4; ctx.stroke();
        label(r.x, r.y, founded ? `${r.name} (aldeia)` : r.name, MAP_INK);
      }
      for (const n of activeNeighbors()) {
        if (!isDiscovered(snap, n.id)) continue;
        ctx.fillStyle = n.island ? MAP_GOLD : MAP_TERRACOTTA;
        ctx.fillRect(px(n.x) - 5, py(n.y) - 5, 10, 10);
        ctx.strokeStyle = MAP_INK; ctx.lineWidth = 1.4;
        ctx.strokeRect(px(n.x) - 5, py(n.y) - 5, 10, 10);
        label(n.x, n.y, n.name, "#8a4a2a");
      }
      for (const poi of WORLD.pois ?? []) {
        if (!exploredAt(snap, poi.x, poi.y)) continue;
        const claimed = (snap.poisClaimed ?? []).includes(poi.id);
        ctx.fillStyle = claimed ? "rgba(199,154,63,0.5)" : MAP_GOLD;
        const cxp = px(poi.x), cyp = py(poi.y);
        ctx.beginPath();
        ctx.moveTo(cxp, cyp - 7); ctx.lineTo(cxp + 5.5, cyp);
        ctx.lineTo(cxp, cyp + 7); ctx.lineTo(cxp - 5.5, cyp);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = MAP_INK; ctx.lineWidth = 1.2; ctx.stroke();
        label(poi.x, poi.y, `${poi.name} · ${POI_LABELS[poi.kind].toLowerCase()}`, "#7a5c1e");
      }
      for (const wp of snap.waypoints ?? []) {
        ctx.fillStyle = wp.color;
        ctx.beginPath();
        ctx.moveTo(px(wp.x), py(wp.y) - 8);
        ctx.lineTo(px(wp.x) + 6, py(wp.y) + 5);
        ctx.lineTo(px(wp.x) - 6, py(wp.y) + 5);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = MAP_INK; ctx.lineWidth = 1.2; ctx.stroke();
        label(wp.x, wp.y, wp.name, MAP_INK);
      }
      // capital
      ctx.fillStyle = MAP_GOLD;
      ctx.beginPath(); ctx.arc(px(CAPITAL.x), py(CAPITAL.y), 6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = MAP_INK; ctx.lineWidth = 2; ctx.stroke();
      label(CAPITAL.x, CAPITAL.y, snap.kingdomName, "#7a5c1e");
      // recursos só do explorado: rocha/veio/mata como quadradinhos
      if (showResources) {
        for (const node of resourceNodes()) {
          if (!exploredAt(snap, node.x, node.y)) continue;
          if (node.caveId && !(snap.cavesFound ?? []).includes(node.caveId)) continue;
          const gone = nodeDepleted(snap, node);
          ctx.globalAlpha = gone ? 0.3 : 0.95;
          ctx.fillStyle = RESOURCE_NODE_LABELS[node.kind].color;
          const r = node.kind.startsWith("veio-") ? 4.6 : 3.8;
          ctx.fillRect(px(node.x) - r, py(node.y) - r, r * 2, r * 2);
          ctx.strokeStyle = "rgba(74,50,32,0.8)";
          ctx.lineWidth = 1;
          ctx.strokeRect(px(node.x) - r, py(node.y) - r, r * 2, r * 2);
          ctx.globalAlpha = 1;
        }
      }
      // onde a câmera do jogo está agora
      if (props.view) {
        ctx.strokeStyle = MAP_INK;
        ctx.lineWidth = 2.6;
        ctx.strokeRect(
          px(props.view.x - WORLD_OX), py(props.view.y - WORLD_OY),
          props.view.w * scale, props.view.h * scale,
        );
        ctx.strokeStyle = MAP_CREAM;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(
          px(props.view.x - WORLD_OX), py(props.view.y - WORLD_OY),
          props.view.w * scale, props.view.h * scale,
        );
      }
    }
    if (selected) {
      ctx.strokeStyle = "#c14e32"; // mira de terracota a tinta
      ctx.lineWidth = 2;
      const sxp = px(selected.x), syp = py(selected.y);
      ctx.beginPath();
      ctx.moveTo(sxp - 9, syp); ctx.lineTo(sxp + 9, syp);
      ctx.moveTo(sxp, syp - 9); ctx.lineTo(sxp, syp + 9);
      ctx.stroke();
      ctx.beginPath(); ctx.arc(sxp, syp, 6, 0, Math.PI * 2); ctx.stroke();
    }
    compassRose(ctx, size.w - 34, 40, 20);
    parchmentFrame(ctx, size.w, size.h);
  }, [snap, cam, size, showGrid, showMarkers, showResources, selected, props.view]);

  const toWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || !cam) return null;
    return {
      x: cam.cx + (clientX - rect.left - size.w / 2) / cam.scale,
      y: cam.cy + (clientY - rect.top - size.h / 2) / cam.scale,
    };
  };
  const tapAt = (clientX: number, clientY: number) => {
    const w = toWorld(clientX, clientY);
    if (!w) return;
    if (addMode) {
      props.doAction((g) => addWaypoint(g, Math.round(w.x), Math.round(w.y)));
      setAddMode(false);
      setSelected(w);
    } else {
      setSelected(w);
    }
  };
  const zoomBy = (factor: number) => {
    if (cam) setCam(clampCam({ ...cam, scale: cam.scale * factor }));
  };
  // resize/rotação: reclampa no limite do novo breakpoint sem salto —
  // só mexe se a escala atual ficou fora do teto/piso novo
  useEffect(() => {
    setCam((c) => (c ? clampCam(c) : c));
  }, [clampCam]);
  const share = Math.round(exploredShare(snap) * 100);
  const selKnown = selected ? exploredAt(snap, selected.x, selected.y) : false;
  const coords = (x: number, y: number) =>
    `X ${Math.round(x - CAPITAL.x)} · Z ${Math.round(y - CAPITAL.y)}`;

  return (
    <div className="fixed inset-0 z-[55] flex flex-col bg-[linear-gradient(180deg,#e6d3a3,#d9c08e)] pt-safe pb-safe" role="dialog" aria-label="Mapa do mundo">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-3 py-2">
        <MapIcon className="h-5 w-5 shrink-0 text-[var(--accent-bright)]" aria-hidden />
        <div className="min-w-[150px] flex-1 leading-tight">
          <p className="font-block truncate text-[14px] text-[#4a3220]">Mapa do mundo</p>
          <p className="text-[11.5px] font-semibold text-[#7a5c38]">
            {share}% explorado · estradas, caravanas e expedições abrem o papel em branco
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 max-sm:w-full max-sm:justify-between" role="toolbar" aria-label="Ferramentas do mapa">
          <button type="button" className="journey-tool" aria-pressed={showGrid}
            aria-label={showGrid ? "Esconder a grade de coordenadas" : "Mostrar a grade de coordenadas"}
            title="Grade" onClick={() => setShowGrid(!showGrid)}>
            <Grid3x3 className="h-5 w-5" aria-hidden />
          </button>
          <button type="button" className="journey-tool" aria-pressed={showMarkers}
            aria-label={showMarkers ? "Esconder marcadores" : "Mostrar marcadores"}
            title="Marcadores" onClick={() => setShowMarkers(!showMarkers)}>
            <MapPin className="h-5 w-5" aria-hidden />
          </button>
          <button type="button" className="journey-tool" aria-pressed={showResources}
            aria-label={showResources ? "Esconder recursos explorados do mapa" : "Mostrar recursos explorados: rochas, veios e mata"}
            title="Recursos" onClick={() => setShowResources(!showResources)}>
            <Pickaxe className="h-5 w-5" aria-hidden />
          </button>
          <button type="button" className="journey-tool" aria-pressed={addMode}
            aria-label="Fincar um marco: toque num lugar já explorado do mapa"
            title="Novo marco" onClick={() => setAddMode(!addMode)}>
            <Flag className="h-5 w-5" aria-hidden />
          </button>
          <button type="button" className="journey-tool" aria-pressed={listOpen}
            aria-label={listOpen ? "Fechar a lista de marcos" : "Lista de marcos"}
            title="Marcos" onClick={() => setListOpen(!listOpen)}>
            <Navigation className="h-5 w-5" aria-hidden />
          </button>
          <button type="button" className="journey-tool"
            aria-label="Centralizar na capital"
            title="Capital"
            onClick={() => cam && setCam(clampCam({ cx: CAPITAL.x, cy: CAPITAL.y, scale: Math.max(cam.scale, 0.55) }))}>
            <LocateFixed className="h-5 w-5" aria-hidden />
          </button>
          <button type="button" className="journey-tool" disabled={!cam || cam.scale >= journeyMaxScale(size.w) - 0.001} aria-label="Aproximar o mapa" title="Aproximar" onClick={() => zoomBy(1.45)}>
            <ZoomIn className="h-5 w-5" aria-hidden />
          </button>
          <button type="button" className="journey-tool" aria-label="Afastar o mapa" title="Afastar" onClick={() => zoomBy(1 / 1.45)}>
            <ZoomOut className="h-5 w-5" aria-hidden />
          </button>
          <button type="button" className="journey-tool" aria-label="Fechar o mapa (Esc)" title="Fechar" onClick={props.onClose}>
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </div>
      {listOpen && (
        <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto px-3 pb-2 scroll-thin" aria-label="Seus marcos">
          {(snap.waypoints ?? []).length === 0 && (
            <p className="text-[12.5px] font-semibold text-[#7a5c38]">
              Nenhum marco ainda. Toque na bandeira e depois num lugar explorado.
            </p>
          )}
          {(snap.waypoints ?? []).map((wp) => (
            <span key={wp.id} className="flex items-center gap-1 rounded-md border border-[rgba(74,50,32,0.45)] bg-[#f7ecd2]/80 py-0.5 pl-2.5 pr-0.5 text-[12.5px] font-bold text-[#4a3220]">
              <Flag className="h-3.5 w-3.5" style={{ color: wp.color }} aria-hidden />
              {wp.name}
              <button type="button" className="min-h-11 rounded-lg px-3 py-2 text-[12px] font-black text-[var(--accent-bright)]"
                aria-label={`Ir até o marco ${wp.name}`}
                onClick={() => props.onGo(wp.x, wp.y)}>
                Ir
              </button>
              <button type="button" className="grid min-h-11 min-w-11 place-items-center rounded-lg px-2 py-2 text-[#b85c38]"
                aria-label={`Apagar o marco ${wp.name}`}
                onClick={() => props.doAction((g) => removeWaypoint(g, wp.id))}>
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
              </button>
            </span>
          ))}
        </div>
      )}
      <div ref={wrapRef} className="journey-frame relative mx-2 min-h-0 flex-1 overflow-hidden rounded-lg">
        <canvas
          ref={canvasRef}
          className="absolute inset-0 h-full w-full touch-none"
          aria-label="Mapa do mundo em pergaminho, com o não explorado em papel envelhecido. Arraste para mover, pinça ou rolagem para aproximar, toque para marcar um ponto."
          onWheel={(e) => zoomBy(e.deltaY < 0 ? 1.18 : 1 / 1.18)}
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (pointers.current.size === 1) {
              dragRef.current = { x: e.clientX, y: e.clientY, moved: false, pinch: 0 };
            } else if (pointers.current.size === 2) {
              const [a, b] = [...pointers.current.values()];
              dragRef.current = { x: e.clientX, y: e.clientY, moved: true, pinch: Math.hypot(a!.x - b!.x, a!.y - b!.y) };
            }
          }}
          onPointerMove={(e) => {
            if (!pointers.current.has(e.pointerId) || !cam) return;
            const prev = pointers.current.get(e.pointerId)!;
            pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
            const drag = dragRef.current;
            if (pointers.current.size === 2 && drag) {
              const [a, b] = [...pointers.current.values()];
              const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
              if (drag.pinch > 0) zoomBy(dist / drag.pinch);
              drag.pinch = dist;
              return;
            }
            if (!drag) return;
            if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 7) drag.moved = true;
            if (drag.moved) {
              setCam(clampCam({
                ...cam,
                cx: cam.cx - (e.clientX - prev.x) / cam.scale,
                cy: cam.cy - (e.clientY - prev.y) / cam.scale,
              }));
            }
          }}
          onPointerUp={(e) => {
            const wasTap = dragRef.current && !dragRef.current.moved && pointers.current.size === 1;
            pointers.current.delete(e.pointerId);
            if (pointers.current.size === 0) dragRef.current = null;
            if (wasTap) tapAt(e.clientX, e.clientY);
          }}
          onPointerCancel={(e) => {
            pointers.current.delete(e.pointerId);
            if (pointers.current.size === 0) dragRef.current = null;
          }}
        />
        {addMode && (
          <p className="pointer-events-none absolute left-1/2 top-2 w-max max-w-[calc(100%-16px)] -translate-x-1/2 rounded-md border border-[rgba(74,50,32,0.5)] bg-[#f7ecd2]/95 px-3 py-2 text-center text-[12.5px] font-bold leading-snug text-[#4a3220]">
            Toque num lugar explorado para fincar o marco
          </p>
        )}
      </div>
      <div className="flex min-h-[52px] items-center gap-2 px-3 py-2">
        {selected ? (
          <>
            <p className="font-block min-w-0 flex-1 text-[13px] text-[#4a3220]">
              {coords(selected.x, selected.y)}
              <span className="ml-2 font-sans text-[12px] font-semibold text-[#7a5c38]">
                {selKnown ? "terra conhecida" : "ainda em branco no papel — construa uma estrada até lá"}
              </span>
            </p>
            <button type="button" disabled={!selKnown}
              className="btn-block shrink-0 px-3 py-2 text-[13px] disabled:opacity-40"
              aria-label="Levar a câmera do jogo até este ponto do mapa"
              onClick={() => props.onGo(selected.x, selected.y)}>
              Ir até aqui
            </button>
            <button type="button" disabled={!selKnown}
              className="btn-block-ghost shrink-0 px-3 py-2 text-[13px] disabled:opacity-40"
              aria-label="Fincar um marco neste ponto"
              onClick={() => props.doAction((g) => addWaypoint(g, Math.round(selected.x), Math.round(selected.y)))}>
              Marco
            </button>
          </>
        ) : (
          <p className="text-[12.5px] font-semibold text-[#7a5c38]">
            Arraste para explorar o mapa, toque num ponto conhecido para ir até lá.
            O papel em branco só ganha desenho com estradas, caravanas, expedições e navios.
          </p>
        )}
      </div>
    </div>
  );
}

// Ferramentas do mapa: vivem dentro do menu Construir, não empilhadas na
// borda — o mapa fica limpo e só um botão flutua no canto.
const MAP_TOOLS = [
  ["mover", Hand, "Mover", "Mover o mapa (arrastar, scroll e pinça) · tecla M"],
  ["campo", Crop, "Campo", "Demarcar campo: arraste um retângulo em qualquer terra livre · tecla P"],
  ["estrada", Route, "Estrada", "Desenhar estrada: arraste no mapa; sobre o rio vira ponte de madeira · tecla E"],
  ["cerca", Fence, "Cerca", "Desenhar cerca: arraste no mapa (não atravessa o rio) · tecla C"],
  ["praca", Landmark, "Praça", "Calçar praça: arraste um retângulo · tecla Q"],
  ["desmatar", Axe, "Desmatar", "Desmatar: arraste sobre a mata para derrubar e ganhar madeira · tecla D"],
  ["reflorestar", TreePine, "Plantar mata", "Reflorestar: arraste para plantar um bosque · tecla F"],
  ["zona-floresta", TreePine, "Zona de floresta", "Zona de floresta: arraste um retângulo; lenhadores priorizam a mata daqui"],
  ["zona-mineracao", Pickaxe, "Zona de mineração", "Zona de mineração: arraste um retângulo; mineiros priorizam rochas e veios daqui"],
  ["zona-coleta", Leaf, "Zona de coleta", "Zona de coleta: arraste um retângulo; arbustos rebrotam mais rápido aqui"],
  ["zona-preservacao", Shield, "Zona de preservação", "Zona de preservação: arraste um retângulo; nada é cortado nem minerado aqui dentro"],
  ["apagar", Trash2, "Demolir", "Demolir: toque numa obra, campo, estrada, cerca, praça ou zona sua · tecla X"],
] as const;
type ToolId = (typeof MAP_TOOLS)[number][0] | "obra";

// Despensa da coroa organizada: busca + categorias (Comida, Materiais,
// Minerais e metais, Ferramentas e equipamentos, Comércio/raros).
// Cada linha mostra quantidade/capacidade, variação recente, reservado
// para a forja/obras e a caminho; tocar abre origem, uso, previsão e a
// meta de reserva que manda na extração (ninguém corta sem precisar).
interface StockRow {
  id: string; name: string; icon: typeof Coins; qty: number;
  cap?: number; unit?: string; source: string; use: string;
  reserveKey?: "madeira" | "pedra" | "lenha" | "carvao" | "minerioFerro" | "minerioCobre";
  forecastKey?: string; reserved?: number; incoming?: number;
  go?: { label: string; layer?: MapLayer; tab?: Tab };
  warn?: boolean; detail?: string;
  color?: string; accent?: string; // bolinha da cor real (minérios)
}
function StockPanel(props: {
  snap: GameState;
  saveNote: string;
  doAction: (fn: (g: GameState) => string) => void;
  onClose: () => void;
  onGoLayer: (layer: MapLayer) => void;
  onGoTab: (tab: Tab) => void;
}) {
  const { snap } = props;
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const demand = extractionDemand(snap);
  const targets = reserveTargets(snap);
  const cap = storageCap(snap);
  const incomingOf = (resId: string) =>
    (snap.shipments ?? []).filter((sh) => sh.kind === "import" && sh.resId === resId)
      .reduce((acc, sh) => acc + sh.qty, 0);
  const equipRow = (kind: ToolKind, icon: typeof Coins, workers: number): StockRow => {
    const eq = snap.equipment?.[kind] ?? { tier: 0, count: 0, wear: 0 };
    const cov = Math.round(equipmentCoverage(snap, kind, workers) * 100);
    return {
      id: `eq-${kind}`, name: TOOL_LABELS[kind].name, icon, qty: eq.count,
      source: "Forja do ferreiro (aba Reino)", use: TOOL_LABELS[kind].desc,
      detail: eq.count > 0
        ? `Nível ${TOOL_TIER_NAMES[eq.tier]} · cobre ${cov}% de ${TOOL_LABELS[kind].job} · desgaste ${Math.round(eq.wear * 100)}%`
        : `Nenhuma ainda — ${TOOL_LABELS[kind].job} trabalha com as mãos. Encomende na forja.`,
      go: { label: "Ir à forja (aba Reino)", tab: "reino" },
      warn: eq.count > 0 && eq.wear > 0.75,
    };
  };
  const categories: { id: string; name: string; rows: StockRow[] }[] = [
    {
      id: "comida", name: "Comida e água",
      rows: [
        { id: "comida", name: "Comida", icon: Wheat, qty: snap.food, cap: foodCap(snap),
          source: "Campos, pesca, coleta e rebanho", use: `Alimenta ${aldeoes(snap.pop)} · dura ~${Math.floor(snap.food / Math.max(1, snap.pop * 0.065))} dias`,
          forecastKey: "comida", warn: snap.food < snap.pop * 0.6, go: { label: "Ir aos campos (aba Terra)", tab: "terra" } },
        { id: "cisterna", name: "Cisterna", icon: Droplets, qty: Math.round((snap.water / waterCap(snap)) * 100), unit: "%",
          source: "Chuva, poços e aqueduto", use: "Beber, irrigar e apagar fogo", warn: snap.water / waterCap(snap) < 0.25 },
        { id: "chuva", name: "Chuva guardada", icon: CloudRain, qty: snap.rainReserve ?? 0, cap: rainReserveCap(snap),
          source: "Barris de chuva e cisterna de captação", use: "Segura o povo e os campos na época seca" },
        { id: "sementes", name: "Sementes", icon: Sprout, qty: snap.seeds, cap,
          source: "Colheitas e compra no mercado", use: "Semear os campos na época certa", warn: snap.seeds < 15,
          go: { label: "Ir aos campos (aba Terra)", tab: "terra" } },
        { id: "estrume", name: "Estrume", icon: Leaf, qty: snap.estrume,
          source: "Rebanho e composteira", use: "Adubar campo: solo forte, colheita maior" },
        { id: "rebanho", name: "Rebanho", icon: Beef, qty: Math.floor(herdTotal(snap)), cap: herdCap(snap),
          source: "Animais capturados pelos vaqueiros para dentro de um cercado (curral ou cerca fechada)",
          use: "Leite, lã, couro, carne e estrume — só rende dentro do cercado",
          detail: (() => {
            const enc = enclosuresOf(snap).length;
            const waiting = Math.floor(herdWaitingTotal(snap));
            if (enc === 0) return waiting > 0
              ? `Sem cercado: ${waiting} aguardando cercado. Construa um curral ou feche uma cerca; vaqueiros capturam animais.`
              : "Sem cercado — construa um curral ou feche uma cerca; vaqueiros capturam animais para dentro dele.";
            return waiting > 0
              ? `${enc} cercado(s) · ${waiting} aguardando vaga no cercado.`
              : `${enc} cercado(s) · ${Math.floor(herdTotal(snap))}/${herdCap(snap)} cabeças.`;
          })(),
          go: { label: "Ir ao rebanho (aba Terra)", tab: "terra" } },
      ],
    },
    {
      id: "materiais", name: "Materiais",
      rows: [
        { id: "madeira", name: "Madeira", icon: TreePine, qty: snap.wood, cap,
          source: "Lenhadores na mata, com replantio", use: "Casas, obras, cercas, pontes e ferramentas",
          reserveKey: "madeira", forecastKey: "madeira", reserved: demand.madeira.reserved,
          go: { label: "Ver a mata (camada Floresta)", layer: "floresta" } },
        { id: "lenha", name: "Lenha (galhos)", icon: Flame, qty: snap.firewood ?? 0, cap: firewoodCap(snap),
          source: "Galhos caídos juntados pelos lenhadores", use: "Aquecer as casas no inverno e acender a forja sem carvão",
          reserveKey: "lenha", forecastKey: "lenha", reserved: demand.lenha.reserved,
          warn: snap.season === 3 && (snap.firewood ?? 0) < 20 },
        { id: "pedra", name: "Pedra", icon: Mountain, qty: snap.stone, cap,
          source: "Rochas quebradas com picareta e pedreira", use: "Obras de pedra, praça, muralha e ferramentas de pedra",
          reserveKey: "pedra", forecastKey: "pedra", reserved: demand.pedra.reserved,
          go: { label: "Ver rochas e veios (camada Recursos)", layer: "recursos" } },
      ],
    },
    {
      id: "minerais", name: "Minerais e metais",
      rows: [
        ...ORE_DEFS.map((def): StockRow => {
          const legacy = def.id === "carvao" ? (snap.goods.carvao ?? 0)
            : def.id === "ferro" ? (snap.ores?.ferro ?? 0)
            : def.id === "cobre" ? (snap.ores?.cobre ?? 0)
            : def.id === "ouro" ? (snap.ores?.ouro ?? 0) : 0;
          return {
            id: `ore-${def.id}`, name: def.name, icon: Gem,
            qty: snap.oreStock?.[def.id] ?? 0, cap,
            color: def.color, accent: def.accent,
            source: def.where, use: def.use,
            detail: `${def.rarity} · vende por ${def.price} ouro na aba Terra`
              + (snap.tier < def.minTier ? ` · libera ao virar ${TIERS[def.minTier]?.name}` : "")
              + (legacy > 0 ? ` · +${fmt(legacy)} no estoque antigo` : ""),
            go: { label: "Vender minérios (aba Terra)", tab: "terra" as Tab },
          };
        }),
        { id: "barra-ferro", name: "Barra de ferro", icon: Anvil, qty: snap.iron, cap,
          source: "Forja: minério de ferro fundido com carvão", use: "Ferramentas e armaduras de ferro, obras avançadas",
          go: { label: "Ir à forja (aba Reino)", tab: "reino" } },
        { id: "barra-cobre", name: "Barra de cobre", icon: Anvil, qty: snap.bars?.cobre ?? 0, cap,
          source: "Forja: minério de cobre fundido", use: "Bronze, sinos e comércio",
          go: { label: "Ir à forja (aba Reino)", tab: "reino" } },
        { id: "barra-aco", name: "Barra de aço", icon: Anvil, qty: snap.bars?.aco ?? 0, cap,
          source: "Ferraria real: barra de ferro temperada com carvão extra", use: "As melhores ferramentas e armaduras",
          go: { label: "Ir à forja (aba Reino)", tab: "reino" } },
        { id: "barra-ouro", name: "Barra de ouro", icon: Coins, qty: snap.bars?.ouro ?? 0, cap,
          source: "Forja: minério de ouro fundido", use: "Tesouro, diplomacia e prestígio",
          go: { label: "Ir à forja (aba Reino)", tab: "reino" } },
        { id: "gemas", name: "Gemas", icon: Gem, qty: snap.goods.gemas ?? 0,
          source: "Veios de gemas em picos gelados e montanha", use: "Tesouro e diplomacia: pequenas e caríssimas",
          incoming: incomingOf("gemas") },
      ],
    },
    {
      id: "ferramentas", name: "Ferramentas e equipamentos",
      rows: [
        equipRow("machado", Axe, snap.jobs.lenhadores),
        equipRow("picareta", Pickaxe, snap.jobs.mineiros),
        equipRow("foice", Wheat, snap.jobs.agricultores),
        equipRow("martelo", Hammer, snap.jobs.construtores),
        equipRow("arco", Navigation, snap.soldiers),
        equipRow("armadura", Shield, snap.soldiers),
      ],
    },
    {
      id: "comercio", name: "Comércio e raros",
      rows: RESOURCES.filter((r) => r.id !== "carvao" && r.id !== "gemas").map((r) => ({
        id: `good-${r.id}`, name: r.name, icon: Package, qty: snap.goods[r.id] ?? 0,
        source: r.source, use: r.use, incoming: incomingOf(r.id),
        detail: `Preço na capital hoje: ${marketPrice(snap, r.id)} ouro`,
        go: { label: "Ir ao mercado (aba Mundo)", tab: "mundo" as Tab },
      })),
    },
  ];
  const q = query.trim().toLowerCase();
  const visible = categories
    .map((cat) => ({ ...cat, rows: cat.rows.filter((r) => !q || r.name.toLowerCase().includes(q)) }))
    .filter((cat) => cat.rows.length > 0);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="font-display flex items-center gap-1.5 text-sm font-black">
          <Package className="h-4.5 w-4.5 text-[var(--accent-bright)]" aria-hidden /> Despensa da coroa
        </h3>
        <span className="flex items-center gap-1 text-[12px] font-bold text-[#f0c8d8]" aria-label={`Amizade do povo: ${friendshipHearts(snap)} de 10 corações`}>
          <Heart className="h-4 w-4 fill-[#e06a8a] text-[#e06a8a]" aria-hidden /> {friendshipHearts(snap)}/10
        </span>
        <button type="button" aria-label="Fechar o estoque" onClick={props.onClose}
          className="btn-ghost grid h-11 w-11 shrink-0 place-items-center rounded-full">
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <p className="mb-2 text-[12px] font-semibold text-[var(--dim)]">
        Ouro {fmt(snap.gold)} · povo {snap.pop}/{housingCap(snap)} · aprovação {approval(snap).total}%
        {props.saveNote ? ` · ${props.saveNote}` : ""}
      </p>
      <label className="relative mb-2 block">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dim)]" aria-hidden />
        <input aria-label="Buscar recurso no estoque" placeholder="Buscar: madeira, ferro, machado…"
          value={query} onChange={(e) => setQuery(e.target.value)}
          className="w-full rounded-xl border border-[var(--border)] bg-black/30 py-2.5 pl-9 pr-3 text-[15px] text-[var(--text)] outline-none focus:border-[var(--accent-bright)]" />
      </label>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto pr-0.5">
        {visible.length === 0 && (
          <p className="py-6 text-center text-[13px] font-semibold text-[var(--dim)]">
            Nenhum recurso com “{query}”. Tente “ferro”, “madeira” ou “machado”.
          </p>
        )}
        {visible.map((cat) => (
          <div key={cat.id} className="mb-2.5">
            <h4 className="mb-1 px-1 text-[11px] font-black uppercase tracking-wide text-[var(--dim)]">{cat.name}</h4>
            <ul className="space-y-1">
              {cat.rows.map((row) => {
                const open = openId === row.id;
                const d = row.reserveKey ? demand[row.reserveKey] : null;
                const Icon = row.icon;
                return (
                  <li key={row.id} className="rounded-xl bg-black/28">
                    <button type="button" aria-expanded={open}
                      onClick={() => setOpenId(open ? null : row.id)}
                      aria-label={`${row.name}: ${fmt(row.qty)}${row.cap ? ` de ${fmt(row.cap)}` : ""}. Toque para origem, uso e meta`}
                      className="flex w-full items-center gap-2.5 px-2.5 py-2 text-left">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[rgba(201,151,63,0.22)]">
                        {row.color
                          ? <span aria-hidden className="h-4 w-4 rounded-full border border-black/60"
                              style={{ background: row.color, boxShadow: `inset 0 0 0 2px ${row.accent ?? row.color}` }} />
                          : <Icon className="h-4.5 w-4.5 text-[var(--accent-bright)]" aria-hidden />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-bold leading-tight">{row.name}</span>
                        <span className="block truncate text-[11.5px] font-medium text-[var(--dim)]">
                          {d
                            ? d.active
                              ? `faltam ${fmt(Math.ceil(d.need))} para a meta ${fmt(d.target)} — extração ativa`
                              : `meta ${fmt(d.target)} atingida — ninguém extrai à toa`
                            : row.detail ?? row.use}
                          {row.reserved && row.reserved > 0.5 ? ` · reservado ${fmt(row.reserved)}` : ""}
                          {row.incoming && row.incoming > 0 ? ` · a caminho ${fmt(row.incoming)}` : ""}
                        </span>
                      </span>
                      <span className={`shrink-0 text-[14px] font-black tabular-nums ${row.warn ? "text-[#e8a37a]" : ""}`}>
                        {fmt(row.qty)}{row.unit ?? ""}
                        {row.cap ? <span className="text-[11px] font-semibold text-[var(--dim)]">/{fmt(row.cap)}</span> : null}
                      </span>
                    </button>
                    {open && (
                      <div className="px-3 pb-2.5 pt-0.5 text-[12.5px] leading-snug">
                        <p><strong>Onde obtém:</strong> {row.source}</p>
                        <p><strong>Onde usa:</strong> {row.use}</p>
                        {row.detail && <p className="mt-0.5 font-semibold text-[var(--parchment-dim)]">{row.detail}</p>}
                        {row.forecastKey && (
                          <p className="mt-0.5 font-semibold text-[var(--parchment-dim)]">
                            Variação recente: {resourceForecast(snap, row.forecastKey, row.qty)}
                          </p>
                        )}
                        {row.reserveKey && d && (
                          <div className="mt-2 rounded-lg bg-black/30 p-2">
                            <p className="font-bold">
                              Meta de reserva: {fmt(targets[row.reserveKey])}
                              {snap.reserveTargets ? " (sua)" : " (automática pela etapa)"}
                            </p>
                            <p className="text-[var(--dim)]">
                              {d.active
                                ? `Extração ativa até cobrir a meta${d.reserved > 0.5 ? ` + ${fmt(d.reserved)} reservado para a forja` : ""}.`
                                : "Meta atingida: lenhadores e mineiros param de extrair e ajudam em outra coisa."}
                            </p>
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {([-50, -10, 10, 50] as const).map((delta) => (
                                <button key={delta} type="button"
                                  aria-label={`${delta > 0 ? "Aumentar" : "Diminuir"} a meta de ${row.name} em ${Math.abs(delta)}`}
                                  onClick={() => props.doAction((g) =>
                                    setReserveTarget(g, row.reserveKey!, reserveTargets(g)[row.reserveKey!] + delta))}
                                  className="btn-ghost rounded-lg px-2.5 py-1.5 text-[12px] font-bold">
                                  {delta > 0 ? `+${delta}` : delta}
                                </button>
                              ))}
                              {snap.reserveTargets && (
                                <button type="button"
                                  onClick={() => props.doAction((g) => resetReserveTargets(g))}
                                  className="btn-ghost rounded-lg px-2.5 py-1.5 text-[12px] font-bold">
                                  Voltar ao automático
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                        {row.go && (
                          <button type="button"
                            onClick={() => {
                              if (row.go?.layer) props.onGoLayer(row.go.layer);
                              else if (row.go?.tab) props.onGoTab(row.go.tab);
                            }}
                            className="btn-ghost mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] font-bold">
                            <Navigation className="h-4 w-4" aria-hidden /> {row.go.label}
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

function GameScreen(props: GameScreenProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<Renderer | null>(null);
  const pixiRef = useRef<{ frame: (g: GameState, sel: string | null, dt: number) => void; destroy: () => void; snapshotThumb: () => string | null; captureCanvas: () => HTMLCanvasElement | null } | null>(null);
  const dayAcc = useRef(0);
  const dayProgress = useRef(7.67 / 24); // começa de manhã, povo acordando
  const snapTimer = useRef(0);
  const lastSnapDayRef = useRef(-1);
  const minimapTimer = useRef(1); // pinta já no primeiro quadro
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const gestureRef = useRef<{
    startX: number; startY: number; startT: number; moved: boolean;
    lastX: number; lastY: number; lastT: number; vx: number; vy: number;
    pinchDist: number; pinchMidX: number; pinchMidY: number;
  } | null>(null);
  const velocityRef = useRef({ x: 0, y: 0 });
  const journeyOpenRef = useRef(false);
  // input de câmera coalescido: pinça/arrasto/scroll acumulam e o quadro
  // aplica uma vez só (eventos de dedo chegam mais rápido que o desenho)
  const camInputRef = useRef({ panX: 0, panY: 0, zoomFactor: 1, zoomX: 0, zoomY: 0 });
  const lastTapRef = useRef({ t: 0, x: 0, y: 0 });
  const drawPointsRef = useRef<[number, number][]>([]);
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const [tool, setTool] = useState<ToolId>("mover");
  const [buildType, setBuildType] = useState<string>("casa");
  const [buildMenuOpen, setBuildMenuOpen] = useState(false);
  const buildTypeRef = useRef(buildType);
  buildTypeRef.current = buildType;
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const [drawInfo, setDrawInfo] = useState("");
  // Desenho soltado no celular (ou inválido em qualquer aparelho) fica
  // em prévia aguardando Confirmar/Cancelar — nunca some sem explicação.
  const [pendingDraw, setPendingDraw] = useState<{
    kind: ToolId; points: [number, number][]; info: string; ok: boolean; reason: string;
  } | null>(null);
  const pendingRef = useRef(pendingDraw);
  pendingRef.current = pendingDraw;
  const pinchedRef = useRef(false);
  const lastRectKeyRef = useRef("");
  const [zoomPct, setZoomPct] = useState(100);
  // grade de quadrados: preferência salva no aparelho (sempre / só ao
  // construir / desligada) — o jogador escolhe como prefere jogar
  const [gridMode, setGridModeState] = useState<GridMode>(loadGridMode);
  const gridVisible = gridMode === "sempre" || (gridMode === "construir" && tool !== "mover");
  const gridRef = useRef(gridVisible);
  gridRef.current = gridVisible;
  const setGridMode = (mode: GridMode) => {
    setGridModeState(mode);
    try { localStorage.setItem("malorian-grade", mode); } catch { /* vale na visita */ }
  };
  const cycleGrid = (): GridMode => {
    const order: GridMode[] = ["sempre", "construir", "desligada"];
    const next = order[(order.indexOf(gridMode) + 1) % order.length] ?? "construir";
    setGridMode(next);
    return next;
  };
  useEffect(() => {
    if (rendererRef.current) rendererRef.current.buildGrid = gridVisible;
  }, [gridVisible]);
  const [journeyOpen, setJourneyOpenState] = useState(false);
  const setJourneyOpen = (v: boolean) => {
    journeyOpenRef.current = v;
    setJourneyOpenState(v);
  };
  const fs = useFullscreenState();
  const [phase, setPhase] = useState(() => dayPhase(7.67)); // fase do dia p/ o emblema do canto
  const [hintOpen, setHintOpen] = useState(true);
  const [photo, setPhoto] = useState(false);
  const [layer, setLayer] = useState<MapLayer>("nenhuma");
  const [agentInfo, setAgentInfo] = useState<AgentInfo | null>(null);
  const [photoLabels, setPhotoLabels] = useState(false);
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [objectiveHidden, setObjectiveHidden] = useState(false);
  // nota discreta do emblema fase/estação (junto ao controle, sem popup)
  const [emblemNote, setEmblemNote] = useState("");
  const emblemNoteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showEmblemNote = (text: string) => {
    setEmblemNote(text);
    if (emblemNoteTimer.current) clearTimeout(emblemNoteTimer.current);
    emblemNoteTimer.current = setTimeout(() => setEmblemNote(""), 3600);
  };
  const [mapMenuOpen, setMapMenuOpen] = useState(false);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [forecastOpen, setForecastOpen] = useState(false);
  const forecastAnchorRef = useRef<HTMLElement | null>(null);
  const [caveOpenId, setCaveOpenId] = useState<string | null>(null);
  const [seasonCardManual, setSeasonCardManual] = useState(false);
  const [seasonDismissedKey, setSeasonDismissedKey] = useState<string>(() => {
    try { return localStorage.getItem("maloria-resumo-visto") ?? ""; } catch { return ""; }
  });
  const [seasonOptOut, setSeasonOptOut] = useState<boolean>(() => {
    try { return localStorage.getItem("maloria-resumo-estacao-off") === "1"; } catch { return false; }
  });
  const [photoNote, setPhotoNote] = useState("");
  const photoRef = useRef(false);
  photoRef.current = photo;
  const speedAnchorRef = useRef<HTMLButtonElement | null>(null);
  const resourcesAnchorRef = useRef<HTMLButtonElement | null>(null);
  const mapAnchorRef = useRef<HTMLButtonElement | null>(null);
  const [minimapOpen, setMinimapOpen] = useState(() => {
    try { return localStorage.getItem("reino-minimap") !== "0"; } catch { return true; }
  });
  const [fishing, setFishing] = useState<{
    spot: (typeof FISHING_SPOTS)[number];
    phase: "pronto" | "esperando" | "mordida" | "fisgando";
    marker: number;
  } | null>(null);
  const fishingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Um menu flutuante por vez: abrir qualquer um fecha todos os outros.
  // Era assim que menus ficavam presos sobrepostos sem fechar.
  const closeFloating = (except?: "build" | "map" | "resources" | "selection" | "panel" | "fishing" | "speed" | "forecast") => {
    if (except !== "speed") setSpeedMenuOpen(false);
    if (except !== "forecast") setForecastOpen(false);
    if (except !== "build") setBuildMenuOpen(false);
    if (except !== "map") setMapMenuOpen(false);
    if (except !== "resources") setResourcesOpen(false);
    if (except !== "selection") props.setSelected(null);
    if (except !== "panel") props.setPanelOpen(false);
    if (except !== "fishing") {
      if (fishingTimer.current) clearTimeout(fishingTimer.current);
      setFishing(null);
    }
  };
  const openInbox = () => { closeFloating(); props.onOpenInbox(); };
  const openForecast = (anchor: HTMLElement) => {
    forecastAnchorRef.current = anchor;
    if (forecastOpen) setForecastOpen(false);
    else { closeFloating("forecast"); setForecastOpen(true); }
  };
  const enterPhoto = () => {
    closeFloating();
    props.setPanelOpen(false);
    setJourneyOpen(false);
    setCaveOpenId(null);
    setPhotoNote("Arraste e pinçe para enquadrar · Capturar PNG salva a foto");
    setPhoto(true);
  };
  const fishingDir = useRef(1);
  useEffect(() => () => { if (fishingTimer.current) clearTimeout(fishingTimer.current); }, []);
  useEffect(() => {
    if (!fishing || fishing.phase !== "fisgando") return;
    const iv = setInterval(() => {
      setFishing((cur) => {
        if (!cur || cur.phase !== "fisgando") return cur;
        let marker = cur.marker + fishingDir.current * 2.6;
        if (marker >= 100) { marker = 100; fishingDir.current = -1; }
        if (marker <= 0) { marker = 0; fishingDir.current = 1; }
        return { ...cur, marker };
      });
    }, 16);
    return () => clearInterval(iv);
  }, [fishing?.phase]); // eslint-disable-line react-hooks/exhaustive-deps
  const worldKeyRef = useRef("");
  useEffect(() => {
    const key = props.snap ? `${props.snap.worldSeed ?? "classico"}|${props.snap.startPos}` : "";
    if (key && worldKeyRef.current && worldKeyRef.current !== key) {
      rendererRef.current?.setWorld(); // reino novo, mundo novo: nada do antigo fica na tela
      requestAnimationFrame(() => {
        const r = rendererRef.current;
        if (r) { r.resize(); r.centerOn(CAPITAL.x, CAPITAL.y, r.homeZoom()); }
      });
    }
    if (key) worldKeyRef.current = key;
  }, [props.snap?.worldSeed, props.snap?.startPos]); // eslint-disable-line react-hooks/exhaustive-deps
  const soundRef = useRef<AmbientSound | null>(null);
  if (!soundRef.current) soundRef.current = new AmbientSound();
  const [soundOn, setSoundOn] = useState(soundRef.current.enabled);
  useEffect(() => {
    // nada soa antes de interação: o primeiro toque/tecla retoma o som
    // se ele já estava ligado numa visita anterior
    const onGesture = () => soundRef.current?.resumeIfEnabled();
    window.addEventListener("pointerdown", onGesture);
    window.addEventListener("keydown", onGesture);
    return () => {
      window.removeEventListener("pointerdown", onGesture);
      window.removeEventListener("keydown", onGesture);
    };
  }, []);
  const prevUnreadRef = useRef(props.unreadCount);
  useEffect(() => {
    if (props.unreadCount > prevUnreadRef.current) soundRef.current?.letterBell();
    prevUnreadRef.current = props.unreadCount;
  }, [props.unreadCount]);
  const pendingDemolishRef = useRef<string | null>(null);
  const { snap, gameRef, speed } = props;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const selectedRef = useRef(props.selected);
  selectedRef.current = props.selected;
  const pushRef = useRef(props.notify);
  pushRef.current = props.notify;
  const refreshRef = useRef(props.refreshSnap);
  refreshRef.current = props.refreshSnap;
  const autosaveRef = useRef(props.autosave);
  autosaveRef.current = props.autosave;
  const setSpeedRef = useRef(props.setSpeed);
  setSpeedRef.current = props.setSpeed;
  const autoPauseRef = useRef(props.autoPause);
  autoPauseRef.current = props.autoPause;
  const qualityRef = useRef(props.quality);
  qualityRef.current = props.quality;
  useEffect(() => {
    rendererRef.current?.setQuality(props.quality);
  }, [props.quality]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new Renderer(canvas);
    renderer.buildGrid = gridRef.current;
    renderer.setQuality(qualityRef.current);
    rendererRef.current = renderer;
    activeRenderer = renderer;
    renderer.setWorld(); // decoração/caches da seed + câmera na Casa Central
    // recentra depois que o layout assenta (o primeiro resize pode vir
    // com a altura da tela anterior e deslocar o centro no mundo Grande)
    requestAnimationFrame(() => {
      renderer.resize();
      renderer.centerOn(CAPITAL.x, CAPITAL.y, renderer.homeZoom());
    });
    const parent = canvas.parentElement;
    const ro = new ResizeObserver(() => renderer.resize());
    if (parent) ro.observe(parent);
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (dt > 0.0001) {
        const fpsNow = 1 / dt;
        perfStore.fps = perfStore.fps === 0 ? fpsNow : perfStore.fps * 0.92 + fpsNow * 0.08;
      }
      const simT0 = performance.now();
      const g = gameRef.current;
      if (!g) return;
      const blocked = g.pendingEvent !== null ||
        (g.gameOver !== null && !g.continueSandbox);
      const effSpeed = blocked ? 0 : speedRef.current;
      if (effSpeed > 0) {
        dayAcc.current += (dt * effSpeed) / DAY_SECONDS;
        // o dia do reino anda junto: 24h em 10 minutos reais no 1x
        dayProgress.current = (dayProgress.current + (dt * effSpeed) / DAY_SECONDS) % 1;
        // Tick diário fora da thread da tela: o laço de desenho nunca
        // espera a economia. Um pedido por vez; comandos do jogador
        // durante a espera entram na fila do sim-client.
        if (dayAcc.current >= 1 && !isSimTickPending()) {
          const days = Math.min(6, Math.floor(dayAcc.current));
          dayAcc.current -= days;
          void advanceGameDays(g, days).then((result) => {
            // Saiu para outro mundo enquanto o tick voltava: descarta.
            if (gameRef.current !== g || result.daysApplied === 0) return;
            Object.assign(g, result.state);
            for (const msgs of result.messagesByDay) {
              if (!msgs.length) continue;
              pushRef.current(msgs);
              // pausa automática (configurável na aba Menu): o senhorio é
              // chamado quando algo exige decisão, sem perder o momento.
              const ap = autoPauseRef.current;
              const shouldPause =
                (ap.threat && msgs.some((m) => m.startsWith("Batedores avistaram"))) ||
                (ap.disaster && msgs.some((m) => m.startsWith("🔥") || m.startsWith("🤒") || m.startsWith("🌊"))) ||
                (ap.season && msgs.some((m) => m.includes("Relatório completo"))) ||
                (ap.central && msgs.some((m) => m.includes("pode ser ampliada") || m.startsWith("🎉 Casa Central")));
              if (shouldPause) {
                setSpeedRef.current(0);
                dayAcc.current = 0;
              }
              if (msgs.some((m) => m.startsWith("Objetivo cumprido") || m.includes("Relatório completo"))) {
                soundRef.current?.bell();
              }
            }
            soundRef.current?.setScene({
              building: g.buildings.some((b) => b.built < 1),
              forge: g.jobs.ferreiros > 0 && ((g.forgeQueue?.length ?? 0) > 0
                || g.buildings.some((b) => ["forja", "ferraria", "fundicao"].includes(b.type) && b.built >= 1)),
              daytime: dayProgress.current * 24 > 6 && dayProgress.current * 24 < 19.4,
              weather: g.weather,
              season: g.season,
            });
            refreshRef.current();
            if (g.report) autosaveRef.current();
            if (g.pendingEvent || g.gameOver) dayAcc.current = 0;
          });
        }
      }
      snapTimer.current += dt;
      // snapshot da interface só quando algo muda de verdade (virada de
      // dia) ou a cada 1,2s: clonar o reino inteiro 3x por segundo era
      // o que fazia a gameplay parecer travada
      if (snapTimer.current > 0.25) {
        const dayChanged = g.totalDays !== lastSnapDayRef.current;
        if (dayChanged || snapTimer.current > 1.2) {
          snapTimer.current = 0;
          lastSnapDayRef.current = g.totalDays;
          refreshRef.current();
        }
        const sel = selectedRef.current;
        if (sel?.startsWith("npc:")) {
          setAgentInfo(renderer.agentInfoById(sel.slice(4)));
        }
      }
      // input de câmera coalescido, aplicado uma vez por quadro
      const camIn = camInputRef.current;
      if (camIn.zoomFactor !== 1) {
        renderer.zoomAt(camIn.zoomX, camIn.zoomY, camIn.zoomFactor);
        camIn.zoomFactor = 1;
      }
      if (camIn.panX !== 0 || camIn.panY !== 0) {
        renderer.panBy(camIn.panX, camIn.panY);
        camIn.panX = 0; camIn.panY = 0;
      }
      // inércia: o mapa desliza e freia depois de soltar o dedo/mouse
      const vel = velocityRef.current;
      if (pointersRef.current.size === 0 && (Math.abs(vel.x) > 4 || Math.abs(vel.y) > 4)) {
        renderer.panBy(vel.x * dt, vel.y * dt);
        const friction = Math.pow(0.12, dt);
        vel.x *= friction; vel.y *= friction;
      }
      {
        const simMs = performance.now() - simT0;
        perfStore.simMs = perfStore.simMs * 0.9 + simMs * 0.1;
        perfStore.simWorstMs = Math.max(simMs, perfStore.simWorstMs * 0.995);
      }
      // mapa grande cobrindo tudo: não desenha o canvas de baixo
      // (a simulação segue; o desenho volta ao fechar)
      renderer.simTickPending = isSimTickPending();
      const covered = journeyOpenRef.current;
      if (!covered) {
        const drawT0 = performance.now();
        const frameDt = dt * (effSpeed === 0 ? 0.35 : Math.min(effSpeed, 2));
        if (pixiRef.current) {
          renderer.updateFrame(g, frameDt, dayProgress.current, dt);
          pixiRef.current.frame(g, selectedRef.current, frameDt);
        } else {
          renderer.frame(g, frameDt, dayProgress.current, selectedRef.current, dt);
        }
        const drawMs = performance.now() - drawT0;
        perfStore.drawMs = perfStore.drawMs * 0.9 + drawMs * 0.1;
        perfStore.drawWorstMs = Math.max(drawMs, perfStore.drawWorstMs * 0.995);
        const pct = renderer.zoomPercent();
        setZoomPct((prev) => (Math.abs(prev - pct) >= 2 ? pct : prev));
        const phaseNow = dayPhase(dayProgress.current * 24);
        setPhase((prev) => (prev.name === phaseNow.name ? prev : phaseNow));
        minimapTimer.current += dt;
        if (minimapTimer.current > 0.22) {
          minimapTimer.current = 0;
          drawMinimap(minimapRef.current, renderer, g);
        }
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0016));
      const camIn = camInputRef.current;
      camIn.zoomFactor *= factor;
      camIn.zoomX = e.clientX - rect.left;
      camIn.zoomY = e.clientY - rect.top;
      velocityRef.current = { x: 0, y: 0 };
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf); ro.disconnect();
      canvas.removeEventListener("wheel", onWheel);
      if (activeRenderer === renderer) activeRenderer = null;
    };
  }, [gameRef]);

  // Modo PixiJS (GPU): o canvas WebGL entra atrás do canvas de
  // interação (que fica transparente e continua recebendo o toque).
  // Se o WebGL falhar, volta para o Canvas 2D e avisa — nunca tela
  // preta. Trocar nas Configurações recria/destrói o renderizador.
  const renderModeRef = useRef(props.renderMode);
  renderModeRef.current = props.renderMode;
  const setRenderModeRef = useRef(props.setRenderMode);
  setRenderModeRef.current = props.setRenderMode;
  useEffect(() => {
    if (props.renderMode !== "pixi") return;
    let cancelled = false;
    let created: { destroy: () => void } | null = null;
    void (async () => {
      try {
        const canvas = canvasRef.current;
        const renderer = rendererRef.current;
        if (!canvas || !renderer || !canvas.parentElement) return;
        const { PixiRenderer } = await import("./game/pixi-renderer");
        if (cancelled) return;
        const pixi = await PixiRenderer.create(
          canvas.parentElement,
          canvas,
          renderer,
          () => {
            if (cancelled) return;
            setRenderModeRef.current("canvas");
            pushRef.current([
              "O WebGL caiu neste aparelho; o mapa segue em Canvas 2D.",
            ]);
          },
        );
        if (cancelled) { pixi.destroy(); return; }
        created = pixi;
        pixiRef.current = pixi;
        renderer.thumbProvider = () => pixi.snapshotThumb();
        // limpa o último quadro do Canvas: quem desenha agora é o Pixi
        const ctx = canvas.getContext("2d");
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
      } catch (err) {
        console.error("PixiJS indisponível, voltando ao Canvas 2D", err);
        if (!cancelled) {
          setRenderModeRef.current("canvas");
          pushRef.current(["PixiJS não abriu neste aparelho; o mapa segue em Canvas 2D."]);
        }
      }
    })();
    return () => {
      cancelled = true;
      if (pixiRef.current === created) pixiRef.current = null;
      const renderer = rendererRef.current;
      if (renderer) {
        renderer.thumbProvider = null;
        renderer.rendererLabel = "Canvas 2D em camadas (chunks + culling)";
      }
      created?.destroy();
    };
  }, [props.renderMode]);

  const canvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const selectAt = (sx: number, sy: number) => {
    const renderer = rendererRef.current;
    const g = gameRef.current;
    if (!renderer || !g) return;
    closeFloating("selection");
    const w = renderer.worldFromScreen(sx, sy);
    const reach = Math.min(46, Math.max(22, 28 / renderer.scale));
    // coleta da estação: tocar pega, com estrelinhas e texto flutuante
    const forage = (g.forage ?? []).find((f) => Math.hypot(f.x - w.x, f.y - w.y) <= Math.max(30, reach));
    if (forage) {
      const label = FORAGE_LABELS[forage.kind].name;
      props.doAction((gg) => collectForage(gg, forage.id));
      renderer.burst(forage.x, forage.y - 8, "#ffd97a");
      renderer.floatText(forage.x, forage.y - 26, label);
      return;
    }
    // ponto de pesca: abre a vara da coroa
    const spot = FISHING_SPOTS.find((sp) => Math.hypot(sp.x - w.x, sp.y - w.y) <= Math.max(38, reach + 8));
    if (spot) {
      setFishing({ spot, phase: "pronto", marker: 0 });
      return;
    }
    // clique e entenda: pessoa perto do toque ganha prioridade
    const person = renderer.pickAgent(w.x, w.y, reach);
    if (person) {
      setAgentInfo(person);
      props.setSelected(`npc:${person.id}`);
      return;
    }
    const field = g.fields.find((f) => w.x >= f.x && w.x <= f.x + f.w && w.y >= f.y && w.y <= f.y + f.h);
    if (field) { props.setSelected(field.id); return; }
    const building = g.buildings.find((b) => Math.abs(w.x - b.x) <= 38 && Math.abs(w.y - b.y) <= 33);
    if (building) { props.setSelected(building.slotId); return; }
    const centralR = [60, 67, 75, 86, 97, 108][g.tier ?? 0] ?? 75;
    if (Math.abs(w.x - CAPITAL.x) <= centralR && Math.abs(w.y - CAPITAL.y) <= centralR * 0.92) { props.setSelected("central"); return; }
    const cave = caves().find((c) => (g.cavesFound ?? []).includes(c.id)
      && Math.hypot(c.x - w.x, c.y - w.y) <= Math.max(42, reach));
    if (cave) { props.setSelected(`caverna:${cave.id}`); return; }
    const poi = (WORLD.pois ?? []).find((p) => exploredAt(g, p.x, p.y)
      && Math.hypot(p.x - w.x, p.y - w.y) <= Math.max(42, reach));
    if (poi) { props.setSelected(`poi:${poi.id}`); return; }
    const node = resourceNodes()
      .filter((n) => Math.hypot(n.x - w.x, n.y - w.y) <= Math.max(34, reach))
      .sort((a, b) => Math.hypot(a.x - w.x, a.y - w.y) - Math.hypot(b.x - w.x, b.y - w.y))[0];
    if (node && node.kind !== "mata") { props.setSelected(`node:${node.id}`); return; }
    const tree = renderer.treeAt(g, w.x, w.y);
    if (tree) {
      props.setSelected(`arvore:${Math.round(tree.x)},${Math.round(tree.y)}:${tree.kind}:${tree.ageDays ?? 0}`);
      return;
    }
    if (node) { props.setSelected(`node:${node.id}`); return; }
    const region = activeRegions().find((r) => Math.hypot(w.x - r.x, w.y - r.y) <= 46);
    if (region && (g.villages.includes(region.id) || isDiscovered(g, region.id))) {
      props.setSelected(`region:${region.id}`);
      return;
    }
    const neighbor = activeNeighbors().find((n) => Math.abs(w.x - n.x) <= 42 && Math.abs(w.y - n.y) <= 38 && isDiscovered(g, n.id));
    if (neighbor) {
      props.setTab("diplomacia");
      props.setPanelOpen(true);
      props.setSelected(null);
      return;
    }
    props.setSelected(null);
  };

  // encaixe na grade de construção: cruzamentos de 40 em 40 a partir da
  // Casa Central — obra, campo e traço nascem retos e alinhados
  const snapGrid = (w: { x: number; y: number }): { x: number; y: number } => {
    if (!gridRef.current) return w;
    return snapToBuildGrid(w.x, w.y, CAPITAL.x, CAPITAL.y);
  };
  // encaixe: começo/fim de estrada gruda em estrada existente e na Casa
  // Central; com a grade ligada, gruda também nos cruzamentos dela
  const snapPoint = (w: { x: number; y: number }): [number, number] => {
    const g = gameRef.current;
    if (!g || toolRef.current !== "estrada") {
      const snapped = snapGrid(w);
      return [snapped.x, snapped.y];
    }
    let best: [number, number] | null = null;
    let bestDist = 34;
    const consider = (x: number, y: number) => {
      const dist = Math.hypot(x - w.x, y - w.y);
      if (dist < bestDist) { bestDist = dist; best = [x, y]; }
    };
    consider(CAPITAL.x, CAPITAL.y + 70);
    for (const d of g.drawings ?? []) {
      if (d.kind !== "estrada" || d.points.length < 2) continue;
      consider(d.points[0]![0], d.points[0]![1]);
      consider(d.points[d.points.length - 1]![0], d.points[d.points.length - 1]![1]);
    }
    if (best) return best;
    const snapped = snapGrid(w);
    return [snapped.x, snapped.y];
  };

  const eraseAt = (sx: number, sy: number) => {
    const renderer = rendererRef.current;
    const g = gameRef.current;
    if (!renderer || !g) return;
    const w = renderer.worldFromScreen(sx, sy);
    const building = g.buildings.find((b) => Math.abs(w.x - b.x) <= 38 && Math.abs(w.y - b.y) <= 34);
    if (building) {
      // obra grande pede confirmação: segundo toque demole
      if (building.built >= 1 && pendingDemolishRef.current !== building.slotId) {
        pendingDemolishRef.current = building.slotId;
        renderer.floatText(building.x, building.y - 44,
          `Demolir ${buildingById(building.type)?.name ?? "obra"}? Toque de novo p/ confirmar`);
        return;
      }
      pendingDemolishRef.current = null;
      props.doAction((gg) => demolishBuilding(gg, building.slotId));
      props.setSelected(null);
      return;
    }
    const field = g.fields.find((f) => w.x >= f.x && w.x <= f.x + f.w && w.y >= f.y && w.y <= f.y + f.h);
    if (field) { props.doAction((gg) => removeCustomField(gg, field.id)); props.setSelected(null); return; }
    const threshold = Math.max(11, 18 / renderer.scale);
    let bestId: string | null = null;
    let bestDist = threshold;
    for (const d of g.drawings ?? []) {
      if (d.kind === "praca") {
        const [a, b] = [d.points[0]!, d.points[1]!];
        if (w.x >= Math.min(a[0], b[0]) && w.x <= Math.max(a[0], b[0]) && w.y >= Math.min(a[1], b[1]) && w.y <= Math.max(a[1], b[1])) {
          props.doAction((gg) => removeDrawing(gg, d.id));
          return;
        }
        continue;
      }
      for (let i = 0; i + 1 < d.points.length; i++) {
        const [x1, y1] = d.points[i]!, [x2, y2] = d.points[i + 1]!;
        const dx = x2 - x1, dy = y2 - y1;
        const len2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((w.x - x1) * dx + (w.y - y1) * dy) / len2));
        const dist = Math.hypot(w.x - (x1 + dx * t), w.y - (y1 + dy * t));
        if (dist < bestDist) { bestDist = dist; bestId = d.id; }
      }
    }
    if (bestId) { props.doAction((gg) => removeDrawing(gg, bestId!)); return; }
    const zone = (g.zones ?? []).find((z) => w.x >= z.x && w.x <= z.x + z.w && w.y >= z.y && w.y <= z.y + z.h);
    if (zone) { props.doAction((gg) => removeZone(gg, zone.id)); return; }
    const ci = (g.clearings ?? []).findIndex((r) => w.x >= r.x && w.x <= r.x + r.w && w.y >= r.y && w.y <= r.y + r.h);
    if (ci >= 0) { props.doAction((gg) => removeLandRect(gg, "clearings", ci)); return; }
    const gi = (g.groves ?? []).findIndex((r) => w.x >= r.x && w.x <= r.x + r.w && w.y >= r.y && w.y <= r.y + r.h);
    if (gi >= 0) { props.doAction((gg) => removeLandRect(gg, "groves", gi)); return; }
    renderer.floatText(w.x, w.y - 24, "Nada seu aqui para demolir");
  };

  const isRectTool = (t: ToolId) => t === "campo" || t === "praca" || t === "desmatar" ||
    t === "reflorestar" || t.startsWith("zona-");
  const isDrawTool = (t: ToolId) => isRectTool(t) || t === "estrada" || t === "cerca";
  const rectOf = (pts: [number, number][]) => {
    const [a, b] = [pts[0]!, pts[pts.length - 1]!];
    return {
      x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]),
      w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]),
    };
  };
  const haLabel = (w: number, h: number) =>
    `${fieldArea({ w, h }).toFixed(1).replace(".", ",")} hectares`;
  // Área, custo e validade enquanto arrasta — o motivo aparece ANTES de
  // soltar, não num toast depois que a prévia já sumiu.
  const describeDraw = (kind: ToolId, pts: [number, number][]):
    { info: string; ok: boolean; reason: string } => {
    const g = gameRef.current;
    if (kind === "estrada" || kind === "cerca") {
      const cost = drawingCostForPoints(kind, pts);
      const runs = pathRuns(pts);
      const info = kind === "estrada"
        ? cost.bridges > 0
          ? `Estrada + ${cost.bridges} ponte(s) · ${cost.wood} madeira + ${cost.stone} pedra + ${cost.gold} ouro`
          : `Estrada · ${cost.wood} madeira + ${cost.gold} ouro`
        : `Cerca · ${cost.wood} madeira · feche o laço para virar cercado do rebanho`;
      if (runs.length < 36) return { info, ok: false, reason: "Traço curto demais: arraste um pouco mais." };
      if (runs.seaLength > 14) return { info, ok: false, reason: "Aí é o Mar do Sul: termine o traço na praia." };
      if (kind === "cerca" && runs.waterLength > 16) {
        return { info, ok: false, reason: "Cerca não atravessa o rio — contorne ou use Estrada (vira ponte)." };
      }
      return { info, ok: true, reason: "" };
    }
    const { x, y, w, h } = rectOf(pts);
    if (kind === "campo") {
      const fallback = customFieldCost(w, h);
      if (!g) return { info: `Campo de ${haLabel(w, h)}`, ok: false, reason: "" };
      const check = customFieldCheck(g, x, y, w, h);
      const area = typeof check.area === "number" ? check.area : fieldArea({ w, h });
      const gold = check.cost?.gold ?? fallback.gold;
      const wood = check.cost?.wood ?? fallback.wood;
      return {
        info: `Campo de ${area.toFixed(1).replace(".", ",")} hectares · ${gold} ouro + ${wood} madeira`,
        ok: check.ok,
        reason: check.ok ? "" : (check.reason ?? "Não dá para demarcar aí."),
      };
    }
    if (kind === "praca") {
      const cost = drawingCost("praca", Math.round(w * h));
      const info = `Praça de ${haLabel(w, h)} · ${cost.stone} pedra + ${cost.gold} ouro`;
      if (w < 46 || h < 36) return { info, ok: false, reason: "Praça pequena demais: arraste um retângulo maior." };
      if (w > 420 || h > 320) return { info, ok: false, reason: "Praça grande demais de uma vez: calce em duas partes." };
      if (g && g.stone < cost.stone) return { info, ok: false, reason: `Pedra insuficiente: pede ${cost.stone}, você tem ${Math.floor(g.stone)}.` };
      if (g && g.gold < cost.gold) return { info, ok: false, reason: `Ouro insuficiente: pede ${cost.gold}.` };
      if (g && g.jobs.construtores < 2) return { info, ok: false, reason: "Designe ao menos 2 construtores (aba Reino)." };
      return { info, ok: true, reason: "" };
    }
    if (kind === "desmatar") {
      const info = `Desmatar ${haLabel(w, h)} · madeira para o estoque`;
      if (w < 50 || h < 40) return { info, ok: false, reason: "Área pequena demais: arraste um retângulo maior sobre a mata." };
      if (w > 460 || h > 340) return { info, ok: false, reason: "Área grande demais de uma vez: desmate em partes." };
      if (g && (g.forestMode ?? "sustentavel") === "preservar") {
        return { info, ok: false, reason: "Manejo Preservar: nenhuma árvore cai. Troque o manejo na aba Reino." };
      }
      if (g && g.jobs.lenhadores + g.jobs.construtores < 3) {
        return { info, ok: false, reason: "Designe lenhadores ou construtores (aba Reino)." };
      }
      return { info, ok: true, reason: "" };
    }
    if (kind.startsWith("zona-")) {
      const zk = kind.slice(5) as ZoneKind;
      const info = `${ZONE_LABELS[zk].name} de ${haLabel(w, h)}`;
      if (w < 60 || h < 60) return { info, ok: false, reason: "Zona pequena demais: arraste um retângulo maior." };
      return { info, ok: true, reason: "" };
    }
    const area = fieldArea({ w, h });
    const seedCost = Math.max(4, Math.round(area * 9));
    const goldCost = Math.round(area * 4);
    const info = `Reflorestar ${haLabel(w, h)} · ${seedCost} sementes + ${goldCost} ouro`;
    if (w < 50 || h < 40) return { info, ok: false, reason: "Área pequena demais: arraste um retângulo maior." };
    if (w > 460 || h > 340) return { info, ok: false, reason: "Área grande demais de uma vez: plante em partes." };
    if (g && g.seeds < seedCost) return { info, ok: false, reason: `Sementes insuficientes: pede ${seedCost}, você tem ${Math.floor(g.seeds)}.` };
    if (g && g.gold < goldCost) return { info, ok: false, reason: `Ouro insuficiente: pede ${goldCost}.` };
    if (g && g.jobs.agricultores + g.jobs.lenhadores < 2) {
      return { info, ok: false, reason: "Designe agricultores ou lenhadores (aba Reino)." };
    }
    return { info, ok: true, reason: "" };
  };
  const clearDrawPreview = () => {
    drawPointsRef.current = [];
    lastRectKeyRef.current = "";
    if (rendererRef.current) rendererRef.current.preview = null;
    setDrawInfo("");
  };
  const cancelPendingDraw = () => {
    setPendingDraw(null);
    clearDrawPreview();
  };
  const executeDraw = (kind: ToolId, pts: [number, number][]) => {
    if (kind === "estrada" || kind === "cerca") {
      props.doAction((g) => addDrawing(g, kind, pts));
      return;
    }
    const { x, y, w, h } = rectOf(pts);
    props.doAction((g) => kind === "campo" ? createCustomField(g, x, y, w, h)
      : kind === "praca" ? addPraca(g, x, y, w, h)
      : kind === "desmatar" ? clearLand(g, x, y, w, h)
      : kind.startsWith("zona-") ? addZone(g, kind.slice(5) as ZoneKind, x, y, w, h)
      : plantGrove(g, x, y, w, h));
  };
  // Soltou: a prévia fica na tela com Confirmar/Cancelar (toque) ou com
  // o motivo e chance de ajustar arrastando de novo (inválido).
  const stagePendingDraw = (kind: ToolId, pts: [number, number][]) => {
    const desc = describeDraw(kind, pts);
    drawPointsRef.current = [];
    lastRectKeyRef.current = "";
    if (rendererRef.current) {
      rendererRef.current.preview = {
        kind: kind as Exclude<ToolId, "mover" | "apagar" | "obra">, points: pts,
      };
    }
    setDrawInfo("");
    setPendingDraw({ kind, points: pts, ...desc });
  };
  const confirmPendingDraw = () => {
    const pending = pendingRef.current;
    if (!pending || !pending.ok) return;
    setPendingDraw(null);
    clearDrawPreview();
    executeDraw(pending.kind, pending.points);
  };
  const finishDrawing = (pointerType: string) => {
    const kind = toolRef.current;
    const pts = drawPointsRef.current;
    if ((kind === "estrada" || kind === "cerca") && pts.length >= 2) {
      const last = pts[pts.length - 1]!;
      pts[pts.length - 1] = snapPoint({ x: last[0], y: last[1] });
    }
    if (pts.length < 2 || !isDrawTool(kind)) {
      clearDrawPreview();
      if (isRectTool(kind)) {
        setDrawInfo("Arraste um retângulo no mapa — solte para ver área, custo e confirmar.");
      }
      return;
    }
    if (isRectTool(kind)) {
      const { w, h } = rectOf(pts);
      if (w < 8 && h < 8) {
        // toque sem arrastar não é desenho: ensina em vez de sumir
        clearDrawPreview();
        setDrawInfo("Arraste um retângulo no mapa — solte para ver área, custo e confirmar.");
        return;
      }
    }
    const desc = describeDraw(kind, pts);
    const touchLike = pointerType === "touch" || pointerType === "pen";
    // No toque, retângulo sempre pede confirmação explícita (o dedo
    // cobre o canto final); no mouse válido, constrói direto como antes.
    if (!desc.ok || (touchLike && isRectTool(kind))) {
      stagePendingDraw(kind, pts);
      return;
    }
    clearDrawPreview();
    executeDraw(kind, pts);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // tocar no mapa dispensa os menus flutuantes — nunca ficam presos
    setBuildMenuOpen(false);
    setMapMenuOpen(false);
    setResourcesOpen(false);
    setSpeedMenuOpen(false);
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* o gesto segue sem captura */ }
    const pt = canvasPoint(e);
    pointersRef.current.set(e.pointerId, pt);
    velocityRef.current = { x: 0, y: 0 };
    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      gestureRef.current = {
        startX: pt.x, startY: pt.y, startT: performance.now(), moved: true,
        lastX: pt.x, lastY: pt.y, lastT: performance.now(), vx: 0, vy: 0,
        pinchDist: Math.hypot(a.x - b.x, a.y - b.y),
        pinchMidX: (a.x + b.x) / 2, pinchMidY: (a.y + b.y) / 2,
      };
      // pinça NÃO joga o desenho fora: ele fica guardado e, ao soltar
      // os dedos, volta como prévia para confirmar, ajustar ou cancelar
      pinchedRef.current = true;
      if (drawPointsRef.current.length >= 2 || pendingRef.current) {
        setDrawInfo("Ajuste o zoom com a pinça — seu desenho fica guardado para confirmar.");
      }
      return;
    }
    gestureRef.current = {
      startX: pt.x, startY: pt.y, startT: performance.now(), moved: false,
      lastX: pt.x, lastY: pt.y, lastT: performance.now(), vx: 0, vy: 0,
      pinchDist: 0, pinchMidX: 0, pinchMidY: 0,
    };
    const renderer = rendererRef.current;
    if (renderer && isDrawTool(toolRef.current) && !photoRef.current) {
      // arrastar de novo ajusta: a prévia aguardando sai de cena
      if (pendingRef.current) setPendingDraw(null);
      lastRectKeyRef.current = "";
      const w = renderer.worldFromScreen(pt.x, pt.y);
      drawPointsRef.current = [snapPoint(w)];
      renderer.preview = { kind: toolRef.current as Exclude<ToolId, "mover" | "apagar" | "obra">, points: drawPointsRef.current };
    }
  };

  const updateGhost = (sx: number, sy: number) => {
    const renderer = rendererRef.current;
    const g = gameRef.current;
    if (!renderer || !g) return;
    if (toolRef.current !== "obra") { renderer.ghost = null; return; }
    const w = snapGrid(renderer.worldFromScreen(sx, sy));
    const err = placementError(g, buildTypeRef.current, w.x, w.y);
    renderer.ghost = {
      type: buildTypeRef.current, x: w.x, y: w.y,
      valid: err === null,
    };
    setDrawInfo(err ? `⚠ ${err}` : "");
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const renderer = rendererRef.current;
    const gesture = gestureRef.current;
    if (renderer && toolRef.current === "obra" && !photoRef.current) {
      const pt0 = canvasPoint(e);
      updateGhost(pt0.x, pt0.y);
    }
    if (!renderer || !gesture || !pointersRef.current.has(e.pointerId)) return;
    const pt = canvasPoint(e);
    pointersRef.current.set(e.pointerId, pt);
    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2;
      if (gesture.pinchDist > 0) {
        const camIn = camInputRef.current;
        camIn.zoomFactor *= dist / gesture.pinchDist;
        camIn.zoomX = midX; camIn.zoomY = midY;
        camIn.panX += midX - gesture.pinchMidX;
        camIn.panY += midY - gesture.pinchMidY;
      }
      gesture.pinchDist = dist;
      gesture.pinchMidX = midX;
      gesture.pinchMidY = midY;
      gesture.moved = true;
      return;
    }
    if (pinchedRef.current) {
      // saiu da pinça com um dedo só: espera soltar tudo, sem redesenhar
      gesture.lastX = pt.x; gesture.lastY = pt.y;
      return;
    }
    const dx = pt.x - gesture.lastX;
    const dy = pt.y - gesture.lastY;
    if (Math.hypot(pt.x - gesture.startX, pt.y - gesture.startY) > 6) gesture.moved = true;
    const now = performance.now();
    const dt = Math.max(8, now - gesture.lastT) / 1000;
    gesture.vx = gesture.vx * 0.65 + (dx / dt) * 0.35;
    gesture.vy = gesture.vy * 0.65 + (dy / dt) * 0.35;
    gesture.lastX = pt.x; gesture.lastY = pt.y; gesture.lastT = now;

    if (isDrawTool(toolRef.current) && !photoRef.current) {
      // ferramenta de desenho nunca vira pan: o dedo desenha, ponto
      const w = renderer.worldFromScreen(pt.x, pt.y);
      const pts = drawPointsRef.current;
      const last = pts[pts.length - 1];
      if (isRectTool(toolRef.current)) {
        const corner = snapGrid(w);
        drawPointsRef.current = [pts[0] ?? [corner.x, corner.y], [corner.x, corner.y]];
      } else if (gridRef.current) {
        // com grade, o traço anda de cruzamento em cruzamento: rua reta
        const snapped = snapGrid(w);
        if (!last || Math.hypot(snapped.x - last[0], snapped.y - last[1]) >= BUILD_GRID_STEP) {
          pts.push([snapped.x, snapped.y]);
        }
      } else if (!last || Math.hypot(w.x - last[0], w.y - last[1]) > 7) {
        pts.push([w.x, w.y]);
      }
      renderer.preview = { kind: toolRef.current as Exclude<ToolId, "mover" | "apagar" | "obra">, points: drawPointsRef.current };
      // área, custo e validade ao vivo (recalcula só quando muda de verdade)
      const cur = drawPointsRef.current;
      if (cur.length >= 2) {
        const key = isRectTool(toolRef.current)
          ? (() => { const r = rectOf(cur); return `${toolRef.current}:${r.x},${r.y},${r.w},${r.h}`; })()
          : `${toolRef.current}:${cur.length}:${Math.round(cur[cur.length - 1]![0])},${Math.round(cur[cur.length - 1]![1])}`;
        if (key !== lastRectKeyRef.current) {
          lastRectKeyRef.current = key;
          const desc = describeDraw(toolRef.current, cur);
          setDrawInfo(desc.ok ? `${desc.info} · ✓ pode confirmar` : `${desc.info} · ⚠ ${desc.reason}`);
        }
      }
      return;
    }
    if (gesture.moved) {
      camInputRef.current.panX += dx;
      camInputRef.current.panY += dy;
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = canvasPoint(e);
    const gesture = gestureRef.current;
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size === 1) {
      // saiu de uma pinça: recomeça o gesto com o dedo que ficou
      const [rest] = [...pointersRef.current.values()] as [{ x: number; y: number }];
      gestureRef.current = {
        startX: rest.x, startY: rest.y, startT: performance.now(), moved: true,
        lastX: rest.x, lastY: rest.y, lastT: performance.now(), vx: 0, vy: 0,
        pinchDist: 0, pinchMidX: 0, pinchMidY: 0,
      };
      return;
    }
    if (pointersRef.current.size > 0) return;
    gestureRef.current = null;
    if (!gesture) return;
    if (pinchedRef.current) {
      pinchedRef.current = false;
      const pts = drawPointsRef.current;
      if (isDrawTool(toolRef.current) && !photoRef.current && pts.length >= 2) {
        stagePendingDraw(toolRef.current, pts);
      } else {
        setDrawInfo("");
      }
      return;
    }
    if (isDrawTool(toolRef.current) && !photoRef.current) {
      finishDrawing(e.pointerType);
      return;
    }
    if (gesture.moved) {
      velocityRef.current = { x: gesture.vx, y: gesture.vy };
      return;
    }
    if (photoRef.current) {
      // foto: toque duplo aproxima/afasta; toque simples não seleciona nada
      const nowPhoto = performance.now();
      const lastPhotoTap = lastTapRef.current;
      if (nowPhoto - lastPhotoTap.t < 330 && Math.hypot(pt.x - lastPhotoTap.x, pt.y - lastPhotoTap.y) < 34) {
        lastTapRef.current = { t: 0, x: 0, y: 0 };
        const renderer = rendererRef.current;
        if (renderer) {
          if (renderer.isNearMaxZoom()) renderer.fitWorld();
          else renderer.zoomAt(pt.x, pt.y, 1.85);
        }
      } else {
        lastTapRef.current = { t: nowPhoto, x: pt.x, y: pt.y };
      }
      return;
    }
    // toque/clique sem arrastar
    if (toolRef.current === "apagar") { eraseAt(pt.x, pt.y); return; }
    if (toolRef.current === "obra") {
      const renderer = rendererRef.current;
      if (renderer) {
        const w = snapGrid(renderer.worldFromScreen(pt.x, pt.y));
        props.doAction((g) => placeBuilding(g, buildTypeRef.current, w.x, w.y));
        updateGhost(pt.x, pt.y);
      }
      return;
    }
    const now = performance.now();
    const lastTap = lastTapRef.current;
    if (now - lastTap.t < 330 && Math.hypot(pt.x - lastTap.x, pt.y - lastTap.y) < 34) {
      lastTapRef.current = { t: 0, x: 0, y: 0 };
      const renderer = rendererRef.current;
      if (renderer) {
        // toque duplo aproxima; já perto, volta ao afastamento de
        // construção (o mundo inteiro é o mapa do minimapa)
        if (renderer.isNearMaxZoom()) renderer.fitWorld();
        else renderer.zoomAt(pt.x, pt.y, 1.85);
      }
      return;
    }
    lastTapRef.current = { t: now, x: pt.x, y: pt.y };
    selectAt(pt.x, pt.y);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size === 0) {
      gestureRef.current = null;
      pinchedRef.current = false;
      const pts = drawPointsRef.current;
      if (isDrawTool(toolRef.current) && pts.length >= 2) {
        // o sistema interrompeu o gesto: o desenho espera confirmação
        stagePendingDraw(toolRef.current, pts);
      } else {
        clearDrawPreview();
      }
    }
  };

  const saveWithThumb = (): Promise<boolean> =>
    props.autosave(rendererRef.current?.snapshotThumb() ?? undefined);
  const [exiting, setExiting] = useState(false);
  const exitWithThumb = () => {
    if (exiting) return;
    setExiting(true);
    // sair espera a fila confirmar (a cópia local já está guardada);
    // um save só, sem o disparo duplicado de antes
    void saveWithThumb().finally(() => {
      setExiting(false);
      props.onExitToMenu();
    });
  };
  // Ponto único de zoom da câmera principal no App: renderer.zoomAt
  // clampada pelo limite do breakpoint (engine-core cameraZoomLimits —
  // tablet/PC aproximam mais, celular mantém o teto). Pinça e roda
  // acumulam em camInputRef e deságuam no mesmo zoomAt do quadro.
  const zoomStep = (factor: number) => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.zoomAt(renderer.viewW / 2, renderer.viewH / 2, factor);
  };
  const zoomRenderer = rendererRef.current;
  const maxZoomPct = zoomRenderer
    ? Math.round((zoomRenderer.maxZoom() / Math.max(0.0001, zoomRenderer.homeZoom())) * 100)
    : Number.POSITIVE_INFINITY;
  const minZoomPct = zoomRenderer
    ? Math.round((zoomRenderer.minZoom() / Math.max(0.0001, zoomRenderer.homeZoom())) * 100)
    : 0;

  // Pesca: lançar, esperar a mordida, puxar e fisgar na zona certa.
  const castLine = () => {
    if (!fishing || fishing.phase !== "pronto") return;
    setFishing({ ...fishing, phase: "esperando", marker: 0 });
    if (fishingTimer.current) clearTimeout(fishingTimer.current);
    fishingTimer.current = setTimeout(() => {
      setFishing((cur) => (cur && cur.phase === "esperando" ? { ...cur, phase: "mordida" } : cur));
      fishingTimer.current = setTimeout(() => {
        setFishing((cur) => {
          if (cur && cur.phase === "mordida") {
            props.pushToasts(["O peixe mordeu e escapou… lance de novo!"]);
            return { ...cur, phase: "pronto" };
          }
          return cur;
        });
      }, 1050);
    }, 900 + Math.random() * 1600);
  };
  const pullLine = () => {
    if (!fishing || fishing.phase !== "mordida") return;
    if (fishingTimer.current) clearTimeout(fishingTimer.current);
    fishingDir.current = 1;
    setFishing({ ...fishing, phase: "fisgando", marker: 0 });
  };
  const hookFish = () => {
    if (!fishing || fishing.phase !== "fisgando") return;
    const quality = Math.max(0, 1 - Math.abs(fishing.marker - 72) / 40);
    const spot = fishing.spot;
    props.doAction((g) => fishCatch(g, quality, spot.name));
    const renderer = rendererRef.current;
    if (renderer && quality > 0.3) {
      renderer.burst(spot.x, spot.y - 10, quality > 0.86 ? "#ffd97a" : "#a8e8f2");
      renderer.floatText(spot.x, spot.y - 30, quality > 0.86 ? "Peixão dourado!" : "Fisgou!");
    }
    setFishing({ spot, phase: "pronto", marker: 0 });
  };
  const closeFishing = () => {
    if (fishingTimer.current) clearTimeout(fishingTimer.current);
    setFishing(null);
  };

  const capturePhoto = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const pixi = pixiRef.current;
    const source = pixi ? pixi.captureCanvas() : canvas;
    if (!source) {
      setPhotoNote("Não consegui capturar agora — tente de novo.");
      return;
    }
    source.toBlob((blob) => {
      if (!blob) { setPhotoNote("Não consegui capturar agora — tente de novo."); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(snap?.kingdomName ?? "reino").toLowerCase().replace(/\s+/g, "-")}-${new Date().toISOString().slice(0, 10)}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setPhotoNote("Foto do reino salva em PNG ✓");
    }, "image/png");
  };

  useEffect(() => {
    const renderer = rendererRef.current;
    if (renderer) renderer.hideLabels = photo && !photoLabels;
  }, [photo, photoLabels]);
  useEffect(() => {
    if (!snap) return;
    soundRef.current?.setScene({
      building: snap.buildings.some((b) => b.built < 1),
      forge: snap.jobs.ferreiros > 0 && ((snap.forgeQueue?.length ?? 0) > 0
        || snap.buildings.some((b) => ["forja", "ferraria", "fundicao"].includes(b.type) && b.built >= 1)),
      daytime: phase.icon !== "moon",
      weather: snap.weather,
      season: snap.season,
    });
  }, [snap?.totalDays, snap?.weather, snap?.season, phase]); // eslint-disable-line react-hooks/exhaustive-deps
  // cheia do rio: uma carta discreta por estação, nunca popup
  const riverWarnRef = useRef("");
  useEffect(() => {
    if (!snap) return;
    const river = riverUI(snap);
    if (!river.flood) return;
    const key = `${snap.year}-${snap.season}`;
    if (riverWarnRef.current === key) return;
    riverWarnRef.current = key;
    pushRef.current([
      `🌊 Cheia do rio em ${snap.kingdomName}: margem e campo baixo pedem olho, mas o lodo deixa solo fértil. Nível e previsão de 3 dias moram no topo da tela.`,
    ]);
  }, [snap?.totalDays]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const renderer = rendererRef.current;
    if (renderer) renderer.layer = photo ? "nenhuma" : layer;
  }, [layer, photo]);

  useEffect(() => {
    if (!props.selected?.startsWith("npc:")) setAgentInfo(null);
  }, [props.selected]);

  // Atalhos: B menu · M/P/E/C/Q/D/F/X ferramentas · espaço pausa · Ctrl+S salva.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" || target.isContentEditable)) return;
      if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S")) {
        e.preventDefault();
        void props.autosave().then((ok) =>
          props.pushToasts([ok ? "Progresso salvo." : "Save não confirmado; a cópia deste aparelho guarda o progresso."]));
        return;
      }
      if (caveOpenId) {
        if (e.key === "Escape") setCaveOpenId(null);
        return;
      }
      if (seasonCardManual) {
        if (e.key === "Escape") setSeasonCardManual(false);
        return;
      }
      if (photo) {
        if (e.key === "Escape") setPhoto(false);
        return;
      }
      const toolKeys: Record<string, ToolId> = {
        m: "mover", p: "campo", e: "estrada", c: "cerca", q: "praca",
        d: "desmatar", f: "reflorestar", x: "apagar",
      };
      if (e.key === "n" || e.key === "N") openInbox();
      else if (e.key === "j" || e.key === "J" || e.key === "0") {
        if (!journeyOpenRef.current) closeFloating();
        setJourneyOpen(!journeyOpenRef.current);
      }
      else if (e.key === "Escape") {
        // fecha sempre o que está por cima, um de cada vez
        if (pendingRef.current) cancelPendingDraw();
        else if (journeyOpen) setJourneyOpen(false);
        else if (fishing) closeFishing();
        else if (buildMenuOpen) setBuildMenuOpen(false);
        else if (mapMenuOpen) setMapMenuOpen(false);
        else if (speedMenuOpen) setSpeedMenuOpen(false);
        else if (resourcesOpen) setResourcesOpen(false);
        else if (props.selected) props.setSelected(null);
        else if (props.panelOpen) props.setPanelOpen(false);
        else { setTool("mover"); if (rendererRef.current) rendererRef.current.ghost = null; setDrawInfo(""); }
      }
      else if (e.key === "Home") {
        const r = rendererRef.current;
        if (r) r.centerOn(CAPITAL.x, CAPITAL.y, r.homeZoom());
      } else if (e.key === " ") {
        e.preventDefault();
        if (speedRef.current === 0) props.resumeSpeed(); else props.setSpeed(0);
      } else if (e.key === "1") props.setSpeed(1);
      else if (e.key === "2") props.setSpeed(2);
      else if (e.key === "3") props.setSpeed(4);
      else if (e.key === "4") props.setSpeed(12);
      else if (e.key === "5") props.setSpeed(30);
      else if (e.key === "g" || e.key === "G") {
        const next = cycleGrid();
        props.pushToasts([`Grade de quadrados ${GRID_LABELS[next]} — preferência salva no aparelho (tecla G gira).`]);
      }
      else if (e.key === "b" || e.key === "B") {
        if (buildMenuOpen) setBuildMenuOpen(false);
        else { closeFloating("build"); setBuildMenuOpen(true); }
      }
      else if (e.key === "l" || e.key === "L") {
        const order: MapLayer[] = ["nenhuma", "fertilidade", "cobertura", "felicidade", "floresta", "logistica", "recursos"];
        setLayer((cur) => order[(order.indexOf(cur) + 1) % order.length] ?? "nenhuma");
      }
      else {
        const picked = toolKeys[e.key.toLowerCase()];
        if (picked) {
          setTool(picked);
          setHintOpen(true);
          setBuildMenuOpen(false);
          if (rendererRef.current) rendererRef.current.ghost = null;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [buildMenuOpen, photo, props, fishing, mapMenuOpen, resourcesOpen, journeyOpen, gridMode, speedMenuOpen, caveOpenId, seasonCardManual]);

  if (!snap) return <div className="flex min-h-dvh items-center justify-center">Carregando o reino…</div>;
  const nextObjective = OBJECTIVES.find((o) => !snap.objectivesDone.includes(o.id));
  const nextStep = progressionState(snap).shortGoal;
  const PhaseIcon = phase.icon === "moon" ? Moon : phase.icon === "sunrise" ? Sunrise : phase.icon === "sunset" ? Sunset : Sun;
  const SeasonEmblemIcon = SEASON_ICONS[snap.season] ?? Flower2;
  const seasonName = SEASONS[snap.season] ?? "Primavera";
  const isNightPhase = phase.icon === "moon";
  // Emblema do canto: de dia só representa a fase; à noite, tocar avança
  // o tempo até o amanhecer (o dia de 10 minutos não prende ninguém na
  // madrugada — o tempo pulado conta igual, a economia anda junto).
  const onPhaseEmblem = () => {
    const hour = dayProgress.current * 24;
    if (hour >= 5.5 && hour < 19.4) {
      showEmblemNote(`${phase.name} · dia de 10min no 1x · à noite, toque p/ amanhecer`);
      return;
    }
    const target = 6.2 / 24;
    const delta = (target - dayProgress.current + 1) % 1;
    dayAcc.current += delta;
    dayProgress.current = target;
    setPhase(dayPhase(6.2));
    showEmblemNote("Amanheceu no reino ☀");
  };

  const tabs: { id: Tab; label: string; icon: typeof Crown }[] = [
    { id: "reino", label: "Reino", icon: Crown },
    { id: "terra", label: "Terra", icon: Beef },
    { id: "mundo", label: "Mundo", icon: Globe2 },
    { id: "decretos", label: "Decretos", icon: ScrollText },
    { id: "leis", label: "Leis", icon: Landmark },
    { id: "ciencia", label: "Ciência", icon: FlaskConical },
    { id: "diplomacia", label: "Vizinhos", icon: Handshake },
    { id: "cronica", label: "Crônica", icon: BookOpen },
    { id: "menu", label: "Menu", icon: Home },
  ];

  const pickBuilding = (type: string) => {
    setBuildType(type);
    setTool("obra");
    setHintOpen(true);
    closeFloating();
    cancelPendingDraw();
    if (rendererRef.current) rendererRef.current.ghost = null;
    // dica contextual do cercado: curral também é cercado
    if (type === "curral") {
      props.pushToasts(["Curral pronto vira cercado: vaqueiros capturam animais para dentro dele. Cerca fechada também conta."]);
    }
  };
  const pickTool = (id: ToolId) => {
    setTool(id);
    setHintOpen(true);
    closeFloating();
    cancelPendingDraw();
    if (rendererRef.current) rendererRef.current.ghost = null;
  };
  const cancelTool = () => {
    setTool("mover");
    cancelPendingDraw();
    if (rendererRef.current) rendererRef.current.ghost = null;
  };
  const activeTool = MAP_TOOLS.find(([id]) => id === tool);
  const ActiveToolIcon = tool === "obra" ? Hammer : activeTool?.[1] ?? Hand;
  const activeBuilding = tool === "obra" ? buildingById(buildType) : undefined;
  const activeToolLabel = tool === "obra"
    ? activeBuilding
      ? `${activeBuilding.name} · ${activeBuilding.cost.wood} mad · ${activeBuilding.cost.stone} pedra · ${activeBuilding.cost.gold} ouro`
      : "Obra"
    : activeTool?.[2] ?? "Mover";
  const panel = (
    <PanelContent {...props} autosave={saveWithThumb} onExitToMenu={exitWithThumb} snap={snap} onPickBuilding={pickBuilding}
      sound={soundRef.current} soundOn={soundOn} onSoundOnChange={setSoundOn}
      onOpenPhoto={enterPhoto}
      onOpenSeasonSummary={() => setSeasonCardManual(true)}
      onOpenSpeedMenu={() => { props.setPanelOpen(false); setSpeedMenuOpen(true); }}
      onOpenBuildMenu={() => { closeFloating("build"); setBuildMenuOpen(true); }} />
  );
  const tabNav = (
    <nav className="tab-nav gov-tabs scroll-thin flex shrink-0 gap-1 overflow-x-auto p-2 pb-1.5" aria-label="Seções do governo">
      {tabs.map((t) => (
        <button
          key={t.id} type="button" aria-pressed={props.tab === t.id}
          onClick={() => { props.setTab(t.id); props.setSelected(null); }}
          className="btn-ghost flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 py-2.5 text-[12.5px] font-bold"
        >
          <t.icon className="h-4 w-4" aria-hidden /> {t.label}
          {t.id === "decretos" && snap.decreePoints > 0 && (
            <span className="rounded-full bg-[var(--accent)] px-1.5 text-[11px] font-bold text-[var(--on-accent)]">{snap.decreePoints}</span>
          )}
          {t.id === "cronica" && snap.report && (
            <span className="h-2 w-2 rounded-full bg-[var(--accent-bright)]" aria-label="Relatório novo" />
          )}
        </button>
      ))}
      <button type="button" aria-label="Fechar painel de governo" onClick={() => props.setPanelOpen(false)}
        className="btn-ghost ml-auto grid h-11 w-11 shrink-0 place-items-center rounded-full">
        <X className="h-5 w-5" aria-hidden />
      </button>
    </nav>
  );

  return (
    <div className="relative flex h-dvh flex-col bg-[var(--bg)]">
      {/* barra superior enxuta: calendário, essencial e o sino.
          Todo o resto mora no botão de detalhes — o mapa respira. */}
      <header className={`hud-bar panel-leather relative z-30 px-2 pb-1.5 pt-safe md:px-4 md:pb-2.5 xl:px-5 ${photo ? "hidden" : ""}`}>
        <div className="flex items-center gap-1.5 md:gap-3">
          <span className="font-block hidden shrink-0 text-[13px] font-bold tracking-[0.08em] text-[var(--accent-bright)] [text-shadow:0_2px_0_rgba(94,62,24,0.9)] lg:block" aria-hidden="true">
            MALORIA
          </span>
          <div className="flex min-w-0 items-center gap-1.5" title={`${tierName(snap)} · ${WEATHER_LABELS[snap.weather]?.name ?? snap.weather} · ${forecast(snap)}`}>
            <div className="min-w-0 leading-tight">
              <p className="truncate font-display text-[12.5px] font-bold sm:text-[13.5px]">
                {SEASONS[snap.season]} · dia {snap.day + 1}
                <span className="hidden font-body text-[11.5px] font-semibold text-[var(--dim)] sm:inline"> · ano {snap.year} · {tierName(snap)}</span>
              </p>
              <div
                className="mt-0.5 h-1.5 w-20 overflow-hidden rounded-full bg-black/45 sm:w-36"
                role="progressbar" aria-label={`Progresso da estação: dia ${snap.day + 1} de ${SEASON_DAYS}, faltam ${SEASON_DAYS - snap.day} dias para ${(SEASONS[(snap.season + 1) % 4] ?? "").toLowerCase()}`}
                aria-valuenow={snap.day + 1} aria-valuemin={1} aria-valuemax={SEASON_DAYS}
              >
                <div
                  className={`h-full rounded-full transition-all ${snap.season === 2 ? "bg-[#e8a37a]" : "bg-[var(--accent-bright)]"}`}
                  style={{ width: `${((snap.day + 1) / SEASON_DAYS) * 100}%` }}
                />
              </div>
            </div>
            <ForecastStrip snap={snap} variant="chip" onOpen={openForecast} />
          </div>

          <div key={props.feedbackPulse} className={`mx-auto hidden items-center gap-1 min-[560px]:flex md:gap-1.5 ${props.feedbackPulse ? "hud-pulse" : ""}`} aria-label="Recursos essenciais">
            <ResourceChip icon={Coins} label="Ouro" value={fmt(snap.gold)} warn={snap.gold < 0} />
            <ResourceChip icon={Wheat} label={`Comida: ${fmt(snap.food)} de ${fmt(foodCap(snap))}, dura ${Math.floor(snap.food / Math.max(1, snap.pop * 0.065))} dias`}
              value={`${fmt(snap.food)} · ${Math.floor(snap.food / Math.max(1, snap.pop * 0.065))}d`} warn={snap.food < snap.pop * 0.6} />
            <ResourceChip icon={Users} label="Povo" value={`${snap.pop}/${housingCap(snap)}`} warn={snap.pop > housingCap(snap)} />
            <span className="hidden xl:block">
              <ResourceChip icon={ThumbsUp} label={`Aprovação do povo: ${approvalLabel(approval(snap).total)}`}
                value={`${approval(snap).total}%`} warn={approval(snap).total < 40} />
            </span>
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-1 min-[560px]:ml-0">
            {/* Tempo igual em todo tamanho de tela: botão de pausa
                (despausar volta à velocidade anterior) + velocidade
                atual abrindo o popover "Ritmo do reino" com Pausa,
                1x, 2x, 4x, 12x e 30x. Sem fileira solta no HUD. */}
            <div className="speed-control relative">
              <div className="speed-plate-group flex items-center gap-1 p-1 md:gap-1.5" role="group" aria-label="Velocidade do tempo">
                <button type="button"
                  aria-label={speed === 0 ? "Retomar o tempo na velocidade anterior (espaço)" : "Pausar o tempo (espaço)"}
                  title={speed === 0 ? "Retomar (espaço)" : "Pausar (espaço)"}
                  aria-pressed={speed === 0}
                  onClick={() => { if (speed === 0) props.resumeSpeed(); else props.setSpeed(0); setSpeedMenuOpen(false); }}
                  className={`speed-btn btn-iron-round grid h-10 min-w-10 place-items-center rounded-full px-1.5 md:h-11 md:min-w-11 ${speed === 0 ? "speed-btn-active" : ""}`}>
                  {speed === 0 ? <Play className="h-4 w-4" aria-hidden /> : <Pause className="h-4 w-4" aria-hidden />}
                </button>
                <button ref={speedAnchorRef} type="button" aria-haspopup="true" aria-expanded={speedMenuOpen}
                  aria-label={`Velocidade do tempo: ${speed === 0 ? "pausado" : `${speed}x`}. Tocar para escolher pausa, 1x, 2x, 4x, 12x ou 30x`}
                  title="Ritmo do reino: pausa, 1x, 2x, 4x, 12x, 30x (teclas 1–5)"
                  onClick={() => {
                    if (speedMenuOpen) setSpeedMenuOpen(false);
                    else { closeFloating("speed"); setSpeedMenuOpen(true); }
                  }}
                  className={`speed-btn btn-speed-plate flex h-10 min-w-14 items-center justify-center gap-0.5 px-2 text-[12.5px] font-black md:h-11 md:min-w-16 md:text-[13.5px] ${speed > 0 ? "speed-btn-active" : ""}`}>
                  {speed === 0 ? "Pausa" : `${speed}x`}
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${speedMenuOpen ? "rotate-180" : ""}`} aria-hidden />
                </button>
              </div>
            </div>
            <button ref={resourcesAnchorRef} type="button" aria-haspopup="true" aria-expanded={resourcesOpen}
              aria-label={resourcesOpen ? "Fechar detalhes dos recursos" : "Ver todos os recursos do reino"}
              title="Todos os recursos"
              onClick={() => {
                if (resourcesOpen) setResourcesOpen(false);
                else { closeFloating("resources"); setResourcesOpen(true); }
              }}
              className="btn-ghost relative grid h-10 w-10 shrink-0 place-items-center rounded-full md:h-11 md:w-11">
              <Package className="h-4.5 w-4.5" aria-hidden />
            </button>
            <button type="button" onClick={openInbox}
              aria-label={`Central de cartas: ${props.unreadCount} não lida${props.unreadCount === 1 ? "" : "s"}${(snap.requests ?? []).length ? `, ${(snap.requests ?? []).length} pedido${(snap.requests ?? []).length > 1 ? "s" : ""} do povo` : ""} (tecla N)`}
              title="Central de cartas (tecla N)"
              className="btn-ghost relative grid h-10 w-10 shrink-0 place-items-center rounded-full md:h-11 md:w-11">
              <Bell className={`h-4.5 w-4.5 ${props.unreadCount > 0 ? "bell-wiggle text-[var(--accent-bright)]" : ""}`} aria-hidden />
              {props.unreadCount > 0 && (
                <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-[#c0392b] px-1 text-[10.5px] font-black text-white ring-2 ring-[#2b2118]">
                  {props.unreadCount > 99 ? "99+" : props.unreadCount}
                </span>
              )}
            </button>
            <button type="button" aria-label="Salvar o progresso agora"
              title={props.saveNote || "Salvar o progresso"}
              onClick={() => {
                void saveWithThumb().then((ok) =>
                  props.pushToasts([ok ? "Progresso salvo." : "Save não confirmado; a cópia de emergência deste aparelho guarda o progresso."]));
              }}
              className="btn-ghost relative hidden h-10 w-10 shrink-0 place-items-center rounded-full min-[420px]:grid md:h-11 md:w-11">
              <Save key={`${props.saveNote}|${props.feedbackPulse}`}
                className={`h-4.5 w-4.5 ${props.saveNote.startsWith("Salvando") ? "save-saving" : props.saveNote ? "save-done" : ""}`}
                aria-hidden />
            </button>
            <button type="button" aria-pressed={props.panelOpen}
              aria-label={props.panelOpen ? "Fechar painel de governo" : "Abrir painel de governo"}
              title="Painel de governo"
              onClick={() => {
                if (props.panelOpen) props.setPanelOpen(false);
                else { closeFloating("panel"); props.setPanelOpen(true); }
              }}
              className="btn-ghost hidden h-10 w-10 shrink-0 place-items-center rounded-full md:grid md:h-11 md:w-11">
              {props.panelOpen
                ? <PanelRightClose className="h-4.5 w-4.5" aria-hidden />
                : <PanelRightOpen className="h-4.5 w-4.5" aria-hidden />}
            </button>
            <button type="button" aria-label="Voltar à tela inicial (salva antes)"
              title="Voltar à tela inicial (salva antes)"
              onClick={exitWithThumb}
              className="btn-ghost grid h-10 w-10 shrink-0 place-items-center rounded-full md:h-11 md:w-11">
              <Home className="h-4.5 w-4.5" aria-hidden />
            </button>
          </div>
        </div>
        <ForecastStrip snap={snap} variant="row" onOpen={openForecast} />
      </header>

      {/* popovers ancorados (padrão único, clamp nas 4 bordas) */}
      {speedMenuOpen && (
        <AnchoredPopover anchorRef={speedAnchorRef} width={320}
          label="Escolher a velocidade do tempo"
          onClose={() => setSpeedMenuOpen(false)}
          className="speed-popover scroll-thin overflow-y-auto p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h3 className="flex items-center gap-1.5 px-0.5 font-display text-[13px] font-black uppercase tracking-wide">
                        <Gauge className="h-4 w-4 text-[var(--accent-bright)]" aria-hidden /> Ritmo do reino
                      </h3>
                      <button type="button" aria-label="Fechar o menu de velocidade" onClick={() => setSpeedMenuOpen(false)}
                        className="btn-ghost grid h-11 w-11 shrink-0 place-items-center rounded-full">
                        <X className="h-5 w-5" aria-hidden />
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Velocidades do tempo">
                      {SPEED_OPTIONS.map((opt) => (
                        <button key={opt.value} type="button" aria-label={opt.aria} title={opt.title}
                          aria-pressed={speed === opt.value}
                          onClick={() => { props.setSpeed(opt.value); setSpeedMenuOpen(false); }}
                          className={`speed-option btn-ghost min-h-11 rounded-2xl px-1.5 py-2 text-center ${speed === opt.value ? "speed-option-active" : ""}`}>
                          <span className="flex items-center justify-center gap-1 text-[14px] font-black leading-tight">
                            {opt.value === 0 ? <Pause className="h-3.5 w-3.5" aria-hidden /> : null}{opt.label}
                          </span>
                          <span className="mt-0.5 block text-[10.5px] font-semibold leading-tight opacity-80">{opt.hint}</span>
                        </button>
                      ))}
                    </div>
                    <p className="mt-2 px-0.5 text-[11.5px] font-medium leading-snug text-[var(--dim)]">
                      12x e 30x atravessam a espera: o reino avança de verdade, dia após dia.
                    </p>
                          </AnchoredPopover>
      )}
      {forecastOpen && (
        <AnchoredPopover anchorRef={forecastAnchorRef} width={340}
          label="Previsão de 3 dias e nível do rio"
          onClose={() => setForecastOpen(false)}
          className="scroll-thin overflow-y-auto p-3">
          <ForecastDetail snap={snap} onClose={() => setForecastOpen(false)} />
        </AnchoredPopover>
      )}
      {resourcesOpen && (
        <AnchoredPopover anchorRef={resourcesAnchorRef} width={460}
          label="Estoque do reino por categorias"
          onClose={() => setResourcesOpen(false)}
          className="flex flex-col overflow-hidden p-3">
          <StockPanel
          snap={snap}
          saveNote={props.saveNote}
          doAction={props.doAction}
          onClose={() => setResourcesOpen(false)}
          onGoLayer={(layerId) => { setResourcesOpen(false); setLayer(layerId); }}
          onGoTab={(tabId) => { setResourcesOpen(false); closeFloating("panel"); props.setTab(tabId); props.setPanelOpen(true); }}
          />
        </AnchoredPopover>
      )}
      {mapMenuOpen && (
        <AnchoredPopover anchorRef={mapAnchorRef} width={288}
          label="Menu do mapa"
          onClose={() => setMapMenuOpen(false)}
          className="scroll-thin overflow-y-auto p-3">
                  <div className="mb-2 flex items-center justify-between">
                      <h3 className="font-display flex items-center gap-1.5 text-sm font-black">
                        <Compass className="h-4.5 w-4.5 text-[var(--accent-bright)]" aria-hidden /> Mapa
                      </h3>
                      <button type="button" aria-label="Fechar menu do mapa" onClick={() => setMapMenuOpen(false)}
                        className="btn-ghost grid h-11 w-11 shrink-0 place-items-center rounded-full">
                        <X className="h-5 w-5" aria-hidden />
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5" role="group" aria-label="Zoom do mapa">
                      <button type="button" aria-label="Afastar mapa" disabled={zoomPct <= minZoomPct + 1} onClick={() => zoomStep(1 / 1.4)}
                        className="btn-ghost flex flex-1 items-center justify-center gap-1 rounded-xl px-2 py-2 text-[12.5px] font-bold">
                        <ZoomOut className="h-4 w-4" aria-hidden /> Afastar
                      </button>
                      <span className="min-w-12 text-center text-[12.5px] font-black" aria-label={`Zoom atual ${zoomPct} por cento`}>{zoomPct}%</span>
                      <button type="button" aria-label={zoomPct >= maxZoomPct - 1 ? "Aproximar mapa (já no zoom máximo desta tela)" : "Aproximar mapa"} disabled={zoomPct >= maxZoomPct - 1} onClick={() => zoomStep(1.4)}
                        className="btn-ghost flex flex-1 items-center justify-center gap-1 rounded-xl px-2 py-2 text-[12.5px] font-bold">
                        <ZoomIn className="h-4 w-4" aria-hidden /> Aproximar
                      </button>
                    </div>
                    <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                      <button type="button" onClick={() => {
                          const r = rendererRef.current;
                          if (r) r.centerOn(CAPITAL.x, CAPITAL.y, r.homeZoom());
                          setMapMenuOpen(false);
                        }}
                        className="btn-ghost flex items-center justify-center gap-1 rounded-xl px-2 py-2 text-[12.5px] font-bold">
                        <LocateFixed className="h-4 w-4" aria-hidden /> Casa Central
                      </button>
                      <button type="button" onClick={() => { setMapMenuOpen(false); setJourneyOpen(true); }}
                        aria-label="Abrir o mapa do mundo em tela cheia, com névoa de exploração e marcadores (tecla J)"
                        className="btn-ghost flex items-center justify-center gap-1 rounded-xl px-2 py-2 text-[12.5px] font-bold">
                        <MapIcon className="h-4 w-4" aria-hidden /> Mapa do mundo
                      </button>
                      <button type="button" aria-pressed={soundOn}
                        aria-label={soundOn ? "Desligar som ambiente" : "Ligar som ambiente"}
                        onClick={() => {
                          const on = soundRef.current?.toggle() ?? false;
                          setSoundOn(on);
                          if (on) props.pushToasts(["Som ambiente ligado: vento, pássaros, marteladas e o sino da Casa Central."]);
                        }}
                        className="btn-ghost flex items-center justify-center gap-1 rounded-xl px-2 py-2 text-[12.5px] font-bold">
                        {soundOn ? <Volume2 className="h-4 w-4" aria-hidden /> : <VolumeX className="h-4 w-4" aria-hidden />}
                        Som {soundOn ? "ligado" : "desligado"}
                      </button>
                      <button type="button" onClick={() => { setMapMenuOpen(false); enterPhoto(); }}
                        className="btn-ghost flex items-center justify-center gap-1 rounded-xl px-2 py-2 text-[12.5px] font-bold">
                        <Camera className="h-4 w-4" aria-hidden /> Foto
                      </button>
                    </div>
                    <p className="mb-1.5 mt-3 flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide text-[var(--dim)]">
                      <Grid3x3 className="h-3.5 w-3.5" aria-hidden /> Grade de quadrados (G)
                    </p>
                    <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Grade de quadrados de construção: preferência salva no aparelho">
                      {([["sempre", "Sempre"], ["construir", "Ao construir"], ["desligada", "Sem grade"]] as [GridMode, string][]).map(([id, label]) => (
                        <button key={id} type="button" aria-pressed={gridMode === id}
                          aria-label={`Grade de quadrados ${GRID_LABELS[id]}`}
                          onClick={() => setGridMode(id)}
                          className="btn-ghost rounded-xl px-1 py-2 text-[12px] font-bold">
                          {gridMode === id ? "● " : ""}{label}
                        </button>
                      ))}
                    </div>
                    <button type="button" aria-pressed={fs}
                      aria-label={fs ? "Sair da tela cheia" : "Jogar em tela cheia imersiva, escondendo as barras do navegador"}
                      onClick={() => (fs ? exitFullscreen() : enterFullscreen())}
                      className="btn-ghost mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-[12.5px] font-bold">
                      {fs ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize className="h-4 w-4" aria-hidden />}
                      {fs ? "Sair da tela cheia" : "Tela cheia imersiva"}
                    </button>
                    <p className="mb-1.5 mt-3 text-[11px] font-black uppercase tracking-wide text-[var(--dim)]">Camadas (tecla L)</p>
                    <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Camadas do mapa">
                      {([
                        ["nenhuma", "Mapa limpo"],
                        ["fertilidade", "Fertilidade"],
                        ["cobertura", "Cobertura"],
                        ["felicidade", "Felicidade"],
                        ["floresta", "🌲 Floresta"],
                        ["logistica", "🛒 Logística"],
                        ["recursos", "⛏ Recursos"],
                      ] as [MapLayer, string][]).map(([id, label]) => (
                        <button key={id} type="button" aria-pressed={layer === id}
                          aria-label={`Camada ${label}`}
                          onClick={() => { setLayer(id); setMapMenuOpen(false); }}
                          className="btn-ghost rounded-xl px-2 py-2 text-[12.5px] font-bold">
                          {layer === id ? "● " : ""}{label}
                        </button>
                      ))}
                    </div>
                    <label className="mt-3 flex cursor-pointer items-center justify-between gap-2 rounded-xl bg-black/25 px-3 py-2 text-[12.5px] font-bold">
                      Minimapa
                      <input type="checkbox" checked={minimapOpen}
                        aria-label="Mostrar minimapa"
                        onChange={(e) => {
                          setMinimapOpen(e.target.checked);
                          try { localStorage.setItem("reino-minimap", e.target.checked ? "1" : "0"); } catch { /* vale na visita */ }
                        }}
                        className="h-4.5 w-4.5 accent-[#c9973f]" />
                    </label>
                    <p className="mt-2 text-[11px] leading-snug text-[var(--dim)]">
                      Zoom é de construção; o mundo inteiro mora no mapa (toque no minimapa ou tecla J).
                      Pinça aproxima · G gira a grade · N abre o sino.
                    </p>
                          </AnchoredPopover>
      )}

      {/* área principal: mapa em tela cheia, painel como gaveta por cima */}
      <div className="relative flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          <canvas
            ref={canvasRef}
            tabIndex={0}
            aria-label={`Mapa animado de ${snap.kingdomName}: a Casa Central no meio da terra livre, com campos, casas e obras onde você construir. Role o mouse ou faça pinça para aproximar, arraste para mover.`}
            className={`absolute inset-0 touch-none outline-none ${tool === "mover" ? "cursor-grab active:cursor-grabbing" : "cursor-crosshair"}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onDoubleClick={(e) => e.preventDefault()}
            onContextMenu={(e) => {
              e.preventDefault();
              setTool("mover");
              setBuildMenuOpen(false);
              cancelPendingDraw();
              if (rendererRef.current) rendererRef.current.ghost = null;
            }}
            onKeyDown={(e) => {
              const renderer = rendererRef.current;
              if (!renderer) return;
              const step = 90;
              if (e.key === "ArrowLeft") renderer.panBy(step, 0);
              else if (e.key === "ArrowRight") renderer.panBy(-step, 0);
              else if (e.key === "ArrowUp") renderer.panBy(0, step);
              else if (e.key === "ArrowDown") renderer.panBy(0, -step);
              else if (e.key === "+" || e.key === "=") zoomStep(1.3);
              else if (e.key === "-") zoomStep(1 / 1.3);
              else if (e.key === "0" || e.key === "j" || e.key === "J") setJourneyOpen(true);
              else if (e.key === "Escape") { setTool("mover"); setPhoto(false); }
              else return;
              e.preventDefault();
            }}
          />
          {!photo && (
            <>
              {/* esquerda: construir, objetivo discreto e urgências compactas.
                  Festa, caravana e o resto esperam na central do sino. */}
              <div className="absolute left-2 top-2 z-10 flex max-w-[min(320px,calc(100%-76px))] flex-col items-start gap-1.5">
                <div className="flex items-center gap-1.5">
                <div className="glass flex h-11 shrink-0 items-center gap-0.5 rounded-[10px] px-0.5">
                  <button
                    type="button"
                    onClick={onPhaseEmblem}
                    aria-label={isNightPhase
                      ? `${phase.name} no reino. Tocar para avançar até o amanhecer`
                      : `${phase.name} no reino. O dia completo leva 10 minutos reais no 1x`}
                    title={isNightPhase ? `${phase.name} · tocar para amanhecer` : `${phase.name} · dia de 10 minutos no 1x`}
                    className="grid h-11 w-10 place-items-center rounded-[7px]"
                  >
                    <PhaseIcon
                      className={`h-5.5 w-5.5 ${phase.icon === "moon" ? "text-[#cfdaf2]" : phase.icon === "sun" ? "text-[#f7c948]" : "text-[#f0a35e]"}`}
                      aria-hidden
                    />
                  </button>
                  <span className="h-5 w-px bg-[rgba(232,196,118,0.35)]" aria-hidden />
                  <button
                    type="button"
                    onClick={() => showEmblemNote(`${seasonName} · dia ${snap.day + 1}/${SEASON_DAYS} · faltam ${SEASON_DAYS - snap.day}d p/ ${(SEASONS[(snap.season + 1) % 4] ?? "").toLowerCase()}`)}
                    aria-label={`Estação atual: ${seasonName.toLowerCase()}, dia ${snap.day + 1} de ${SEASON_DAYS}. Tocar para detalhes da estação`}
                    title={seasonName}
                    className="grid h-11 w-10 place-items-center rounded-[7px]"
                  >
                    <SeasonEmblemIcon
                      className="h-4.5 w-4.5"
                      style={{ color: SEASON_ICON_COLORS[snap.season] ?? "#e8c476" }}
                      aria-hidden
                    />
                  </button>
                </div>
                <button
                  type="button"
                  aria-label={buildMenuOpen ? "Fechar o menu de construção" : "Abrir o menu de construção e ferramentas"}
                  aria-expanded={buildMenuOpen}
                  title="Construir (tecla B)"
                  onClick={() => {
                    if (buildMenuOpen) setBuildMenuOpen(false);
                    else { closeFloating("build"); setBuildMenuOpen(true); }
                  }}
                  className="glass flex min-h-11 items-center gap-2 rounded-full py-2 pl-3.5 pr-3 text-sm font-black"
                >
                  <Hammer className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> Construir
                  <ChevronDown className={`h-4 w-4 transition-transform ${buildMenuOpen ? "rotate-180" : ""}`} aria-hidden />
                </button>
                </div>
                {emblemNote && (
                  <p className="glass max-w-full rounded-full px-3 py-1.5 text-[11.5px] font-bold leading-snug" role="status">
                    {emblemNote}
                  </p>
                )}
                {tool !== "mover" && !buildMenuOpen && (
                  <div className="glass flex max-w-full items-center gap-1.5 rounded-full py-1.5 pl-3 pr-1.5 text-[12px] font-semibold">
                    <ActiveToolIcon className="h-4 w-4 shrink-0 text-[var(--accent-bright)]" aria-hidden />
                    <span className="truncate">{activeToolLabel}</span>
                    <button type="button" aria-label={`Cancelar ferramenta ${activeToolLabel} e voltar a mover o mapa`}
                      onClick={cancelTool}
                      className="-my-2 grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10">
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                )}
                {!objectiveHidden && tool === "mover" && !snap.threat && !snap.disaster && !props.panelOpen && !buildMenuOpen && (
                  <div className="glass flex max-w-full items-center gap-1.5 rounded-full py-1.5 pl-2.5 pr-1.5 text-[12px] font-semibold">
                    <Sparkles className="h-4 w-4 shrink-0 text-[var(--accent-bright)]" aria-hidden />
                    <button type="button"
                      onClick={() => { closeFloating("panel"); props.setTab("reino"); props.setPanelOpen(true); }}
                      aria-label={`Próximo passo: ${nextStep}. Tocar para abrir a trilha do reino${nextObjective ? `. Objetivo da coroa: ${nextObjective.title}` : ""}`}
                      className="min-w-0 truncate text-left">
                      <span className="font-black text-[var(--accent-bright)]">Próximo passo:</span>{" "}
                      {nextStep}
                    </button>
                    <button type="button" aria-label="Esconder o próximo passo da tela" onClick={() => setObjectiveHidden(true)}
                      className="-my-2 grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10">
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                )}
                {snap.threat && (
                  <div className="w-full rounded-2xl border border-[#e06a4a]/70 bg-[#5a1e12]/88 p-2 text-[#ffe9dc] shadow-lg backdrop-blur-md" role="alert">
                    <p className="flex items-center gap-1.5 text-[12.5px] font-bold leading-tight">
                      <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />
                      {threatById(snap.threat.id)?.name} em {snap.threat.daysLeft}d · força {snap.threat.strength} × defesa {defensePower(snap)}
                    </p>
                    <div className="mt-1.5 flex gap-1.5">
                      <button type="button" onClick={() => props.doAction((g) => fightThreat(g))}
                        className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-lg bg-[#b83a32] px-2 py-2 text-[12.5px] font-bold text-white">
                        <Swords className="h-3.5 w-3.5" aria-hidden /> Lutar
                      </button>
                      <button type="button" onClick={() => props.doAction((g) => payThreat(g))}
                        className="min-h-11 flex-1 rounded-lg bg-black/35 px-2 py-2 text-[12.5px] font-bold">
                        Pagar {Math.round(snap.threat.strength * 1.7)}
                      </button>
                      <button type="button" onClick={openInbox} aria-label="Ver detalhes na central de cartas"
                        className="grid min-h-11 min-w-11 place-items-center rounded-lg bg-black/35 px-2 py-2 text-[12.5px] font-bold">
                        <Bell className="h-4 w-4" aria-hidden />
                      </button>
                    </div>
                  </div>
                )}
                {snap.disaster && (
                  <div className="w-full rounded-2xl border border-[#e8a37a]/80 bg-[#5a2c12]/88 p-2 text-[#ffecd9] shadow-lg backdrop-blur-md" role="alert">
                    <p className="flex items-center gap-1.5 text-[12.5px] font-bold leading-tight">
                      <Flame className="h-4 w-4 shrink-0" aria-hidden />
                      {DISASTER_LABELS[snap.disaster.kind].name} · gravidade {snap.disaster.severity} · {snap.disaster.daysLeft}d
                    </p>
                    <button type="button" onClick={() => props.doAction((g) => respondDisaster(g))}
                      className="mt-1.5 min-h-11 w-full rounded-lg bg-[#b85c32] px-2 py-2 text-[12.5px] font-bold text-white"
                      aria-label={`Responder ao desastre: ${DISASTER_LABELS[snap.disaster.kind].name}`}>
                      {snap.disaster.kind === "incendio" ? "Apagar o fogo"
                        : snap.disaster.kind === "doenca" ? "Tratar e conter"
                        : "Sacos de areia"}
                    </button>
                  </div>
                )}
                {layer !== "nenhuma" && (
                  <div className="glass flex max-w-full items-center gap-1.5 rounded-full py-1.5 pl-3 pr-1.5 text-[11.5px] font-semibold">
                    <Layers className="h-4 w-4 shrink-0 text-[var(--accent-bright)]" aria-hidden />
                    <span className="truncate">
                      {layer === "fertilidade" && "Fertilidade: verde gorda · vermelho magra"}
                      {layer === "cobertura" && "Cobertura: azul água · dourado mercado · claro templo"}
                      {layer === "felicidade" && "Felicidade por casa: verde contente · vermelho sofrendo"}
                      {layer === "floresta" && "Floresta: verde de pé · âmbar raleou · muda brilha"}
                      {layer === "logistica" && "Logística: raio de abastecimento e estradas conectadas"}
                      {layer === "recursos" && "Recursos explorados: ◆ rocha · Fe ferro · Cu cobre · Au ouro · ✦ gemas · ♣ mata"}
                    </span>
                    <button type="button" aria-label="Desligar camada do mapa" onClick={() => setLayer("nenhuma")}
                      className="-my-2 grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10">
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                )}
              </div>

              {/* direita: um botão só de mapa (bússola) + minimapa recolhível.
                  Zoom é pinça/scroll/toque duplo — sem coluna ocupando a tela. */}
              <div className="absolute bottom-2 right-2 z-10 flex flex-col items-end gap-1.5">
                {minimapOpen && (
                  <button
                    type="button"
                    aria-label="Minimapa em pergaminho, com o não explorado em papel envelhecido: toque para abrir o mapa do mundo em tela cheia"
                    title="Mapa do mundo (J)"
                    className="minimap-btn glass relative overflow-hidden rounded-2xl p-0.5"
                    onClick={() => { closeFloating(); setJourneyOpen(true); }}
                  >
                    <canvas ref={minimapRef} width={248} height={168} className="block h-[52px] w-[76px] rounded-[14px] md:h-[66px] md:w-[96px] xl:h-[84px] xl:w-[124px]" aria-hidden />
                    <span className="absolute bottom-1 right-1 grid h-5 w-5 place-items-center rounded-md bg-black/60 text-[#ffe9b8]" aria-hidden>
                      <MapIcon className="h-3.5 w-3.5" />
                    </span>
                  </button>
                )}
                <button ref={mapAnchorRef} type="button" aria-haspopup="true" aria-expanded={mapMenuOpen}
                  aria-label={mapMenuOpen ? "Fechar menu do mapa" : "Abrir menu do mapa: zoom, camadas, som e foto"}
                  title="Mapa: zoom, camadas, som e foto"
                  onClick={() => {
                    if (mapMenuOpen) setMapMenuOpen(false);
                    else { closeFloating("map"); setMapMenuOpen(true); }
                  }}
                  className="glass grid h-11 w-11 place-items-center rounded-full">
                  <Compass className="h-5.5 w-5.5 text-[var(--accent-bright)]" aria-hidden />
                </button>
              </div>

              {/* dica só quando há ferramenta ou custo na mão */}
              {!pendingDraw && (drawInfo || (hintOpen && tool !== "mover")) && (
                <div className="glass absolute bottom-2 left-2 right-[76px] z-10 flex items-center gap-2 rounded-2xl py-2 pl-3 pr-1.5 text-[12.5px] font-semibold leading-snug md:left-1/2 md:right-auto md:max-w-[560px] md:-translate-x-1/2" role="status" aria-live="polite">
                  <span className="min-w-0 flex-1">
                    {drawInfo || (tool === "estrada" ? "Arraste a estrada — no rio vira ponte de madeira"
                      : tool === "cerca" ? "Arraste e feche o laço: cercado fechado recebe o rebanho (curral também cerca)"
                      : tool === "campo" ? "Arraste um retângulo em qualquer terra e solte para confirmar: você decide onde se planta"
                      : tool === "praca" ? "Arraste um retângulo para calçar a praça"
                      : tool === "desmatar" ? "Arraste sobre a mata para derrubar e ganhar madeira"
                      : tool === "reflorestar" ? "Arraste para plantar um bosque novo"
                      : tool.startsWith("zona-") ? `Arraste um retângulo: ${ZONE_LABELS[tool.slice(5) as ZoneKind].desc}`
                      : tool === "obra" ? `Toque no mapa onde levantar: ${buildingById(buildType)?.name ?? "obra"}`
                      : "Toque numa obra, campo, estrada, cerca ou praça sua para demolir")}
                  </span>
                  {!drawInfo && (
                    <button type="button" aria-label="Fechar dica" onClick={() => setHintOpen(false)}
                      className="-my-1.5 grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10">
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  )}
                </div>
              )}

              {/* confirmação do desenho: área, custo, motivo e os dois
                  botões — a prévia continua visível no mapa atrás */}
              {pendingDraw && (
                <section
                  className="confirm-bar glass-panel modal-in absolute bottom-2 left-2 right-[68px] z-20 p-3 md:left-1/2 md:right-auto md:w-[460px] md:-translate-x-1/2"
                  aria-label="Confirmar o desenho no mapa"
                >
                  <p className="text-[13.5px] font-black leading-snug">{pendingDraw.info}</p>
                  {pendingDraw.ok ? (
                    <p className="mt-0.5 text-[12.5px] font-semibold leading-snug text-[var(--parchment-dim)]">
                      ✓ Pode fazer aí. Confirmar, ou arraste de novo para ajustar o tamanho.
                    </p>
                  ) : (
                    <p className="mt-0.5 text-[12.5px] font-bold leading-snug text-[#ffb59a]" role="alert">
                      ⚠ {pendingDraw.reason} Arraste de novo para ajustar, ou cancele.
                    </p>
                  )}
                  <div className="mt-2.5 flex gap-2">
                    <button type="button" onClick={cancelPendingDraw}
                      aria-label="Cancelar o desenho e apagar a prévia"
                      className="btn-ghost flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-[13.5px] font-bold">
                      <X className="h-4 w-4" aria-hidden /> Cancelar
                    </button>
                    <button type="button" onClick={confirmPendingDraw} disabled={!pendingDraw.ok}
                      aria-label={pendingDraw.ok ? `Confirmar: ${pendingDraw.info}` : `Não dá para confirmar: ${pendingDraw.reason}`}
                      className="btn-play flex min-h-11 flex-[1.4] items-center justify-center gap-1.5 px-3 py-2.5 text-[13.5px]">
                      <Check className="h-4.5 w-4.5" aria-hidden /> Confirmar
                    </button>
                  </div>
                </section>
              )}

              {/* pesca da coroa */}
              {fishing && (
                <section
                  className="glass-panel modal-in absolute bottom-16 left-1/2 z-20 w-[min(380px,calc(100vw-24px))] -translate-x-1/2 p-3.5 md:bottom-6"
                  aria-label={`Pesca no ${fishing.spot.name}`}
                >
                  <div className="flex items-center gap-2">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[rgba(122,200,220,0.25)]">
                      <Fish className="h-5.5 w-5.5 text-[#a8e8f2]" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1 leading-tight">
                      <h3 className="font-display text-[15px] font-black capitalize">{fishing.spot.name}</h3>
                      <p className="text-[12px] font-semibold text-[var(--dim)]">
                        {Math.max(0, FISH_CASTS_PER_DAY - (snap.fishCastsToday ?? 0))} lançamentos restantes hoje
                        {snap.weather === "chuva" ? " · chuva boa para peixe" : ""}
                      </p>
                    </div>
                    <button type="button" aria-label="Guardar a vara e fechar a pesca" onClick={closeFishing}
                      className="btn-ghost grid h-11 w-11 shrink-0 place-items-center rounded-full">
                      <X className="h-5 w-5" aria-hidden />
                    </button>
                  </div>
                  {fishing.phase === "pronto" && (
                    <button type="button" onClick={castLine}
                      disabled={(snap.fishCastsToday ?? 0) >= FISH_CASTS_PER_DAY}
                      className="btn-royal mt-3 w-full rounded-2xl px-4 py-3 text-[15px]">
                      {(snap.fishCastsToday ?? 0) >= FISH_CASTS_PER_DAY ? "A vara descansou por hoje" : "Lançar a vara"}
                    </button>
                  )}
                  {fishing.phase === "esperando" && (
                    <p className="mt-3 flex items-center justify-center gap-2 rounded-2xl bg-black/28 px-4 py-3 text-[14px] font-bold" role="status">
                      <span className="animate-pulse">…</span> Esperando a mordida
                    </p>
                  )}
                  {fishing.phase === "mordida" && (
                    <button type="button" onClick={pullLine} autoFocus
                      className="mt-3 w-full animate-bounce rounded-2xl bg-[#d94f3d] px-4 py-3 text-[17px] font-black text-white shadow-lg"
                      aria-label="Mordeu! Puxar a linha agora">
                      ! Mordeu — puxar!
                    </button>
                  )}
                  {fishing.phase === "fisgando" && (
                    <div className="mt-3">
                      <div className="relative h-7 overflow-hidden rounded-full border border-black/40 bg-gradient-to-r from-[#5a7a8a] via-[#7fb8c8] to-[#5a7a8a]"
                        role="progressbar" aria-label="Força da fisgada: pare na zona verde, dourada é perfeita"
                        aria-valuenow={Math.round(fishing.marker)} aria-valuemin={0} aria-valuemax={100}>
                        <span className="absolute inset-y-0 rounded-full bg-[#6fbf4a]/85" style={{ left: "56%", width: "32%" }} aria-hidden />
                        <span className="absolute inset-y-0 rounded-full bg-[#f2c53a]" style={{ left: "67%", width: "10%" }} aria-hidden />
                        <span className="absolute inset-y-0 w-2 -translate-x-1/2 rounded-full bg-white shadow-[0_0_0_2px_rgba(0,0,0,0.45)]"
                          style={{ left: `${fishing.marker}%` }} aria-hidden />
                      </div>
                      <button type="button" onClick={hookFish} autoFocus
                        className="btn-royal mt-2.5 w-full rounded-2xl px-4 py-3 text-[15px]"
                        aria-label="Fisgar agora">
                        Fisgar!
                      </button>
                      <p className="mt-1.5 text-center text-[11.5px] font-semibold text-[var(--dim)]">
                        Verde fisga bem · dourado é peixão (e às vezes tesouro)
                      </p>
                    </div>
                  )}
                </section>
              )}
            </>
          )}
          {photo && (
            <div className="absolute inset-x-0 bottom-0 z-20 flex items-center justify-center gap-2 px-3 pb-safe pt-2">
              <div className="mb-3 flex max-w-[calc(100vw-1rem)] flex-wrap items-center justify-center gap-2 rounded-2xl border border-[rgba(199,154,63,0.5)] bg-[#2e2114]/70 p-2 backdrop-blur-md">
                {photoNote && (
                  <span className="w-full text-center text-[12px] font-bold text-[#ffe9b8]" role="status">{photoNote}</span>
                )}
                <button type="button" onClick={capturePhoto}
                  className="btn-royal flex items-center gap-2 rounded-xl px-4 py-2.5 font-bold"
                  aria-label="Capturar foto do reino em PNG">
                  <Camera className="h-5 w-5" aria-hidden /> Capturar PNG
                </button>
                <button type="button" aria-pressed={photoLabels} onClick={() => setPhotoLabels((v) => !v)}
                  className="btn-ghost flex items-center gap-1.5 rounded-xl px-3 py-2.5 text-sm font-semibold"
                  aria-label={photoLabels ? "Esconder nomes dos lugares" : "Mostrar nomes dos lugares"}>
                  {photoLabels ? <Eye className="h-4.5 w-4.5" aria-hidden /> : <EyeOff className="h-4.5 w-4.5" aria-hidden />}
                  Nomes
                </button>
                <button type="button" onClick={() => setPhoto(false)}
                  className="btn-ghost flex items-center gap-1.5 rounded-xl px-3 py-2.5 text-sm font-semibold"
                  aria-label="Sair do modo foto (Esc)">
                  <X className="h-4.5 w-4.5" aria-hidden /> Sair da foto
                </button>
              </div>
            </div>
          )}
          {buildMenuOpen && !photo && (
            <BuildMenu snap={snap} tool={tool} gridMode={gridMode} onCycleGrid={() => {
              const next = cycleGrid();
              props.pushToasts([`Grade de quadrados ${GRID_LABELS[next]} — preferência salva no aparelho.`]);
            }}
              onPick={pickBuilding} onPickTool={pickTool}
              onPhoto={() => { setBuildMenuOpen(false); enterPhoto(); }}
              onUndoDrawing={() => props.doAction((g) => undoLastDrawing(g))}
              onClose={() => setBuildMenuOpen(false)} />
          )}
          {props.selected && !photo && (
            <SelectionPanel {...props} snap={snap} agentInfo={agentInfo}
              onEnterCave={(caveId) => { closeFloating(); setCaveOpenId(caveId); }} />
          )}
        </div>

        {/* gaveta de governo (desktop): flutua sobre o mapa, recolhe no botão */}
        {props.panelOpen && !photo && (
          <aside className="gov-drawer panel-leather modal-in absolute bottom-2 right-2 top-2 z-50 hidden w-[min(396px,calc(100%-16px))] flex-col md:flex xl:w-[440px]" aria-label="Painel de governo">
            {tabNav}
            <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-1">{panel}</div>
          </aside>
        )}
      </div>

      {/* gaveta de governo (celular): folha sobre o mapa, acima da doca */}
      {props.panelOpen && !photo && (
        <section className="gov-drawer panel-leather modal-in absolute inset-x-2 bottom-[calc(62px+env(safe-area-inset-bottom))] z-50 flex max-h-[min(64dvh,calc(100dvh-176px))] flex-col md:hidden" aria-label="Painel de governo">
          {tabNav}
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 pb-3 pt-1">{panel}</div>
        </section>
      )}
      {/* doca enxuta do celular: cinco destinos, o resto vive na gaveta */}
      <nav className={`dock-nav panel-leather z-20 flex pb-safe md:hidden ${photo ? "hidden" : ""}`} aria-label="Atalhos do governo">
        {([
          ["reino", "Reino", Crown],
          ["terra", "Terra", Beef],
          ["mundo", "Mundo", Globe2],
        ] as [Tab, string, typeof Crown][]).map(([id, label, Icon]) => (
          <button key={id} type="button"
            aria-pressed={props.panelOpen && props.tab === id}
            aria-label={label}
            onClick={() => {
              if (props.panelOpen && props.tab === id) props.setPanelOpen(false);
              else { closeFloating("panel"); props.setTab(id); props.setPanelOpen(true); }
            }}
            className="btn-ghost relative flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 border-0 px-0 py-2 text-[11px] font-bold">
            <Icon className="h-5 w-5" aria-hidden />
            {label}
          </button>
        ))}
        <button type="button" onClick={openInbox}
          aria-label={`Central de cartas: ${props.unreadCount} não lidas`}
          className="btn-leather relative flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0 py-2 text-[11px] font-bold">
          <Bell className={`h-5 w-5 ${props.unreadCount > 0 ? "bell-wiggle text-[var(--accent-bright)]" : ""}`} aria-hidden />
          Cartas
          {props.unreadCount > 0 && (
            <span className="absolute right-[18%] top-0.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-[#c0392b] px-1 text-[10px] font-black text-white">
              {props.unreadCount > 99 ? "99+" : props.unreadCount}
            </span>
          )}
        </button>
        <button type="button"
          aria-pressed={props.panelOpen && !["reino", "terra", "mundo"].includes(props.tab)}
          aria-label="Mais seções do governo: decretos, leis, ciência, vizinhos, crônica e menu"
          onClick={() => {
            if (props.panelOpen && !["reino", "terra", "mundo"].includes(props.tab)) props.setPanelOpen(false);
            else { closeFloating("panel"); props.setTab("menu"); props.setPanelOpen(true); }
          }}
          className="btn-ghost relative flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 border-0 px-0 py-2 text-[11px] font-bold">
          <Home className="h-5 w-5" aria-hidden />
          Mais
          {snap.decreePoints > 0 && (
            <span className="absolute right-[18%] top-0.5 rounded-full bg-[var(--accent)] px-1.5 text-[10px] font-black text-[var(--on-accent)]">{snap.decreePoints}</span>
          )}
        </button>
      </nav>

      {/* mapa grande estilo JourneyMap */}
      {journeyOpen && (
        <JourneyMap
          snap={snap}
          view={rendererRef.current ? rendererRef.current.viewportWorld() : null}
          onClose={() => setJourneyOpen(false)}
          onGo={(x, y) => {
            setJourneyOpen(false);
            const r = rendererRef.current;
            if (r) r.centerOn(x, y, Math.max(r.camera.zoom, r.homeZoom()));
          }}
          doAction={props.doAction}
        />
      )}

      {caveOpenId && !photo && (
        <CaveInterior snap={snap} caveId={caveOpenId} doAction={props.doAction}
          onClose={() => setCaveOpenId(null)} />
      )}
      {(() => {
        const autoSummary = !photo && !snap.pendingEvent && !caveOpenId
          ? seasonSummaryUI(snap) : null;
        const summary = seasonCardManual ? seasonSummaryUI(snap, true) : autoSummary;
        const show = summary !== null && (seasonCardManual
          || (!seasonOptOut && summary.key !== seasonDismissedKey));
        if (!show || !summary) return null;
        return (
          <SeasonSummaryCard summary={summary} snap={snap}
            onDismiss={(dontShowAgain) => {
              setSeasonCardManual(false);
              setSeasonDismissedKey(summary.key);
              try { localStorage.setItem("maloria-resumo-visto", summary.key); } catch { /* vale na visita */ }
              if (dontShowAgain) {
                setSeasonOptOut(true);
                try { localStorage.setItem("maloria-resumo-estacao-off", "1"); } catch { /* vale na visita */ }
              }
              props.doAction((g) => { callFase2("dismissSeasonSummary", g); return ""; });
            }} />
        );
      })()}

      {/* modais */}
      {!photo && snap.pendingEvent && <EventModal {...props} snap={snap} />}
      {!photo && snap.gameOver && !snap.continueSandbox && <GameOverModal {...props} snap={snap} />}
    </div>
  );
}

// ------------------------------------------------------- menu de construção
const BUILDING_ICONS: Record<string, typeof Hammer> = {
  casa: Home, poco: Droplets, celeiro: Wheat, curral: Fence, lenhadora: Axe,
  armazem: Package, mercado: Store, oficina: Hammer, padaria: Wheat,
  pedreira: Mountain, serraria: TreePine, quartel: Shield, templo: Church,
  moinho: Wind, canais: Droplets, cervejaria: Beer, taverna: Beer,
  muralha: Shield, torre: Eye, biblioteca: BookOpen, porto: Ship,
  hospital: Heart, queijaria: Egg, ferraria: ThermometerSun, tecelagem: Flower2,
  aqueduto: Droplets, estufa: Sprout, farol: Sun,
  espantalho: Sun, composteira: Leaf, colmeia: Sparkles, "caixa-entregas": Mail,
  forja: Anvil, fundicao: Flame, fazenda: Wheat, "fazenda-galpao": Wheat, joalheria: Gem, lapidacao: Gem,
  estabulo: Beef, "torre-vigia": Eye,
  "barril-chuva": CloudRain, "cisterna-chuva": Droplets, patio: Package,
  "centro-treinamento": Swords, "praca-fonte": Waves, escola: GraduationCap,
  "portao-muralha": Shield,
};
function BuildMenu(props: {
  snap: GameState; tool: ToolId; gridMode: GridMode; onCycleGrid: () => void;
  onPick: (type: string) => void; onPickTool: (id: ToolId) => void;
  onPhoto: () => void; onClose: () => void;
  onUndoDrawing: () => void;
}) {
  const { snap } = props;
  const [cat, setCat] = useState<string>("moradia");
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  // era necessária da obra: `tier` clássico ou o `minTier` novo do def
  // (leitura defensiva enquanto o engine evolui a cadeia do ferreiro)
  const requiredTier = (b: (typeof BUILDINGS)[number]) =>
    Math.max(b.tier, (b as { minTier?: number }).minTier ?? 0);
  // categoria/era: liberadas primeiro, depois as próximas eras em ordem —
  // no celular a obra útil aparece sem rolar por cima das bloqueadas
  const list = BUILDINGS.filter((b) => q
    ? b.name.toLowerCase().includes(q) || b.desc.toLowerCase().includes(q)
      // "barril" acha "Barris de chuva": radical curto casa singular/plural
      || (q.length >= 4 && (b.name.toLowerCase().includes(q.slice(0, 5)) || b.desc.toLowerCase().includes(q.slice(0, 5))))
    : b.cat === cat)
    .slice()
    .sort((a, b) =>
      Number(snap.tier < requiredTier(a)) - Number(snap.tier < requiredTier(b))
      || requiredTier(a) - requiredTier(b));
  return (
    <section
      className="floating-popover glass-panel modal-in absolute inset-x-2 bottom-2 z-40 max-h-[min(76%,calc(100dvh-190px))] overflow-y-auto p-3 scroll-thin md:inset-x-auto md:left-2 md:max-h-[74%] md:w-[500px] xl:w-[560px]"
      aria-label="Menu de construção"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="font-display flex items-center gap-2 font-bold">
          <Hammer className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> Construir onde quiser
        </h3>
        <button type="button" aria-label="Fechar menu de construção" onClick={props.onClose} className="btn-ghost grid h-11 w-11 shrink-0 place-items-center rounded-lg">
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <p className="mb-2 text-[12.5px] text-[var(--dim)]">
        Madeira {fmt(snap.wood)} · pedra {fmt(snap.stone)} · ferro {fmt(snap.iron)} · ouro {fmt(snap.gold)} ·
        construtores {snap.jobs.construtores}. Escolha e toque no mapa onde a obra sobe.
        Estrada sobre o rio vira <strong className="text-[var(--parchment)]">ponte de madeira</strong> (madeira + pedra dos pilares).
        Com a <strong className="text-[var(--parchment)]">grade</strong> ligada (tecla G), obra e traço encaixam nos cruzamentos: rua reta, bairro alinhado.
      </p>
      <div className="mb-2.5 flex gap-1.5">
        <label className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dim)]" aria-hidden />
          <input aria-label="Buscar obra pelo nome" placeholder="Buscar obra: poço, mercado, muralha…"
            value={query} onChange={(e) => setQuery(e.target.value)}
            className="min-h-11 w-full rounded-xl border border-[var(--border)] bg-black/30 py-2.5 pl-8 pr-3 text-base text-[var(--text)] outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent-bright)]" />
        </label>
        <button type="button" onClick={props.onUndoDrawing}
          disabled={(snap.drawings ?? []).length === 0}
          className="btn-ghost flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-2 text-[12px] font-bold"
          aria-label="Desfazer o último traço (estrada, cerca ou praça), com reembolso de metade do material">
          <Undo2 className="h-4 w-4" aria-hidden /> Desfazer traço
        </button>
      </div>
      <h4 className="font-display mb-1.5 text-[12px] font-bold uppercase tracking-wide text-[var(--parchment-dim)]">
        Ferramentas da terra
      </h4>
      <div className="mb-3 grid grid-cols-5 gap-1.5" role="group" aria-label="Ferramentas do mapa">
        {MAP_TOOLS.map(([id, Icon, label, title]) => (
          <button
            key={id} type="button" aria-label={title} title={title}
            aria-pressed={props.tool === id}
            onClick={() => props.onPickTool(id)}
            className="btn-ghost flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-2xl px-0.5 py-2.5 text-center text-[11px] font-bold leading-tight"
          >
            <Icon className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> {label}
          </button>
        ))}
        <button
          type="button" aria-pressed={props.gridMode !== "desligada"}
          aria-label={`Grade de quadrados ${GRID_LABELS[props.gridMode]}. Toque para trocar: sempre ligada, só ao construir ou desligada (tecla G)`}
          title="Grade de quadrados (tecla G gira)"
          onClick={props.onCycleGrid}
          className="btn-ghost flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-2xl px-0.5 py-2.5 text-center text-[11px] font-bold leading-tight"
        >
          <Grid3x3 className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden />
          Grade {props.gridMode === "sempre" ? "sempre" : props.gridMode === "construir" ? "ao construir" : "desligada"}
        </button>
        <button
          type="button" aria-label="Modo foto: esconder a interface e capturar o reino"
          title="Modo foto"
          onClick={props.onPhoto}
          className="btn-ghost flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-2xl px-0.5 py-2.5 text-center text-[11px] font-bold leading-tight"
        >
          <Camera className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> Foto
        </button>
      </div>
      <h4 className="font-display mb-1.5 text-[12px] font-bold uppercase tracking-wide text-[var(--parchment-dim)]">
        Obras
      </h4>
      <div className="mb-2.5 flex flex-wrap gap-1.5" role="group" aria-label="Categorias de construção">
        {BUILDING_CATS.map((c) => {
          const inCat = BUILDINGS.filter((b) => b.cat === c.id);
          const open = inCat.filter((b) => snap.tier >= requiredTier(b)).length;
          return (
            <button key={c.id} type="button" aria-pressed={cat === c.id} onClick={() => setCat(c.id)}
              aria-label={`${c.name}: ${open} de ${inCat.length} obras liberadas na era ${tierName(snap)}`}
              className="btn-ghost min-h-11 rounded-full px-3.5 py-2.5 text-[13px] font-bold">
              {c.name} <span className="opacity-70">{open}/{inCat.length}</span>
            </button>
          );
        })}
      </div>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {list.map((b) => {
          const Icon = BUILDING_ICONS[b.id] ?? Hammer;
          const era = requiredTier(b);
          const locked = snap.tier < era;
          const afford = snap.gold >= b.cost.gold && snap.wood >= b.cost.wood &&
            snap.stone >= b.cost.stone && snap.iron >= (b.cost.iron ?? 0);
          const missing = [
            snap.wood < b.cost.wood ? `faltam ${Math.ceil(b.cost.wood - snap.wood)} madeira` : "",
            snap.stone < b.cost.stone ? `faltam ${Math.ceil(b.cost.stone - snap.stone)} pedra` : "",
            snap.iron < (b.cost.iron ?? 0) ? `faltam ${Math.ceil((b.cost.iron ?? 0) - snap.iron)} ferro` : "",
            snap.gold < b.cost.gold ? `faltam ${Math.ceil(b.cost.gold - snap.gold)} ouro` : "",
          ].filter(Boolean).join(" · ");
          const count = snap.buildings.filter((x) => x.type === b.id && x.built >= 1).length;
          const building = snap.buildings.filter((x) => x.type === b.id && x.built < 1).length;
          return (
            <button key={b.id} type="button" disabled={locked}
              onClick={() => props.onPick(b.id)}
              className={`btn-ghost rounded-2xl p-2.5 text-left ${locked ? "opacity-55 saturate-50" : ""}`}
              aria-label={locked
                ? `${b.name}: bloqueado, libera ao virar ${TIERS[era]?.name} (amplie a Casa Central para ${CENTRAL_LEVELS[era]?.name})`
                : `Construir ${b.name}: tocar no mapa onde levantar`}>
              <span className="flex items-center gap-2">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-black/35">
                  <Icon className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-display text-sm font-bold">
                    {locked ? "🔒 " : ""}{b.name}{count > 0 ? ` · ${count}` : ""}{building > 0 ? ` · ${building} em obra` : ""}
                  </span>
                  <span className={`block text-[11.5px] font-semibold ${!locked && !afford ? "text-[#e8a37a]" : "text-[var(--parchment-dim)]"}`}>
                    {locked
                      ? `🔒 Libera ao virar ${TIERS[era]?.name} · ${b.cost.wood} mad · ${b.cost.stone} pedra${b.cost.iron ? ` · ${b.cost.iron} ferro` : ""} · ${b.cost.gold} ouro`
                      : `${b.cost.wood} mad · ${b.cost.stone} pedra${b.cost.iron ? ` · ${b.cost.iron} ferro` : ""} · ${b.cost.gold} ouro · ~${b.days}d${afford ? " · dá pra fazer ✓" : ` · ${missing}`}`}
                  </span>
                </span>
              </span>
              <span className="mt-1.5 block text-[12px] leading-snug text-[var(--dim)]">{b.desc}</span>
            </button>
          );
        })}
        {list.length === 0 && (
          <p className="py-4 text-center text-sm text-[var(--dim)]">Nenhuma obra com “{query}”. Tente “casa”, “poço” ou “mercado”.</p>
        )}
      </div>
      <p className="mt-2.5 text-[11.5px] leading-snug text-[var(--dim)]">
        Atalhos: B menu · M mover · P campo · E estrada/ponte · C cerca · Q praça · D desmatar ·
        F plantar mata · X demolir · L camadas do mapa · espaço pausa · 1–5 velocidade · Ctrl+S salva · clique direito cancela a ferramenta.
        O começo da estrada encaixa na Casa Central e em estradas existentes.
      </p>
    </section>
  );
}

function ResourceChip(props: { icon: typeof Coins; label: string; value: string; warn?: boolean; secondary?: boolean }) {
  return (
    <span
      className={`resource-chip ${props.secondary ? "hidden sm:flex" : "flex"} shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-[12.5px] font-semibold ${
        props.warn ? "bg-[#7a2c14]/70 text-[#ffd9c9]" : "bg-black/25 text-[var(--parchment)]"
      }`}
      title={props.label}
      aria-label={`${props.label}: ${props.value}`}
    >
      <props.icon className="h-3.5 w-3.5 text-[var(--accent-bright)]" aria-hidden />
      {props.value}
    </span>
  );
}

// ------------------------------------------------------------- seleção no mapa
function NeedsList(props: { needs: string[]; okText: string }) {
  if (props.needs.length === 0) {
    return <p className="mt-2 rounded-xl bg-black/25 px-3 py-2 text-[13px] font-semibold text-[var(--hope)]">✓ {props.okText}</p>;
  }
  return (
    <div className="mt-2 rounded-xl bg-black/25 px-3 py-2">
      <p className="text-[12px] font-black uppercase tracking-wide text-[#e8a37a]">O que falta aqui</p>
      <ul className="mt-1 space-y-1 text-[13px] leading-snug">
        {props.needs.map((n) => <li key={n}>• {n}</li>)}
      </ul>
    </div>
  );
}

// A Ilha Longínqua é a última região: checklist do que falta para o
// desembarque final (Capital, porto, navegação e o continente fundado).
function IslandChecklist(props: { snap: GameState }) {
  const access = islandAccess(props.snap);
  if (access.ok) {
    return (
      <p className="mt-2 flex items-center gap-1.5 rounded-xl bg-black/25 px-3 py-2 text-[13px] font-bold text-[var(--hope)]">
        <Ship className="h-4 w-4 shrink-0" aria-hidden />
        A rota está aberta: os navios já alcançam a Ilha Longínqua.
      </p>
    );
  }
  return (
    <div className="mt-2 rounded-xl bg-black/25 px-3 py-2.5">
      <p className="flex items-center gap-1.5 text-[13px] font-black text-[var(--accent-bright)]">
        <Lock className="h-4 w-4 shrink-0" aria-hidden />
        Última região do jogo — longe da terra firme, só se chega por último:
      </p>
      <ul className="mt-1.5 space-y-1 text-[13px]">
        {access.reqs.map((r) => (
          <li key={r.label} className={`flex items-start gap-1.5 ${r.done ? "text-[var(--hope)]" : "text-[var(--dim)]"}`}>
            {r.done
              ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              : <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />}
            <span>{r.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}


// ------------------------------------------------- fase 2: componentes
function WeatherIcon({ kind, className = "h-4 w-4" }: { kind: WeatherKind; className?: string }) {
  switch (kind) {
    case "chuva": return <CloudRain className={`${className} text-[#8ac8e8]`} aria-hidden />;
    case "neve": return <CloudSnow className={`${className} text-[#eaf4fc]`} aria-hidden />;
    case "neblina": return <CloudFog className={`${className} text-[#cfd8d2]`} aria-hidden />;
    case "vento": return <Wind className={`${className} text-[#e8dcc0]`} aria-hidden />;
    case "calor": return <ThermometerSun className={`${className} text-[#e8a37a]`} aria-hidden />;
    case "nublado": return <Cloud className={`${className} text-[#d8c096]`} aria-hidden />;
    case "muda": return <CloudSun className={`${className} text-[var(--parchment-dim)]`} aria-hidden />;
    default: return <Sun className={`${className} text-[#f7c948]`} aria-hidden />;
  }
}

// Previsão de 3 dias na HUD: celular em faixa enxuta sob a barra,
// tablet/PC como chip no mesmo estilo do clima. Toque abre o detalhe
// (com o nível do rio); cheia vira aviso discreto, nunca popup.
function ForecastStrip(props: {
  snap: GameState; variant: "row" | "chip";
  onOpen: (anchor: HTMLElement) => void;
}) {
  const days = forecastUI(props.snap);
  const river = riverUI(props.snap);
  const label = `Previsão de 3 dias: ${days.map((d) => `${d.when} ${d.label.toLowerCase()}`).join(", ")}. ${river.label}. Tocar para detalhes do céu e do rio`;
  if (props.variant === "row") {
    return (
      <button type="button" onClick={(e) => props.onOpen(e.currentTarget)}
        aria-label={label} title="Previsão de 3 dias e nível do rio"
        className="mt-1 flex w-full items-center gap-1 rounded-full bg-black/30 px-2 py-1 md:hidden">
        <span className="shrink-0 text-[10px] font-black uppercase tracking-wide text-[var(--parchment-dim)]">Previsão</span>
        {days.map((d) => (
          <span key={d.when} className="flex min-w-0 flex-1 items-center justify-center gap-1 text-[11px] font-bold">
            <WeatherIcon kind={d.kind} className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{d.when} · {d.label}</span>
          </span>
        ))}
        {river.alert && (
          <span className="flex shrink-0 items-center gap-0.5 text-[11px] font-black text-[#ffc9a8]">
            <Waves className="h-3.5 w-3.5" aria-hidden /> {river.label}
          </span>
        )}
      </button>
    );
  }
  return (
    <button type="button" onClick={(e) => props.onOpen(e.currentTarget)}
      aria-label={label} title="Previsão de 3 dias e nível do rio"
      className="hidden shrink-0 items-center gap-2.5 rounded-full bg-black/30 px-3 py-1 md:flex">
      {days.map((d) => (
        <span key={d.when} className="flex items-center gap-1 text-[11.5px] font-bold leading-tight">
          <WeatherIcon kind={d.kind} className="h-4 w-4" />
          <span className="hidden xl:inline">{d.when}</span>
          <span>{d.label}</span>
        </span>
      ))}
      {river.alert && (
        <span className="flex items-center gap-1 text-[11.5px] font-black text-[#ffc9a8]">
          <Waves className="h-4 w-4" aria-hidden /> {river.label}
        </span>
      )}
    </button>
  );
}

function ForecastDetail(props: { snap: GameState; onClose: () => void }) {
  const { snap } = props;
  const days = forecastUI(snap);
  const river = riverUI(snap);
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 px-0.5 font-display text-[13px] font-black uppercase tracking-wide">
          <CloudSun className="h-4 w-4 text-[var(--accent-bright)]" aria-hidden /> Previsão de 3 dias
        </h3>
        <button type="button" aria-label="Fechar a previsão" onClick={props.onClose}
          className="btn-ghost grid h-11 w-11 shrink-0 place-items-center rounded-full">
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <div className="grid grid-cols-3 gap-1.5" role="list" aria-label="Céu dos próximos três dias">
        {days.map((d) => (
          <div key={d.when} role="listitem" className="rounded-2xl bg-black/25 px-2 py-2.5 text-center">
            <p className="text-[10.5px] font-black uppercase tracking-wide text-[var(--parchment-dim)]">{d.when}</p>
            <p className="mt-1 flex justify-center"><WeatherIcon kind={d.kind} className="h-6 w-6" /></p>
            <p className="mt-0.5 text-[12.5px] font-black leading-tight">{d.label}</p>
          </div>
        ))}
      </div>
      <p className="mt-2 px-0.5 text-[12px] font-medium leading-snug text-[var(--dim)]">
        {days[0]?.effect ?? WEATHER_LABELS[snap.weather]?.effect} {forecast(snap)}.
      </p>
      <div className="mt-2.5 rounded-2xl bg-black/25 p-3" aria-label={`Nível do rio: ${river.label}, ${Math.round(river.level * 100)} por cento`}>
        <p className="flex items-center gap-1.5 text-[13px] font-black">
          <Waves className={`h-4.5 w-4.5 ${river.alert ? "text-[#ffc9a8]" : "text-[#8ac8e8]"}`} aria-hidden />
          {river.label}
          <span className="ml-auto text-[12px] font-bold text-[var(--parchment-dim)]">{Math.round(river.level * 100)}%</span>
        </p>
        <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-black/45">
          <div className={`h-full rounded-full transition-all ${river.flood ? "bg-[#e06a4a]" : river.alert ? "bg-[#e8a37a]" : "bg-[var(--water)]"}`}
            style={{ width: `${Math.round(river.level * 100)}%` }} />
        </div>
        <p className="mt-1.5 text-[12px] leading-snug text-[var(--dim)]">{river.note}</p>
        {river.alert && (
          <p className="mt-1 text-[12px] font-bold leading-snug text-[#ffc9a8]">
            Aviso discreto da coroa: sem popup, só esta previsão e uma carta no sino se a cheia apertar.
          </p>
        )}
      </div>
    </div>
  );
}

// Ação da fase 2 com resultado capturado (a fila do sim pode atrasar
// alguns ms): o painel mostra o retorno sem depender de popup.
function runFase2Action(
  doAction: (fn: (g: GameState) => string) => void,
  fn: (g: GameState) => unknown,
  fallback: string,
  onResult: (msg: string) => void,
) {
  let captured: string | null = null;
  doAction((g) => {
    captured = fase2Message(fn(g), fallback);
    return captured;
  });
  const check = () => { if (captured) onResult(captured); };
  check();
  window.setTimeout(check, 350);
  window.setTimeout(check, 1100);
}

// Caverna por dentro: tela própria no design da casa — interior escuro,
// luz de tocha (CSS), veios com as cores reais dos minérios, morcegos
// leves. Um contorno só; fecha com X, Esc ou toque fora, sempre.
function CaveInterior(props: {
  snap: GameState; caveId: string;
  doAction: (fn: (g: GameState) => string) => void;
  onClose: () => void;
}) {
  const { snap, caveId } = props;
  const cave = caveUI(snap, caveId);
  const [depth, setDepth] = useState(1);
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") props.onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props]);
  const extract = () => {
    if (busy) return;
    setBusy(true);
    setResult("");
    runFase2Action(
      props.doAction,
      (g) => callFase2("caveExpedition", g, caveId, depth),
      fase2Has("caveExpedition")
        ? "A expedição voltou de mãos vazias desta vez."
        : "Os mineiros ainda não desceram: a expedição de caverna chega com a próxima leva do reino.",
      (msg) => { setResult(msg); setBusy(false); },
    );
    window.setTimeout(() => setBusy(false), 1400);
  };
  const batPath = "M2 10 Q7 2 12 8 Q15 4 18 8 Q23 2 28 10 Q22 9 19 13 Q15 10 11 13 Q8 9 2 10 Z";
  return (
    <div className="fixed inset-0 z-[58] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={`Interior de ${cave.name}`}>
      <button type="button" aria-label="Sair da caverna" onClick={props.onClose}
        className="absolute inset-0 cursor-default bg-[#1c120a]/70 backdrop-blur-[2px]" />
      <section className="cave-panel panel-leather modal-in relative flex max-h-[calc(100dvh-1rem)] w-[min(560px,calc(100vw-1rem))] flex-col overflow-hidden">
        <div className="cave-scene" aria-hidden>
          <span className="cave-stalactite" style={{ left: "6%", height: 54 }} />
          <span className="cave-stalactite" style={{ left: "22%", height: 34 }} />
          <span className="cave-stalactite" style={{ left: "47%", height: 66 }} />
          <span className="cave-stalactite" style={{ left: "70%", height: 40 }} />
          <span className="cave-stalactite" style={{ left: "88%", height: 58 }} />
          <span className="cave-glow" />
          <span className="cave-torch"><span className="cave-flame" /></span>
          {cave.veins.map((vein, i) => (
            <span key={`${vein.oreId}-${i}`} className="cave-gem"
              style={{
                left: `${24 + (i * 17) % 62}%`,
                bottom: `${16 + (i * 23) % 44}%`,
                background: vein.color,
                boxShadow: `0 0 10px 2px ${vein.accent}, inset 0 0 0 2px ${vein.accent}`,
              }} />
          ))}
          {[0, 1, 2].map((i) => (
            <svg key={i} className="cave-bat" style={{ animationDelay: `${i * 2.7}s`, top: `${14 + i * 13}%` }}
              viewBox="0 0 30 16" aria-hidden>
              <path d={batPath} fill="#2a1c12" />
            </svg>
          ))}
          <span className="cave-floor" />
        </div>
        <div className="scroll-thin min-h-0 overflow-y-auto p-4">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <h3 className="font-display flex items-center gap-2 text-lg font-black leading-tight">
                <Mountain className="h-5 w-5 shrink-0 text-[var(--accent-bright)]" aria-hidden /> {cave.name}
              </h3>
              <p className="mt-0.5 text-[12.5px] leading-snug text-[var(--dim)]">
                {cave.note ?? "Ar frio, eco fundo e o brilho das pedras na parede. A tocha manda até onde a coroa enxerga."}
              </p>
            </div>
            <button type="button" aria-label="Sair da caverna" onClick={props.onClose}
              className="btn-ghost grid h-11 w-11 shrink-0 place-items-center rounded-full">
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>
          {(cave.cooldownDaysLeft > 0 || cave.extracted > 0) && (
            <p className="mt-2 rounded-xl bg-black/25 px-3 py-2 text-[12.5px] font-semibold leading-snug" role="status">
              {cave.cooldownDaysLeft > 0
                ? `A caverna está descansando: escoramentos assentam em ${cave.cooldownDaysLeft} dia(s).`
                : `Já saíram ${cave.extracted} pedra(s) daqui para o estoque do reino.`}
            </p>
          )}
          <p className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[12px] font-bold" aria-label="Veios visíveis na parede">
            <Gem className="h-4 w-4 text-[var(--accent-bright)]" aria-hidden /> Veios na parede:
            {cave.veins.map((vein, i) => (
              <span key={`${vein.oreId}-${i}`} className="inline-flex items-center gap-1 rounded-full bg-black/30 px-2 py-0.5">
                <span className="inline-block h-2.5 w-2.5 rounded-[3px] border border-black/50"
                  style={{ background: vein.color, boxShadow: `inset 0 0 0 1.5px ${vein.accent}` }} aria-hidden />
                {vein.name}
              </span>
            ))}
          </p>
          <div className="mt-3 grid grid-cols-3 gap-1.5" role="group" aria-label="Profundidade da expedição">
            {cave.depths.map((d) => (
              <button key={d.depth} type="button" aria-pressed={depth === d.depth}
                onClick={() => setDepth(d.depth)}
                aria-label={`Profundidade ${d.depth}, ${d.label}: ${d.risk}. ${d.reward}`}
                className={`btn-ghost rounded-2xl px-2 py-2.5 text-left ${depth === d.depth ? "speed-option-active" : ""}`}>
                <span className="block text-[13px] font-black leading-tight">{d.depth} · {d.label}</span>
                <span className="mt-0.5 block text-[11px] font-semibold leading-snug opacity-90">{d.risk}</span>
                <span className="mt-0.5 block text-[11px] leading-snug opacity-75">{d.reward}</span>
                <span className="mt-0.5 block text-[11px] font-bold leading-snug opacity-90">
                  {d.depth === 1 ? "2 mineiros" : d.depth === 2 ? "4 mineiros · Cidade" : "6 mineiros · Cidade"}
                </span>
              </button>
            ))}
          </div>
          {result && (
            <p className="mt-3 rounded-2xl bg-black/30 px-3 py-2.5 text-[13px] font-semibold leading-snug" role="status">
              {result}
            </p>
          )}
          <div className="mt-3 flex gap-2 pb-safe">
            <button type="button" onClick={extract} disabled={busy || cave.cooldownDaysLeft > 0}
              aria-label={`Extrair na profundidade ${depth} de ${cave.name}`}
              className="btn-play flex min-h-11 flex-[1.5] items-center justify-center gap-2 px-4 py-3 text-[14px] disabled:opacity-60">
              <Pickaxe className="h-5 w-5" aria-hidden /> {busy ? "Descendo…" : cave.cooldownDaysLeft > 0 ? `Descansando · ${cave.cooldownDaysLeft}d` : `Extrair · profundidade ${depth}`}
            </button>
            <button type="button" onClick={props.onClose}
              aria-label="Sair da caverna e voltar ao mapa"
              className="btn-ghost flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl px-4 py-3 text-[14px] font-bold">
              <DoorOpen className="h-5 w-5" aria-hidden /> Sair
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

// Resumo da estação: cartão bonito ao virar a estação, dispensável,
// nunca trava o jogo (o tempo segue andando atrás dele).
function SeasonSummaryCard(props: {
  summary: SeasonSummaryUI; snap: GameState;
  onDismiss: (dontShowAgain: boolean) => void;
}) {
  const [dontShow, setDontShow] = useState(false);
  const SeasonIcon = SEASON_ICONS[props.snap.season] ?? Flower2;
  return (
    <div className="fixed inset-0 z-[58] flex items-end justify-center sm:items-center" role="dialog" aria-label={props.summary.title}>
      <button type="button" aria-label="Fechar o resumo da estação" onClick={() => props.onDismiss(dontShow)}
        className="absolute inset-0 cursor-default bg-black/45" />
      <section className="season-card panel-leather modal-in relative max-h-[calc(100dvh-1rem)] w-[min(520px,calc(100vw-1rem))] overflow-y-auto p-4 scroll-thin">
        <div className="flex items-start gap-3">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-black/30">
            <SeasonIcon className="h-6 w-6" style={{ color: SEASON_ICON_COLORS[props.snap.season] ?? "#e8c476" }} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-lg font-black leading-tight">{props.summary.title}</h3>
            {props.summary.subtitle && (
              <p className="text-[12.5px] font-semibold text-[var(--parchment-dim)]">{props.summary.subtitle}</p>
            )}
          </div>
          <button type="button" aria-label="Fechar o resumo da estação" onClick={() => props.onDismiss(dontShow)}
            className="btn-ghost grid h-11 w-11 shrink-0 place-items-center rounded-full">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <ul className="mt-3 space-y-1.5">
          {props.summary.lines.map((line, i) => (
            <li key={i} className="rounded-xl bg-black/25 px-3 py-2 text-[13px] font-semibold leading-snug">{line}</li>
          ))}
        </ul>
        <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl bg-black/20 px-3 py-2 text-[13px] font-bold">
          <input type="checkbox" checked={dontShow} onChange={(e) => setDontShow(e.target.checked)}
            aria-label="Não mostrar o resumo da estação de novo" className="h-5 w-5 shrink-0" />
          Não mostrar de novo nas próximas estações
        </label>
        <button type="button" onClick={() => props.onDismiss(dontShow)}
          aria-label="Continuar governando e fechar o resumo da estação"
          className="btn-play mt-2.5 flex min-h-11 w-full items-center justify-center gap-2 px-4 py-3 text-[14px]">
          <Check className="h-5 w-5" aria-hidden /> Continuar governando
        </button>
      </section>
    </div>
  );
}

// Guarda viva: recrutas/soldados/guardas reais, força de patrulha,
// recrutar e enviar batedor. Usado no centro de treinamento/quartel
// e na aba Reino.
function TrainingPanel(props: {
  snap: GameState;
  doAction: (fn: (g: GameState) => string) => void;
  notify: (texts: string[]) => void;
}) {
  const { snap, doAction } = props;
  const guard = guardUI(snap);
  const hasCenter = snap.buildings.some((b) =>
    (b.type === "centro-treinamento" || b.type === "quartel") && b.built >= 1);
  const recruit = (n: number) => {
    runFase2Action(doAction,
      (g) => callFase2("recruitSoldiers", g, n),
      fase2Has("recruitSoldiers")
        ? "Ninguém se apresentou ao recrutamento desta vez."
        : "Sem centro de treinamento pronto, ninguém treina: levante um (ou um quartel) e volte.",
      (msg) => props.notify([msg]));
  };
  const scout = () => {
    runFase2Action(doAction,
      (g) => callFase2("dispatchScout", g),
      fase2Has("dispatchScout")
        ? "O batedor saiu pela estrada; a carta conta o que ele viu."
        : "Nenhum batedor partiu ainda: o envio chega com a próxima leva do reino.",
      (msg) => props.notify([msg]));
  };
  const rankCells: [string, number][] = [
    ["Recrutas", guard.recruits],
    ["Soldados", guard.soldiers],
    ["Guardas reais", guard.guards],
    ...(guard.veterans !== undefined ? [["Veteranos", guard.veterans] as [string, number]] : []),
  ];
  return (
    <div className="mt-3 rounded-2xl bg-black/25 p-3" aria-label="Guarda do reino: recrutas, soldados, guardas e patrulha">
      <p className="flex items-center gap-1.5 text-[13px] font-black">
        <Shield className="h-4.5 w-4.5 text-[var(--accent-bright)]" aria-hidden />
        Guarda do reino
        <span className="ml-auto text-[12px] font-bold text-[var(--parchment-dim)]">
          patrulha {guard.patrol} · {guard.patrolLabel}
        </span>
      </p>
      <div className={`mt-2 grid gap-1.5 ${rankCells.length > 3 ? "grid-cols-4" : "grid-cols-3"}`}>
        {rankCells.map(([label, value]) => (
          <div key={label} className="rounded-xl bg-black/30 px-2 py-2 text-center">
            <p className="font-display text-[16px] font-black leading-tight">{value}</p>
            <p className="text-[10.5px] font-bold uppercase tracking-wide text-[var(--parchment-dim)]">{label}</p>
          </div>
        ))}
      </div>
      <p className="mt-1.5 text-[12px] leading-snug text-[var(--dim)]">
        Capacidade da guarda: {guard.cap}. Defesa total {defensePower(snap)}.
        Recrutar custa 10 ouro, 8 de comida e uma arma da forja por pessoa (exige Vila e gente ociosa).
        {hasCenter
          ? " O centro treina recruta até virar soldado; guarda boa segura ladrão e batedor vizinho."
          : " Sem centro de treinamento (ou quartel) pronto, o recrutamento fica esperando obra."}
      </p>
      {asArray((snap as unknown as Fase2Record).scouts).length > 0 && (
        <ul className="mt-1.5 space-y-0.5 text-[12px] font-semibold text-[var(--parchment-dim)]" aria-label="Batedores em campo">
          {asArray((snap as unknown as Fase2Record).scouts).map((entry, i) => {
            const scout = asRecord(entry) ?? {};
            return (
              <li key={String(scout.id ?? i)}>
                🧭 {fase2Str(scout.name) ?? "Batedor"} em campo — volta em ~{fase2Num(scout.etaDays) ?? "?"} dia(s) com o relatório.
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button type="button" onClick={() => recruit(1)}
          aria-label="Recrutar 1 soldado para a guarda"
          className="btn-royal flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-[13px]">
          <Swords className="h-4 w-4" aria-hidden /> Recrutar 1
        </button>
        <button type="button" onClick={() => recruit(5)}
          aria-label="Recrutar 5 soldados para a guarda"
          className="btn-ghost flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-[13px] font-bold">
          <Users className="h-4 w-4" aria-hidden /> Recrutar 5
        </button>
        <button type="button" onClick={scout}
          aria-label={`Enviar um batedor para explorar e avisar de ladrões e vizinhos${scoutCostLabel()}`}
          className="btn-ghost flex min-h-11 flex-[1.4] items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-[13px] font-bold">
          <Footprints className="h-4 w-4 text-[var(--accent-bright)]" aria-hidden />
          Enviar batedor{scoutCostLabel()}
        </button>
      </div>
    </div>
  );
}

// Ficha viva do aldeão tocado: família, cônjuge, filhos, ofício,
// humor e memória (people/personById/familyOf da fase 2).
function PersonDetails(props: { snap: GameState; agent: AgentInfo }) {
  const person = resolvePersonUI(props.snap, props.agent.id, props.agent.name, props.agent.role);
  if (!person) {
    return (
      <p className="mt-2 rounded-xl bg-black/25 px-3 py-2 text-[12.5px] leading-snug text-[var(--dim)]">
        A ficha de família desta pessoa ainda não chegou à coroa — por enquanto, vale o que ela está fazendo no mapa.
      </p>
    );
  }
  const rows: [typeof Users, string, string][] = [
    ...(person.age !== undefined ? [[CalendarDays, "Idade", `${person.age} anos`] as [typeof Users, string, string]] : []),
    ...(person.job ? [[Hammer, "Ofício", person.job] as [typeof Users, string, string]] : []),
    ...(person.mood ? [[Heart, "Humor", person.mood] as [typeof Users, string, string]] : []),
    ...(person.family ? [[Users, "Família", person.family] as [typeof Users, string, string]] : []),
    ...(person.spouse ? [[Heart, "Cônjuge", person.spouse] as [typeof Users, string, string]] : []),
    ...(person.children.length ? [[Baby, "Filhos", person.children.join(", ")] as [typeof Users, string, string]] : []),
  ];
  return (
    <div className="mt-2.5 rounded-2xl bg-black/25 p-3" aria-label={`Ficha de ${person.name}`}>
      {rows.length > 0 && (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
          {rows.map(([Icon, label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="flex items-center gap-1 text-[10.5px] font-black uppercase tracking-wide text-[var(--parchment-dim)]">
                <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
              </dt>
              <dd className="truncate text-[13px] font-bold" title={value}>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {person.memory && (
        <p className="mt-2 flex items-start gap-1.5 text-[12.5px] leading-snug text-[var(--dim)]">
          <ScrollText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-bright)]" aria-hidden />
          <span><strong className="text-[var(--parchment)]">Memória:</strong> {person.memory}</span>
        </p>
      )}
    </div>
  );
}

// Expedição às ruínas: cautela ou ousadia, com custo/risco na mesa;
// o resultado vai para a crônica (engine) e para as cartas do sino.
function RuinExpedition(props: {
  snap: GameState; poi: { id: string; kind: string; name: string };
  doAction: (fn: (g: GameState) => string) => void;
  notify: (texts: string[]) => void;
}) {
  const { snap, poi } = props;
  const claimed = (snap.poisClaimed ?? []).includes(poi.id);
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const go = (choice: "cautela" | "ousadia") => {
    if (busy) return;
    setBusy(true);
    runFase2Action(props.doAction,
      (g) => {
        const result = callFase2("ruinExpedition", g, poi.id, choice);
        // contrato do engine: null = sucesso, e o achado entra na crônica
        if (result === null && fase2Has("ruinExpedition")) {
          return g.chronicle[0]?.text ?? `Expedição a ${poi.name} concluída.`;
        }
        return result;
      },
      `A expedição a ${poi.name} ainda não partiu: ela chega com a próxima leva do reino.`,
      (msg) => { setResult(msg); setBusy(false); props.notify([msg]); });
    window.setTimeout(() => setBusy(false), 1400);
  };
  const gold = fase2Const(/ruin.*(cost|gold)|ruina.*(custo|ouro)/i);
  void gold;
  return (
    <div className="mt-2.5 rounded-2xl bg-black/25 p-3" aria-label={`Expedição a ${poi.name}`}>
      <p className="flex items-center gap-1.5 text-[13px] font-black">
        <Compass className="h-4.5 w-4.5 text-[var(--accent-bright)]" aria-hidden /> Expedição às ruínas
        <span className="ml-auto text-[12px] font-bold text-[var(--parchment-dim)]">uma vez por lugar</span>
      </p>
      <p className="mt-1 text-[12.5px] leading-snug text-[var(--dim)]">
        {claimed
          ? "Lugar antigo já explorado: o que havia aqui já virou história do reino (a crônica guarda o achado)."
          : "Pedra antiga, eco de gente que já foi reino. Quem desce pode voltar com relíquia — ou com história de ferido."}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <button type="button" disabled={busy} onClick={() => go("cautela")}
          aria-label={`Expedição com cautela a ${poi.name}: 25 ouro e 20 de comida, rende certo e sem feridos`}
          className="btn-ghost rounded-2xl px-3 py-2.5 text-left disabled:opacity-60">
          <span className="block text-[13.5px] font-black">🕯️ Cautela</span>
          <span className="mt-0.5 block text-[11.5px] font-semibold leading-snug text-[var(--dim)]">
            25 ouro · 20 comida · rende certo, sem feridos
          </span>
        </button>
        <button type="button" disabled={busy} onClick={() => go("ousadia")}
          aria-label={`Expedição com ousadia a ${poi.name}: 10 ouro e 10 de comida, rende quase o dobro, mas 30 por cento de chance de parede cair e ferir alguém`}
          className="btn-royal rounded-2xl px-3 py-2.5 text-left disabled:opacity-60">
          <span className="block text-[13.5px] font-black">⚔️ Ousadia</span>
          <span className="mt-0.5 block text-[11.5px] font-semibold leading-snug opacity-90">
            10 ouro · 10 comida · rende ~2× · 30% de parede cair
          </span>
        </button>
      </div>
      {result && (
        <p className="mt-2 rounded-xl bg-black/30 px-3 py-2 text-[12.5px] font-semibold leading-snug" role="status">
          {result} <span className="text-[var(--dim)]">(também foi para as cartas e a crônica)</span>
        </p>
      )}
    </div>
  );
}

function SelectionPanel(props: GameScreenProps & { snap: GameState; agentInfo?: AgentInfo | null }) {
  const { snap, selected, doAction, setSelected } = props;
  const nextStep = progressionState(snap).shortGoal;
  const agent = selected?.startsWith("npc:") ? props.agentInfo : null;
  const field = snap.fields.find((f) => f.id === selected);
  const region = selected?.startsWith("region:") ? regionById(selected.slice(7)) : undefined;
  const building = snap.buildings.find((b) => b.slotId === selected);
  const [fieldName, setFieldName] = useState("");
  const [confirmDemolish, setConfirmDemolish] = useState(false);

  return (
    <section
      className="floating-popover panel-leather absolute inset-x-2 bottom-2 z-40 max-h-[min(60%,calc(100dvh-220px))] overflow-y-auto p-3 scroll-thin [&_h3]:pr-12 md:inset-x-auto md:left-3 md:max-h-[70%] md:w-[430px]"
      aria-label="Detalhes da seleção"
    >
      <button
        type="button" aria-label="Fechar detalhes" onClick={() => setSelected(null)}
        className="btn-ghost absolute right-2 top-2 z-10 grid h-11 w-11 place-items-center rounded-lg"
      >
        <X className="h-5 w-5" aria-hidden />
      </button>

      {selected?.startsWith("npc:") && (
        <div>
          <h3 className="font-display flex items-center gap-2 text-lg font-bold">
            <Users className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden />
            {agent?.name ?? "Morador do reino"}
          </h3>
          {agent ? (
            <>
              <p className="mt-1 text-sm leading-snug">{agent.doing}</p>
              <p className="mt-1 text-[13px] leading-snug text-[var(--dim)]">
                {agent.carry ? "Carregando material/carga nas costas ou no ombro. " : ""}
                Anda pelas estradas e pontes que você desenhou, contornando casas, cercas e o rio.
              </p>
              <NeedsList needs={agent.needs.startsWith("Segue") ? [] : [agent.needs]} okText="Rotina em dia, sem nada faltando." />
              <PersonDetails snap={snap} agent={agent} />
            </>
          ) : (
            <p className="mt-1 text-sm text-[var(--dim)]">Essa pessoa já seguiu caminho. Toque em outra no mapa.</p>
          )}
        </div>
      )}

      {selected?.startsWith("node:") && (() => {
        const node = resourceNodes().find((n) => n.id === selected.slice(5));
        if (!node) return <p className="text-sm text-[var(--dim)]">Esse ponto de recurso já regenerou em outro lugar.</p>;
        const label = RESOURCE_NODE_LABELS[node.kind];
        const ore = node.ore ? oreDef(node.ore) : undefined;
        const caveFound = node.caveId ? (snap.cavesFound ?? []).includes(node.caveId) : false;
        const gone = nodeDepleted(snap, node);
        const marked = (snap.markedNodes ?? []).includes(node.id);
        const demand = extractionDemand(snap);
        const demandNote = node.kind === "rocha" || node.kind.startsWith("veio-")
          ? (demand.pedra.active || demand.minerioFerro.active || demand.carvao.active
            ? "Há demanda de pedra/minério: mineiros vêm quebrar aqui."
            : "Meta de pedra e minério atingida: ninguém quebra à toa — a rocha espera.")
          : node.kind === "mata"
            ? (demand.madeira.active
              ? "Há demanda de madeira: lenhadores trabalham a mata com replantio."
              : "Meta de madeira atingida: a mata fica de pé.")
            : "Coleta e regeneração seguem o ritmo da estação.";
        return (
          <div>
            <h3 className="font-display flex items-center gap-2 text-lg font-bold">
              <span aria-hidden className="inline-block h-4 w-4 shrink-0 rounded-[3px] border border-black/50"
                style={{ background: ore?.color ?? label.color, boxShadow: ore ? `inset 0 0 0 2px ${ore.accent}` : undefined }} />
              {ore?.name ?? label.name}{marked ? " · marcado ★" : ""}
            </h3>
            <p className="mt-1 text-sm leading-snug text-[var(--dim)]">{label.desc}</p>
            <p className="mt-2 rounded-xl bg-black/30 px-3 py-2 text-[13px] leading-snug">
              {prospectNode(snap, node)}
            </p>
            {ore && (
              <p className="mt-1.5 text-[13px] leading-snug text-[var(--parchment-dim)]">
                {ore.rarity} · nasce em: {ore.where} · {ore.use} · vende por {ore.price} ouro
                {" "}(estoque: {fmt(Math.floor(snap.oreStock?.[ore.id] ?? 0))}).
                {snap.tier < ore.minTier
                  ? ` Gate: só minera ao virar ${TIERS[ore.minTier]?.name ?? "etapa maior"} — hoje o veio só espera.`
                  : ""}
                {node.caveId
                  ? caveFound
                    ? " Caverna descoberta: marcada com discrição no minimapa."
                    : " Dentro de caverna ainda não descoberta: nada dela aparece nos mapas."
                  : ""}
              </p>
            )}
            <p className="mt-1.5 text-[13px] font-semibold text-[var(--parchment-dim)]">{demandNote}</p>
            {node.caveId && caveFound && (
              <button type="button"
                onClick={() => props.onEnterCave?.(node.caveId!)}
                aria-label="Entrar na caverna e ver o interior, os veios e as profundidades"
                className="btn-play mt-2.5 flex w-full items-center justify-center gap-2 px-4 py-3 text-[14px]">
                <DoorOpen className="h-5 w-5" aria-hidden /> Entrar na caverna
              </button>
            )}
            <button type="button" disabled={gone}
              onClick={() => doAction((g) => toggleMarkNode(g, node.id))}
              aria-pressed={marked}
              aria-label={marked ? `Desmarcar ${label.name}` : `Marcar ${label.name} para trabalhar primeiro`}
              className="btn-royal mt-2.5 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 disabled:opacity-50">
              <MapPin className="h-4.5 w-4.5" aria-hidden />
              {gone ? "Esgotado: regenerando…" : marked ? "Desmarcar (trabalhar depois)" : "Marcar: trabalhar aqui primeiro"}
            </button>
          </div>
        );
      })()}

      {selected?.startsWith("arvore:") && (() => {
        const parts = selected.split(":");
        const kind = parts[2] ?? "adulta";
        const ageDays = Number(parts[3] ?? 0);
        const mode = FOREST_MODES.find((m) => m.id === (snap.forestMode ?? "sustentavel"));
        const density = (snap.saplings?.length ?? 0) + (snap.plantedTrees?.length ?? 0);
        return (
          <div>
            <h3 className="font-display flex items-center gap-2 text-lg font-bold">
              <TreePine className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden />
              {kind === "muda" ? "Muda plantada" : kind === "plantada" ? "Árvore plantada pelo povo" : "Árvore da mata"}
            </h3>
            <p className="mt-1 text-sm leading-snug text-[var(--dim)]">
              {kind === "muda"
                ? `Crescendo há ${ageDays} dias: vira árvore adulta em ~${Math.max(0, 90 - ageDays)} dias de estação boa. Muda nasce com espaço da vizinha — mata sem supercondensação.`
                : "Lenhador machada, lascas voam, o tronco balança e a árvore cai de verdade, virando toco e tora no ombro."}
            </p>
            <div className="mt-2.5">
              <div className="flex justify-between text-[13px] font-semibold">
                <span>Saúde da floresta</span><span>{Math.round(snap.forest)}%</span>
              </div>
              <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-black/40">
                <div className="h-full rounded-full bg-[#5d9c46] transition-all" style={{ width: `${snap.forest}%` }} />
              </div>
              <p className="mt-1.5 text-[13px] leading-snug text-[var(--dim)]">
                Manejo atual: <strong className="text-[var(--text)]">{mode?.name}</strong> — {mode?.desc}{" "}
                Mudas crescendo: {snap.saplings?.length ?? 0} · plantadas adultas: {snap.plantedTrees?.length ?? 0} ·
                tocos: {snap.felledTrees?.length ?? 0} · densidade plantada total {density} (com teto por pedaço de mapa).
                Camada 🌲 Floresta (tecla L) pinta a mata inteira.
              </p>
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-1.5" role="group" aria-label="Manejo da mata">
              {FOREST_MODES.map((m) => (
                <button key={m.id} type="button" aria-pressed={(snap.forestMode ?? "sustentavel") === m.id}
                  aria-label={`Manejo da mata ${m.name}: ${m.desc}`}
                  onClick={() => doAction((g) => setForestMode(g, m.id as ForestMode))}
                  className="btn-ghost rounded-xl px-2 py-2 text-[12.5px] font-bold">
                  {(snap.forestMode ?? "sustentavel") === m.id ? "● " : ""}{m.name}
                </button>
              ))}
            </div>
          </div>
        );
      })()}

      {selected?.startsWith("caverna:") && (() => {
        const caveId = selected.slice(8);
        const cave = caves().find((c) => c.id === caveId);
        const info = caveUI(snap, caveId);
        return (
          <div>
            <h3 className="font-display flex items-center gap-2 text-lg font-bold">
              <Mountain className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden />
              {info.name}
            </h3>
            <p className="mt-1 text-sm leading-snug text-[var(--dim)]">
              Entrada descoberta{cave ? ` em terra de ${cave.biome.replace(/-/g, " ")}` : ""}:
              ar frio, eco fundo e veios de {info.veins.map((v) => v.name.toLowerCase()).join(", ")} na parede.
              {info.cooldownDaysLeft > 0
                ? ` A caverna descansa por mais ${info.cooldownDaysLeft} dia(s).`
                : " A tocha está pronta: desça quando quiser."}
            </p>
            <button type="button"
              onClick={() => props.onEnterCave?.(caveId)}
              aria-label={`Entrar em ${info.name}: interior, veios e profundidades 1, 2 e 3`}
              className="btn-play mt-2.5 flex w-full items-center justify-center gap-2 px-4 py-3 text-[14px]">
              <DoorOpen className="h-5 w-5" aria-hidden /> Entrar na caverna
            </button>
          </div>
        );
      })()}

      {selected?.startsWith("poi:") && (() => {
        const poi = (WORLD.pois ?? []).find((p) => p.id === selected.slice(4));
        if (!poi) return <p className="text-sm text-[var(--dim)]">Esse lugar antigo já virou história.</p>;
        return (
          <div>
            <h3 className="font-display flex items-center gap-2 text-lg font-bold">
              <Landmark className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden />
              {poi.name}
            </h3>
            <p className="mt-1 text-sm leading-snug text-[var(--dim)]">
              {POI_LABELS[poi.kind]} de um tempo anterior ao reino.
              {(snap.poisClaimed ?? []).includes(poi.id)
                ? " Já explorado pela coroa."
                : " Ninguém da coroa desceu lá ainda: a expedição decide o achado."}
            </p>
            <RuinExpedition snap={snap} poi={poi} doAction={doAction} notify={props.notify} />
          </div>
        );
      })()}

      {selected === "central" && (
        <div>
          <h3 className="font-display flex items-center gap-2 text-lg font-bold">
            <Landmark className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden />
            Casa Central · {centralName(snap)}
          </h3>
          <p className="mt-1 text-sm leading-snug text-[var(--dim)]">
            {CENTRAL_LEVELS[snap.tier]?.desc} Nível {snap.tier + 1} de 6 · {tierName(snap)} de {snap.kingdomName}.
            Reservatório em <strong className="text-[var(--text)]">{Math.round((snap.water / waterCap(snap)) * 100)}%</strong> —
            chuva, poços e aqueduto enchem; povo e campos esvaziam.
          </p>
          <div className="mt-2 h-3 overflow-hidden rounded-full bg-black/40">
            <div className="h-full rounded-full bg-[var(--water)] transition-all" style={{ width: `${(snap.water / waterCap(snap)) * 100}%` }} />
          </div>
          {(() => {
            const shelter = shelterInfo(snap);
            const inside = Math.min(shelter.homeless, shelter.centralCap);
            return (
              <p className="mt-2 rounded-xl bg-black/30 px-3 py-2 text-[13px] leading-snug" aria-label="Abrigo da noite na Casa Central">
                🌙 <strong>Abrigo da noite:</strong>{" "}
                {shelter.homeless === 0
                  ? "todo mundo tem casa própria para dormir."
                  : `${aldeoes(inside)} sem casa própria ${inside === 1 ? "dorme" : "dormem"} dentro da Casa Central (capacidade ${shelter.centralCap})${shelter.homeless > inside ? `; o excedente usa ${shelter.tavernCap > 0 ? "a taverna" : ""}${shelter.tavernCap > 0 && shelter.barnCap > 0 ? " e " : ""}${shelter.barnCap > 0 ? "o celeiro" : ""}${shelter.tavernCap === 0 && shelter.barnCap === 0 ? "o salão apertado da Central" : ""}` : ""}. Ninguém dorme no relento.`}
                {shelter.overflow > 0 && (
                  <span className="font-bold text-[#e8a37a]"> Falta moradia para {aldeoes(shelter.overflow)} — construa casas de família.</span>
                )}
              </p>
            );
          })()}
          <div className="mt-3 flex items-center gap-1" aria-label={`Nível da Casa Central: ${snap.tier + 1} de 6`}>
            {CENTRAL_LEVELS.map((c, i) => (
              <span key={c.name} title={c.name}
                className={`h-2 flex-1 rounded-full ${i <= snap.tier ? "bg-[var(--accent-bright)]" : "bg-black/50"}`} />
            ))}
          </div>
          {snap.tier < 5 ? (
            <>
              <p className="mt-3 text-sm font-semibold">
                Ampliar para {CENTRAL_LEVELS[snap.tier + 1]?.name} ({TIERS[snap.tier + 1]?.name}):
              </p>
              <ul className="mt-1 space-y-0.5 text-[13px]">
                {nextTierReqs(snap).map((r) => (
                  <li key={r.label} className={r.done ? "text-[var(--hope)]" : "text-[var(--dim)]"}>
                    {r.done ? "✓ " : "○ "}{r.label}
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-[12.5px] text-[var(--parchment-dim)]">
                Libera: {TIERS[snap.tier + 1]?.unlocks}. A casa cresce no mapa: alas, torre e fachada novas.
              </p>
              {snap.centralUpgrade ? (
                <div className="mt-2.5 rounded-xl bg-black/30 p-3" aria-label="Ampliação da Casa Central em obra">
                  <p className="flex items-center gap-2 text-sm font-bold">
                    <Hammer className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden />
                    Obra de ampliação: {Math.round(snap.centralUpgrade.progress * 100)}%
                    {centralUpgradeEta(snap) ? ` · ~${centralUpgradeEta(snap)} dias` : " · sem construtores designados!"}
                  </p>
                  <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-black/45">
                    <div className="h-full rounded-full bg-[var(--accent-bright)] transition-all"
                      style={{ width: `${snap.centralUpgrade.progress * 100}%` }} />
                  </div>
                  <p className="mt-1 text-[12px] text-[var(--dim)]">
                    Andaimes no centro do povoado: metade dos construtores trabalha aqui.
                    Ao terminar, {snap.kingdomName} vira {TIERS[snap.tier + 1]?.name}.
                  </p>
                </div>
              ) : (
                <>
                  <button type="button" disabled={!canUpgradeCentral(snap)}
                    onClick={() => doAction((g) => upgradeCentral(g))}
                    className="btn-royal mt-2.5 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3"
                    aria-label={`Começar a obra de ampliação da Casa Central para ${CENTRAL_LEVELS[snap.tier + 1]?.name}`}>
                    <Hammer className="h-5 w-5" aria-hidden />
                    Ampliar a Casa Central · {centralUpgradeCost(snap).wood} mad · {centralUpgradeCost(snap).stone} pedra · {centralUpgradeCost(snap).gold} ouro
                  </button>
                  {!canUpgradeCentral(snap) && (
                    <p className="mt-1.5 text-center text-[12px] text-[var(--dim)]">
                      Cumpra os requisitos acima para liberar a obra de ampliação.
                    </p>
                  )}
                </>
              )}
            </>
          ) : (
            <p className="mt-3 text-sm font-semibold text-[var(--hope)]">
              Prefeitura real: o coração do reino está completo.
            </p>
          )}
        </div>
      )}

      {region && (
        <div>
          <h3 className="font-display text-lg font-bold">{region.name}</h3>
          <p className="mt-1 text-sm leading-snug text-[var(--dim)]">{region.desc}</p>
          {snap.villages.includes(region.id) ? (
            <div className="mt-2 rounded-xl bg-black/25 p-3">
              <p className="font-display font-bold text-[var(--hope)]">{region.villageName} — parte do reino</p>
              <p className="mt-0.5 text-sm text-[var(--dim)]">{region.villageDesc}</p>
              <p className="mt-1 text-sm font-semibold">Produz: {region.produces} · {resourceById(region.good)?.name.toLowerCase()} para o armazém · moradia +40</p>
              <p className="mt-1 text-[13px] text-[var(--dim)]">Governada por {region.governor}. {region.custom}</p>
            </div>
          ) : (
            <div className="mt-2 rounded-xl bg-black/25 p-3">
              <p className="font-display font-bold">Fundar {region.villageName}</p>
              <p className="mt-0.5 text-sm text-[var(--dim)]">{region.villageDesc}</p>
              <p className="mt-1 text-sm">Produz: <strong>{region.produces}</strong> · {resourceById(region.good)?.name.toLowerCase()} para o armazém · moradia +40</p>
              <p className="mt-1 text-[13px] text-[var(--dim)]">Quem governaria: {region.governor}. {region.custom}</p>
              {region.island && <IslandChecklist snap={snap} />}
              {(() => {
                const owner = snap.regionClaims?.[region.id];
                const rivalName = owner && owner !== "coroa"
                  ? NEIGHBORS.find((n) => n.id === owner)?.name : null;
                return (
                  <p className="mt-2 flex items-center gap-1.5 text-[13px] font-semibold">
                    <Flag className="h-4 w-4 shrink-0 text-[var(--accent-bright)]" aria-hidden />
                    {owner === "coroa"
                      ? "Fronteira marcada com as cores da coroa: fundar aqui sai 30% mais barato e a região já rende um fio de produção."
                      : rivalName
                        ? `${rivalName} fincou marcos aqui e disputa a região. Reivindique antes de fundar.`
                        : "Terra livre, sem dono: marque a fronteira antes que um vizinho o faça."}
                  </p>
                );
              })()}
              <div className="mt-2.5 flex flex-col gap-1.5">
                {snap.regionClaims?.[region.id] !== "coroa" && (
                  <button type="button"
                    disabled={!!region.island && !islandAccess(snap).ok}
                    onClick={() => doAction((g) => claimRegion(g, region.id))}
                    className="btn-ghost flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 font-bold"
                    aria-label={`Reivindicar a fronteira de ${region.name} por 60 ouro`}>
                    <Flag className="h-4.5 w-4.5" aria-hidden />
                    Reivindicar fronteira · 60 ouro
                  </button>
                )}
                <button
                  type="button"
                  disabled={!!region.island && !islandAccess(snap).ok}
                  onClick={() => doAction((g) => foundVillage(g, region.id))}
                  className="btn-royal flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5"
                  aria-label={region.island && !islandAccess(snap).ok
                    ? `${region.villageName} bloqueada: cumpra os requisitos da Ilha Longínqua primeiro`
                    : `Fundar ${region.villageName}`}
                >
                  <Tent className="h-4.5 w-4.5" aria-hidden />
                  Fundar aldeia · {snap.regionClaims?.[region.id] === "coroa" ? Math.round(region.cost.gold * 0.7) : region.cost.gold} ouro · {snap.regionClaims?.[region.id] === "coroa" ? Math.round(region.cost.wood * 0.7) : region.cost.wood} madeira · {region.cost.food} comida
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {field && (
        <div>
          <h3 className="font-display text-lg font-bold">{field.name}</h3>
          <p className="text-sm text-[var(--dim)]">
            {fieldArea(field).toFixed(1)} hectares · {TERRAIN_LABELS[field.terrain]} · {FIELD_LEVELS[field.level]}
            {fieldNearRoad(snap, field) ? " · encostado em estrada: colheita +8%" : " · longe de estrada: uma estrada encostada rende +8% na colheita"}
            {field.level > 0 ? ` ${"★".repeat(field.level)}` : ""} · solo {Math.round(field.soil * 100)}% ·{" "}
            {field.stage === "vazio" && "terra esperando ordens"}
            {field.stage === "pousio" && "em pousio, recuperando força"}
            {field.stage === "plantando" && `agricultores semeando ${cropById(field.cropId)?.name.toLowerCase()}… ${Math.round(field.progress * 100)}%`}
            {field.stage === "crescendo" && `${cropById(field.cropId)?.name} crescendo: ${Math.round(field.growth * 100)}% · saúde ${Math.round(field.health * 100)}%`}
            {field.stage === "pronto" && `${cropById(field.cropId)?.name} pronto! A colheita já vai começar.`}
            {field.stage === "colhendo" && `colhendo ${cropById(field.cropId)?.name.toLowerCase()}… ${Math.round(field.progress * 100)}%`}
          </p>
          <div className="mt-2" aria-label={`Umidade do solo de ${field.name}: ${Math.round((field.moisture ?? 0.55) * 100)} por cento, ${moistureLabel(field.moisture ?? 0.55)}`}>
            <div className="flex justify-between text-[13px] font-semibold">
              <span>💧 Umidade do solo</span>
              <span>{Math.round((field.moisture ?? 0.55) * 100)}% · {moistureLabel(field.moisture ?? 0.55)}</span>
            </div>
            <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-black/40">
              <div className="h-full rounded-full bg-[var(--water)] transition-all" style={{ width: `${(field.moisture ?? 0.55) * 100}%` }} />
            </div>
            <p className="mt-1 text-[12px] leading-snug text-[var(--dim)]">
              Chuva molha, seca resseca e segura o crescimento. {rainOutlook(snap)}
            </p>
          </div>
          <p className="mt-1 text-[13px] font-semibold text-[var(--parchment-dim)]">
            Fertilidade do lugar: {fertilityLabel(fertilityAt(field.x + field.w / 2, field.y + field.h / 2))}
            {" "}({Math.round(fertilityAt(field.x + field.w / 2, field.y + field.h / 2) * 100)}%) — camada de fertilidade (tecla L) mostra o mapa inteiro.
          </p>
          <NeedsList needs={fieldNeeds(snap, field)} okText="Campo bem cuidado, sem nada faltando." />
          <form
            className="mt-2 flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (fieldName.trim()) { doAction((g) => renameField(g, field.id, fieldName)); setFieldName(""); }
            }}
          >
            <label className="sr-only" htmlFor="field-name">Novo nome do campo</label>
            <input
              id="field-name" value={fieldName} maxLength={40}
              onChange={(e) => setFieldName(e.target.value)}
              placeholder="Renomear este campo…"
              className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-black/30 px-2.5 py-2 text-sm text-[var(--text)] placeholder:text-[var(--dim)]"
            />
            <button type="submit" className="btn-ghost rounded-lg px-3 py-2 text-sm font-semibold">Renomear</button>
          </form>
          {(field.stage === "vazio" || field.stage === "pousio") && (
            <>
              <p className="mb-2 mt-2 text-[13px] font-semibold text-[var(--parchment-dim)]">
                Mandar plantar em {fieldArea(field).toFixed(1)} hectares (sementes: {fmt(snap.seeds)} · agricultores: {snap.jobs.agricultores}):
              </p>
              <div className="grid grid-cols-2 gap-2">
                {CROPS.map((crop) => {
                  const Icon = CROP_ICONS[crop.id] ?? Sprout;
                  const inSeason = crop.plantSeasons.includes(snap.season);
                  const area = fieldArea(field);
                  const seedCost = Math.max(2, Math.round(crop.seedCost * area));
                  const afford = snap.seeds >= seedCost;
                  return (
                    <button
                      key={crop.id} type="button"
                      disabled={!afford}
                      onClick={() => doAction((g) => plantCrop(g, field.id, crop.id))}
                      className="btn-ghost rounded-xl p-2.5 text-left"
                      aria-label={`Plantar ${crop.name} em ${field.name}`}
                    >
                      <span className="flex items-center gap-1.5 font-display text-sm font-bold">
                        <Icon className="h-4 w-4 text-[var(--accent-bright)]" aria-hidden /> {crop.name}
                      </span>
                      <span className="mt-0.5 block text-[12px] leading-snug text-[var(--dim)]">
                        ~{crop.growDays} dias · rende ~{Math.round(crop.yieldFood * area)} comida{crop.yieldGold ? ` + ~${Math.round(crop.yieldGold * area)} ouro` : ""} · {seedCost} sementes
                        {crop.terrain.includes(field.terrain)
                          ? <span className="block font-semibold text-[var(--hope)]">Solo perfeito aqui: +30% de rendimento</span>
                          : <span className="block">Prefere: {crop.terrain.map((t) => TERRAIN_LABELS[t]).join(", ").toLowerCase()}</span>}
                        {!inSeason && <span className="block font-semibold text-[#e8a37a]">Fora de época no {(SEASONS[snap.season] ?? "").toLowerCase()}</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
              {field.stage === "vazio" && (
                <button
                  type="button"
                  onClick={() => doAction((g) => setFieldRest(g, field.id))}
                  className="btn-ghost mt-2 w-full rounded-lg px-3 py-2 text-sm font-semibold"
                >
                  Deixar em pousio (descansar a terra)
                </button>
              )}
            </>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button" disabled={field.level >= 3}
              onClick={() => doAction((g) => improveField(g, field.id))}
              className="btn-ghost rounded-lg px-3 py-2.5 text-sm font-semibold"
              aria-label={`Melhorar o terreno de ${field.name}`}
            >
              {field.level >= 3
                ? "Terraço real (máximo)"
                : `Melhorar terreno → ${FIELD_LEVELS[field.level + 1]} (${improveFieldCost(snap, field.level).gold} ouro · ${improveFieldCost(snap, field.level).wood} mad · ${improveFieldCost(snap, field.level).stone} pedra)`}
            </button>
            <button
              type="button" disabled={snap.estrume < 18}
              onClick={() => doAction((g) => fertilizeField(g, field.id))}
              className="btn-ghost rounded-lg px-3 py-2.5 text-sm font-semibold"
              aria-label={`Adubar ${field.name} com estrume`}
            >
              Adubar com estrume (18 de {fmt(snap.estrume)})
            </button>
          </div>
          {field.stage === "crescendo" && (
            <button
              type="button" aria-pressed={field.irrigated}
              onClick={() => doAction((g) => toggleIrrigation(g, field.id))}
              className="btn-ghost mt-3 flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 font-semibold"
            >
              <Droplets className="h-4 w-4" aria-hidden />
              {field.irrigated ? "Irrigação ligada — desligar" : "Irrigar com água da Cisterna"}
            </button>
          )}
        </div>
      )}

      {building && (
        <div>
          <h3 className="font-display text-lg font-bold">
            {buildingById(building.type)?.name}
            {building.type === "casa" ? ` · nível ${building.level ?? 1}` : ""}
          </h3>
          <p className="mt-1 text-sm leading-snug text-[var(--dim)]">{buildingById(building.type)?.desc}</p>
          {building.built < 1 ? (
            <>
              <p className="mt-2 text-sm font-semibold">
                Em obra: {Math.round(building.built * 100)}%
                {building.paused ? " — pausada por você" : buildingEtaDays(snap, building)
                  ? ` — ~${buildingEtaDays(snap, building)} dias com a equipe atual${building.priority ? " (prioritária)" : ""}`
                  : " — sem construtores designados"}
              </p>
              <div className="mt-1.5 h-3 overflow-hidden rounded-full bg-black/40">
                <div className="h-full rounded-full bg-[var(--accent-bright)] transition-all" style={{ width: `${building.built * 100}%` }} />
              </div>
              <div className="mt-2.5 flex gap-2">
                <button type="button" aria-pressed={!!building.priority}
                  onClick={() => doAction((g) => toggleBuildingPriority(g, building.slotId))}
                  className="btn-ghost flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2.5 text-sm font-bold"
                  aria-label={building.priority
                    ? `Tirar a prioridade de ${buildingById(building.type)?.name}`
                    : `Priorizar ${buildingById(building.type)?.name}: concentrar os construtores nela`}>
                  <Flag className="h-4 w-4 text-[var(--accent-bright)]" aria-hidden />
                  {building.priority ? "Prioritária ✓" : "Priorizar obra"}
                </button>
                <button type="button" aria-pressed={!!building.paused}
                  onClick={() => doAction((g) => toggleBuildingPaused(g, building.slotId))}
                  className="btn-ghost flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2.5 text-sm font-bold"
                  aria-label={building.paused
                    ? `Retomar a obra de ${buildingById(building.type)?.name}`
                    : `Pausar a obra de ${buildingById(building.type)?.name} e liberar os construtores`}>
                  {building.paused
                    ? <><Play className="h-4 w-4 text-[var(--accent-bright)]" aria-hidden /> Retomar obra</>
                    : <><Pause className="h-4 w-4 text-[var(--accent-bright)]" aria-hidden /> Pausar obra</>}
                </button>
              </div>
            </>
          ) : (
            <p className="mt-2 text-sm font-semibold text-[var(--hope)]">
              {building.type === "casa"
                ? `Moradia para ${[0, 25, 42, 60][building.level ?? 1]} pessoas${buildingNearRoad(snap, building.x, building.y) ? " · rua na porta: moradores mais contentes" : " · longe de estrada: uma rua encostada anima a família"}.`
                : "Funcionando a pleno vapor."}
            </p>
          )}
          <NeedsList
            needs={building.type === "casa" && building.built >= 1 ? houseNeeds(snap, building) : buildingNeeds(snap, building)}
            okText={building.built < 1 ? "Obra andando com material e construtores." : "Funcionando bem, sem nada faltando."}
          />
          {(() => {
            const def = buildingById(building.type);
            const era = def ? Math.max(def.tier, (def as { minTier?: number }).minTier ?? 0) : 0;
            const sameType = snap.buildings.filter((x) => x.type === building.type && x.built >= 1).length;
            const jobByBuilding: Record<string, JobId> = {
              forja: "ferreiros", ferraria: "ferreiros", fundicao: "ferreiros", oficina: "ferreiros",
              lenhadora: "lenhadores", serraria: "lenhadores", pedreira: "mineiros",
              mercado: "comerciantes", porto: "comerciantes", templo: "sacerdotes",
              biblioteca: "escribas", curral: "vaqueiros", estabulo: "vaqueiros",
              fazenda: "agricultores", "fazenda-galpao": "agricultores", celeiro: "agricultores", joalheria: "ferreiros",
            };
            const job = jobByBuilding[building.type];
            const isForge = ["forja", "ferraria", "fundicao", "oficina"].includes(building.type);
            const queue = snap.forgeQueue ?? [];
            return (
              <div className="mt-2 rounded-xl bg-black/25 px-3 py-2.5 text-[13px] leading-snug">
                <p className="font-semibold">
                  {BUILDING_CATS.find((c) => c.id === def?.cat)?.name ?? "Obra"} · era {TIERS[era]?.name}
                  {sameType > 1 ? ` · ${sameType} iguais no reino` : ""}
                  {job ? ` · ${JOB_LABELS[job]}: ${snap.jobs[job]}/${jobCap(snap, job)} vagas` : ""}
                </p>
                {isForge && building.built >= 1 && (
                  <>
                    <p className="mt-1 font-bold">
                      Fila de produção: {queue.length === 0 ? "vazia" : `${queue.length} pedido(s)`}
                      {" "}· ferreiros {snap.jobs.ferreiros}
                      {snap.jobs.ferreiros === 0 && queue.length > 0 ? " — sem ferreiro a fila não anda" : ""}
                    </p>
                    {queue.length > 0 ? (
                      <ul className="mt-1 space-y-0.5" aria-label="Fila de produção da forja">
                        {queue.map((order) => (
                          <li key={order.id} className="flex items-baseline justify-between gap-2">
                            <span>{order.qty}× {forgeRecipe(order.item, order.tier).name}{order.priority ? " · ★ prioridade" : ""}</span>
                            <span className="text-[11.5px] text-[var(--dim)]">{forgeCostLabel(forgeRecipe(order.item, order.tier).cost)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-0.5 text-[12.5px] text-[var(--dim)]">
                        Enfileire barras e ferramentas na aba Reino, seção Forja e ferramentas.
                      </p>
                    )}
                    <p className="mt-1 text-[12.5px] text-[var(--parchment-dim)]">
                      Barras: ferro {fmt(snap.iron)} · cobre {fmt(snap.bars?.cobre ?? 0)} · aço {fmt(snap.bars?.aco ?? 0)} · ouro {fmt(snap.bars?.ouro ?? 0)}
                    </p>
                  </>
                )}
              </div>
            );
          })()}
          {building.type === "casa" && building.built >= 1 && (() => {
            const cov = coverageAt(snap, building.x, building.y);
            return (
              <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Cobertura de serviços desta casa">
                {(Object.keys(COVERAGE_LABELS) as (keyof typeof COVERAGE_LABELS)[]).map((kind) => (
                  <span key={kind}
                    className={`rounded-full px-2.5 py-1 text-[11.5px] font-bold ${cov[kind] ? "bg-[rgba(143,191,90,0.25)] text-[#cdeeb4]" : "bg-[rgba(224,106,74,0.22)] text-[#ffc9b4]"}`}>
                    {cov[kind] ? "✓" : "✗"} {COVERAGE_LABELS[kind]}
                  </span>
                ))}
              </div>
            );
          })()}
          {building.type === "casa" && building.built >= 1 && (() => {
            const fam = houseFamily(snap, building);
            return (
              <div className="mt-3 rounded-xl bg-black/25 p-3">
                <p className="font-display flex items-center justify-between font-bold">
                  <span>Família {fam.surname}</span>
                  <span className="text-[12px] font-semibold text-[var(--parchment-dim)]">
                    felicidade {fam.happiness}/100
                  </span>
                </p>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-black/40">
                  <div className="h-full rounded-full bg-[#8fbf5a] transition-all" style={{ width: `${fam.happiness}%` }} />
                </div>
                <ul className="mt-2 space-y-1 text-[13px]">
                  {fam.members.map((m) => (
                    <li key={m.name} className="flex flex-wrap items-baseline gap-x-2">
                      <strong>{m.name}</strong>
                      <span className="text-[var(--dim)]">{m.age} anos · {m.trade} · {m.mood}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-[12.5px] leading-snug text-[var(--dim)]">{fam.note}</p>
              </div>
            );
          })()}
          {building.type === "casa" && building.built >= 1 && (building.level ?? 1) < 3 && (
            <div className="mt-3 rounded-xl bg-black/25 p-3">
              <p className="text-[13px] font-bold">
                Para virar casa nível {(building.level ?? 1) + 1}, o bairro precisa:
              </p>
              <ul className="mt-1 space-y-0.5 text-[13px]">
                {houseUpgradeReqs(snap, building).map((r) => (
                  <li key={r.label} className={r.done ? "text-[var(--hope)]" : "text-[var(--dim)]"}>
                    {r.done ? "✓ " : "○ "}{r.label}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {building.type === "poco" && building.built >= 1 && (
            <div className="mt-3 rounded-xl bg-black/25 p-3">
              <p className="text-[13px] leading-snug">
                {wellFrozen(snap, building)
                  ? "❄️ Poço congelado na geada: o balde não desce."
                  : `Vazão de hoje: ${wellFlow(snap, building).toFixed(2)} água/dia — bioma, estação, chuva e ${snap.dryDays ?? 0} dias de seca mandam. Fila curta de balde no alcance das casas.`}
                {building.covered ? " Cobertura de madeira e palha no lugar: gelo não tranca." : ""}
              </p>
              <div className="mt-2 flex gap-2">
                {wellFrozen(snap, building) && (
                  <button type="button"
                    onClick={() => doAction((g) => breakWellIce(g, building.slotId))}
                    className="btn-royal flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2.5 text-sm"
                    aria-label="Quebrar o gelo deste poço a machadadas">
                    <Axe className="h-4 w-4" aria-hidden /> Quebrar o gelo
                  </button>
                )}
                {!building.covered && (
                  <button type="button"
                    onClick={() => doAction((g) => coverWell(g, building.slotId))}
                    className="btn-ghost flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2.5 text-sm font-bold"
                    aria-label="Cobrir este poço com telhadinho de madeira e palha por 18 madeira e 6 pedra">
                    <Home className="h-4 w-4" aria-hidden /> Cobrir o poço · 18 mad · 6 pedra
                  </button>
                )}
              </div>
            </div>
          )}
          {(building.type === "barril-chuva" || building.type === "cisterna-chuva") && building.built >= 1 && (
            <div className="mt-3 rounded-xl bg-black/25 p-3" aria-label={`Reserva de chuva: ${Math.floor(snap.rainReserve ?? 0)} de ${rainReserveCap(snap)}`}>
              <div className="flex justify-between text-[13px] font-semibold">
                <span>🌧️ Chuva guardada do reino</span>
                <span>{Math.floor(snap.rainReserve ?? 0)}/{rainReserveCap(snap)}</span>
              </div>
              <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-black/40">
                <div className="h-full rounded-full bg-[var(--water)] transition-all"
                  style={{ width: `${clampPct((snap.rainReserve ?? 0) / rainReserveCap(snap))}%` }} />
              </div>
              <p className="mt-1 text-[12.5px] leading-snug text-[var(--dim)]">
                Enche quando chove e segura povo, rebanho e campo na época seca. {rainOutlook(snap)}
              </p>
            </div>
          )}
          {(building.type === "centro-treinamento" || building.type === "quartel") && building.built >= 1 && (
            <TrainingPanel snap={snap} doAction={doAction} notify={props.notify} />
          )}
          {building.type === "patio" && building.built >= 1 && (
            <p className="mt-3 rounded-xl bg-black/25 px-3 py-2 text-[13px] leading-snug">
              {supplyStatus(snap, building.x, building.y).ok
                ? "🛒 Pátio abastecido: obra e extração num raio de 310 passos dispensam estrada até a Casa Central. Camada 🛒 Logística (tecla L) mostra o raio e a rede."
                : "🛒 Pátio sem ligação: encoste uma estrada conectada nele para virar depósito de verdade."}
            </p>
          )}
          <div className="mt-3 flex gap-2">
            {building.type === "casa" && building.built >= 1 && (building.level ?? 1) < 3 && (
              <button type="button"
                onClick={() => doAction((g) => upgradeHouse(g, building.slotId))}
                className="btn-royal flex flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm"
                aria-label={`Ampliar esta casa para o nível ${(building.level ?? 1) + 1}`}>
                <Hammer className="h-4 w-4" aria-hidden />
                Ampliar p/ nível {(building.level ?? 1) + 1} · {houseUpgradeCost(building.level ?? 1).wood} mad · {houseUpgradeCost(building.level ?? 1).stone} pedra · {houseUpgradeCost(building.level ?? 1).gold} ouro
              </button>
            )}
            <button type="button"
              onClick={() => {
                if (!confirmDemolish) { setConfirmDemolish(true); return; }
                doAction((g) => demolishBuilding(g, building.slotId));
                setSelected(null);
              }}
              className={`btn-danger flex items-center justify-center gap-2 px-3 py-2.5 text-sm ${confirmDemolish ? "btn-danger-confirm font-bold" : ""}`}
              aria-label={confirmDemolish
                ? `Confirmar demolição de ${buildingById(building.type)?.name}`
                : `Demolir ${buildingById(building.type)?.name}`}>
              <Trash2 className="h-4 w-4" aria-hidden /> {confirmDemolish ? "Confirmar demolição" : "Demolir"}
            </button>
          </div>
        </div>
      )}
      <button type="button"
        onClick={() => { props.setSelected(null); props.setTab("reino"); props.setPanelOpen(true); }}
        aria-label={`Próximo passo do reino: ${nextStep}. Abrir a trilha na aba Reino`}
        className="btn-ghost mt-3 flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-[12.5px] font-semibold leading-snug">
        <Sparkles className="h-4 w-4 shrink-0 text-[var(--accent-bright)]" aria-hidden />
        <span className="min-w-0">
          <strong className="text-[var(--accent-bright)]">Próximo passo:</strong>{" "}
          {nextStep}
        </span>
      </button>
    </section>
  );
}

// ------------------------------------------------------------------- painéis
function PanelContent(props: GameScreenProps & { snap: GameState; onPickBuilding: (type: string) => void; onOpenBuildMenu: () => void }) {
  switch (props.tab) {
    case "reino": return <ReinoPanel {...props} />;
    case "terra": return <TerraPanel {...props} />;
    case "mundo": return <MundoPanel {...props} />;
    case "decretos": return <DecretosPanel {...props} />;
    case "leis": return <LeisPanel {...props} />;
    case "ciencia": return <CienciaPanel {...props} />;
    case "diplomacia": return <DiplomaciaPanel {...props} />;
    case "cronica": return <CronicaPanel {...props} />;
    case "menu": return <MenuPanel {...props} />;
  }
}

function TierLock(props: { snap: GameState; need: number; what: string }) {
  if (props.snap.tier >= props.need) return null;
  return (
    <p className="mb-3 rounded-xl border border-[var(--accent)] bg-[rgba(217,164,65,0.12)] p-3 text-sm leading-snug">
      🔒 {props.what} é coisa de <strong>{TIERS[props.need]?.name}</strong> — hoje {props.snap.kingdomName} é {tierName(props.snap).toLowerCase()}.
      Cresça população, casas e obras (aba Reino mostra o caminho) para liberar.
    </p>
  );
}

function Bar(props: { label: string; value: number; color: string }) {
  return (
    <div>
      <div className="flex justify-between text-[12.5px] font-semibold">
        <span>{props.label}</span><span>{Math.round(props.value)}/100</span>
      </div>
      <div className="mt-0.5 h-2.5 overflow-hidden rounded-full bg-black/40">
        <div className="h-full rounded-full transition-all" style={{ width: `${Math.max(0, Math.min(100, props.value))}%`, background: props.color }} />
      </div>
    </div>
  );
}

// Forja e ferramentas: minério → barra → ferramenta/armadura na mão do
// aldeão. Fila com prioridade, produção só do que falta e conserto.
function forgeCostLabel(cost: ReturnType<typeof forgeRecipe>["cost"]): string {
  const parts: string[] = [];
  if (cost.minerioFerro) parts.push(`${cost.minerioFerro} min. ferro`);
  if (cost.minerioCobre) parts.push(`${cost.minerioCobre} min. cobre`);
  if (cost.minerioOuro) parts.push(`${cost.minerioOuro} min. ouro`);
  if (cost.barraFerro) parts.push(`${cost.barraFerro} barra ferro`);
  if (cost.barraCobre) parts.push(`${cost.barraCobre} barra cobre`);
  if (cost.barraAco) parts.push(`${cost.barraAco} barra aço`);
  if (cost.carvao) parts.push(`${cost.carvao} carvão`);
  if (cost.lenha) parts.push(`${cost.lenha} lenha`);
  if (cost.madeira) parts.push(`${cost.madeira} madeira`);
  if (cost.pedra) parts.push(`${cost.pedra} pedra`);
  if (cost.couro) parts.push(`${cost.couro} couro`);
  return parts.join(" · ");
}
function ForgePanel(props: {
  snap: GameState;
  doAction: (fn: (g: GameState) => string) => void;
  onOpenBuildMenu?: () => void;
}) {
  const { snap, doAction } = props;
  const [tier, setTier] = useState(1);
  const hasForge = snap.buildings.some((b) => (b.type === "forja" || b.type === "ferraria" || b.type === "fundicao") && b.built >= 1);
  const hasWorkshop = snap.buildings.some((b) => b.type === "oficina" && b.built >= 1);
  const smiths = snap.jobs.ferreiros ?? 0;
  const queue = snap.forgeQueue ?? [];
  const tools: { kind: ToolKind; icon: typeof Axe; workers: number }[] = [
    { kind: "machado", icon: Axe, workers: snap.jobs.lenhadores },
    { kind: "picareta", icon: Pickaxe, workers: snap.jobs.mineiros },
    { kind: "foice", icon: Wheat, workers: snap.jobs.agricultores },
    { kind: "martelo", icon: Hammer, workers: snap.jobs.construtores },
    { kind: "arco", icon: Navigation, workers: snap.soldiers },
    { kind: "armadura", icon: Shield, workers: snap.soldiers },
  ];
  return (
    <section aria-label="Forja e ferramentas" className="rounded-2xl bg-black/25 p-3">
      <h3 className="font-display flex items-center gap-2 font-bold">
        <Anvil className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden />
        Forja e ferramentas
      </h3>
      <p className="mt-1 text-[13px] leading-snug text-[var(--dim)]">
        Minério de ferro {fmt(snap.ores?.ferro ?? 0)} · cobre {fmt(snap.ores?.cobre ?? 0)} · ouro {fmt(snap.ores?.ouro ?? 0)}
        {" "}· barras: ferro {fmt(snap.iron)}, cobre {fmt(snap.bars?.cobre ?? 0)}, aço {fmt(snap.bars?.aco ?? 0)}, ouro {fmt(snap.bars?.ouro ?? 0)}
        {" "}· carvão {fmt(snap.goods.carvao ?? 0)} (3 lenhas substituem 1 carvão).
      </p>
      {!hasForge && !hasWorkshop ? (
        <div className="mt-2">
          <p className="text-[13px] font-semibold leading-snug">
            Sem forja ainda: mineiros já juntam minério, mas fundir pede a
            Forja do ferreiro (libera ao virar Aldeia, sem gastar ferro).
            A Oficina faz ferramentas de pedra e consertos.
          </p>
          <button type="button" onClick={() => props.onOpenBuildMenu?.()}
            className="btn-royal mt-2 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm"
            aria-label="Abrir o menu de construção para levantar a forja">
            <Hammer className="h-4.5 w-4.5" aria-hidden /> Construir a forja
          </button>
        </div>
      ) : (
        <p className="mt-1 text-[13px] font-semibold">
          {hasForge ? "Forja acesa" : "Oficina (só nível pedra e conserto)"} · ferreiros {smiths}
          {smiths === 0 ? " — designe ferreiros nos Ofícios acima para a fila andar" : ""}
          {queue.length > 0 ? ` · ${queue.length} pedido(s) na fila` : " · fila vazia"}
        </p>
      )}
      <div className="mt-2 grid grid-cols-3 gap-1.5" role="group" aria-label="Nível das ferramentas a produzir">
        {[1, 2, 3].map((t) => (
          <button key={t} type="button" aria-pressed={tier === t} onClick={() => setTier(t)}
            aria-label={`Produzir nível ${TOOL_TIER_NAMES[t]}`}
            className="btn-ghost rounded-xl px-2 py-2 text-[12.5px] font-bold">
            {tier === t ? "● " : ""}{TOOL_TIER_NAMES[t]}
          </button>
        ))}
      </div>
      <button type="button" onClick={() => doAction((g) => autoQueueForge(g))}
        className="btn-royal mt-2 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm"
        aria-label="Enfileirar só as ferramentas que faltam para o povo">
        <Sparkles className="h-4.5 w-4.5" aria-hidden /> Produzir o que falta
      </button>
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        {FORGE_ITEMS.map(({ id, tiers }) => {
          const useTier = tiers.includes(tier) ? tier : tiers[0] ?? 1;
          const recipe = forgeRecipe(id, useTier);
          return (
            <button key={id} type="button"
              onClick={() => doAction((g) => queueForge(g, id, useTier, id.startsWith("barra") ? 4 : 2))}
              aria-label={`Enfileirar ${recipe.name}: ${recipe.desc} Custa ${forgeCostLabel(recipe.cost)} por unidade`}
              title={`${recipe.desc} Custo: ${forgeCostLabel(recipe.cost)}`}
              className="btn-ghost rounded-xl px-2.5 py-2 text-left">
              <span className="block text-[13px] font-bold leading-tight">
                {recipe.name}{id.startsWith("barra") ? " ×4" : id === "conserto" ? "" : " ×2"}
              </span>
              <span className="block text-[11px] font-medium leading-snug text-[var(--dim)]">
                {forgeCostLabel(recipe.cost)}
              </span>
            </button>
          );
        })}
      </div>
      {queue.length > 0 && (
        <ul className="mt-2.5 space-y-1.5" aria-label="Fila de produção da forja">
          {queue.map((order) => {
            const recipe = forgeRecipe(order.item, order.tier);
            return (
              <li key={order.id} className="flex items-center gap-2 rounded-xl bg-black/30 px-2.5 py-2 text-[13px]">
                <span className="min-w-0 flex-1">
                  <strong>{order.qty}× {recipe.name}</strong>
                  {order.priority ? <span className="font-bold text-[var(--accent-bright)]"> · prioridade</span> : null}
                  <span className="block text-[11.5px] text-[var(--dim)]">{forgeCostLabel(recipe.cost)} por unidade</span>
                </span>
                <button type="button" aria-pressed={order.priority}
                  onClick={() => doAction((g) => toggleForgePriority(g, order.id))}
                  aria-label={`${order.priority ? "Tirar prioridade de" : "Priorizar"} ${recipe.name} na fila da forja`}
                  className="btn-ghost shrink-0 rounded-lg px-2 py-1.5 text-[12px] font-bold">
                  {order.priority ? "★ Prioritário" : "Priorizar"}
                </button>
                <button type="button"
                  onClick={() => doAction((g) => removeForgeOrder(g, order.id))}
                  aria-label={`Remover ${recipe.name} da fila da forja`}
                  className="btn-ghost shrink-0 rounded-lg p-1.5">
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <ul className="mt-2.5 space-y-1" aria-label="Ferramentas equipadas pelo povo">
        {tools.map(({ kind, icon: Icon, workers }) => {
          const eq = snap.equipment?.[kind] ?? { tier: 0, count: 0, wear: 0 };
          const cov = Math.round(equipmentCoverage(snap, kind, workers) * 100);
          return (
            <li key={kind} className="flex items-center gap-2 text-[12.5px]">
              <Icon className="h-4 w-4 shrink-0 text-[var(--accent-bright)]" aria-hidden />
              <span className="min-w-0 flex-1 truncate">
                <strong>{TOOL_LABELS[kind].name}</strong>
                {eq.count > 0
                  ? ` · ${eq.count} de ${TOOL_TIER_NAMES[eq.tier]} · cobre ${cov}%`
                  : " · nenhuma ainda"}
              </span>
              {eq.count > 0 && (
                <span className="flex shrink-0 items-center gap-1.5">
                  <span className="h-2 w-14 overflow-hidden rounded-full bg-black/45" role="progressbar"
                    aria-label={`Desgaste de ${TOOL_LABELS[kind].name}: ${Math.round(eq.wear * 100)} por cento`}
                    aria-valuenow={Math.round(eq.wear * 100)} aria-valuemin={0} aria-valuemax={100}>
                    <span className={`block h-full ${eq.wear > 0.75 ? "bg-[#c0392b]" : "bg-[var(--accent-bright)]"}`}
                      style={{ width: `${Math.round(eq.wear * 100)}%` }} />
                  </span>
                  <span className="font-bold tabular-nums">{Math.round(eq.wear * 100)}%</span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-1.5 text-[12px] leading-snug text-[var(--dim)]">
        Machado corta mais rápido, picareta quebra rocha, foice colhe, martelo levanta obra;
        arco e armadura fortalecem a guarda. Ferramenta desgasta e pode quebrar —
        o Conserto geral zera o desgaste de tudo.
      </p>
    </section>
  );
}

function ReinoPanel(props: GameScreenProps & { snap: GameState; onPickBuilding?: (type: string) => void; onOpenBuildMenu?: () => void }) {
  const { snap, doAction } = props;
  const jobs = Object.keys(JOB_LABELS) as JobId[];
  const reqs = nextTierReqs(snap);
  const eco = economySummary(snap);
  const signed = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}`;
  return (
    <div className="space-y-4">
      <ProgressionTrail snap={snap} />
      <section aria-label="Progressão do povoado" className="rounded-2xl bg-black/25 p-3">
        <h3 className="font-display flex items-center gap-2 font-bold">
          <Landmark className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden />
          Casa Central · {centralName(snap)}
        </h3>
        <p className="mt-0.5 text-[12.5px] text-[var(--dim)]">
          {tierName(snap)} de {snap.kingdomName} · nível {snap.tier + 1} de 6. Toque nela no mapa para ver e ampliar.
        </p>
        {reqs.length > 0 ? (
          <>
            <p className="mt-2 text-[13px] font-semibold">
              Ampliar para {CENTRAL_LEVELS[snap.tier + 1]?.name} ({TIERS[snap.tier + 1]?.name})
              {reqs.every((r) => r.done) ? " — requisitos cumpridos, obra liberada:" : " — cumpra os requisitos da trilha acima:"}
            </p>
            {snap.centralUpgrade ? (
              <div className="mt-2.5 rounded-xl bg-black/30 p-3" aria-label="Ampliação da Casa Central em obra">
                <p className="flex items-center gap-2 text-sm font-bold">
                  <Hammer className="h-4.5 w-4.5 text-[var(--accent-bright)]" aria-hidden />
                  Ampliação em obra: {Math.round(snap.centralUpgrade.progress * 100)}%
                  {centralUpgradeEta(snap) ? ` · ~${centralUpgradeEta(snap)} dias` : " · sem construtores!"}
                </p>
                <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-black/45">
                  <div className="h-full rounded-full bg-[var(--accent-bright)] transition-all"
                    style={{ width: `${snap.centralUpgrade.progress * 100}%` }} />
                </div>
                <p className="mt-1 text-[12px] text-[var(--dim)]">
                  Metade dos construtores está na Casa Central; o resto segue nas outras obras.
                  Ao terminar, o povoado vira {TIERS[snap.tier + 1]?.name}.
                </p>
              </div>
            ) : (
              <button type="button" disabled={!canUpgradeCentral(snap)}
                onClick={() => doAction((g) => upgradeCentral(g))}
                className="btn-royal mt-2.5 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm"
                aria-label={`Começar a obra de ampliação da Casa Central para ${CENTRAL_LEVELS[snap.tier + 1]?.name}`}>
                <Hammer className="h-4.5 w-4.5" aria-hidden />
                Ampliar a Casa Central · {centralUpgradeCost(snap).wood} mad · {centralUpgradeCost(snap).stone} pedra · {centralUpgradeCost(snap).gold} ouro
              </button>
            )}
          </>
        ) : (
          <p className="mt-2 text-[13px] text-[var(--hope)]">O povoado virou reino. Agora é manter — e expandir.</p>
        )}
        <p className="mt-2 text-[12.5px] leading-snug text-[var(--dim)]">
          Famílias chegam pela estrada, uma de cada vez, quando há teto livre ({eco.housingFree} vagas),
          comida para {Math.floor(eco.foodDays)} dias e aprovação do povo de 40% ou mais.
          {(snap.immigrationCooldown ?? 0) > 0
            ? ` Próxima família em ~${snap.immigrationCooldown} dias, se a vida seguir boa.`
            : " A estrada está aberta para a próxima família."}
        </p>
      </section>

      <section aria-label="Aprovação do povo" className="rounded-2xl bg-black/25 p-3">
        <h3 className="font-display flex items-center gap-2 font-bold">
          <ThumbsUp className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden />
          Aprovação do povo · {approval(snap).total}%
        </h3>
        <div className="mt-2 h-3 overflow-hidden rounded-full bg-black/40"
          role="progressbar" aria-label={`Aprovação do povo: ${approval(snap).total} por cento, ${approvalLabel(approval(snap).total)}`}
          aria-valuenow={approval(snap).total} aria-valuemin={0} aria-valuemax={100}>
          <div className={`h-full rounded-full transition-all ${approval(snap).total >= 55 ? "bg-[#8fbf5a]" : approval(snap).total >= 40 ? "bg-[var(--accent-bright)]" : "bg-[#c0392b]"}`}
            style={{ width: `${approval(snap).total}%` }} />
        </div>
        <p className="mt-1.5 text-[13px] font-semibold capitalize">{approvalLabel(approval(snap).total)}.</p>
        <ul className="mt-1.5 space-y-0.5 text-[13px]">
          {approval(snap).parts.map((part) => (
            <li key={part.label} className="flex items-baseline justify-between gap-3">
              <span className="text-[var(--dim)]">{part.label}</span>
              <strong className={part.value >= 0 ? "text-[var(--hope)]" : "text-[#e8a37a]"}>
                {part.value >= 0 ? `+${part.value}` : part.value}
              </strong>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[12.5px] leading-snug text-[var(--dim)]">
          Abaixo de 40% nenhuma família nova fica; abaixo de 25% gente daqui vai embora.
          Comida variada, água, teto, mercado e templo no alcance das casas e imposto leve
          fazem a aprovação subir — e ela também é requisito para ampliar a Casa Central.
        </p>
      </section>

      <section aria-label="Vida no vale" className="rounded-2xl border border-[#e8a8bf]/25 bg-[#33222c]/70 p-3">
        <h3 className="font-display flex items-center gap-2 font-bold">
          <Heart className="h-5 w-5 fill-[#e06a8a] text-[#e06a8a]" aria-hidden />
          Vida no vale · {friendshipHearts(snap)}/10 corações
        </h3>
        <p className="mt-1.5 flex items-center gap-0.5" aria-label={`Amizade do povo: ${friendshipHearts(snap)} de 10 corações`}>
          {Array.from({ length: 10 }, (_, i) => (
            <Heart key={i} className={`h-4.5 w-4.5 ${i < friendshipHearts(snap) ? "fill-[#e06a8a] text-[#e06a8a]" : "text-[var(--dim)] opacity-50"}`} aria-hidden />
          ))}
        </p>
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[13px]">
          <div className="flex justify-between"><dt className="text-[var(--dim)]">Pedidos cumpridos</dt><dd className="font-bold">{snap.stats.requestsDone ?? 0}</dd></div>
          <div className="flex justify-between"><dt className="text-[var(--dim)]">Pedidos abertos</dt><dd className="font-bold">{(snap.requests ?? []).length}</dd></div>
          <div className="flex justify-between"><dt className="text-[var(--dim)]">Coletas pegas</dt><dd className="font-bold">{snap.stats.forageCollected ?? 0}</dd></div>
          <div className="flex justify-between"><dt className="text-[var(--dim)]">Coleta no mapa</dt><dd className="font-bold">{(snap.forage ?? []).length} pontos</dd></div>
          <div className="flex justify-between"><dt className="text-[var(--dim)]">Peixes fisgados</dt><dd className="font-bold">{snap.stats.fishCaught ?? 0}</dd></div>
          <div className="flex justify-between"><dt className="text-[var(--dim)]">Colheitas ★★</dt><dd className="font-bold">{snap.stats.goldHarvests ?? 0}</dd></div>
        </dl>
        <p className="mt-2 text-[12.5px] leading-snug text-[var(--dim)]">
          Pedidos chegam na central do sino (tecla N). Pontinhos dourados no mapa são coleta da estação;
          argolas na água são pesca — {Math.max(0, FISH_CASTS_PER_DAY - (snap.fishCastsToday ?? 0))} lançamentos restantes hoje.
          Espantalho, colmeias e solo forte fazem a colheita sair prata ★ ou ouro ★★.
        </p>
        <button type="button" onClick={props.onOpenInbox}
          className="btn-ghost mt-2.5 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold"
          aria-label="Abrir a central de cartas e pedidos">
          <Bell className="h-4.5 w-4.5 text-[var(--accent-bright)]" aria-hidden />
          Abrir central de cartas{(snap.requests ?? []).length ? ` · ${(snap.requests ?? []).length} pedido${(snap.requests ?? []).length > 1 ? "s" : ""}` : ""}
        </button>
      </section>

      <section aria-label="Economia e estoque" className="rounded-2xl bg-black/25 p-3">
        <h3 className="font-display flex items-center gap-2 font-bold">
          <Package className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> Economia e estoque
        </h3>
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[13px]">
          <div className="flex justify-between"><dt className="text-[var(--dim)]">Comida/dia</dt><dd className={eco.foodPerDay < 0 ? "font-bold text-[#e8a37a]" : "font-bold"}>{signed(eco.foodPerDay)}</dd></div>
          <div className="flex justify-between"><dt className="text-[var(--dim)]">Estoque dura</dt><dd className="font-bold">{Math.floor(eco.foodDays)} dias</dd></div>
          <div className="flex justify-between"><dt className="text-[var(--dim)]">Ouro/dia</dt><dd className={eco.goldPerDay < 0 ? "font-bold text-[#e8a37a]" : "font-bold"}>{signed(eco.goldPerDay)}</dd></div>
          <div className="flex justify-between"><dt className="text-[var(--dim)]">Manutenção/dia</dt><dd className="font-bold">−{eco.upkeepPerDay.toFixed(1)}</dd></div>
          <div className="flex justify-between"><dt className="text-[var(--dim)]">Madeira/dia</dt><dd className="font-bold">{signed(eco.woodPerDay)}</dd></div>
          <div className="flex justify-between"><dt className="text-[var(--dim)]">Pedra/dia</dt><dd className="font-bold">{signed(eco.stonePerDay)}</dd></div>
        </dl>
        <p className="mt-2 text-[12.5px] leading-snug text-[var(--dim)]">
          Estoque: comida {fmt(snap.food)}/{fmt(foodCap(snap))} · madeira {fmt(snap.wood)}/{fmt(storageCap(snap))} ·
          pedra {fmt(snap.stone)} · minério de ferro {fmt(snap.ores?.ferro ?? 0)} · barras de ferro {fmt(snap.iron)} ·
          sementes {fmt(snap.seeds)}. Detalhe completo no botão de recursos do topo.
          Sem celeiro/armazém, o excedente se perde.
        </p>
        <div className="mt-2">
          <div className="flex justify-between text-[12.5px] font-semibold">
            <span>🌲 Saúde da floresta</span><span>{Math.round(snap.forest)}%</span>
          </div>
          <div className="mt-0.5 h-2.5 overflow-hidden rounded-full bg-black/40">
            <div className="h-full rounded-full bg-[#5d9c46] transition-all" style={{ width: `${snap.forest}%` }} />
          </div>
          <p className="mt-1 text-[12px] leading-snug text-[var(--dim)]">
            Árvore derrubada cai de verdade e vira toco. Mudas crescendo: {snap.saplings?.length ?? 0} ·
            derrubadas: {snap.stats.treesFelled ?? 0} · plantadas: {snap.stats.treesPlanted ?? 0}.
            Lenha de galhos: {fmt(snap.firewood ?? 0)}/{fmt(firewoodCap(snap))} (aquece o inverno antes da madeira de obra).
          </p>
          <div className="mt-2 grid grid-cols-3 gap-1.5" role="group" aria-label="Manejo da mata">
            {FOREST_MODES.map((m) => (
              <button key={m.id} type="button" aria-pressed={(snap.forestMode ?? "sustentavel") === m.id}
                aria-label={`Manejo da mata ${m.name}: ${m.desc}`}
                title={m.desc}
                onClick={() => props.doAction((g) => setForestMode(g, m.id as ForestMode))}
                className="btn-ghost rounded-xl px-2 py-2 text-[12.5px] font-bold">
                {(snap.forestMode ?? "sustentavel") === m.id ? "● " : ""}{m.name}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[12px] leading-snug text-[var(--dim)]">
            {FOREST_MODES.find((m) => m.id === (snap.forestMode ?? "sustentavel"))?.desc}
          </p>
          {(() => {
            const log = logisticsSummary(snap);
            return (
              <p className="mt-2 rounded-xl bg-black/25 px-3 py-2 text-[12.5px] leading-snug" aria-label="Resumo da rede de abastecimento">
                🛒 <strong>Rede de abastecimento:</strong> {log.supplied}/{log.total} obras ligadas ·
                estradas na rede {log.roadsConnected}/{log.roadsTotal}.
                Perto da Casa Central não precisa de estrada; longe, estrada conectada ou pátio.
                Camada 🛒 Logística (tecla L) mostra raios e rede. 🌧️ {rainOutlook(snap)}
              </p>
            );
          })()}
        </div>
      </section>

      <section aria-label="Construir">
        <button type="button" onClick={() => props.onOpenBuildMenu?.()}
          className="btn-royal flex w-full items-center justify-center gap-2 rounded-2xl px-5 py-4 text-base"
          aria-label="Abrir o menu de construção">
          <Hammer className="h-5 w-5" aria-hidden /> Menu de construção
        </button>
        <p className="mt-2 text-[13px] leading-snug text-[var(--dim)]">
          Casas, celeiro, mercado, poço, curral… tudo onde você apontar no mapa.
          No mesmo menu: demarcar campo, estrada, cerca, praça,
          desmatar, reflorestar e demolir. Construtores: {snap.jobs.construtores}.
        </p>
      </section>

      <section aria-label="Pilares do reino" className="space-y-2">
        <Bar label="Esperança" value={snap.hope} color="#8fbf5a" />
        <Bar label="Descontentamento" value={snap.discontent} color="#c0392b" />
        <p className="text-[13px] leading-snug text-[var(--dim)]">
          {snap.kingName}, {snap.kingAge} anos · herdeira {snap.heirName}, {snap.heirAge} anos.
          Força de defesa: <strong className="text-[var(--text)]">{defensePower(snap)}</strong>.
        </p>
      </section>

      <section aria-label="Guarda e batedores">
        <TrainingPanel snap={snap} doAction={doAction} notify={props.notify} />
      </section>

      <section aria-label="Trabalhos">
        <h3 className="font-display mb-1 font-bold">Ofícios do povo</h3>
        <p className="mb-2 text-[13px] text-[var(--dim)]">
          Força de trabalho {workforce(snap)} · ociosos {idleWorkers(snap)} · soldados {snap.soldiers}/{soldierCap(snap)}
        </p>
        {idleWorkers(snap) > 0 && (
          <button type="button" onClick={() => doAction((g) => distributeIdle(g))}
            className="btn-ghost mb-2 flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-bold"
            aria-label={`Distribuir os ${idleWorkers(snap)} trabalhadores ociosos onde o reino mais precisa`}>
            <Users className="h-4 w-4 text-[var(--accent-bright)]" aria-hidden />
            Distribuir {idleWorkers(snap)} ocioso(s) onde precisa
          </button>
        )}
        <div className="space-y-1.5">
          {jobs.map((job) => {
            const Icon = JOB_ICONS[job];
            const cap = jobCap(snap, job);
            const locked = snap.tier < JOB_TIER[job];
            return (
              <div key={job} className={`flex items-center gap-2 rounded-xl bg-black/20 px-2.5 py-1.5 ${locked ? "opacity-55" : ""}`}>
                <Icon className="h-5 w-5 shrink-0 text-[var(--accent-bright)]" aria-hidden />
                <div className="min-w-0 flex-1 leading-tight">
                  <p className="text-sm font-bold">{JOB_LABELS[job]} <span className="text-[11px] font-semibold text-[var(--dim)]">máx {cap}</span></p>
                  <p className="truncate text-[11.5px] text-[var(--dim)]">
                    {locked ? `Liberado ao virar ${TIERS[JOB_TIER[job]]?.name}` : cap === 0 ? "Sem estrutura para este ofício ainda" : JOB_HINTS[job]}
                  </p>
                </div>
                <button
                  type="button" aria-label={`Tirar um trabalhador de ${JOB_LABELS[job]}`}
                  disabled={snap.jobs[job] <= 0}
                  onClick={() => doAction((g) => { g.jobs[job] = Math.max(0, g.jobs[job] - 1); return ""; })}
                  className="btn-ghost rounded-lg p-1.5"
                >
                  <Minus className="h-4 w-4" aria-hidden />
                </button>
                <span className="w-8 text-center font-display text-base font-bold" aria-label={`${JOB_LABELS[job]}: ${snap.jobs[job]}`}>
                  {snap.jobs[job]}
                </span>
                <button
                  type="button" aria-label={`Adicionar trabalhador a ${JOB_LABELS[job]}`}
                  disabled={idleWorkers(snap) <= 0}
                  onClick={() => doAction((g) => { g.jobs[job] += 1; return ""; })}
                  className="btn-ghost rounded-lg p-1.5"
                >
                  <Plus className="h-4 w-4" aria-hidden />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      <ForgePanel snap={snap} doAction={doAction} onOpenBuildMenu={props.onOpenBuildMenu} />

      <section aria-label="Imposto e ração" className="space-y-3">
        <div>
          <h3 className="font-display mb-1.5 font-bold">Imposto</h3>
          <div className="flex gap-1.5">
            {["Baixo", "Normal", "Alto"].map((label, i) => (
              <button
                key={label} type="button" aria-pressed={snap.tax === i}
                onClick={() => doAction((g) => { g.tax = i; return `Imposto ${label.toLowerCase()} decretado.`; })}
                className="btn-ghost flex-1 rounded-lg px-2 py-2 text-sm font-semibold"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <h3 className="font-display mb-1.5 font-bold">Ração de comida</h3>
          <div className="flex gap-1.5">
            {["Farta", "Normal", "Curta"].map((label, i) => (
              <button
                key={label} type="button" aria-pressed={snap.ration === i}
                onClick={() => doAction((g) => { g.ration = i; return `Ração ${label.toLowerCase()} decretada.`; })}
                className="btn-ghost flex-1 rounded-lg px-2 py-2 text-sm font-semibold"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section aria-label="Estradas, caravanas e fronteiras" className="rounded-2xl bg-black/25 p-3">
        <h3 className="font-display flex items-center gap-2 font-bold">
          <Route className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> Estradas, pontes e caravanas
        </h3>
        <p className="mt-1 text-[13px] leading-snug text-[var(--dim)]">
          {Math.round((snap.drawings ?? []).filter((d) => d.kind === "estrada").reduce((a, d) => a + d.length, 0))} de estrada ·
          {" "}{bridgeCount(snap)} ponte(s) de madeira · território até {territoryRadius(snap)} do centro ·
          {" "}{(snap.caravans ?? []).length} caravana(s) na estrada
          {snap.stats.caravansDone ? ` · ${snap.stats.caravansDone} chegaram` : ""}
          {snap.stats.caravansRobbed ? ` · ${snap.stats.caravansRobbed} assaltadas` : ""}.
          Estrada sobre o rio vira ponte (madeira + pedra); campo e casa encostados em estrada rendem mais.
        </p>
        <button type="button" onClick={() => doAction((g) => dispatchCaravan(g))}
          disabled={!longestRoad(snap)}
          className="btn-ghost mt-2 flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-bold"
          aria-label="Despachar uma caravana pelas suas estradas (24 de comida)">
          <Route className="h-4 w-4" aria-hidden />
          {longestRoad(snap) ? "Despachar caravana · 24 comida" : "Caravana pede uma estrada longa desenhada"}
        </button>
        {(snap.caravans ?? []).map((c) => (
          <div key={c.id} className="mt-1.5 flex items-center gap-2 rounded-lg bg-black/25 px-2.5 py-1.5 text-[12.5px]">
            <span className="min-w-0 flex-1">{c.name} · {Math.round(c.progress * 100)}% · ~{c.cargo} ouro{c.escort ? " · escoltada" : ""}</span>
            {!c.escort && (
              <button type="button" onClick={() => doAction((g) => escortCaravan(g, c.id))}
                className="shrink-0 rounded-lg bg-[rgba(217,164,65,0.3)] px-2 py-1 font-bold text-[#ffe9b8]"
                aria-label={`Escoltar a ${c.name} por 18 ouro`}>
                Escoltar · 18
              </button>
            )}
          </div>
        ))}
        {snap.festivalOffer && (
          <button type="button" onClick={() => doAction((g) => celebrateFestival(g))}
            className="btn-royal mt-2 flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm"
            aria-label={`Celebrar a ${snap.festivalOffer.name}`}>
            <PartyPopper className="h-4 w-4" aria-hidden />
            Celebrar a {snap.festivalOffer.name} ({snap.festivalOffer.expiresIn}d para decidir)
          </button>
        )}
        {snap.festival && snap.festivalDays > 0 && (
          <p className="mt-2 text-[13px] font-semibold text-[var(--hope)]">
            🎉 {snap.festival.name} na praça por mais {snap.festivalDays} dias.
          </p>
        )}
        {snap.disaster && (
          <button type="button" onClick={() => doAction((g) => respondDisaster(g))}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[#b85c32] px-3 py-2.5 text-sm font-bold text-white"
            aria-label={`Responder ao desastre: ${DISASTER_LABELS[snap.disaster.kind].name}`}>
            <Flame className="h-4 w-4" aria-hidden />
            {DISASTER_LABELS[snap.disaster.kind].name} em andamento — responder agora
          </button>
        )}
      </section>

      <section aria-label="Objetivos">
        <h3 className="font-display mb-2 font-bold">
          Objetivos da coroa · {snap.objectivesDone.length}/{OBJECTIVES.length}
        </h3>
        <ul className="space-y-1.5">
          {OBJECTIVES.map((o) => {
            const done = snap.objectivesDone.includes(o.id);
            const pr = done ? null : objectiveProgress(snap, o.id);
            return (
              <li key={o.id} className={`rounded-lg px-2.5 py-1.5 text-sm ${done ? "bg-black/10 text-[var(--dim)]" : "bg-black/20"}`}>
                <strong className={done ? "line-through" : ""}>{done ? "✓ " : ""}{o.title}</strong>
                {pr && <span className="ml-1.5 text-[12px] font-bold text-[var(--accent-bright)]">{pr.cur}/{pr.target}</span>}
                {!done && (
                  <>
                    <span className="block text-[12.5px] text-[var(--dim)]">{o.hint}</span>
                    {pr && pr.target > 1 && (
                      <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-black/40">
                        <span className="block h-full rounded-full bg-[var(--accent-bright)] transition-all"
                          style={{ width: `${Math.min(100, (pr.cur / pr.target) * 100)}%` }} />
                      </span>
                    )}
                    <span className="block text-[11.5px] font-semibold text-[var(--parchment-dim)]">
                      Recompensa: {rewardLabel(o.reward)}
                    </span>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

function TerraPanel(props: GameScreenProps & { snap: GameState }) {
  const { snap, doAction } = props;
  const total = Math.floor(herdTotal(snap));
  const cap = herdCap(snap);
  const enclosures = enclosuresOf(snap);
  const waiting = Math.floor(herdWaitingTotal(snap));
  return (
    <div className="space-y-4">
      <OreStockPanel snap={snap} doAction={doAction} />
      <section aria-label="Rebanho do reino">
        <h3 className="font-display mb-1 flex items-center gap-2 font-bold">
          <Fence className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> Rebanho do reino
        </h3>
        {enclosures.length === 0 ? (
          <p className="mb-2 rounded-xl border border-[#e8a37a]/50 bg-[#5a2c12]/55 px-3 py-2.5 text-[13px] font-semibold leading-snug text-[#ffe9dc]" role="status">
            Sem cercado — construa um curral ou feche uma cerca com a ferramenta Cerca;
            vaqueiros capturam animais selvagens e só então eles entram no rebanho.
            {waiting > 0 && <> {waiting} {waiting === 1 ? "animal aguardando" : "animais aguardando"} cercado.</>}
            {" "}Vaqueiros: {snap.jobs.vaqueiros}.
          </p>
        ) : (
          <p className="mb-2 rounded-xl bg-black/25 px-3 py-2.5 text-[13px] font-semibold leading-snug" role="status">
            {total}/{cap} cabeças em {enclosures.length} {enclosures.length === 1 ? "cercado" : "cercados"}
            {" "}· vaqueiros {snap.jobs.vaqueiros} · estrume {fmt(snap.estrume)}.
            {waiting > 0
              ? <> {waiting} aguardando vaga — amplie o cercado ou faça outro.</>
              : total < cap
                ? snap.jobs.vaqueiros > 0
                  ? <> Captura em andamento: os vaqueiros trazem animais até lotar.</>
                  : <> Há vaga, mas ninguém captura: designe vaqueiros na aba Reino.</>
                : <> Cercado lotado.</>}
          </p>
        )}
        <p className="mb-2 text-[13px] leading-snug text-[var(--dim)]">
          Leite, ovos e lã chegam todo dia do rebanho cercado; pastagem plantada
          alimenta o gado sem tocar no celeiro. Curral e cerca fechada somam capacidade.
        </p>
        <div className="mb-3 h-3 overflow-hidden rounded-full bg-black/40" aria-label={`Cercados: ${total} de ${cap}`}>
          <div className="h-full rounded-full bg-[var(--hope)] transition-all" style={{ width: `${Math.min(100, (total / Math.max(1, cap)) * 100)}%` }} />
        </div>
        <div className="space-y-2">
          {ANIMALS.map((animal) => {
            const Icon = ANIMAL_ICONS[animal.id] ?? Beef;
            const count = Math.floor(snap.herds[animal.id] ?? 0);
            return (
              <article key={animal.id} className="rounded-xl bg-black/20 p-3">
                <div className="flex items-start gap-2.5">
                  <Icon className="mt-0.5 h-6 w-6 shrink-0 text-[var(--accent-bright)]" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="font-display text-sm font-bold">
                      {animal.name} <span className="ml-1 text-base text-[var(--accent-bright)]">{count}</span>
                    </p>
                    <p className="text-[12.5px] leading-snug text-[var(--dim)]">{animal.desc}</p>
                    <p className="mt-0.5 text-[12px] text-[var(--parchment-dim)]">
                      {animal.dailyFood > 0 ? `+${(animal.dailyFood * count).toFixed(1)} comida/dia ` : ""}
                      {animal.dailyGold > 0 ? `+${(animal.dailyGold * count).toFixed(1)} ouro/dia ` : ""}
                      · abate rende {animal.slaughterFood} comida/cabeça
                    </p>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => doAction((g) => buyAnimals(g, animal.id, 1))}
                    className="btn-ghost rounded-lg px-2.5 py-1.5 text-[13px] font-semibold"
                    aria-label={`Comprar 1 de ${animal.name}`}>
                    Comprar 1 · {animal.buyCost} ouro
                  </button>
                  <button type="button" onClick={() => doAction((g) => buyAnimals(g, animal.id, 5))}
                    className="btn-ghost rounded-lg px-2.5 py-1.5 text-[13px] font-semibold"
                    aria-label={`Comprar 5 de ${animal.name}`}>
                    Comprar 5 · {animal.buyCost * 5}
                  </button>
                  <button type="button" disabled={count <= 0} onClick={() => doAction((g) => sellAnimals(g, animal.id, 5))}
                    className="btn-ghost rounded-lg px-2.5 py-1.5 text-[13px] font-semibold"
                    aria-label={`Vender 5 de ${animal.name}`}>
                    Vender 5
                  </button>
                  <button type="button" disabled={count <= 0} onClick={() => doAction((g) => slaughterAnimals(g, animal.id, 5))}
                    className="btn-ghost rounded-lg px-2.5 py-1.5 text-[13px] font-semibold"
                    aria-label={`Abater 5 de ${animal.name}`}>
                    Abater 5
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section aria-label="Regiões e aldeias">
        <h3 className="font-display mb-1 flex items-center gap-2 font-bold">
          <Tent className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> Regiões e aldeias
        </h3>
        <p className="mb-2 text-[13px] text-[var(--dim)]">
          Toque numa região no mapa (acampamentos com fogueira) ou funde por aqui.
          Aldeias produzem todo dia e aumentam a moradia do reino.
        </p>
        <div className="space-y-2">
          {activeRegions().map((region) => {
            const founded = snap.villages.includes(region.id);
            return (
              <article key={region.id} className={`rounded-xl border p-3 ${founded ? "border-[var(--accent)] bg-[rgba(217,164,65,0.12)]" : "border-[var(--border)] bg-black/20"}`}>
                <p className="font-display text-sm font-bold">
                  {founded ? region.villageName : region.name}
                  {founded && <span className="ml-2 text-[11px] font-bold uppercase tracking-wide text-[var(--hope)]">fundada</span>}
                </p>
                <p className="mt-0.5 text-[12.5px] leading-snug text-[var(--dim)]">
                  {founded ? region.villageDesc : region.desc}
                </p>
                <p className="mt-0.5 text-[12.5px] font-semibold">Produz: {region.produces} · mercadoria: {resourceById(region.good)?.name.toLowerCase()}</p>
                <p className="mt-0.5 text-[12px] text-[var(--dim)]">
                  {founded ? `Governada por ${region.governor}. ` : `Quem governaria: ${region.governor}. `}{region.custom}
                </p>
                {!founded && region.island && <IslandChecklist snap={snap} />}
                {!founded && (
                  <button type="button"
                    disabled={!!region.island && !islandAccess(snap).ok}
                    onClick={() => doAction((g) => foundVillage(g, region.id))}
                    className="btn-royal mt-2 rounded-lg px-3.5 py-1.5 text-sm"
                    aria-label={region.island && !islandAccess(snap).ok
                      ? `${region.villageName} bloqueada: cumpra os requisitos da Ilha Longínqua primeiro`
                      : `Fundar ${region.villageName}`}>
                    Fundar {region.villageName} · {region.cost.gold} ouro · {region.cost.wood} mad · {region.cost.food} comida
                  </button>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <section aria-label="Campos do reino">
        <h3 className="font-display mb-1 flex items-center gap-2 font-bold">
          <Sprout className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> Campos ({snap.fields.length})
        </h3>
        <p className="mb-2 text-[13px] leading-snug text-[var(--dim)]">
          Nenhum campo vem pronto: abra o menu Construir no canto do mapa, escolha Campo
          e arraste um retângulo em terra livre — delta, floresta, fronteira, onde você decidir.
          Campo maior pede mais semente e mais agricultores, e colhe proporcionalmente mais.
          Toque num campo para plantar, irrigar, adubar, renomear e melhorar o terreno.
        </p>
        {snap.fields.length === 0 && (
          <p className="mb-2 rounded-xl bg-[rgba(217,164,65,0.14)] p-3 text-sm font-semibold">
            Nenhum campo demarcado ainda. A primavera não espera: demarque e plante.
          </p>
        )}
        <ul className="space-y-1.5">
          {snap.fields.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                onClick={() => { props.setSelected(f.id); props.setPanelOpen(false); }}
                className="btn-ghost flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm"
                aria-label={`Ver campo ${f.name}`}
              >
                <span className="min-w-0">
                  <strong>{f.name}</strong>
                  <span className="block truncate text-[12px] text-[var(--dim)]">
                    {fieldArea(f).toFixed(1)} ha · {TERRAIN_LABELS[f.terrain]} · solo {Math.round(f.soil * 100)}%
                    {f.level > 0 ? ` · ${"★".repeat(f.level)}` : ""}
                  </span>
                </span>
                <span className="shrink-0 text-[12.5px] font-semibold text-[var(--parchment-dim)]">
                  {f.stage === "vazio" && "vazio"}
                  {f.stage === "pousio" && "pousio"}
                  {f.stage === "plantando" && `semeando ${Math.round(f.progress * 100)}%`}
                  {f.stage === "crescendo" && `${cropById(f.cropId)?.name} ${Math.round(f.growth * 100)}%`}
                  {f.stage === "pronto" && "pronto!"}
                  {f.stage === "colhendo" && `colhendo ${Math.round(f.progress * 100)}%`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}


// ------------------------------------------------------- mercado vivo
// Gráfico de preços por recurso e região (capital + 5 continentes), com
// melhor compra/venda e alerta: comprar barato, vender caro, especular.
function MarketPanel(props: GameScreenProps & { snap: GameState }) {
  const { snap, doAction } = props;
  const [resId, setResId] = useState("vinho");
  const [hidden, setHidden] = useState<string[]>([]);
  const [alertTarget, setAlertTarget] = useState("");
  const [alertNote, setAlertNote] = useState("");
  const res = resourceById(resId);
  const markets = [
    { id: "capital", name: "Capital", color: "#e8b84a" },
    ...CONTINENTS.map((c) => ({ id: c.id, name: c.name.replace("Desertos de ", "").replace("Terras Verdes de ", ""), color: c.color })),
  ];
  const series = markets.map((m) => ({
    ...m,
    data: snap.priceHistory?.[`${m.id}:${resId}`] ?? [],
    current: m.id === "capital" ? marketPrice(snap, resId) : continentBuyPrice(snap, m.id, resId),
  })).filter((m) => m.data.length > 1);
  const visible = series.filter((m) => !hidden.includes(m.id));
  const all = visible.flatMap((m) => m.data);
  const min = Math.min(...all, 1);
  const max = Math.max(...all, min + 1);
  const pad = (max - min) * 0.12 + 0.4;
  const lo = Math.max(0, min - pad), hi = max + pad;
  const W = 340, H = 150, PL = 34, PR = 8, PT = 10, PB = 20;
  const px = (i: number, n: number) => PL + (i / Math.max(1, n - 1)) * (W - PL - PR);
  const py = (v: number) => PT + (1 - (v - lo) / (hi - lo)) * (H - PT - PB);
  const capSeries = snap.priceHistory?.[`capital:${resId}`] ?? [];
  const weekAgo = capSeries[Math.max(0, capSeries.length - 8)] ?? marketPrice(snap, resId);
  const trend = weekAgo > 0 ? ((marketPrice(snap, resId) - weekAgo) / weekAgo) * 100 : 0;
  // onde comprar mais barato e onde vender mais caro (agora)
  const buyOptions = [
    { where: "mercado da capital", price: marketBuyPrice(snap, resId), days: 0 },
    ...CONTINENTS.map((c) => ({
      where: c.name, price: continentSellPrice(snap, c.id, resId),
      days: snap.continents[c.id]?.route ? c.distanceDays : -1,
    })),
  ].sort((a, b) => a.price - b.price);
  const sellOptions = [
    { where: "mercado da capital", price: marketPrice(snap, resId), days: 0 },
    ...CONTINENTS.map((c) => ({
      where: c.name, price: continentBuyPrice(snap, c.id, resId),
      days: snap.continents[c.id]?.route ? c.distanceDays : -1,
    })),
  ].sort((a, b) => b.price - a.price);
  const bestBuy = buyOptions[0]!;
  const bestSell = sellOptions[0]!;
  const spread = bestBuy.price > 0 ? ((bestSell.price - bestBuy.price) / bestBuy.price) * 100 : 0;
  const have = Math.floor(snap.goods[resId] ?? 0);

  return (
    <section aria-label="Mercado vivo: gráfico de preços" className="rounded-2xl border border-[var(--border)] bg-black/20 p-3">
      <h3 className="font-display flex items-center gap-2 font-bold">
        <TrendingUp className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> Mercado vivo
      </h3>
      <p className="mt-1 text-[13px] leading-snug text-[var(--dim)]">
        Preço de venda de cada mercadoria na capital e em cada continente, dia a dia.
        Compre onde está barato, venda onde pagam caro — a economia deles mexe nos preços.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="mercado-recurso">Mercadoria do gráfico</label>
        <select
          id="mercado-recurso" value={resId} onChange={(e) => setResId(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-black/40 px-2.5 py-2 text-sm font-semibold text-[var(--text)]"
        >
          {RESOURCES.map((r) => (
            <option key={r.id} value={r.id}>{r.name} · armazém {Math.floor(snap.goods[r.id] ?? 0)}</option>
          ))}
        </select>
        <span className={`rounded-lg px-2.5 py-2 text-[13px] font-bold ${trend >= 0 ? "bg-[rgba(143,191,90,0.18)] text-[#b8dd8f]" : "bg-[rgba(224,106,74,0.18)] text-[#f0a58c]"}`}>
          Capital {marketPrice(snap, resId)} ouro · {trend >= 0 ? "▲" : "▼"} {Math.abs(trend).toFixed(0)}% em 7 dias
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 w-full rounded-xl bg-black/30" role="img"
        aria-label={`Gráfico de preços de ${res?.name} nos últimos 60 dias: capital e cinco continentes`}>
        {[0, 0.5, 1].map((k) => {
          const v = lo + (hi - lo) * k;
          return (
            <g key={k}>
              <line x1={PL} x2={W - PR} y1={py(v)} y2={py(v)} stroke="rgba(232,217,176,0.14)" strokeWidth={1} />
              <text x={PL - 4} y={py(v) + 3} textAnchor="end" fontSize={9} fill="#b8a37e">{v.toFixed(0)}</text>
            </g>
          );
        })}
        <text x={PL} y={H - 6} fontSize={9} fill="#b8a37e">há 60 dias</text>
        <text x={W - PR} y={H - 6} textAnchor="end" fontSize={9} fill="#b8a37e">hoje</text>
        {visible.map((m) => (
          <polyline
            key={m.id} fill="none" stroke={m.color} strokeWidth={m.id === "capital" ? 2.6 : 1.7}
            strokeLinejoin="round" strokeLinecap="round" opacity={m.id === "capital" ? 1 : 0.85}
            points={m.data.map((v, i) => `${px(i, m.data.length).toFixed(1)},${py(v).toFixed(1)}`).join(" ")}
          />
        ))}
        {visible.map((m) => (
          <circle key={`dot-${m.id}`} cx={px(m.data.length - 1, m.data.length)} cy={py(m.current)} r={3} fill={m.color} stroke="#2b2118" strokeWidth={1} />
        ))}
      </svg>
      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Mostrar ou esconder regiões no gráfico">
        {series.map((m) => (
          <button
            key={m.id} type="button" aria-pressed={!hidden.includes(m.id)}
            onClick={() => setHidden((prev) => prev.includes(m.id) ? prev.filter((x) => x !== m.id) : [...prev, m.id])}
            className="btn-ghost rounded-lg px-2 py-1.5 text-[12px] font-semibold"
            style={{ opacity: hidden.includes(m.id) ? 0.45 : 1 }}
          >
            <span className="mr-1.5 inline-block h-2 w-4 rounded-full align-middle" style={{ background: m.color }} aria-hidden />
            {m.name} · {m.current}
          </button>
        ))}
      </div>
      <div className="mt-3 grid gap-2 text-[13px] sm:grid-cols-2">
        <div className="rounded-xl bg-black/25 p-2.5">
          <p className="font-display font-bold text-[var(--hope)]">Comprar mais barato</p>
          <p className="mt-0.5">{bestBuy.where}: <strong>{bestBuy.price} ouro/un</strong>
            {bestBuy.days > 0 ? ` · rota de ${bestBuy.days} dias` : bestBuy.days < 0 ? " · rota fechada" : " · na hora"}</p>
          <button type="button" onClick={() => doAction((g) => buyGoods(g, resId, 10))}
            className="btn-ghost mt-2 w-full rounded-lg px-2 py-2 text-[12.5px] font-semibold"
            aria-label={`Comprar 10 de ${res?.name} no mercado da capital`}>
            Comprar 10 na capital · {Math.round(marketBuyPrice(snap, resId) * 10)} ouro
          </button>
        </div>
        <div className="rounded-xl bg-black/25 p-2.5">
          <p className="font-display font-bold text-[var(--accent-bright)]">Vender mais caro</p>
          <p className="mt-0.5">{bestSell.where}: <strong>{bestSell.price} ouro/un</strong>
            {bestSell.days > 0 ? ` · rota de ${bestSell.days} dias` : bestSell.days < 0 ? " · rota fechada" : " · na hora"}</p>
          <button type="button" disabled={have <= 0} onClick={() => doAction((g) => sellGoods(g, resId, 10))}
            className="btn-ghost mt-2 w-full rounded-lg px-2 py-2 text-[12.5px] font-semibold"
            aria-label={`Vender 10 de ${res?.name} no mercado da capital`}>
            Vender {Math.min(10, have)} na capital · ≈{Math.round(marketPrice(snap, resId) * Math.min(10, have))} ouro
          </button>
        </div>
      </div>
      <p className="mt-2 rounded-xl border border-[var(--accent)]/40 bg-[rgba(217,164,65,0.08)] p-2.5 text-[13px]">
        <strong>Oportunidade:</strong> comprar em {bestBuy.where} e vender em {bestSell.where} rende
        {" "}<strong className={spread > 15 ? "text-[#b8dd8f]" : ""}>{spread.toFixed(0)}%</strong> por unidade
        {bestSell.days > 0 || bestBuy.days > 0 ? " — descontando viagem e piratas, é o jogo da especulação." : "."}
        {spread > 40 ? " Margem rara: vale encher o armazém." : spread < 8 ? " Margem fina hoje: espere o preço andar." : ""}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <BellRing className="h-4.5 w-4.5 text-[var(--accent-bright)]" aria-hidden />
        <label className="text-[13px] font-semibold" htmlFor="alerta-preco">Alertar quando {res?.name.toLowerCase()} chegar a</label>
        <input
          id="alerta-preco" inputMode="decimal" value={alertTarget}
          onChange={(e) => setAlertTarget(e.target.value.replace(/[^0-9.,]/g, ""))}
          placeholder={String(marketPrice(snap, resId))}
          className="w-20 rounded-lg border border-[var(--border)] bg-black/40 px-2 py-1.5 text-sm text-[var(--text)]"
        />
        <button
          type="button" className="btn-ghost rounded-lg px-2.5 py-1.5 text-[13px] font-semibold"
          aria-label={`Criar alerta de preço para ${res?.name}`}
          onClick={() => {
            const target = Number(alertTarget.replace(",", "."));
            if (!target || target <= 0) { setAlertNote("Digite um preço válido."); return; }
            const dir = target >= marketPrice(snap, resId) ? "acima" : "abaixo";
            try {
              localStorage.setItem("reino-price-alert", JSON.stringify({ resId, target, dir }));
              setAlertNote(`Alerta armado: aviso quando ${res?.name.toLowerCase()} ${dir === "acima" ? "subir a" : "cair a"} ${target} ouro na capital.`);
            } catch { setAlertNote("Não consegui guardar o alerta neste aparelho."); }
          }}
        >
          Armar alerta
        </button>
        {alertNote && <span className="w-full text-[12.5px] text-[var(--dim)]">{alertNote}</span>}
      </div>
    </section>
  );
}

function MundoPanel(props: GameScreenProps & { snap: GameState }) {
  const { snap, doAction } = props;
  const [continentId, setContinentId] = useState(CONTINENTS[0]?.id ?? "aurelia");
  const [tradeRes, setTradeRes] = useState("vinho");
  const [qty, setQty] = useState(10);
  const def = continentById(continentId) ?? CONTINENTS[0];
  if (!def) return null;
  const st = snap.continents[def.id] ?? { relation: 0, route: false, stability: 50, wealth: 50 };
  const resName = (id: string) => resourceById(id)?.name ?? id;
  const exportPrice = continentBuyPrice(snap, def.id, tradeRes);
  const importPrice = continentSellPrice(snap, def.id, tradeRes);
  const have = Math.floor(snap.goods[tradeRes] ?? 0);

  return (
    <div className="space-y-4">
      <TierLock snap={snap} need={3} what="Rotas além-mar" />
      <section aria-label="Mapa-múndi dos continentes">
        <h3 className="font-display mb-1 flex items-center gap-2 font-bold">
          <Globe2 className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> O mundo além-mar
        </h3>
        <p className="mb-2 text-[13px] leading-snug text-[var(--dim)]">
          Seu reino fica no continente natal, ao redor da Grande Cisterna. Além do mar há
          <strong className="text-[var(--text)]"> cinco continentes</strong>, cada um com governante,
          regra própria, economia viva e gente com nome. Abra rotas, exporte o que eles desejam,
          importe o que só eles têm. Toque num continente:
        </p>
        <svg
          viewBox="0 0 100 62" className="w-full rounded-2xl border border-[var(--border)]"
          role="img" aria-label="Mapa-múndi desenhado: continente natal no centro e cinco continentes ao redor, com rotas comerciais"
          style={{ background: "linear-gradient(180deg,#2e4a52,#24404a)" }}
        >
          {CONTINENTS.map((c) => {
            const open = snap.continents[c.id]?.route;
            const y = c.y * 0.62;
            return (
              <line key={`rota-${c.id}`} x1={50} y1={31} x2={c.x} y2={y}
                stroke={open ? "#d9a441" : "rgba(232,217,176,0.25)"}
                strokeWidth={open ? 0.55 : 0.3} strokeDasharray="1.6 1.2" />
            );
          })}
          <g>
            <ellipse cx={50} cy={31} rx={11} ry={7.5} fill="#c9b48c" stroke="#5d4630" strokeWidth={0.5} />
            <circle cx={50} cy={31} r={1.6} fill="#4a96af" stroke="#2b2118" strokeWidth={0.3} />
            <text x={50} y={42.5} textAnchor="middle" fontSize={3.4} fontWeight="bold" fill="#f0e4c8">
              {snap.kingdomName}
            </text>
            <text x={50} y={46} textAnchor="middle" fontSize={2.5} fill="#c9b48c">continente natal</text>
          </g>
          {CONTINENTS.map((c) => {
            const y = c.y * 0.62;
            const selectedCont = c.id === continentId;
            const open = snap.continents[c.id]?.route;
            return (
              <g key={c.id} onClick={() => setContinentId(c.id)} style={{ cursor: "pointer" }}>
                <ellipse cx={c.x} cy={y} rx={selectedCont ? 12.5 : 11} ry={selectedCont ? 7.6 : 6.8}
                  fill={c.color} fillOpacity={selectedCont ? 0.95 : 0.72}
                  stroke={selectedCont ? "#ffe9b8" : "#2b2118"} strokeWidth={selectedCont ? 0.7 : 0.4} />
                <text x={c.x} y={y + 0.8} textAnchor="middle" fontSize={2.9} fontWeight="bold" fill="#fff7e0"
                  style={{ pointerEvents: "none" }}>
                  {{ aurelia: "Aurelia", zharum: "Zharum", ilhas: "Ilhas das Marés", verdania: "Verdânia", bronzia: "Imp. do Bronze" }[c.id] ?? c.name}
                </text>
                {open && (
                  <text x={c.x} y={y + 4.6} textAnchor="middle" fontSize={2.3} fill="#ffe9b8" style={{ pointerEvents: "none" }}>
                    ⚓ rota aberta
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Escolher continente">
          {CONTINENTS.map((c) => (
            <button
              key={c.id} type="button" aria-pressed={continentId === c.id}
              onClick={() => setContinentId(c.id)}
              className="btn-ghost rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold"
            >
              <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ background: c.color }} aria-hidden />
              {c.name}{snap.continents[c.id]?.route ? " ⚓" : ""}
            </button>
          ))}
        </div>
      </section>

      <MarketPanel {...props} />

      {snap.shipments.length > 0 && (
        <section aria-label="Rotas em trânsito" className="rounded-xl bg-black/25 p-3">
          <h4 className="font-display flex items-center gap-2 text-sm font-bold">
            <Ship className="h-4.5 w-4.5 text-[var(--accent-bright)]" aria-hidden /> Em trânsito ({snap.shipments.length}/3)
          </h4>
          <ul className="mt-1.5 space-y-1 text-[13px]">
            {snap.shipments.map((sh, i) => (
              <li key={i} className="flex justify-between gap-2">
                <span>
                  {sh.kind === "export" ? "Exportando" : "Importando"} {sh.qty} de {resName(sh.resId).toLowerCase()}
                  {sh.kind === "export" ? " para " : " de "}{continentById(sh.continentId)?.name}
                </span>
                <strong className="shrink-0">{sh.daysLeft}d</strong>
              </li>
            ))}
          </ul>
        </section>
      )}

      <article aria-label={def.name} className="rounded-2xl border border-[var(--border)] bg-black/20 p-3">
        <h4 className="font-display text-lg font-bold leading-tight">{def.name}</h4>
        <p className="text-[12.5px] italic text-[var(--parchment-dim)]">{def.epithet}</p>
        <p className="mt-1.5 text-[13.5px] leading-snug text-[var(--dim)]">{def.desc}</p>
        <p className="mt-1.5 text-[13px]">
          <strong>{def.ruler}</strong> · capital {def.capital} · viagem de {def.distanceDays} dias
        </p>
        <div className="mt-2 rounded-xl border border-[var(--accent)]/50 bg-[rgba(217,164,65,0.1)] p-2.5">
          <p className="font-display text-[13px] font-bold text-[var(--accent-bright)]">Regra do continente: {def.ruleName}</p>
          <p className="mt-0.5 text-[13px] leading-snug">{def.ruleDesc}</p>
        </div>
        <div className="mt-3 space-y-2">
          <Bar label="Relação" value={Math.max(0, st.relation)} color="#d9a441" />
          <Bar label="Estabilidade da economia" value={st.stability} color="#8fbf5a" />
          <Bar label="Riqueza" value={st.wealth} color="#7a9ac9" />
          <p className="text-[12px] text-[var(--dim)]">
            Relação atual {Math.round(st.relation)} · economia {st.stability > 70 ? "próspera: pagam caro" : st.stability < 40 ? "em crise: preços no chão" : "em equilíbrio"}.
          </p>
        </div>
        <div className="mt-3 grid gap-2 text-[13px] sm:grid-cols-2">
          <div className="rounded-xl bg-black/25 p-2.5">
            <p className="font-display font-bold text-[var(--hope)]">Eles exportam barato</p>
            <ul className="mt-1 space-y-0.5">
              {def.exports.map((e) => (
                <li key={e.res} className="flex justify-between">
                  <span>{resName(e.res)}</span>
                  <strong>{continentSellPrice(snap, def.id, e.res)} ouro/un</strong>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-xl bg-black/25 p-2.5">
            <p className="font-display font-bold text-[var(--accent-bright)]">Eles compram caro</p>
            <ul className="mt-1 space-y-0.5">
              {def.demands.map((d) => (
                <li key={d.res} className="flex justify-between">
                  <span>{resName(d.res)}</span>
                  <strong>{continentBuyPrice(snap, def.id, d.res)} ouro/un</strong>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {!st.route ? (
          <button
            type="button" onClick={() => doAction((g) => openRoute(g, def.id))}
            className="btn-royal mt-3 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3"
            aria-label={`Abrir rota comercial para ${def.name}`}
          >
            <Ship className="h-5 w-5" aria-hidden /> Abrir rota comercial · {def.routeCost} ouro
          </button>
        ) : (
          <div className="mt-3 rounded-xl bg-black/25 p-3">
            <p className="font-display text-sm font-bold">Comerciar com {def.name}</p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <label className="sr-only" htmlFor="mercadoria-rota">Mercadoria</label>
              <select
                id="mercadoria-rota" value={tradeRes} onChange={(e) => setTradeRes(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-black/40 px-2.5 py-2 text-sm text-[var(--text)]"
              >
                {RESOURCES.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} (armazém: {Math.floor(snap.goods[r.id] ?? 0)})
                  </option>
                ))}
              </select>
              <div className="flex gap-1" role="group" aria-label="Quantidade">
                {[10, 25, 50].map((q) => (
                  <button key={q} type="button" aria-pressed={qty === q} onClick={() => setQty(q)}
                    className="btn-ghost rounded-lg px-2.5 py-2 text-[13px] font-bold">
                    {q}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              <button
                type="button" disabled={have <= 0}
                onClick={() => doAction((g) => sendShipment(g, def.id, tradeRes, qty, "export"))}
                className="btn-royal rounded-lg px-3 py-2.5 text-[13px]"
                aria-label={`Exportar ${qty} de ${resName(tradeRes)} para ${def.name}`}
              >
                Exportar {Math.min(qty, have)} · ≈{Math.round(exportPrice * Math.min(qty, have))} ouro
              </button>
              <button
                type="button"
                onClick={() => doAction((g) => sendShipment(g, def.id, tradeRes, qty, "import"))}
                className="btn-ghost rounded-lg px-3 py-2.5 text-[13px] font-semibold"
                aria-label={`Importar ${qty} de ${resName(tradeRes)} de ${def.name}`}
              >
                Importar {qty} · {Math.round(importPrice * qty)} ouro
              </button>
            </div>
            <p className="mt-1.5 text-[12px] text-[var(--dim)]">
              Eles pagam {exportPrice} ouro/un de {resName(tradeRes).toLowerCase()} e vendem por {importPrice} ouro/un.
              Viagem de ida e volta em {def.distanceDays} dias; piratas são um risco real.
            </p>
          </div>
        )}

        <div className="mt-3 flex flex-wrap gap-1.5">
          <button type="button" onClick={() => doAction((g) => continentDiplomacy(g, def.id, "presente"))}
            className="btn-ghost rounded-lg px-2.5 py-1.5 text-[13px] font-semibold">
            Presente · 60 ouro
          </button>
          <button type="button" onClick={() => doAction((g) => continentDiplomacy(g, def.id, "embaixada"))}
            className="btn-ghost rounded-lg px-2.5 py-1.5 text-[13px] font-semibold">
            Embaixada · 110 ouro
          </button>
          <button type="button" onClick={() => doAction((g) => continentDiplomacy(g, def.id, "espionar"))}
            className="btn-ghost rounded-lg px-2.5 py-1.5 text-[13px] font-semibold">
            Espionar · 45 ouro
          </button>
        </div>

        <h5 className="font-display mt-4 font-bold">Gente de {def.name}</h5>
        <div className="mt-2 space-y-2">
          {def.npcs.map((npc) => {
            const hired = snap.specialists.includes(npc.id);
            return (
              <div key={npc.id} className={`rounded-xl border p-3 ${hired ? "border-[var(--accent)] bg-[rgba(217,164,65,0.12)]" : "border-[var(--border)] bg-black/20"}`}>
                <p className="font-display text-sm font-bold">
                  {npc.name}
                  <span className="ml-2 text-[11px] font-bold uppercase tracking-wide text-[var(--parchment-dim)]">{npc.role} · {npc.trait}</span>
                  {hired && <span className="ml-2 text-[11px] font-bold uppercase tracking-wide text-[var(--hope)]">a serviço da coroa</span>}
                </p>
                <p className="mt-0.5 text-[13px] leading-snug text-[var(--dim)]">{npc.desc}</p>
                {npc.bonus && <p className="mt-0.5 text-[12.5px] font-semibold text-[var(--parchment)]">Bônus: {npc.bonus}</p>}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => doAction((g) => talkNpc(g, def.id, npc.id))}
                    className="btn-ghost rounded-lg px-2.5 py-1.5 text-[13px] font-semibold"
                    aria-label={`Conversar com ${npc.name}`}>
                    Conversar
                  </button>
                  {npc.hireCost && !hired && (
                    <button type="button" onClick={() => doAction((g) => hireSpecialist(g, def.id, npc.id))}
                      className="btn-royal rounded-lg px-2.5 py-1.5 text-[13px]"
                      aria-label={`Contratar ${npc.name}`}>
                      Contratar · {npc.hireCost} ouro
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </article>

      <section aria-label="Armazém de mercadorias">
        <h3 className="font-display mb-1 flex items-center gap-2 font-bold">
          <Package className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> Armazém do reino — {RESOURCES.length} mercadorias
        </h3>
        <p className="mb-2 text-[13px] leading-snug text-[var(--dim)]">
          Produzidas por aldeias, rebanho, oficinas e colheitas — ou importadas além-mar.
          Venda no mercado da capital ou exporte para quem paga mais. Vinho, queijo e mel em
          estoque levantam a esperança; remédios reduzem as mortes.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {RESOURCES.map((r) => {
            const qtyHave = Math.floor(snap.goods[r.id] ?? 0);
            return (
              <article key={r.id} className="rounded-xl bg-black/20 p-2.5">
                <p className="flex items-baseline justify-between gap-2">
                  <span className="font-display text-sm font-bold">{r.name}</span>
                  <span className={`font-display text-base font-black ${qtyHave > 0 ? "text-[var(--accent-bright)]" : "text-[var(--dim)]"}`}>{qtyHave}</span>
                </p>
                <p className="text-[12px] leading-snug text-[var(--dim)]">{r.desc}</p>
                <p className="mt-0.5 text-[11.5px] text-[var(--parchment-dim)]">Vem de: {r.source} · {r.use}</p>
                <p className="mt-0.5 text-[12px] font-semibold">
                  Mercado paga {marketPrice(snap, r.id)} · vende por {marketBuyPrice(snap, r.id)} ouro/un
                </p>
                <div className="mt-1.5 flex gap-1.5">
                  <button type="button" disabled={qtyHave <= 0}
                    onClick={() => doAction((g) => sellGoods(g, r.id, 10))}
                    className="btn-ghost flex-1 rounded-lg px-2 py-1.5 text-[12.5px] font-semibold"
                    aria-label={`Vender 10 de ${r.name}`}>
                    Vender 10
                  </button>
                  <button type="button"
                    onClick={() => doAction((g) => buyGoods(g, r.id, 10))}
                    className="btn-ghost flex-1 rounded-lg px-2 py-1.5 text-[12.5px] font-semibold"
                    aria-label={`Comprar 10 de ${r.name}`}>
                    Comprar 10
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function DecretosPanel(props: GameScreenProps & { snap: GameState }) {
  const { snap, doAction } = props;
  return (
    <div>
      <TierLock snap={snap} need={1} what="Decretos" />
      <p className="mb-3 text-sm text-[var(--dim)]">
        Pontos de decreto nesta estação:{" "}
        <strong className="font-display text-base text-[var(--accent-bright)]">{snap.decreePoints}/3</strong>.
        Renovam a cada estação.
      </p>
      {snap.expedition && (
        <p className="mb-3 rounded-lg bg-black/25 px-3 py-2 text-sm">
          Expedição rumo a {snap.expedition.target}: volta em {snap.expedition.daysLeft} dias.
        </p>
      )}
      {snap.war && (
        <p className="mb-3 rounded-lg bg-[#7a2c14]/50 px-3 py-2 text-sm font-semibold">
          Guerra em curso ({snap.war.strategy}): desfecho em {snap.war.daysLeft} dias.
        </p>
      )}
      <div className="space-y-2">
        {DECREES.map((d) => (
          <button
            key={d.id} type="button" disabled={snap.decreePoints <= 0}
            onClick={() => doAction((g) => applyDecree(g, d.id))}
            className="btn-ghost w-full rounded-xl p-3 text-left"
            aria-label={`Decreto: ${d.name}`}
          >
            <span className="flex items-baseline justify-between gap-2">
              <span className="font-display text-sm font-bold">{d.name}</span>
              <span className="shrink-0 text-[11.5px] font-semibold text-[var(--parchment-dim)]">{d.cost}</span>
            </span>
            <span className="mt-0.5 block text-[13px] leading-snug text-[var(--dim)]">{d.desc}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function LeisPanel(props: GameScreenProps & { snap: GameState }) {
  const { snap, doAction } = props;
  return (
    <div>
      <TierLock snap={snap} need={2} what="O Livro de Leis" />
      <p className="mb-3 text-sm text-[var(--dim)]">
        O Livro de Leis define o caráter do reinado.{" "}
        {snap.lawCooldown > 0
          ? `A tinta da última lei seca em ${snap.lawCooldown} dias.`
          : "Você pode assinar uma lei agora."}
      </p>
      <div className="space-y-2">
        {LAWS.map((law) => {
          const signed = hasLaw(snap, law.id);
          const locked = law.requires !== undefined && !hasLaw(snap, law.requires);
          return (
            <div
              key={law.id}
              className={`rounded-xl border p-3 ${
                signed ? "border-[var(--accent)] bg-[rgba(217,164,65,0.14)]"
                : law.dark ? "border-[#7a2c14] bg-black/25" : "border-[var(--border)] bg-black/20"
              }`}
            >
              <p className="font-display text-sm font-bold">
                {law.name}
                {signed && <span className="ml-2 text-[11px] font-bold uppercase tracking-wide text-[var(--accent-bright)]">em vigor</span>}
                {law.dark && !signed && <span className="ml-2 text-[11px] font-bold uppercase tracking-wide text-[#e8a37a]">lei sombria</span>}
              </p>
              <p className="mt-0.5 text-[13px] leading-snug text-[var(--dim)]">{law.desc}</p>
              {!signed && (
                <button
                  type="button" disabled={snap.lawCooldown > 0 || locked}
                  onClick={() => doAction((g) => signLaw(g, law.id))}
                  className="btn-royal mt-2 rounded-lg px-3.5 py-1.5 text-sm"
                  aria-label={`Assinar lei ${law.name}`}
                >
                  {locked ? `Exige: ${lawById(law.requires ?? "")?.name}` : "Assinar com selo de cera"}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CienciaPanel(props: GameScreenProps & { snap: GameState }) {
  const { snap, doAction } = props;
  const current = snap.research ? techById(snap.research.id) : undefined;
  return (
    <div>
      <TierLock snap={snap} need={3} what="Ciência e tecnologia" />
      <p className="mb-3 text-sm text-[var(--dim)]">
        Escribas: {snap.jobs.escribas}. Uma pesquisa por vez; biblioteca dobra a velocidade.
      </p>
      {current && snap.research && (
        <div className="mb-3 rounded-xl bg-black/25 p-3">
          <p className="font-display text-sm font-bold">Pesquisando: {current.name}</p>
          <div className="mt-1.5 h-3 overflow-hidden rounded-full bg-black/40">
            <div
              className="h-full rounded-full bg-[#7a9ac9] transition-all"
              style={{ width: `${Math.min(100, (snap.research.progress / current.days) * 100)}%` }}
            />
          </div>
          <p className="mt-1 text-[12.5px] text-[var(--dim)]">{Math.round((snap.research.progress / current.days) * 100)}% concluído</p>
        </div>
      )}
      <div className="space-y-2">
        {TECHS.map((tech) => {
          const done = hasTech(snap, tech.id);
          const locked = tech.requires !== undefined && !hasTech(snap, tech.requires);
          return (
            <div key={tech.id} className={`rounded-xl border p-3 ${done ? "border-[#4a5d8a] bg-[rgba(74,93,138,0.2)]" : "border-[var(--border)] bg-black/20"}`}>
              <p className="font-display text-sm font-bold">
                {tech.name}
                {done && <span className="ml-2 text-[11px] font-bold uppercase tracking-wide text-[#a8c0e8]">dominada</span>}
              </p>
              <p className="mt-0.5 text-[13px] leading-snug text-[var(--dim)]">{tech.desc}</p>
              {!done && (
                <button
                  type="button" disabled={locked || snap.research !== null || snap.gold < tech.cost}
                  onClick={() => doAction((g) => startResearch(g, tech.id))}
                  className="btn-ghost mt-2 rounded-lg px-3.5 py-1.5 text-sm font-semibold"
                  aria-label={`Pesquisar ${tech.name}`}
                >
                  {locked ? `Exige: ${techById(tech.requires ?? "")?.name}` : `Pesquisar · ${tech.cost} ouro`}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DiplomaciaPanel(props: GameScreenProps & { snap: GameState }) {
  const { snap, doAction } = props;
  const [strategy, setStrategy] = useState("ataque");
  return (
    <div className="space-y-3">
      <TierLock snap={snap} need={2} what="Diplomacia com os vizinhos" />
      <p className="text-sm text-[var(--dim)]">
        Sua força de defesa: <strong className="text-[var(--text)]">{defensePower(snap)}</strong> ({snap.soldiers} soldados
        {Math.floor(snap.herds.cavalos ?? 0) > 0 ? ` + ${Math.floor(snap.herds.cavalos ?? 0)} cavalos de guerra` : ""}).
        Conquiste ou alie-se a 5 dos 9 vizinhos para unificar o continente — e, por último, desembarque na Ilha Longínqua.
      </p>
      <div>
        <label htmlFor="estrategia" className="mb-1 block text-[13px] font-semibold text-[var(--parchment-dim)]">
          Estratégia de guerra
        </label>
        <select
          id="estrategia" value={strategy} onChange={(e) => setStrategy(e.target.value)}
          className="w-full rounded-lg border border-[var(--border)] bg-black/30 px-3 py-2.5 text-[var(--text)]"
        >
          <option value="ataque">Ataque direto — força bruta e saque</option>
          <option value="cerco">Cerco paciente — maior chance de conquista</option>
          <option value="emboscada">Emboscada — arriscada, pode virar o jogo</option>
        </select>
      </div>
      {activeNeighbors().map((def) => {
        const n = snap.neighbors.find((x) => x.id === def.id);
        if (!n) return null;
        const rel = Math.round(n.relation);
        return (
          <article key={def.id} className="rounded-xl border border-[var(--border)] bg-black/20 p-3">
            <div className="flex items-start gap-2.5">
              <span className="mt-1 h-4 w-4 shrink-0 rounded-sm border border-black/40" style={{ background: def.color }} aria-hidden />
              <div className="min-w-0 flex-1">
                <h3 className="font-display text-[15px] font-bold leading-tight">{def.name}</h3>
                <p className="text-[12.5px] text-[var(--dim)]">{def.ruler} · {def.personality} · força {n.strength}</p>
              </div>
              <span className={`shrink-0 rounded-lg px-2 py-1 font-display text-sm font-bold ${rel > 30 ? "bg-[#3a5a2c] text-[#cde8b8]" : rel < -30 ? "bg-[#7a2c14] text-[#ffd9c9]" : "bg-black/35 text-[var(--parchment)]"}`}>
                {n.conquered ? "tributo" : rel > 0 ? `+${rel}` : rel}
              </span>
            </div>
            <p className="mt-1.5 text-[13px] leading-snug text-[var(--dim)]">{def.desc}</p>
            {def.island && <IslandChecklist snap={snap} />}
            {(n.trade || n.allied) && !n.conquered && (
              <p className="mt-1 text-[12.5px] font-semibold text-[var(--hope)]">
                {n.allied ? "Aliado da coroa" : "Comércio aberto"}
              </p>
            )}
            {!n.conquered && !(def.island && !islandAccess(snap).ok) && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {!n.trade && (
                  <button type="button" onClick={() => doAction((g) => diplomacy(g, def.id, "comercio"))} className="btn-ghost rounded-lg px-2.5 py-1.5 text-[13px] font-semibold">
                    Abrir comércio
                  </button>
                )}
                {!n.allied && (
                  <button type="button" onClick={() => doAction((g) => diplomacy(g, def.id, "alianca"))} className="btn-ghost rounded-lg px-2.5 py-1.5 text-[13px] font-semibold">
                    Propor aliança
                  </button>
                )}
                <button type="button" onClick={() => doAction((g) => diplomacy(g, def.id, "presente"))} className="btn-ghost rounded-lg px-2.5 py-1.5 text-[13px] font-semibold">
                  Presente · 60 ouro
                </button>
                <button type="button" onClick={() => doAction((g) => diplomacy(g, def.id, "casamento"))} className="btn-ghost rounded-lg px-2.5 py-1.5 text-[13px] font-semibold">
                  Casamento
                </button>
                <button type="button" onClick={() => doAction((g) => diplomacy(g, def.id, "tributo"))} className="btn-ghost rounded-lg px-2.5 py-1.5 text-[13px] font-semibold">
                  Exigir tributo
                </button>
                <button
                  type="button" disabled={snap.war !== null}
                  onClick={() => doAction((g) => diplomacy(g, def.id, "guerra", strategy))}
                  className="flex items-center gap-1 rounded-lg border border-[#7a2c14] bg-[#7a2c14]/40 px-2.5 py-1.5 text-[13px] font-bold text-[#ffd9c9] disabled:opacity-45"
                >
                  <Swords className="h-3.5 w-3.5" aria-hidden /> Declarar guerra
                </button>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}

function CronicaPanel(props: GameScreenProps & { snap: GameState }) {
  const { snap, doAction } = props;
  return (
    <div>
      {snap.report && (
        <section aria-label="Relatório da estação" className="panel-parchment mb-4 rounded-2xl p-3.5">
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-display font-black">Relatório · {SEASONS[snap.season]} do ano {snap.year}</h3>
            <button
              type="button" aria-label="Arquivar relatório"
              onClick={() => doAction((g) => { g.report = null; return ""; })}
              className="rounded-lg border border-[#b39b62] p-1"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
          <ul className="mt-2 space-y-1 text-sm leading-snug">
            {snap.report.map((line, i) => (
              <li key={i} className="flex gap-2">
                <span aria-hidden className="text-[#b7791f]">•</span>
                <span>{line}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[13px] font-semibold">Você tem {snap.decreePoints} pontos de decreto nesta estação.</p>
        </section>
      )}
      <p className="mb-3 text-sm italic text-[var(--dim)]">
        A história de {snap.kingdomName}, escrita pelas suas decisões.
      </p>
      <ol className="space-y-2.5">
        {snap.chronicle.map((entry, i) => (
          <li key={i} className="border-l-2 border-[var(--border)] pl-3">
            <p className="text-[11px] font-bold uppercase tracking-wide text-[var(--accent-bright)]">{entry.when}</p>
            <p className="text-sm leading-snug">{entry.text}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

// Medidor de desempenho discreto: desligado por padrão, mora nas
// Configurações do mundo e não ocupa a HUD. Números agregados (EMA),
// lidos 2x por segundo só com o painel aberto.
function PerfMeter(props: { snap: GameState; quality: QualityMode; onToast: (texts: string[]) => void }) {
  const [on, setOn] = useState(() => {
    try { return localStorage.getItem("malorian-medidor") === "1"; } catch { return false; }
  });
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setTick((v) => v + 1), 500);
    return () => clearInterval(t);
  }, [on]);
  const toggle = () => {
    const next = !on;
    setOn(next);
    try { localStorage.setItem("malorian-medidor", next ? "1" : "0"); } catch { /* vale na visita */ }
  };
  const info = on ? activeRenderer?.perfInfo() : null;
  const sim = on ? simDiagnostics() : null;
  const simLabel = !sim ? "—"
    : sim.backend === "worker" && sim.workerReady ? "Web Worker ativo"
    : sim.backend === "principal" ? "thread principal (fallback)"
    : "iniciando…";
  const size = worldSizeDef(props.snap.worldSize);
  const saveKb = perfStore.saveBytes > 0
    ? `${(perfStore.saveBytes / 1024).toFixed(0)} KB`
    : `${(JSON.stringify(props.snap).length / 1024).toFixed(0)} KB (estimado)`;
  const rows: [string, string][] = info ? [
    ["FPS (média recente)", perfStore.fps ? perfStore.fps.toFixed(0) : "—"],
    ["Desenho por quadro", `${perfStore.drawMs.toFixed(1)} ms · pior recente ${perfStore.drawWorstMs.toFixed(1)} ms`],
    ["Simulação por quadro", `${perfStore.simMs.toFixed(2)} ms · pior recente ${perfStore.simWorstMs.toFixed(1)} ms`],
    ["Motor", `${info.renderer} · simulação: ${simLabel} · WASM: não usado`],
    ["Gargalo do quadro", info.bottleneckMs > 0
      ? `${info.bottleneck} · ${info.bottleneckMs.toFixed(1)} ms`
      : "medindo…"],
    ["Navegação do povo", info.navTotalChunks
      ? `${info.navBuiltChunks}/${info.navTotalChunks} chunks calculados${info.routesPending ? ` · ${info.routesPending} rota(s) a caminho` : ""}`
      : "—"],
    ["Rotas no Worker", sim && sim.routesComputed > 0
      ? `${sim.routesComputed} rotas em ${sim.routeBatches} lote(s) · último lote ${sim.lastRouteMs.toFixed(1)} ms fora da tela`
      : "aguardando o povo pedir caminho"],
    ["Terreno no Worker", sim && sim.rastersComputed > 0
      ? `${sim.rastersComputed} chunks de terreno gerados fora da tela · último lote ${sim.lastRasterMs.toFixed(1)} ms`
      : "aguardando o primeiro chunk"],
    ["Tick diário", sim && sim.ticks > 0
      ? `${sim.lastTickMs.toFixed(1)} ms no motor · ida e volta ${sim.lastRoundTripMs.toFixed(1)} ms (pior ${sim.worstRoundTripMs.toFixed(1)} ms) · ${sim.ticks} dias${sim.fallbacks ? ` · ${sim.fallbacks} fallback(s)` : ""}`
      : "aguardando a virada do dia"],
    ["Chunks em cache", `${info.chunksCached}/${info.chunksCapacity}${info.chunksQueued ? ` · ${info.chunksQueued} na fila` : ""}`],
    // contadores de culling/LOD: só aparecem se o renderizador os expõe
    ...(typeof info.entitiesDrawn === "number" && typeof info.entitiesTotal === "number"
      ? [["Entidades desenhadas", `${fmt(info.entitiesDrawn)} de ${fmt(info.entitiesTotal)} candidatas`] as [string, string]]
      : []),
    ...(typeof info.agentsDrawn === "number" && typeof info.animalsDrawn === "number"
      ? [["Aldeões / animais na tela",
          `${fmt(info.agentsDrawn)}/${fmt(info.agentsTotal ?? props.snap.pop)} · ${fmt(info.animalsDrawn)}/${fmt(info.animalsTotal ?? 0)}`] as [string, string]]
      : []),
    ...(info.lod ? [["Detalhe (LOD)", String(info.lod)] as [string, string]] : []),
    ...(typeof info.drawCallsApprox === "number" && info.drawCallsApprox > 0
      ? [["Desenhos por quadro (aprox.)", fmt(info.drawCallsApprox)] as [string, string]]
      : []),
    ["Aldeões desenhados", `${info.agents} (de ${fmt(props.snap.pop)} no reino)`],
    ["Partículas", `${info.particles}`],
    ["Resolução interna", `${info.internalW}×${info.internalH} · zoom ${info.zoom}%`],
    ["Qualidade", QUALITY_OPTIONS.find((o) => o.id === props.quality)?.label ?? props.quality],
    ["Tamanho do save", saveKb],
    ["Último salvar / carregar",
      `${perfStore.lastSaveMs ? `${perfStore.lastSaveMs.toFixed(0)} ms` : "—"} / ${perfStore.lastLoadMs ? `${perfStore.lastLoadMs.toFixed(0)} ms` : "—"}`],
  ] : [];
  const copyDiagnostic = () => {
    const text = [
      `Maloria diagnóstico · mundo ${size.label.toLowerCase()} ${size.width}×${size.height}`,
      `qualidade ${props.quality} · FPS ${perfStore.fps ? perfStore.fps.toFixed(0) : "—"}`,
      `desenho ${perfStore.drawMs.toFixed(1)}ms (pior ${perfStore.drawWorstMs.toFixed(1)}ms) · simulação ${perfStore.simMs.toFixed(2)}ms (pior ${perfStore.simWorstMs.toFixed(1)}ms)`,
      `motor ${info?.renderer ?? "Canvas 2D em camadas"} · gargalo ${info?.bottleneck ?? "—"} ${info ? info.bottleneckMs.toFixed(1) : "—"}ms · simulação ${simLabel} · WASM não usado${sim ? ` · tick ${sim.lastTickMs.toFixed(1)}ms · ida e volta ${sim.lastRoundTripMs.toFixed(1)}ms · dias no Worker ${sim.ticks} · fallbacks ${sim.fallbacks}` : ""}${sim?.lastError ? ` · último erro: ${sim.lastError}` : ""}`,
      info ? `chunks ${info.chunksCached}/${info.chunksCapacity} · aldeões desenhados ${info.agents}/${fmt(props.snap.pop)} · partículas ${info.particles}` : "chunks —",
      info && typeof info.entitiesDrawn === "number"
        ? `entidades desenhadas ${info.entitiesDrawn}/${info.entitiesTotal ?? "—"} · LOD ${info.lod ?? "—"} · desenhos/quadro ~${info.drawCallsApprox ?? "—"}`
        : "",
      sim ? `rotas no Worker ${sim.routesComputed} em ${sim.routeBatches} lote(s) (último ${sim.lastRouteMs.toFixed(1)}ms) · terreno no Worker ${sim.rastersComputed} chunk(s) (último ${sim.lastRasterMs.toFixed(1)}ms) · navegação ${sim.navBuiltChunks}/${sim.navTotalChunks} chunks` : "",
      info ? `resolução interna ${info.internalW}×${info.internalH} · zoom ${info.zoom}%` : "",
      `save ${saveKb} · salvar ${perfStore.lastSaveMs ? `${perfStore.lastSaveMs.toFixed(0)}ms` : "—"} · carregar ${perfStore.lastLoadMs ? `${perfStore.lastLoadMs.toFixed(0)}ms` : "—"}`,
    ].filter(Boolean).join("\n");
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(text)
        .then(() => props.onToast(["Diagnóstico copiado: cole no chat para o Muse ver."]))
        .catch(() => props.onToast([text]));
    } else {
      props.onToast([text]);
    }
  };
  return (
    <div className="mt-3 border-t border-[rgba(201,151,63,0.35)] pt-2.5">
      <button type="button" aria-pressed={on} onClick={toggle}
        aria-label={`Medidor de desempenho: atualmente ${on ? "ligado" : "desligado"}`}
        className="btn-ghost flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-semibold">
        <span className="flex items-center gap-2">
          <Gauge className="h-4.5 w-4.5 text-[var(--accent-bright)]" aria-hidden />
          Medidor de desempenho
        </span>
        <span className={on ? "font-black text-[var(--hope)]" : "font-black text-[var(--dim)]"}>
          {on ? "Ligado" : "Desligado"}
        </span>
      </button>
      {on && (
        <div className="perf-meter mt-2 rounded-2xl p-2.5">
          <dl className="space-y-1 text-[12.5px] font-medium">
            {rows.map(([label, value]) => (
              <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <dt className="shrink-0 text-[var(--dim)]">{label}</dt>
                <dd className="min-w-0 break-words text-right font-bold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <button type="button" onClick={copyDiagnostic}
            className="btn-ghost mt-2 flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-[13px] font-bold">
            <Copy className="h-4 w-4" aria-hidden /> Copiar diagnóstico
          </button>
        </div>
      )}
    </div>
  );
}

function MenuPanel(props: GameScreenProps & { snap: GameState }) {
  const { snap } = props;
  const exportSave = () => {
    const g = props.gameRef.current;
    if (!g) return;
    const blob = new Blob([JSON.stringify(g)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${g.kingdomName.toLowerCase().replace(/\s+/g, "-")}-ano${g.year}-${SEASONS[g.season]?.toLowerCase()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    props.pushToasts(["Save exportado em JSON: guarde o arquivo onde quiser."]);
  };
  const importSave = (file: File) => {
    void file.text().then((text) => {
      try {
        const g = migrateSave(JSON.parse(text) as GameState);
        if (!g.kingdomName || typeof g.pop !== "number") throw new Error("formato");
        props.onNewGame(g);
        props.pushToasts([`Mundo ${g.kingdomName} importado como mundo novo: ano ${g.year}, ${aldeoes(g.pop)}. O anterior continua na lista.`]);
      } catch {
        props.pushToasts(["Esse arquivo não é um save válido do reino."]);
      }
    });
  };
  const [soundVolume, setSoundVolume] = useState(props.sound?.volume ?? 0.55);
  const [musicOn, setMusicOn] = useState(props.sound?.musicOn ?? true);
  const [summaryOptOut, setSummaryOptOut] = useState(() => {
    try { return localStorage.getItem("maloria-resumo-estacao-off") === "1"; } catch { return false; }
  });
  const alliedOrConquered = snap.neighbors.filter((n) => n.allied || n.conquered).length;
  const trading = snap.neighbors.filter((n) => n.trade).length;
  return (
    <div className="space-y-4">
      <section aria-label="Caminhos de vitória" className="space-y-1.5 text-sm">
        <h3 className="font-display font-bold">Caminhos de vitória</h3>
        <p>☀ Sobreviver à era: ano {Math.min(snap.year, 12)}/12</p>
        <p>⚑ Unificar o continente: {alliedOrConquered}/{Math.max(3, Math.ceil(snap.neighbors.length * 5 / 9))} vizinhos aliados ou conquistados</p>
        <p>⚖ Potência comercial: {fmt(snap.gold)}/4.000 ouro · comércio com {trading}/{Math.max(3, Math.ceil(snap.neighbors.length * 5 / 9))} vizinhos</p>
        <p>⚓ Rotas além-mar: {CONTINENTS.filter((c) => snap.continents[c.id]?.route).length}/5 continentes · {snap.shipments.length} em trânsito · {snap.specialists.length} especialistas contratados</p>
        <p className="text-[var(--dim)]">
          Colheitas {snap.stats.harvests} · leis {snap.stats.lawsSigned} · guerras vencidas {snap.stats.warsWon} ·
          ameaças repelidas {snap.stats.threatsRepelled} · aldeias {snap.villages.length}/{activeRegions().length} ·
          rebanho {Math.floor(herdTotal(snap))} cabeças · decisões {snap.stats.decisions}
        </p>
      </section>
      <section aria-label="Pausa automática e ritmo do tempo" className="rounded-2xl bg-black/25 p-3">
        <h3 className="font-display flex items-center gap-2 font-bold">
          <Pause className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> Ritmo e pausa automática
        </h3>
        <p className="mt-1 text-[13px] leading-snug text-[var(--dim)]">
          No 1x, o dia completo (madrugada, amanhecer, manhã, tarde, entardecer e noite)
          leva 10 minutos reais e a estação de 30 dias, cerca de 5 horas — tempo de olhar
          o povo viver. O emblema de sol/lua no canto esquerdo mostra a fase do dia; à
          noite, toque nele para avançar até o amanhecer. Teclas 1 a 5 trocam a
          velocidade; espaço pausa. O jogo pode pausar sozinho quando algo exige a sua decisão:
        </p>
        <button type="button" onClick={() => props.onOpenSpeedMenu?.()}
          aria-label={`Ritmo do reino: agora ${props.speed === 0 ? "pausado" : `${props.speed}x`}. Abrir o menu de velocidade`}
          className="btn-ghost mt-2 flex w-full items-center justify-between gap-3 rounded-2xl px-3 py-2.5 text-left">
          <span className="flex items-center gap-2 text-sm font-bold">
            <Gauge className="h-4.5 w-4.5 text-[var(--accent-bright)]" aria-hidden /> Ritmo do reino
          </span>
          <span className="flex items-center gap-1 text-sm font-black text-[var(--accent-bright)]">
            {props.speed === 0 ? "Pausa" : `${props.speed}x`}
            <ChevronDown className="h-4 w-4" aria-hidden />
          </span>
        </button>
        <div className="mt-2 space-y-1.5">
          {([
            ["threat", "Inimigo avistado marchando"],
            ["disaster", "Desastre começando (fogo, doença, enchente)"],
            ["central", "Casa Central pronta para ampliar / ampliação concluída"],
            ["season", "Virada de estação (relatório)"],
          ] as [keyof AutoPause, string][]).map(([key, label]) => (
            <button key={key} type="button" aria-pressed={props.autoPause[key]}
              onClick={() => props.setAutoPause({ ...props.autoPause, [key]: !props.autoPause[key] })}
              className="btn-ghost flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-semibold"
              aria-label={`Pausar automaticamente: ${label}. Atualmente ${props.autoPause[key] ? "ligado" : "desligado"}`}>
              <span>{label}</span>
              <span className={props.autoPause[key] ? "font-black text-[var(--hope)]" : "font-black text-[var(--dim)]"}>
                {props.autoPause[key] ? "Pausa ✓" : "Não pausa"}
              </span>
            </button>
          ))}
        </div>
      </section>
      <section aria-label="Configurações do mundo" className="rounded-2xl bg-black/25 p-3">
        <h3 className="font-display flex items-center gap-2 font-bold">
          <Globe2 className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> Configurações do mundo
        </h3>
        <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12.5px] font-semibold text-[var(--parchment-dim)]">
          <Dices className="h-4 w-4 text-[var(--accent-bright)]" aria-hidden />
          Seed <code className="max-w-full break-all rounded-md bg-black/35 px-1.5 py-0.5 font-mono text-[12.5px] text-[var(--text)]">{snap.worldSeed ?? "classico"}</code>
          <button type="button"
            aria-label={`Copiar a seed ${snap.worldSeed ?? "classico"} para compartilhar este mundo`}
            onClick={() => {
              const seedText = snap.worldSeed ?? "classico";
              if (navigator.clipboard) {
                void navigator.clipboard.writeText(seedText)
                  .then(() => props.pushToasts([`Seed ${seedText} copiada: quem criar um mundo ${worldSizeDef(snap.worldSize).label.toLowerCase()} com ela nasce no mesmo mundo.`]))
                  .catch(() => props.pushToasts([`Seed deste mundo: ${seedText}`]));
              } else {
                props.pushToasts([`Seed deste mundo: ${seedText}`]);
              }
            }}
            className="btn-ghost rounded-full px-2.5 py-1 text-[11.5px] font-bold">
            Copiar seed
          </button>
        </p>
        <p className="mt-1 text-[12.5px] font-medium leading-snug text-[var(--dim)]">
          Mundo {worldSizeDef(snap.worldSize).label.toLowerCase()} ({worldSizeDef(snap.worldSize).width}×{worldSizeDef(snap.worldSize).height})
          · nasceu em {(snap.startLabel ?? "coração do continente").toLowerCase()}
          · {Math.round(exploredShare(snap) * 100)}% explorado
          · {(snap.poisClaimed ?? []).length} lugares antigos explorados
        </p>
        <p className="mt-2.5 text-[13px] font-bold">Qualidade e distância de renderização</p>
        <p className="text-[12px] font-medium leading-snug text-[var(--dim)]">
          Fica salva neste aparelho. Automática reduz resolução e detalhe sozinha
          se o quadro apertar, e recupera quando sobra fôlego.
        </p>
        <div className="mt-1.5 grid grid-cols-4 gap-1.5" role="group" aria-label="Qualidade e distância de renderização">
          {QUALITY_OPTIONS.map((opt) => (
            <button key={opt.id} type="button" aria-pressed={props.quality === opt.id}
              onClick={() => props.setQuality(opt.id)}
              aria-label={`Qualidade ${opt.label}: ${opt.hint}`}
              className={`btn-ghost rounded-lg px-1.5 py-2 text-center ${props.quality === opt.id ? "ring-2 ring-[var(--accent-bright)]" : ""}`}>
              <span className="block text-[12.5px] font-black leading-tight">{opt.label}</span>
            </button>
          ))}
        </div>
        <p className="mt-1 text-[11.5px] font-medium text-[var(--dim)]">
          {QUALITY_OPTIONS.find((o) => o.id === props.quality)?.hint}
        </p>
        <p className="mt-3 text-[13px] font-bold">Renderizador do mapa</p>
        <p className="text-[12px] font-medium leading-snug text-[var(--dim)]">
          PixiJS desenha na placa de vídeo (WebGL, sprites em lote) e tende a
          ser mais leve em mapa cheio. Canvas 2D é o desenho clássico.
          Compare os dois com o medidor abaixo, no mesmo mundo.
        </p>
        <div className="mt-1.5 grid grid-cols-2 gap-1.5" role="group" aria-label="Renderizador do mapa">
          <button type="button" aria-pressed={props.renderMode === "pixi"}
            onClick={() => props.setRenderMode("pixi")}
            aria-label="Renderizador PixiJS (GPU/WebGL)"
            className={`btn-ghost rounded-lg px-1.5 py-2 text-center ${props.renderMode === "pixi" ? "ring-2 ring-[var(--accent-bright)]" : ""}`}>
            <span className="block text-[12.5px] font-black leading-tight">PixiJS (GPU)</span>
          </button>
          <button type="button" aria-pressed={props.renderMode === "canvas"}
            onClick={() => props.setRenderMode("canvas")}
            aria-label="Renderizador Canvas 2D clássico"
            className={`btn-ghost rounded-lg px-1.5 py-2 text-center ${props.renderMode === "canvas" ? "ring-2 ring-[var(--accent-bright)]" : ""}`}>
            <span className="block text-[12.5px] font-black leading-tight">Canvas 2D</span>
          </button>
        </div>
        <PerfMeter snap={snap} quality={props.quality} onToast={props.pushToasts} />
      </section>
      <section aria-label="Sons do reino, modo foto e resumo da estação" className="rounded-2xl bg-black/25 p-3">
        <h3 className="font-display flex items-center gap-2 font-bold">
          <Volume2 className="h-5 w-5 text-[var(--accent-bright)]" aria-hidden /> Sons do reino
        </h3>
        <p className="mt-1 text-[12.5px] leading-snug text-[var(--dim)]">
          Sino de carta, martelo de obra e de forja, chuva e neve ambiente e
          música calma que muda com a estação — tudo sintetizado, sem arquivos.
          Começa desligado e só soa depois de um toque seu.
        </p>
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          <button type="button" aria-pressed={props.soundOn}
            aria-label={props.soundOn ? "Desligar os sons do reino" : "Ligar os sons do reino"}
            onClick={() => {
              const on = props.sound?.toggle() ?? false;
              props.onSoundOnChange?.(on);
            }}
            className="btn-ghost flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-[13px] font-bold">
            {props.soundOn ? <Volume2 className="h-4.5 w-4.5" aria-hidden /> : <VolumeX className="h-4.5 w-4.5" aria-hidden />}
            Som {props.soundOn ? "ligado" : "desligado"}
          </button>
          <button type="button" aria-pressed={musicOn}
            aria-label={musicOn ? "Desligar a música das estações" : "Ligar a música das estações"}
            onClick={() => setMusicOn(props.sound?.setMusic(!musicOn) ?? !musicOn)}
            className="btn-ghost flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-[13px] font-bold">
            <Music className="h-4.5 w-4.5" aria-hidden /> Música {musicOn ? "ligada" : "desligada"}
          </button>
        </div>
        <label className="mt-2.5 block text-[12.5px] font-bold">
          Volume dos sons do reino: {Math.round(soundVolume * 100)}%
          <input type="range" min={0} max={100} value={Math.round(soundVolume * 100)}
            aria-label="Volume dos sons do reino"
            onChange={(e) => {
              const v = Number(e.target.value) / 100;
              setSoundVolume(v);
              props.sound?.setVolume(v);
            }}
            className="mt-1 w-full" />
        </label>
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          <button type="button" onClick={() => props.onOpenPhoto?.()}
            aria-label="Modo foto: esconder a interface, enquadrar com arrasto e pinça e salvar em PNG"
            className="btn-ghost flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-[13px] font-bold">
            <Camera className="h-4.5 w-4.5 text-[var(--accent-bright)]" aria-hidden /> Modo foto
          </button>
          <button type="button" onClick={() => props.onOpenSeasonSummary?.()}
            aria-label="Ver o resumo da estação agora"
            className="btn-ghost flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-[13px] font-bold">
            <ScrollText className="h-4.5 w-4.5 text-[var(--accent-bright)]" aria-hidden /> Resumo da estação
          </button>
        </div>
        <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl bg-black/20 px-3 py-2 text-[12.5px] font-bold">
          <input type="checkbox" checked={summaryOptOut}
            aria-label="Não mostrar o resumo da estação automaticamente ao virar a estação"
            onChange={(e) => {
              setSummaryOptOut(e.target.checked);
              try {
                localStorage.setItem("maloria-resumo-estacao-off", e.target.checked ? "1" : "0");
              } catch { /* vale na visita */ }
            }}
            className="h-5 w-5 shrink-0" />
          Não mostrar o resumo da estação ao virar a estação
        </label>
      </section>
      <div className="space-y-2">
        <button
          type="button" onClick={() => {
            void props.autosave().then((ok) =>
              props.pushToasts([ok ? "Partida salva nos arquivos da coroa." : "Save não confirmado; a cópia de emergência deste aparelho guarda o progresso."]));
          }}
          className="btn-royal flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3"
        >
          <Save className="h-5 w-5" aria-hidden /> Salvar agora
        </button>
        {props.saveNote && <p className="text-center text-[12.5px] text-[var(--dim)]">{props.saveNote} · autosave ao agir, a cada 25s e a cada estação</p>}
        <div className="flex gap-2">
          <button type="button" onClick={exportSave}
            className="btn-ghost flex flex-1 items-center justify-center gap-2 rounded-xl px-3 py-3 text-sm font-semibold"
            aria-label="Exportar o save da partida em arquivo JSON">
            <Download className="h-4.5 w-4.5" aria-hidden /> Exportar save
          </button>
          <label className="btn-ghost flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 py-3 text-sm font-semibold">
            <Upload className="h-4.5 w-4.5" aria-hidden /> Importar save
            <input type="file" accept="application/json,.json" className="sr-only"
              aria-label="Importar save de arquivo JSON"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) importSave(f);
                e.target.value = "";
              }} />
          </label>
        </div>
        <button type="button" onClick={props.onExitToMenu} className="btn-ghost flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 font-semibold">
          <Home className="h-5 w-5" aria-hidden /> Voltar ao menu (salva antes)
        </button>
        <button type="button" onClick={props.onExitToMenu} className="btn-ghost flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 font-semibold">
          <RotateCcw className="h-5 w-5" aria-hidden /> Criar outro mundo (este fica salvo na lista)
        </button>
      </div>
    </div>
  );
}

// -------------------------------------------------------------------- modais
function ModalShell(props: { children: React.ReactNode; label: string }) {
  return (
    <div className="modal-safe fixed inset-0 z-[60] flex items-end justify-center bg-black/60 backdrop-blur-[2px] sm:items-center" role="dialog" aria-modal="true" aria-label={props.label}>
      <div className="modal-in panel-parchment max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto p-4 scroll-thin sm:p-5">
        {props.children}
      </div>
    </div>
  );
}

function EventModal(props: GameScreenProps & { snap: GameState }) {
  const { snap, doAction } = props;
  const ev = EVENTS.find((e) => e.id === snap.pendingEvent?.eventId);
  // Ladrão capturado e batedor vizinho (fase 2) moram em thiefEvent e
  // chegam pelo mesmo pendingEvent: a decisão é aqui, sem popup novo.
  const thief = asRecord((snap as unknown as Fase2Record).thiefEvent);
  const thiefChoices = asArray(thief?.choices)
    .map((c) => {
      const rec = asRecord(c) ?? {};
      return { label: fase2Str(rec.label) ?? "Decidir", desc: fase2Str(rec.desc) ?? "" };
    })
    .filter((c) => c.label);
  const isThief = thief !== null && thiefChoices.length > 0
    && (!ev || snap.pendingEvent?.eventId === "ladrao-capturado"
      || snap.pendingEvent?.eventId === "batedor-vizinho");
  if (!ev && !isThief) return null;
  const thiefKind = fase2Str(thief?.kind);
  const thiefName = fase2Str(thief?.name) ?? "Alguém da noite";
  const title = isThief
    ? thiefKind === "batedor-vizinho" ? "Batedor vizinho na fronteira" : "Ladrão capturado pela patrulha"
    : ev!.title;
  const body = isThief
    ? thiefKind === "batedor-vizinho"
      ? `${thiefName} foi avistado desenhando as estradas do reino. A guarda o trouxe à Casa Central: acolher, interrogar ou expulsar muda a relação com o vizinho.`
      : `${thiefName} foi capturado de noite junto ao ${fase2Str(thief?.target) ?? "celeiro"}. A patrulha espera a decisão da coroa: prisão, multa e trabalho, ou soltar com aviso.`
    : ev!.body;
  const choices = isThief ? thiefChoices : ev!.choices;
  const choose = (i: number) => {
    if (!isThief) {
      doAction((g) => resolveEventChoice(g, i));
      return;
    }
    doAction((g) => {
      const resolved = callFase2("resolveThiefChoice", g, i)
        ?? callFase2("resolveThiefEvent", g, i)
        ?? callFase2("respondThief", g, i);
      if (typeof resolved === "string" && resolved.trim()) return resolved;
      // resolveEventChoice pode já rotear o ladrão; se não rotear,
      // limpa a decisão para o reino nunca ficar preso no modal.
      const fallback = resolveEventChoice(g, i);
      const rec = g as unknown as Fase2Record;
      if (rec.thiefEvent) {
        rec.thiefEvent = null;
        g.pendingEvent = null;
        return fallback || `${thiefName}: decisão registrada pela coroa.`;
      }
      return fallback;
    });
  };
  return (
    <ModalShell label={`${isThief ? "Decisão da guarda" : "Evento de corte"}: ${title}`}>
      <p className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-widest text-[#8a5f14]">
        {isThief
          ? <><ShieldAlert className="h-4 w-4" aria-hidden /> Decisão da guarda · {SEASONS[snap.season]} do ano {snap.year}</>
          : <><CalendarDays className="h-4 w-4" aria-hidden /> Evento de corte · {SEASONS[snap.season]} do ano {snap.year}</>}
      </p>
      <h2 className="font-display mt-1.5 text-2xl font-black leading-tight">{title}</h2>
      <p className="mt-2 leading-relaxed">{body}</p>
      <div className="mt-4 space-y-2">
        {choices.map((choice, i) => (
          <button
            key={i} type="button"
            onClick={() => choose(i)}
            className="w-full rounded-xl border border-[#b39b62] bg-[#f5e9c8] p-3 text-left shadow-sm transition hover:bg-[#fbf2da] active:translate-y-px"
            aria-label={choice.label}
          >
            <span className="font-display font-bold">{choice.label}</span>
            <span className="block text-sm text-[#6e5233]">{choice.desc}</span>
          </button>
        ))}
      </div>
      <p className="mt-3 text-center text-[12.5px] italic text-[#8a6a45]">A crônica registrará a sua decisão.</p>
    </ModalShell>
  );
}

function GameOverModal(props: GameScreenProps & { snap: GameState }) {
  const { snap, doAction } = props;
  const over = snap.gameOver;
  if (!over) return null;
  return (
    <ModalShell label={over.title}>
      <div className="text-center">
        {over.victory
          ? <Crown className="sun-glow mx-auto h-12 w-12 text-[#b7791f]" aria-hidden />
          : <Sun className="mx-auto h-12 w-12 text-[#9d5a3a]" aria-hidden />}
        <h2 className="font-display mt-2 text-3xl font-black leading-tight">{over.title}</h2>
        <p className="mx-auto mt-2 max-w-md leading-relaxed">{over.text}</p>
        <p className="mt-3 text-sm text-[#6e5233]">
          {snap.kingdomName} · {snap.year} anos · {snap.stats.harvests} colheitas · {snap.stats.lawsSigned} leis ·{" "}
          {snap.stats.decisions} decisões · população {snap.pop}
        </p>
      </div>
      <div className="mt-5 space-y-2">
        <button
          type="button"
          onClick={() => doAction((g) => { g.continueSandbox = true; return "O reino continua, sem fim e sem pressa."; })}
          className="btn-royal w-full rounded-xl px-5 py-3 text-lg"
        >
          Continuar governando (modo livre)
        </button>
        <button
          type="button"
          onClick={() => props.onNewGame(newGame({ kingdomName: suggestKingdomName(), kingName: suggestKingName(), difficulty: "normal", startPos: "aleatorio" }))}
          className="w-full rounded-xl border border-[#b39b62] bg-[#f5e9c8] px-5 py-3 font-bold"
        >
          Fundar um reino novo
        </button>
        <button
          type="button" onClick={props.onExitToMenu}
          className="w-full rounded-xl border border-[#b39b62] px-5 py-3 font-semibold"
        >
          Voltar ao menu
        </button>
      </div>
    </ModalShell>
  );
}
