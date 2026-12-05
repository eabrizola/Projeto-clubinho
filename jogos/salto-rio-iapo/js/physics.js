/**
 * physics.js — Loop (requestAnimationFrame + deltaTime), gravidade, pulo,
 * plataformas (estável, frágil, mola, móvel) e geração justa de plataformas.
 *
 * Sistema de coordenadas: largura lógica fixa WORLD_WIDTH, eixo Y para baixo
 * (como o canvas). Subir = Y negativo. 10 unidades = 1 ponto de altura.
 */

export const WORLD_WIDTH = 400;
export const PLAYER_W = 40;
export const PLAYER_H = 44;
export const UNITS_PER_POINT = 10;

const BASE = { gravity: 1900, jump: 860, speed: 320, accel: 2600 };
const MAX_FALL_SPEED = 1300;
const FIXED_STEP = 1 / 120;

/** Margens de segurança do gerador (frações do alcance físico real). */
const SAFE_VERTICAL = 0.72;
const SAFE_HORIZONTAL = 0.7;
const EDGE_MARGIN = 6;

/* ---------- Utilitários ---------- */

export function createRng(seed = Date.now()) {
  let a = seed >>> 0;
  return function mulberry32() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

/* ---------- Física do personagem ---------- */

export function derivePhysics(character) {
  const p = character.physics || {};
  const phys = {
    gravity: BASE.gravity * (p.gravity ?? 1),
    jump: BASE.jump * (p.jump ?? 1),
    speed: BASE.speed * (p.speed ?? 1),
    accel: BASE.accel * (p.control ?? 1),
  };
  phys.maxJumpHeight = (phys.jump * phys.jump) / (2 * phys.gravity);
  return phys;
}

/**
 * Tempo até o jogador, após um pulo normal, passar DESCENDO pela altura dy
 * (dy > 0 = acima do ponto de partida). Pousar exige estar caindo.
 */
export function timeToLandAt(phys, dy) {
  const disc = phys.jump * phys.jump - 2 * phys.gravity * dy;
  if (disc < 0) return null;
  return (phys.jump + Math.sqrt(disc)) / phys.gravity;
}

/** Deslocamento horizontal garantido (com margem) para um desnível dy. */
export function maxHorizontalReach(phys, dy) {
  const t = timeToLandAt(phys, dy);
  if (t == null) return 0;
  // Parte do repouso: desconta a rampa de aceleração até a velocidade máxima.
  const ramp = (phys.speed * phys.speed) / (2 * phys.accel);
  return Math.max(0, phys.speed * t - ramp) * SAFE_HORIZONTAL;
}

/* ---------- Mundo ---------- */

let nextId = 1;

function makePlatform(type, def, cx, y, extra = {}) {
  return {
    id: nextId++,
    type,
    behavior: def.behavior,
    w: def.width,
    h: def.height,
    x: cx, // centro
    baseX: cx,
    y, // topo (superfície de pouso)
    amp: 0,
    moveSpeed: 0,
    dir: 1,
    sinking: false,
    sinkT: 0,
    alive: true,
    bounceT: 0,
    phase: 0,
    ...extra,
  };
}

export function createWorld({ data, character, viewH, seed, isCollected = null }) {
  const phys = derivePhysics(character);
  const rng = createRng(seed);
  const defs = data.platforms;

  const start = makePlatform('vitoria-regia', defs['vitoria-regia'], WORLD_WIDTH / 2, 0, { w: 140 });

  const world = {
    data,
    character,
    phys,
    rng,
    defs,
    viewH,
    time: 0,
    cameraY: -viewH * 0.82,
    platforms: [start],
    items: [],
    lastChain: start,
    player: {
      x: WORLD_WIDTH / 2,
      y: 0, // pés
      vx: 0,
      vy: -phys.jump, // começa saltando
      facing: 1,
      squash: 0,
    },
    maxHeight: 0,
    bonus: 0,
    phaseIndex: 0,
    phasesDone: 0,
    over: false,
    itemsSinceLast: 0,
    isCollected,
  };

  fillPlatforms(world);
  return world;
}

export function worldScore(world) {
  return Math.floor(world.maxHeight / UNITS_PER_POINT) + world.bonus;
}

/** Progresso (0 a 1) dentro da fase atual. */
export function phaseProgress(world) {
  const ph = (world.data.phases || [])[world.phaseIndex];
  if (!ph) return 0;
  const to = ph.to ?? ph.from + 1500;
  return clamp((worldScore(world) - ph.from) / Math.max(1, to - ph.from), 0, 1);
}

export function heightPoints(world) {
  return Math.floor(world.maxHeight / UNITS_PER_POINT);
}

/* ---------- Gerador justo ---------- */

/** Fase (índice) para uma pontuação. */
export function phaseIndexFor(phases, points) {
  let i = 0;
  while (i + 1 < phases.length && points >= phases[i + 1].from) i++;
  return i;
}

/**
 * Nível de dificuldade (0 a 1) e escala das plataformas numa certa altura.
 * Cada fase tem "difficulty": [início, fim]; sobe aos poucos dentro da fase.
 * A pontuação estimada naquela altura inclui os bônus já coletados.
 */
function levelAt(world, heightUnits) {
  const phases = world.data.phases || [];
  const pts = heightUnits / UNITS_PER_POINT + world.bonus;
  if (!phases.length) return { d: clamp(heightUnits / 10000, 0, 1), scale: 1, phase: 0 };
  const idx = phaseIndexFor(phases, pts);
  const ph = phases[idx];
  const span = Math.max(1, (ph.to ?? ph.from + 1500) - ph.from);
  const t = clamp((pts - ph.from) / span, 0, 1);
  const [d0, d1] = ph.difficulty || [0, 1];
  return { d: clamp(lerp(d0, d1, t), 0, 1), scale: ph.platformScale ?? 1, phase: idx };
}

function pickType(rng, d, prev) {
  const pFragile = 0.06 + 0.2 * d;
  const pMoving = 0.04 + 0.22 * d;
  const pSpring = 0.07 + 0.03 * d;
  const r = rng();
  // Evita duas frágeis ou duas molas seguidas no caminho garantido
  if (r < pFragile) return prev.behavior === 'fragile' ? 'vitoria-regia' : 'aguape';
  if (r < pFragile + pMoving) return 'tronco';
  if (r < pFragile + pMoving + pSpring) return prev.behavior === 'spring' ? 'vitoria-regia' : 'junco';
  return 'vitoria-regia';
}

/**
 * Cria a próxima plataforma do "caminho garantido".
 * Garantias:
 *  - desnível vertical ≤ SAFE_VERTICAL × altura máxima do pulo do personagem;
 *  - distância horizontal entre centros ≤ alcance horizontal seguro para esse
 *    desnível, descontando a amplitude de troncos móveis (pior posição).
 */
function spawnChainPlatform(world) {
  const { rng, phys, defs } = world;
  const prev = world.lastChain;
  const { d, scale, phase } = levelAt(world, -prev.y);
  const maxH = phys.maxJumpHeight;

  const minGap = maxH * lerp(0.3, 0.42, d);
  const maxGap = maxH * lerp(0.5, SAFE_VERTICAL, d);
  const dy = lerp(minGap, maxGap, rng());

  let type = pickType(rng, d, prev);
  let def = defs[type];
  let amp = type === 'tronco' ? def.amplitude * lerp(0.5, 1, d) : 0;

  const reachFor = (a) => maxHorizontalReach(phys, dy) - a - prev.amp;
  let reach = reachFor(amp);

  let width = def.width * scale;
  let half = width / 2 + amp + EDGE_MARGIN;
  let lo = Math.max(half, prev.baseX - reach);
  let hi = Math.min(WORLD_WIDTH - half, prev.baseX + reach);

  // Sem espaço viável para tronco móvel? Vira vitória-régia estável.
  if (reach < 20 || lo > hi) {
    type = 'vitoria-regia';
    def = defs[type];
    amp = 0;
    reach = reachFor(0);
    width = def.width * scale;
    half = width / 2 + EDGE_MARGIN;
    lo = Math.max(half, prev.baseX - reach);
    hi = Math.min(WORLD_WIDTH - half, prev.baseX + reach);
    if (lo > hi) { lo = hi = clamp(prev.baseX, half, WORLD_WIDTH - half); }
  }

  const cx = lerp(lo, hi, rng());
  const p = makePlatform(type, def, cx, prev.y - dy, {
    chain: true,
    w: width,
    phase, // fase em que nasceu: define a aparência (tábua, pedra, arbusto...)
    amp,
    moveSpeed: type === 'tronco' ? def.speed * lerp(0.8, 1.4, d) : 0,
    dir: rng() < 0.5 ? -1 : 1,
  });
  world.platforms.push(p);
  world.lastChain = p;

  maybeSpawnItem(world, p);
  maybeSpawnDecoy(world, prev, p);
}

/** Plataformas extras (fora do caminho garantido) — enfeite e escolha. */
function maybeSpawnDecoy(world, below, above) {
  const { rng, defs } = world;
  const { d, scale, phase } = levelAt(world, -above.y);
  if (rng() > 0.35 - 0.1 * d) return;
  const type = rng() < 0.45 + 0.2 * d ? 'aguape' : 'vitoria-regia';
  const def = defs[type];
  const y = lerp(below.y, above.y, 0.35 + rng() * 0.3);
  const width = def.width * scale;
  const half = width / 2 + EDGE_MARGIN;
  // Lado oposto das plataformas vizinhas para não sobrepor
  const avoid = (below.baseX + above.baseX) / 2;
  // Justiça: quem pousar na extra ainda precisa alcançar a próxima do caminho
  const reach = maxHorizontalReach(world.phys, y - above.y) - above.amp;
  for (let tries = 0; tries < 6; tries++) {
    const cx = avoid < WORLD_WIDTH / 2
      ? lerp(WORLD_WIDTH / 2 + 30, WORLD_WIDTH - half, rng())
      : lerp(half, WORLD_WIDTH / 2 - 30, rng());
    if (wrapDistance(cx, above.baseX) <= reach) {
      world.platforms.push(makePlatform(type, def, cx, y, { chain: false, w: width, phase }));
      return;
    }
  }
}

/** Distância horizontal considerando que o jogador atravessa as bordas. */
export function wrapDistance(a, b) {
  const d = Math.abs(a - b);
  return Math.min(d, WORLD_WIDTH + PLAYER_W - d);
}

function maybeSpawnItem(world, platform) {
  const { rng, data } = world;
  if (!data.items?.length || platform.behavior === 'spring') return;
  world.itemsSinceLast += 1;
  // ~1 item a cada 8–12 plataformas, nunca dois muito próximos
  if (world.itemsSinceLast < 6 || rng() > 0.14) return;
  world.itemsSinceLast = 0;

  // Prioriza itens ainda não colecionados (via world.isCollected, opcional)
  const pool = data.items.filter((it) => !world.isCollected?.(it.id));
  const source = pool.length && rng() < 0.75 ? pool : data.items;
  const item = source[Math.floor(rng() * source.length)];

  world.items.push({
    item,
    x: platform.baseX,
    y: platform.y - 58,
    r: 18,
    alive: true,
    t: rng() * Math.PI * 2,
    followPlatform: platform.behavior === 'moving' ? platform : null,
    offsetX: 0,
  });
}

function fillPlatforms(world) {
  const topNeeded = world.cameraY - world.viewH * 0.6;
  let guard = 0;
  while (world.lastChain.y > topNeeded && guard++ < 200) {
    spawnChainPlatform(world);
  }
}

function cleanup(world) {
  const bottom = world.cameraY + world.viewH + 120;
  world.platforms = world.platforms.filter((p) => p.alive && p.y < bottom);
  world.items = world.items.filter((it) => it.alive && it.y < bottom);
}

/* ---------- Atualização ---------- */

function updatePlatforms(world, dt) {
  for (const p of world.platforms) {
    if (p.bounceT > 0) p.bounceT = Math.max(0, p.bounceT - dt * 4);
    if (p.behavior === 'moving' && p.amp > 0) {
      p.x += p.dir * p.moveSpeed * dt;
      if (p.x > p.baseX + p.amp) { p.x = p.baseX + p.amp; p.dir = -1; }
      if (p.x < p.baseX - p.amp) { p.x = p.baseX - p.amp; p.dir = 1; }
    }
    if (p.sinking) {
      p.sinkT += dt;
      p.y += 90 * dt;
      if (p.sinkT > 0.9) p.alive = false;
    }
  }
  for (const it of world.items) {
    it.t += dt;
    if (it.followPlatform) it.x = it.followPlatform.x;
  }
}

function updatePlayer(world, dt, input, events) {
  const { phys } = world;
  const pl = world.player;

  const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const target = dir * phys.speed;
  const a = dir !== 0 ? phys.accel : phys.accel * 1.2;
  if (pl.vx < target) pl.vx = Math.min(target, pl.vx + a * dt);
  else if (pl.vx > target) pl.vx = Math.max(target, pl.vx - a * dt);
  if (dir !== 0) pl.facing = dir;

  pl.vy = Math.min(MAX_FALL_SPEED, pl.vy + phys.gravity * dt);

  pl.x += pl.vx * dt;
  // Atravessa as bordas (o rio "dá a volta")
  if (pl.x < -PLAYER_W / 2) pl.x += WORLD_WIDTH + PLAYER_W;
  else if (pl.x > WORLD_WIDTH + PLAYER_W / 2) pl.x -= WORLD_WIDTH + PLAYER_W;

  const prevFeet = pl.y;
  pl.y += pl.vy * dt;

  if (pl.vy > 0) {
    for (const p of world.platforms) {
      if (!p.alive || p.sinking) continue;
      if (prevFeet <= p.y && pl.y >= p.y && Math.abs(pl.x - p.x) <= p.w / 2 + PLAYER_W * 0.3) {
        land(world, pl, p, events);
        break;
      }
    }
  }

  pl.squash = Math.max(0, pl.squash - dt * 5);
}

function land(world, pl, p, events) {
  pl.y = p.y;
  pl.squash = 1;
  p.bounceT = 1;
  if (p.behavior === 'spring') {
    const factor = world.defs[p.type].springFactor ?? 1.55;
    pl.vy = -world.phys.jump * factor;
    events.push({ type: 'spring', x: p.x, y: p.y });
  } else {
    pl.vy = -world.phys.jump;
    events.push({ type: 'jump', x: p.x, y: p.y, platform: p.type });
  }
  if (p.behavior === 'fragile') {
    p.sinking = true;
    events.push({ type: 'break', x: p.x, y: p.y });
  }
}

function checkItems(world, events) {
  const pl = world.player;
  const cy = pl.y - PLAYER_H / 2;
  for (const it of world.items) {
    if (!it.alive) continue;
    const dx = it.x - pl.x;
    const dy = it.y - cy;
    const rr = it.r + PLAYER_W * 0.5;
    if (dx * dx + dy * dy <= rr * rr) {
      it.alive = false;
      world.bonus += it.item.points || 0;
      events.push({ type: 'collect', item: it.item, x: it.x, y: it.y });
    }
  }
}

function updateCamera(world, events) {
  const pl = world.player;
  const anchor = world.viewH * 0.42;
  if (pl.y - world.cameraY < anchor) world.cameraY = pl.y - anchor;

  const height = -pl.y;
  if (height > world.maxHeight) world.maxHeight = height;

  // Fases: muda ao atingir "from" da próxima; conclui ao atingir "to"
  const phases = world.data.phases || [];
  const pts = worldScore(world);
  while (world.phasesDone < phases.length && pts >= (phases[world.phasesDone].to ?? Infinity)) {
    world.phasesDone += 1;
    events.push({ type: 'phaseComplete', index: world.phasesDone - 1, phase: phases[world.phasesDone - 1] });
  }
  while (world.phaseIndex + 1 < phases.length && pts >= phases[world.phaseIndex + 1].from) {
    world.phaseIndex += 1;
    events.push({ type: 'phase', index: world.phaseIndex, phase: phases[world.phaseIndex] });
  }

  if (pl.y - world.cameraY > world.viewH + PLAYER_H) {
    world.over = true;
    events.push({ type: 'fall' });
  }
}

/**
 * Avança a simulação dt segundos (com sub-passos fixos para colisão estável).
 * Retorna a lista de eventos ocorridos (jump, spring, break, collect, phase, phaseComplete, fall).
 */
export function stepWorld(world, dt, input) {
  const events = [];
  if (world.over) return events;
  const steps = Math.max(1, Math.ceil(dt / FIXED_STEP));
  const h = dt / steps;
  for (let i = 0; i < steps && !world.over; i++) {
    world.time += h;
    updatePlatforms(world, h);
    updatePlayer(world, h, input, events);
    checkItems(world, events);
    updateCamera(world, events);
  }
  fillPlatforms(world);
  cleanup(world);
  return events;
}

/* ---------- Loop principal ---------- */

export class GameLoop {
  constructor(tick) {
    this.tick = tick;
    this.running = false;
    this.last = 0;
    this.raf = 0;
    this.frame = this.frame.bind(this);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  frame(now) {
    if (!this.running) return;
    // deltaTime em segundos, limitado para evitar saltos após trocar de aba
    let dt = (now - this.last) / 1000;
    this.last = now;
    if (!(dt > 0)) dt = 0;
    if (dt > 0.05) dt = 0.05;
    this.tick(dt);
    this.raf = requestAnimationFrame(this.frame);
  }
}
