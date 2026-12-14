// Thornbanner engine — pure rules, no DOM. The browser UI and the Node balance
// simulator both drive this module, so what is simulated is what is played.
//
// A campaign is five hand-built battles on 12x9 grids. Each battle is a state
// object; actions mutate it and return a list of events the UI animates
// (move / hit / miss / heal / status / death / banner ...). All randomness
// flows through one seeded RNG carried in the state, so a seed replays a run.

export const W = 12, H = 9;
export const key = (x, y) => x + ',' + y;
export const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// --- seeded RNG (mulberry32) -------------------------------------------------
export function rngNext(s) {
  s.rng = (s.rng + 0x6D2B79F5) >>> 0;
  let t = s.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const hashSeed = (str) => {
  let h = 2166136261;
  for (const c of String(str)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
};

// --- terrain -----------------------------------------------------------------
// cost: movement points to enter (Infinity = impassable). cover: hit% penalty
// for attackers shooting/meleeing into it. def: flat damage reduction.
// los: blocks ranged line of sight. rangeBonus: extra max range from here.
export const TERRAIN = {
  '.': { name: 'Meadow', cost: 1, cover: 0, def: 0 },
  'R': { name: 'Old road', cost: 1, cover: -5, def: 0 },
  'F': { name: 'Thornwood', cost: 2, cover: 20, def: 1 },
  'H': { name: 'High ground', cost: 2, cover: 0, def: 1, rangeBonus: 1, atkBonus: 1 },
  '~': { name: 'River', cost: Infinity, cover: 0, def: 0 },
  '=': { name: 'Bridge', cost: 1, cover: 0, def: 0 },
  '#': { name: 'Ruined wall', cost: Infinity, cover: 0, def: 0, los: true },
  'V': { name: 'Village', cost: 1, cover: 10, def: 1 },
  'K': { name: 'Keep gate', cost: 1, cover: 15, def: 2 },
  'L': { name: 'Lava flow', cost: Infinity, cover: 0, def: 0 },
  'A': { name: 'Ash field', cost: 1, cover: 0, def: 0 },
};

// --- classes -----------------------------------------------------------------
// ability: {id, name, cd, kind: self|tile|ally|enemy, range:[min,max], desc}
export const CLASSES = {
  knight: { name: 'Knight', role: 'Tank · shield wall', hp: 42, atk: 10, def: 6, move: 4, range: [1, 1], hit: 85, crit: 5, spd: 4, color: '#d8b25c', dark: '#7a5c22',
    ability: { id: 'shieldwall', name: 'Shield Wall', cd: 3, kind: 'self', desc: 'Gain Shield 8; adjacent allies gain Shield 5.' } },
  archer: { name: 'Archer', role: 'Ranged · high ground', hp: 27, atk: 9, def: 3, move: 5, range: [2, 3], hit: 88, crit: 15, spd: 7, color: '#7fb069', dark: '#3d5a2e',
    ability: { id: 'volley', name: 'Thorn Volley', cd: 3, kind: 'tile', range: [2, 4], desc: 'Rain arrows on a tile and its neighbours (60% atk, cannot miss).' } },
  pyro: { name: 'Pyromancer', role: 'AoE · burn', hp: 25, atk: 11, def: 2, move: 4, range: [1, 2], hit: 82, crit: 10, spd: 5, color: '#e4572e', dark: '#7c2d12',
    ability: { id: 'fireball', name: 'Fireball', cd: 3, kind: 'tile', range: [1, 3], desc: 'Blast a tile and neighbours; survivors Burn. Sets ground alight.' } },
  cleric: { name: 'Cleric', role: 'Healer · cleanse', hp: 30, atk: 7, def: 4, move: 4, range: [1, 2], hit: 85, crit: 5, spd: 6, color: '#f2e8cf', dark: '#8a7a4d',
    ability: { id: 'mend', name: 'Mend', cd: 2, kind: 'ally', range: [0, 3], desc: 'Heal an ally 12 and cleanse burn/poison/stun.' } },
  rogue: { name: 'Skirmisher', role: 'Flanker · poison', hp: 30, atk: 9, def: 3, move: 7, range: [1, 1], hit: 90, crit: 20, spd: 9, color: '#9b5de5', dark: '#4a2a72',
    ability: { id: 'shadowstep', name: 'Shadowstep', cd: 3, kind: 'enemy', range: [1, 4], desc: 'Blink beside a foe within 4 and strike with poison.' } },
  // Enemies
  raider: { name: 'Raider', role: 'Bandit blade', hp: 20, atk: 7, def: 1, move: 5, range: [1, 1], hit: 82, crit: 8, spd: 6, color: '#b08968', dark: '#5f4632' },
  marauder: { name: 'Marauder Archer', role: 'Bandit bow', hp: 16, atk: 7, def: 1, move: 5, range: [2, 3], hit: 84, crit: 12, spd: 7, color: '#a98467', dark: '#57402c' },
  brute: { name: 'Brute', role: 'Stunning slam', hp: 36, atk: 10, def: 3, move: 4, range: [1, 1], hit: 78, crit: 5, spd: 3, color: '#8d6e63', dark: '#4e342e',
    ability: { id: 'slam', name: 'Slam', cd: 3, kind: 'enemy', range: [1, 1], desc: 'Heavy blow that Stuns.' } },
  cultist: { name: 'Ash Cultist', role: 'Hex and burn', hp: 16, atk: 8, def: 1, move: 4, range: [1, 3], hit: 82, crit: 8, spd: 5, color: '#6d597a', dark: '#35243f',
    ability: { id: 'hex', name: 'Ember Hex', cd: 3, kind: 'enemy', range: [1, 3], desc: 'Burns the target.' } },
  wolf: { name: 'Cinder Wolf', role: 'Fast · pack hunter', hp: 15, atk: 6, def: 1, move: 8, range: [1, 1], hit: 88, crit: 15, spd: 10, color: '#6c757d', dark: '#343a40' },
  boss: { name: 'Vex, the Ashen Herald', role: 'Boss · inferno', hp: 62, atk: 11, def: 4, move: 5, range: [1, 3], hit: 85, crit: 12, spd: 6, color: '#c1121f', dark: '#5f0a12',
    ability: { id: 'inferno', name: 'Inferno', cd: 3, kind: 'tile', range: [1, 4], desc: 'Fire over a wide cross; the ground keeps burning.' } },
  villager: { name: 'Elder Mira', role: 'Protect her', hp: 18, atk: 3, def: 1, move: 3, range: [1, 1], hit: 70, crit: 0, spd: 5, color: '#e9c46a', dark: '#7f621f' },
};

export const HEROES = [
  { id: 'brann', name: 'Brann', cls: 'knight', trait: 'Oathbound: +1 DEF beside an ally' },
  { id: 'sylvi', name: 'Sylvi', cls: 'archer', trait: 'Hawkeye: +10 hit from high ground' },
  { id: 'kael', name: 'Kael', cls: 'pyro', trait: 'Emberheart: burn ticks +1' },
  { id: 'odette', name: 'Odette', cls: 'cleric', trait: 'Dawnkeeper: Mend heals +3' },
  { id: 'rin', name: 'Rin', cls: 'rogue', trait: 'Thornstep: flanking crits +15%' },
];

export const PERKS = {
  knight: [{ id: 'bulwark', name: 'Bulwark', desc: '+6 max HP, +1 DEF' }, { id: 'vanguard', name: 'Vanguard', desc: '+1 move, +1 ATK' }],
  archer: [{ id: 'deadeye', name: 'Deadeye', desc: '+10% crit, +1 ATK' }, { id: 'swiftboots', name: 'Swift Boots', desc: '+1 move, +8 hit' }],
  pyro: [{ id: 'wildfire', name: 'Wildfire', desc: '+2 ATK, fireball +1 splash' }, { id: 'ashward', name: 'Ashward', desc: '+5 max HP, +2 DEF' }],
  cleric: [{ id: 'radiance', name: 'Radiance', desc: 'Mend +5, +4 max HP' }, { id: 'warpriest', name: 'Warpriest', desc: '+3 ATK, +1 DEF' }],
  rogue: [{ id: 'venom', name: 'Venom Edge', desc: 'Poison +2/tick, +1 ATK' }, { id: 'ghost', name: 'Ghost', desc: '+2 move, +10% crit' }],
};

export const SHOP = [
  { id: 'potion', name: 'Field Potion', cost: 30, desc: 'Battle item: heal a unit 12 (uses its action).' },
  { id: 'whetstone', name: 'Whetstone', cost: 70, desc: 'Chosen hero: +1 ATK, permanently.', target: true },
  { id: 'plating', name: 'Iron Plating', cost: 70, desc: 'Chosen hero: +1 DEF, permanently.', target: true },
  { id: 'boots', name: 'Marching Boots', cost: 60, desc: 'Chosen hero: +1 move, permanently.', target: true },
  { id: 'surgeon', name: 'Field Surgeon', cost: 60, desc: 'A wounded hero rejoins the next battle.', target: true },
  { id: 'recruit', name: 'Recruit Sellsword', cost: 90, desc: 'Replace a lost hero with a fresh Skirmisher.' },
];

// --- battles -----------------------------------------------------------------
// Map rows use TERRAIN chars. spawns: player start tiles in roster order.
// foes: [class, x, y]. objective: rout | defend | seize | protect | boss.
export const BATTLES = [
  { name: 'I. Embers on the Road', objective: 'rout', gold: 90, bonus: { kind: 'swift', turns: 5, gold: 40, desc: 'Rout the raiders by turn 5' },
    intro: 'Raiders burned the tollhouse at dawn. Rout them before the road closes.',
    map: [
      '..FF....F...', '.F..RR...H..', '....RR..FF..', '..H.RR......',
      '....RR..##..', '.FF.RR..#...', '....RR...F..', '..F.RR.H....', '....RR......'],
    spawns: [[1, 7], [0, 6], [1, 8], [0, 8], [2, 7]],
    foes: [['raider', 9, 2], ['raider', 10, 5], ['marauder', 11, 1], ['wolf', 9, 7], ['raider', 8, 4]] },
  { name: 'II. Hold Thornwick', objective: 'defend', turns: 6, villageHp: 48, gold: 110, bonus: { kind: 'village', hp: 36, gold: 40, desc: 'Thornwick ends with 36+ village HP' },
    intro: 'Hold the village for 6 turns. Raiders will torch the houses if they reach them.',
    map: [
      '..F....F....', '.F..VV...H..', '....VV..F...', '..H....##...',
      '....RR......', '.F..RR..F...', '....RR....H.', '..F.RR..F...', '....RR......'],
    spawns: [[3, 4], [2, 5], [3, 6], [4, 5], [2, 3]],
    foes: [['raider', 10, 1], ['raider', 11, 4], ['marauder', 11, 7], ['wolf', 10, 8], ['brute', 11, 2], ['raider', 9, 6]],
    reinforcements: [{ turn: 3, foes: [['wolf', 11, 0], ['raider', 11, 8]] }] },
  { name: 'III. The River Keep', objective: 'seize', gold: 120, bonus: { kind: 'swift', turns: 6, gold: 50, desc: 'Seize the keep gate by turn 6' },
    intro: 'Cross the bridge and seize the keep gate. Archers own the high bank.',
    map: [
      '..F.~.H..##K', '.F..~....#..', '....~..F....', '..H.~.......',
      '....====....', '.F..~...F...', '....~..H....', '..F.~....F..', '....~.......'],
    spawns: [[1, 4], [0, 3], [1, 5], [0, 5], [2, 4]],
    foes: [['marauder', 7, 1], ['marauder', 8, 6], ['raider', 6, 4], ['brute', 9, 3], ['cultist', 10, 2], ['raider', 9, 7]],
    seize: [11, 0] },
  { name: 'IV. Escort of Ashes', objective: 'protect', gold: 130, bonus: { kind: 'mira', hp: 12, gold: 50, desc: 'Elder Mira ends with 12+ HP' },
    intro: 'Elder Mira carries the village charter. Keep her alive and rout the cult.',
    map: [
      '..F..A..F...', '.F..AA..#...', '....A...#H..', '..H.AA......',
      '....AA..F...', '.F..AA......', '....A...##..', '..F.AA..F...', '....AA......'],
    spawns: [[1, 4], [0, 3], [1, 5], [0, 6], [2, 4]],
    foes: [['cultist', 9, 1], ['cultist', 10, 6], ['wolf', 10, 3], ['wolf', 9, 8], ['brute', 10, 4], ['raider', 8, 2], ['marauder', 11, 7]] },
  { name: 'V. The Ashen Herald', objective: 'boss', gold: 200, bonus: { kind: 'flawless', gold: 80, desc: 'No hero falls to the Herald' },
    intro: 'Vex walks the burning frontier. Break the Herald — mind the fire, and what wakes at half health.',
    map: [
      '..F.AA..F...', '.F.AALLA.#..', '....A..A....', '..H.AA..H...',
      '....AA......', '.F..AA..F...', '....A..LL...', '..F.AA...F..', '....AA......'],
    spawns: [[1, 4], [0, 3], [1, 5], [0, 6], [2, 4]],
    foes: [['boss', 10, 4], ['cultist', 9, 1], ['cultist', 9, 7], ['brute', 8, 4], ['wolf', 10, 2], ['wolf', 10, 6], ['marauder', 11, 0]],
    reinforcements: [{ turn: 4, foes: [['raider', 11, 8], ['raider', 11, 1]] }] },
];

export const DIFFS = {
  story: { name: 'Story', hpMul: 0.9, atkBonus: -1, extra: -1, desc: 'Fewer, gentler foes.' },
  standard: { name: 'Standard', hpMul: 1.24, atkBonus: 1, extra: 0, desc: 'The frontier as written.' },
  hardcore: { name: 'Hardcore', hpMul: 1.3, atkBonus: 1, extra: 0, desc: 'Tougher foes; the fallen do not return.' },
};

// --- campaign ----------------------------------------------------------------
export function newCampaign(seed, difficulty = 'standard') {
  return {
    seed: String(seed), difficulty, battleIndex: 0, gold: 60, potions: 2,
    roster: HEROES.map(h => ({ ...h, level: 1, xp: 0, perks: [], gear: { atk: 0, def: 0, move: 0 }, wounded: false, alive: true })),
    stats: { turns: 0, kills: 0, losses: 0, damageDealt: 0, damageTaken: 0, heals: 0, rallies: 0, bonuses: 0 },
    pendingPerks: [], // [{heroId, choices:[perk,perk]}]
  };
}

function unitFromHero(c, hero, x, y) {
  const base = CLASSES[hero.cls];
  const u = makeUnit(hero.cls, 'player', x, y, hero.name);
  u.heroId = hero.id; u.trait = hero.trait; u.level = hero.level;
  u.maxHp += (hero.level - 1) * 3; u.hp = u.maxHp;
  u.atk += Math.floor((hero.level - 1) / 1) + hero.gear.atk;
  u.def += hero.gear.def; u.move += hero.gear.move;
  for (const p of hero.perks) applyPerkStats(u, p);
  u.hp = u.maxHp;
  return u;
}
function applyPerkStats(u, p) {
  if (p === 'bulwark') { u.maxHp += 6; u.def += 1; }
  if (p === 'vanguard') { u.move += 1; u.atk += 1; }
  if (p === 'deadeye') { u.crit += 10; u.atk += 1; }
  if (p === 'swiftboots') { u.move += 1; u.hit += 8; }
  if (p === 'wildfire') { u.atk += 2; u.splashBonus = 1; }
  if (p === 'ashward') { u.maxHp += 5; u.def += 2; }
  if (p === 'radiance') { u.mendBonus = 5; u.maxHp += 4; }
  if (p === 'warpriest') { u.atk += 3; u.def += 1; }
  if (p === 'venom') { u.poisonBonus = 2; u.atk += 1; }
  if (p === 'ghost') { u.move += 2; u.crit += 10; }
}

let uid = 1;
export function makeUnit(cls, side, x, y, name) {
  const b = CLASSES[cls];
  return {
    uid: uid++, cls, side, x, y, name: name || b.name,
    hp: b.hp, maxHp: b.hp, atk: b.atk, def: b.def, move: b.move,
    range: [...b.range], hit: b.hit, crit: b.crit, spd: b.spd,
    moved: false, acted: false, alive: true, cd: 0,
    status: { burn: 0, poison: 0, stun: 0, shield: 0, regen: 0, root: 0 },
    xpEarned: 0, kills: 0,
  };
}

export function startBattle(campaign) {
  const def = BATTLES[campaign.battleIndex];
  const diff = DIFFS[campaign.difficulty];
  const s = {
    campaign, def, battleIndex: campaign.battleIndex,
    grid: def.map.map(r => r.split('')), turn: 1, phase: 'player',
    units: [], fire: {}, banner: 0, log: [], over: null,
    villageHp: def.villageHp || 0, seized: false, bossPhase2: false,
    rng: hashSeed(campaign.seed + ':' + campaign.battleIndex + ':' + campaign.difficulty),
    potions: campaign.potions, reinforced: {},
  };
  const active = campaign.roster.filter(h => h.alive && !h.wounded);
  active.forEach((hero, i) => {
    const [x, y] = def.spawns[Math.min(i, def.spawns.length - 1)];
    s.units.push(unitFromHero(campaign, hero, x, y));
  });
  if (def.objective === 'protect') {
    const v = makeUnit('villager', 'player', 1, 7, 'Elder Mira');
    v.npc = true; s.units.push(v);
  }
  let foes = def.foes.map(f => [...f]);
  if (diff.extra < 0) foes = foes.filter(f => f[0] !== 'wolf').slice(0, Math.max(3, foes.length - 1));
  for (const [cls, x, y] of foes) addFoe(s, cls, x, y);
  if (diff.extra > 0) addFoe(s, 'raider', 11, 8);
  log(s, def.name + ' — ' + def.intro);
  return s;
}
function addFoe(s, cls, x, y) {
  const diff = DIFFS[s.campaign.difficulty];
  const u = makeUnit(cls, 'enemy', x, y);
  // scale with battle depth so late fights keep pace with levelled heroes
  const depth = s.battleIndex;
  u.maxHp = Math.round((u.maxHp + depth * 1) * diff.hpMul);
  u.hp = u.maxHp;
  u.atk += diff.atkBonus + Math.floor(depth / 2);
  if (cls === 'boss') { u.maxHp = Math.round(62 * diff.hpMul); u.hp = u.maxHp; }
  s.units.push(u);
  return u;
}
export function log(s, msg) { s.log.push(msg); if (s.log.length > 60) s.log.shift(); }

// --- grid helpers ------------------------------------------------------------
export const inBounds = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
export const terrainAt = (s, x, y) => TERRAIN[s.grid[y][x]];
export const unitAt = (s, x, y) => s.units.find(u => u.alive && u.x === x && u.y === y);
export const allies = (s, side) => s.units.filter(u => u.alive && u.side === side);
export const foesOf = (s, u) => s.units.filter(v => v.alive && v.side !== u.side);

export function hasLOS(s, a, b) {
  // Bresenham; ruined walls between the endpoints block ranged fire.
  let [x0, y0] = [a.x, a.y]; const [x1, y1] = [b.x, b.y];
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx - dy, guard = 0;
  while (!(x0 === x1 && y0 === y1) && guard++ < 40) {
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x0 += sx; }
    if (e2 < dx) { err += dx; y0 += sy; }
    if (x0 === x1 && y0 === y1) break;
    if (terrainAt(s, x0, y0).los) return false;
  }
  return true;
}

export function effectiveRange(s, u, from = u) {
  const t = terrainAt(s, from.x, from.y);
  const bonus = (t.rangeBonus && u.range[1] > 1) ? t.rangeBonus : 0;
  return [u.range[0], u.range[1] + bonus];
}
export function canAttackFrom(s, u, from, target) {
  const d = dist(from, target);
  const [lo, hi] = effectiveRange(s, u, from);
  if (d < lo || d > hi) return false;
  if (d > 1 && !hasLOS(s, from, target)) return false;
  return true;
}

// Dijkstra over terrain costs; occupied tiles block passage and landing.
export function reachable(s, u) {
  const out = new Map(); // key -> {x,y,cost,path:[{x,y}]}
  if (u.status.root > 0) { out.set(key(u.x, u.y), { x: u.x, y: u.y, cost: 0, path: [{ x: u.x, y: u.y }] }); return out; }
  const best = new Map([[key(u.x, u.y), 0]]);
  const prev = new Map();
  const pq = [{ x: u.x, y: u.y, c: 0 }];
  while (pq.length) {
    pq.sort((a, b) => a.c - b.c);
    const cur = pq.shift();
    if (cur.c > (best.get(key(cur.x, cur.y)) ?? Infinity)) continue;
    // rebuild path
    const path = []; let k = key(cur.x, cur.y);
    while (k) { const [px, py] = k.split(',').map(Number); path.unshift({ x: px, y: py }); k = prev.get(k); }
    out.set(key(cur.x, cur.y), { x: cur.x, y: cur.y, cost: cur.c, path });
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx, ny = cur.y + dy;
      if (!inBounds(nx, ny)) continue;
      const t = terrainAt(s, nx, ny);
      if (!isFinite(t.cost)) continue;
      const occ = unitAt(s, nx, ny);
      if (occ && occ !== u) continue;
      const nc = cur.c + t.cost;
      if (nc > u.move) continue;
      if (nc < (best.get(key(nx, ny)) ?? Infinity)) {
        best.set(key(nx, ny), nc); prev.set(key(nx, ny), key(cur.x, cur.y));
        pq.push({ x: nx, y: ny, c: nc });
      }
    }
  }
  return out;
}

// --- combat ------------------------------------------------------------------
export function isFlanked(s, attacker, defender, from = attacker) {
  return allies(s, attacker.side).some(a => a !== attacker && dist(a, defender) === 1) && dist(from, defender) === 1;
}
export function forecast(s, attacker, defender, from = attacker, opts = {}) {
  const tDef = terrainAt(s, defender.x, defender.y);
  const tAtk = terrainAt(s, from.x, from.y);
  const flank = isFlanked(s, attacker, defender, from);
  let hit = attacker.hit - tDef.cover + (flank ? 15 : 0);
  if (attacker.cls === 'archer' && s.grid[from.y][from.x] === 'H') hit += 10;
  if (dist(from, defender) > 1 && s.grid[from.y][from.x] === 'H') hit += 5;
  hit = clamp(hit, 30, 100);
  let crit = attacker.crit + (flank ? (attacker.cls === 'rogue' ? 30 : 10) : 0);
  crit = clamp(crit, 0, 80);
  let def = defender.def + tDef.def;
  if (defender.cls === 'knight' && allies(s, defender.side).some(a => a !== defender && dist(a, defender) === 1)) def += 1;
  const atkBonus = (tAtk.atkBonus && attacker.range[1] > 1) ? tAtk.atkBonus : 0;
  const dmg = Math.max(1, Math.round((attacker.atk + atkBonus + (flank ? 2 : 0) + (opts.atkBonus || 0)) * (opts.mul || 1)) - def);
  const critDmg = Math.round(dmg * 1.6);
  const expected = (hit / 100) * (dmg + (crit / 100) * (critDmg - dmg));
  // counterattack forecast
  let counter = null;
  if (!opts.noCounter && defender.alive && canAttackFrom(s, defender, defender, from)) {
    const cf = forecast(s, defender, attacker, defender, { noCounter: true });
    counter = { dmg: cf.dmg, hit: cf.hit, crit: cf.crit, expected: cf.expected };
  }
  return { hit, crit, dmg, critDmg, expected, flank, counter, lethal: dmg >= defender.hp + defender.status.shield };
}

function gainBanner(s, amount, events) {
  if (s.banner >= 100) return;
  s.banner = clamp(s.banner + amount, 0, 100);
  if (s.banner >= 100 && events) events.push({ type: 'bannerReady' });
}

function dealDamage(s, src, dst, amount, events, kind = 'hit') {
  let left = amount;
  if (dst.status.shield > 0) {
    const absorbed = Math.min(dst.status.shield, left);
    dst.status.shield -= absorbed; left -= absorbed;
    if (absorbed) events.push({ type: 'shieldAbsorb', unit: dst, amount: absorbed });
  }
  dst.hp -= left;
  if (src && src.side === 'player') { s.campaign.stats.damageDealt += left; gainBanner(s, 6, events); }
  if (dst.side === 'player') { s.campaign.stats.damageTaken += left; gainBanner(s, 9, events); }
  events.push({ type: kind, unit: dst, from: src, amount: left, x: dst.x, y: dst.y });
  if (dst.hp <= 0 && dst.alive) killUnit(s, src, dst, events);
  return left;
}
function killUnit(s, src, dst, events) {
  dst.alive = false; dst.hp = 0;
  events.push({ type: 'death', unit: dst, x: dst.x, y: dst.y });
  log(s, dst.name + ' falls!');
  if (src && src.side === 'player') {
    src.kills++; src.xpEarned += 30; s.campaign.stats.kills++; gainBanner(s, 18, events);
  }
  if (dst.side === 'player' && !dst.npc) s.campaign.stats.losses++;
  checkBossPhase(s, events);
  checkEnd(s, events);
}
function checkBossPhase(s, events) {
  const boss = s.units.find(u => u.cls === 'boss');
  if (!boss || !boss.alive || s.bossPhase2 || boss.hp > boss.maxHp / 2) return;
  s.bossPhase2 = true;
  boss.atk += 2; boss.move += 1; boss.cd = 0;
  for (const [x, y] of [[9, 3], [9, 5], [8, 4]]) if (inBounds(x, y) && !unitAt(s, x, y)) s.fire[key(x, y)] = 3;
  const w = addFoe(s, 'wolf', 11, 4); w.moved = w.acted = true;
  log(s, 'Vex sheds the ash — the Herald burns brighter! A cinder wolf answers.');
  events.push({ type: 'bossPhase', unit: boss });
}

export function performAttack(s, attacker, defender, events, opts = {}) {
  const f = forecast(s, attacker, defender, attacker, opts);
  events.push({ type: 'attack', unit: attacker, target: defender, ranged: dist(attacker, defender) > 1, ability: opts.ability || null });
  const roll = rngNext(s) * 100;
  if (roll > f.hit && !opts.sureHit) {
    events.push({ type: 'miss', unit: defender, from: attacker, x: defender.x, y: defender.y });
    log(s, attacker.name + ' misses ' + defender.name + '.');
  } else {
    const crit = rngNext(s) * 100 < f.crit;
    const dmg = crit ? f.critDmg : f.dmg;
    if (attacker.side === 'player') attacker.xpEarned += 10;
    dealDamage(s, attacker, defender, dmg, events, crit ? 'crit' : 'hit');
    log(s, attacker.name + ' hits ' + defender.name + ' for ' + dmg + (crit ? ' (crit!)' : '') + '.');
    if (opts.onHit && defender.alive) opts.onHit(defender);
  }
  // counterattack
  if (!opts.noCounter && defender.alive && attacker.alive && canAttackFrom(s, defender, defender, attacker)) {
    events.push({ type: 'counter', unit: defender, target: attacker });
    performAttack(s, defender, attacker, events, { noCounter: true, mul: 0.75 });
  }
  checkEnd(s, events);
  return f;
}

function splash(s, src, cx, cy, mul, events, status) {
  const tiles = [{ x: cx, y: cy }, { x: cx + 1, y: cy }, { x: cx - 1, y: cy }, { x: cx, y: cy + 1 }, { x: cx, y: cy - 1 }];
  if (src.splashBonus) tiles.push({ x: cx + 1, y: cy + 1 }, { x: cx - 1, y: cy - 1 }, { x: cx + 1, y: cy - 1 }, { x: cx - 1, y: cy + 1 });
  events.push({ type: 'splash', x: cx, y: cy, tiles, from: src });
  for (const t of tiles) {
    if (!inBounds(t.x, t.y)) continue;
    const v = unitAt(s, t.x, t.y);
    if (!v || v.side === src.side) continue;
    const f = forecast(s, src, v, src, { mul, noCounter: true });
    dealDamage(s, src, v, f.dmg, events, 'hit');
    if (status && v.alive) { v.status[status] = Math.max(v.status[status], 2); events.push({ type: 'status', unit: v, status }); }
  }
}

export function abilityTargets(s, u, from = u) {
  const ab = CLASSES[u.cls].ability;
  if (!ab || u.cd > 0) return [];
  if (ab.kind === 'self') return [{ x: from.x, y: from.y, unit: u }];
  const [lo, hi] = ab.range;
  const out = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const d = Math.abs(x - from.x) + Math.abs(y - from.y);
    if (d < lo || d > hi) continue;
    if (d > 1 && !hasLOS(s, from, { x, y })) continue;
    const v = unitAt(s, x, y);
    if (ab.kind === 'tile') out.push({ x, y, unit: v && v.side !== u.side ? v : null });
    else if (ab.kind === 'ally' && v && v.side === u.side) out.push({ x, y, unit: v });
    else if (ab.kind === 'enemy' && v && v.side !== u.side) out.push({ x, y, unit: v });
  }
  return out;
}

export function performAbility(s, u, target, events) {
  const ab = CLASSES[u.cls].ability;
  u.cd = ab.cd + 1; // decremented at the start of the owner's next phases
  events.push({ type: 'ability', unit: u, ability: ab.id, x: target.x, y: target.y });
  log(s, u.name + ' uses ' + ab.name + '.');
  if (ab.id === 'shieldwall') {
    u.status.shield += 8; events.push({ type: 'status', unit: u, status: 'shield' });
    for (const a of allies(s, u.side)) if (a !== u && dist(a, u) === 1) { a.status.shield += 5; events.push({ type: 'status', unit: a, status: 'shield' }); }
  } else if (ab.id === 'volley') {
    splash(s, u, target.x, target.y, 0.6, events, null);
  } else if (ab.id === 'fireball') {
    splash(s, u, target.x, target.y, 0.8, events, 'burn');
    if (terrainAt(s, target.x, target.y).cost !== Infinity) s.fire[key(target.x, target.y)] = 2;
  } else if (ab.id === 'inferno') {
    splash(s, u, target.x, target.y, 0.85, events, 'burn');
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]])
      if (inBounds(target.x + dx, target.y + dy) && isFinite(terrainAt(s, target.x + dx, target.y + dy).cost))
        s.fire[key(target.x + dx, target.y + dy)] = 2;
  } else if (ab.id === 'mend') {
    const v = target.unit;
    const amount = 12 + (u.mendBonus || 0) + (u.heroId === 'odette' ? 3 : 0);
    const healed = Math.min(amount, v.maxHp - v.hp);
    v.hp += healed; v.status.burn = v.status.poison = v.status.stun = 0; v.status.regen = 2;
    if (u.side === 'player') { u.xpEarned += 15; s.campaign.stats.heals += healed; }
    events.push({ type: 'heal', unit: v, from: u, amount: healed, x: v.x, y: v.y });
    log(s, u.name + ' mends ' + v.name + ' for ' + healed + '.');
  } else if (ab.id === 'shadowstep') {
    const v = target.unit;
    const spots = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => ({ x: v.x + dx, y: v.y + dy }))
      .filter(p => inBounds(p.x, p.y) && isFinite(terrainAt(s, p.x, p.y).cost) && !unitAt(s, p.x, p.y));
    if (spots.length) {
      spots.sort((a, b) => (isFlanked(s, u, v, a) ? 0 : 1) - (isFlanked(s, u, v, b) ? 0 : 1));
      events.push({ type: 'teleport', unit: u, fromX: u.x, fromY: u.y, x: spots[0].x, y: spots[0].y });
      u.x = spots[0].x; u.y = spots[0].y;
    }
    performAttack(s, u, v, events, { ability: ab.id, onHit: d => { d.status.poison = Math.max(d.status.poison, 3); events.push({ type: 'status', unit: d, status: 'poison' }); } });
  } else if (ab.id === 'slam') {
    performAttack(s, u, target.unit, events, { ability: ab.id, atkBonus: 3, onHit: d => { d.status.stun = 1; events.push({ type: 'status', unit: d, status: 'stun' }); } });
  } else if (ab.id === 'hex') {
    performAttack(s, u, target.unit, events, { ability: ab.id, onHit: d => { d.status.burn = Math.max(d.status.burn, 2); events.push({ type: 'status', unit: d, status: 'burn' }); } });
  }
  checkEnd(s, events);
}

export function moveUnit(s, u, dest, events) {
  const reach = reachable(s, u);
  const cell = reach.get(key(dest.x, dest.y));
  if (!cell) return false;
  events.push({ type: 'move', unit: u, path: cell.path, fromX: u.x, fromY: u.y, x: dest.x, y: dest.y });
  u.x = dest.x; u.y = dest.y; u.moved = true;
  if (s.fire[key(u.x, u.y)]) { dealDamage(s, null, u, 3, events, 'burnTick'); log(s, u.name + ' crosses burning ground!'); }
  if (s.def.objective === 'seize' && s.def.seize && u.side === 'player' && u.x === s.def.seize[0] && u.y === s.def.seize[1]) {
    s.seized = true; log(s, u.name + ' seizes the keep gate!');
  }
  checkEnd(s, events);
  return true;
}

export function usePotion(s, u, events) {
  if (s.potions <= 0) return false;
  s.potions--; s.campaign.potions = s.potions;
  const healed = Math.min(12, u.maxHp - u.hp);
  u.hp += healed;
  events.push({ type: 'heal', unit: u, amount: healed, x: u.x, y: u.y, potion: true });
  log(s, u.name + ' drinks a field potion (+' + healed + ').');
  return true;
}

export function rally(s, events) {
  if (s.banner < 100 || s.phase !== 'player') return false;
  s.banner = 0; s.campaign.stats.rallies++;
  events.push({ type: 'rally' });
  log(s, 'The Thornbanner rises — Rally!');
  for (const a of allies(s, 'player')) {
    if (a.npc) continue;
    const healed = Math.min(8, a.maxHp - a.hp);
    a.hp += healed; a.status.burn = a.status.poison = a.status.root = 0; a.status.shield += 3;
    events.push({ type: 'heal', unit: a, amount: healed, x: a.x, y: a.y });
  }
  return true;
}

// --- phase flow --------------------------------------------------------------
function tickStatuses(s, side, events) {
  for (const u of allies(s, side)) {
    if (u.cd > 0) u.cd--;
    if (u.status.burn > 0) {
      const kael = s.units.find(v => v.heroId === 'kael' && v.alive);
      dealDamage(s, kael && u.side === 'enemy' ? kael : null, u, 3 + (kael && u.side === 'enemy' ? 1 : 0), events, 'burnTick');
      u.status.burn--; log(s, u.name + ' burns.');
    }
    if (u.alive && u.status.poison > 0) {
      const rin = s.units.find(v => v.heroId === 'rin');
      dealDamage(s, null, u, 2 + (rin && rin.poisonBonus && u.side === 'enemy' ? rin.poisonBonus : 0), events, 'poisonTick');
      u.status.poison--; log(s, u.name + ' suffers poison.');
    }
    if (u.alive && u.status.regen > 0) {
      const healed = Math.min(3, u.maxHp - u.hp); u.hp += healed; u.status.regen--;
      if (healed) events.push({ type: 'heal', unit: u, amount: healed, x: u.x, y: u.y });
    }
    if (u.alive && s.fire[key(u.x, u.y)]) dealDamage(s, null, u, 3, events, 'burnTick');
    if (s.over) return;
  }
}
function decayFire(s) {
  for (const k of Object.keys(s.fire)) { s.fire[k]--; if (s.fire[k] <= 0) delete s.fire[k]; }
}

export function checkEnd(s, events) {
  if (s.over) return s.over;
  const players = allies(s, 'player').filter(u => !u.npc);
  const enemies = allies(s, 'enemy');
  const boss = s.units.find(u => u.cls === 'boss');
  const mira = s.units.find(u => u.npc);
  let result = null, reason = '';
  if (players.length === 0) { result = 'defeat'; reason = 'The banner company has fallen.'; }
  else if (s.def.objective === 'protect' && mira && !mira.alive) { result = 'defeat'; reason = 'Elder Mira has fallen.'; }
  else if (s.def.objective === 'defend' && s.villageHp <= 0) { result = 'defeat'; reason = 'Thornwick burns.'; }
  else if (s.def.objective === 'boss' && boss && !boss.alive) { result = 'victory'; reason = 'The Ashen Herald is broken!'; }
  else if (s.seized) { result = 'victory'; reason = 'The keep gate is yours.'; }
  else if (enemies.length === 0) { result = 'victory'; reason = 'The field is yours.'; }
  else if (s.def.objective === 'defend' && s.turn > s.def.turns) { result = 'victory'; reason = 'Thornwick stands!'; }
  if (result) {
    s.over = result; s.overReason = reason;
    log(s, reason);
    if (events) events.push({ type: 'battleEnd', result, reason });
  }
  return s.over;
}

// One enemy (or bot-controlled) unit takes its whole activation.
export function activateAI(s, u, events) {
  if (!u.alive || s.over) return;
  if (u.status.stun > 0) {
    u.status.stun--; u.moved = u.acted = true;
    events.push({ type: 'stunned', unit: u }); log(s, u.name + ' is stunned!');
    return;
  }
  const plan = chooseAction(s, u);
  if (plan.dest && (plan.dest.x !== u.x || plan.dest.y !== u.y)) moveUnit(s, u, plan.dest, events);
  else u.moved = true;
  if (!u.alive || s.over) { u.acted = true; return; }
  if (plan.kind === 'attack' && plan.target && plan.target.alive && canAttackFrom(s, u, u, plan.target))
    performAttack(s, u, plan.target, events);
  else if (plan.kind === 'ability' && plan.targetTile)
    performAbility(s, u, plan.targetTile, events);
  else if (plan.kind === 'village') {
    const dmg = Math.max(2, u.atk - 5);
    s.villageHp -= dmg;
    events.push({ type: 'villageHit', unit: u, amount: dmg, x: plan.dest.x, y: plan.dest.y });
    log(s, u.name + ' torches Thornwick (' + Math.max(0, s.villageHp) + ' HP left)!');
    checkEnd(s, events);
  }
  u.acted = true;
}

export function endPlayerPhase(s, events) {
  if (s.over) return;
  s.phase = 'enemy';
  events.push({ type: 'phase', phase: 'enemy', turn: s.turn });
  tickStatuses(s, 'enemy', events);
  if (s.over) return;
  const order = allies(s, 'enemy').sort((a, b) => b.spd - a.spd);
  for (const u of order) { activateAI(s, u, events); if (s.over) return; }
  // Elder Mira shuffles toward safety (away from nearest foe)
  const mira = s.units.find(u => u.npc && u.alive);
  if (mira) {
    const reach = [...reachable(s, mira).values()];
    const foes = allies(s, 'enemy');
    reach.sort((a, b) => Math.min(...foes.map(f => dist(b, f))) - Math.min(...foes.map(f => dist(a, f))));
    if (reach[0] && (reach[0].x !== mira.x || reach[0].y !== mira.y)) moveUnit(s, mira, reach[0], events);
  }
  decayFire(s);
  s.turn++;
  s.campaign.stats.turns++;
  // reinforcements
  for (const r of s.def.reinforcements || []) {
    if (s.turn === r.turn && !s.reinforced[r.turn]) {
      s.reinforced[r.turn] = true;
      for (const [cls, x, y] of r.foes) if (!unitAt(s, x, y)) { const u = addFoe(s, cls, x, y); events.push({ type: 'reinforce', unit: u }); }
      log(s, 'Enemy reinforcements arrive!');
    }
  }
  s.phase = 'player';
  for (const u of allies(s, 'player')) { u.moved = false; u.acted = false; }
  for (const u of allies(s, 'enemy')) { u.moved = false; u.acted = false; }
  tickStatuses(s, 'player', events);
  events.push({ type: 'phase', phase: 'player', turn: s.turn });
  checkEnd(s, events);
}

// --- AI / bot planning -------------------------------------------------------
// Scores every (destination, action) pair. Used by enemies in the game and by
// the greedy bot in the balance simulator, so both sides play by one brain.
function targetValue(s, attacker, target, f) {
  let v = f.expected * 10;
  if (f.dmg >= target.hp + target.status.shield) v += 55;             // secure the kill
  else if (f.critDmg >= target.hp) v += 12;
  v += (1 - target.hp / target.maxHp) * 16;                            // focus the wounded
  if (target.cls === 'cleric') v += 16;                                // kill the healer
  if (target.npc) v += 34;                                             // objective target
  if (target.cls === 'boss') v += 6;
  if (f.counter) v -= f.counter.expected * 6;                          // respect counters
  if (f.flank) v += 8;
  return v;
}
function tileSafety(s, u, pos) {
  const t = terrainAt(s, pos.x, pos.y);
  let v = t.cover * 0.22 + t.def * 3;
  if (s.grid[pos.y][pos.x] === 'H' && u.range[1] > 1) v += 9;
  if (s.fire[key(pos.x, pos.y)]) v -= 26;
  // danger: foes who could reach-and-hit this tile next phase
  for (const f of foesOf(s, u)) {
    const reach = f.move + f.range[1];
    if (dist(pos, f) <= reach) v -= Math.max(0, f.atk - u.def) * (u.hp < 12 ? 1.5 : 0.55);
  }
  if (u.range[1] > 1) { // ranged units dislike adjacency
    if (foesOf(s, u).some(f => dist(pos, f) === 1)) v -= 14;
  }
  return v;
}

// Dijkstra distance field from a goal tile over terrain costs (units ignored),
// so the AI routes around rivers and walls instead of hugging them.
export function distanceField(s, goal) {
  const field = new Map([[key(goal.x, goal.y), 0]]);
  const pq = [{ x: goal.x, y: goal.y, c: 0 }];
  while (pq.length) {
    pq.sort((a, b) => a.c - b.c);
    const cur = pq.shift();
    if (cur.c > (field.get(key(cur.x, cur.y)) ?? Infinity)) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx, ny = cur.y + dy;
      if (!inBounds(nx, ny)) continue;
      const tc = terrainAt(s, nx, ny).cost;
      if (!isFinite(tc)) continue;
      const nc = cur.c + tc;
      if (nc < (field.get(key(nx, ny)) ?? Infinity)) { field.set(key(nx, ny), nc); pq.push({ x: nx, y: ny, c: nc }); }
    }
  }
  return field;
}

export function chooseAction(s, u) {
  const reach = [...reachable(s, u).values()];
  const foes = foesOf(s, u);
  const foeFields = foes.map(foe => ({ foe, field: distanceField(s, foe) }));
  let villageField = null, seizeField = null;
  if (s.def.objective === 'defend' && u.side === 'enemy') {
    const vs = [];
    s.grid.forEach((row, y) => row.forEach((c, x) => { if (c === 'V') vs.push({ x, y }); }));
    if (vs.length) villageField = distanceField(s, vs[0]);
  }
  if (s.def.objective === 'seize' && u.side === 'player' && s.def.seize)
    seizeField = distanceField(s, { x: s.def.seize[0], y: s.def.seize[1] });
  let best = { kind: 'wait', dest: { x: u.x, y: u.y }, score: -Infinity };
  const ab = CLASSES[u.cls].ability;
  for (const dest of reach) {
    const safety = tileSafety(s, u, dest);
    // attack options
    for (const target of foes) {
      if (!canAttackFrom(s, u, dest, target)) continue;
      const f = forecast(s, u, target, dest);
      const score = targetValue(s, u, target, f) + safety;
      if (score > best.score) best = { kind: 'attack', dest, target, score, forecast: f };
    }
    // ability options (scored from the destination)
    if (ab && u.cd <= 0) {
      const saved = { x: u.x, y: u.y }; u.x = dest.x; u.y = dest.y;
      for (const t of abilityTargets(s, u, dest)) {
        let score = -Infinity;
        if (ab.id === 'shieldwall') {
          const hurt = allies(s, u.side).filter(a => dist(a, dest) <= 1 && a.hp < a.maxHp * 0.8).length;
          const threatened = foes.some(f => dist(f, dest) <= f.move + 1);
          score = threatened ? 26 + hurt * 12 : 4;
        } else if (ab.id === 'mend') {
          const missing = t.unit.maxHp - t.unit.hp;
          if (missing >= 5) score = missing * 3.4 + (t.unit.status.burn || t.unit.status.poison ? 14 : 0);
        } else if (ab.kind === 'tile') {
          let hits = 0, val = 0;
          for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const v = unitAt(s, t.x + dx, t.y + dy);
            if (v && v.side !== u.side) { hits++; val += forecast(s, u, v, dest, { mul: ab.id === 'volley' ? 0.6 : 0.82, noCounter: true }).expected * 10 + (v.hp <= 7 ? 30 : 0); }
          }
          if (hits >= 2 || (hits === 1 && ab.id !== 'volley')) score = val + (ab.id === 'volley' ? 0 : 9);
        } else if (ab.kind === 'enemy' && t.unit) {
          const f = forecast(s, u, t.unit, dest, { atkBonus: ab.id === 'slam' ? 3 : 0 });
          score = targetValue(s, u, t.unit, f) + (ab.id === 'slam' ? 18 : ab.id === 'hex' ? 12 : 10);
          if (ab.id === 'shadowstep' && !reach.some(r => canAttackFrom(s, u, r, t.unit))) score += 10;
        }
        if (score + safety > best.score && score > -Infinity)
          best = { kind: 'ability', dest, targetTile: t, target: t.unit, score: score + safety };
      }
      u.x = saved.x; u.y = saved.y;
    }
    // village torching (defend objective)
    if (s.def.objective === 'defend' && u.side === 'enemy' && s.grid[dest.y][dest.x] === 'V') {
      const score = 38 + safety;
      if (score > best.score) best = { kind: 'village', dest, score };
    }
    // seize
    if (s.def.objective === 'seize' && u.side === 'player' && s.def.seize && dest.x === s.def.seize[0] && dest.y === s.def.seize[1]) {
      const score = 500 + safety;
      if (score > best.score) best = { kind: 'wait', dest, score };
    }
    // advance toward the fight / objective when nothing better, following
    // real path distance (fields precomputed above) around rivers and walls
    let pathDist = Infinity;
    for (const ff of foeFields) pathDist = Math.min(pathDist, (ff.field.get(key(dest.x, dest.y)) ?? 60) + (ff.foe.npc ? -6 : 0));
    if (villageField) pathDist = Math.min(pathDist, villageField.get(key(dest.x, dest.y)) ?? 60);
    if (seizeField) pathDist = Math.min(pathDist, (seizeField.get(key(dest.x, dest.y)) ?? 60) - 4);
    if (isFinite(pathDist)) {
      const score = -pathDist * 4.2 + safety + (u.cls === 'cleric' ? -Math.abs(dist(dest, allies(s, u.side)[0] || dest) - 2) : 0);
      if (score > best.score) best = { kind: 'wait', dest, score };
    }
  }
  // healers prefer mending over weak attacks when someone is badly hurt
  return best;
}

// Telegraphed intent for the UI: what this enemy would do right now.
export function intentOf(s, u) {
  const plan = chooseAction(s, u);
  if (plan.kind === 'attack') return { icon: '!', label: 'Attacks ' + plan.target.name, target: plan.target };
  if (plan.kind === 'ability') return { icon: '✦', label: CLASSES[u.cls].ability.name, target: plan.target };
  if (plan.kind === 'village') return { icon: '🔥', label: 'Torches the village' };
  return { icon: '➜', label: 'Advances' };
}

// Danger zone: every tile an enemy could strike on its next activation —
// reachable destinations (real Dijkstra over terrain/occupancy) expanded by
// weapon range, with line-of-sight for ranged weapons. Stunned foes are
// excluded: they lose their activation. Returns Map key -> {x, y, count}
// where count is how many distinct enemies threaten the tile.
export function dangerTiles(s) {
  const out = new Map();
  for (const u of allies(s, 'enemy')) {
    if (u.status.stun > 0) continue;
    const seen = new Set();
    for (const dest of reachable(s, u).values()) {
      const [lo, hi] = effectiveRange(s, u, dest);
      for (let y = Math.max(0, dest.y - hi); y <= Math.min(H - 1, dest.y + hi); y++)
        for (let x = Math.max(0, dest.x - hi); x <= Math.min(W - 1, dest.x + hi); x++) {
          const d = Math.abs(x - dest.x) + Math.abs(y - dest.y);
          if (d < lo || d > hi || seen.has(key(x, y))) continue;
          if (terrainAt(s, x, y).los) continue;
          if (d > 1 && !hasLOS(s, dest, { x, y })) continue;
          seen.add(key(x, y));
          const cur = out.get(key(x, y)) || { x, y, count: 0 };
          cur.count++; out.set(key(x, y), cur);
        }
    }
  }
  return out;
}

// Optional bonus objective: evaluated live for the HUD, paid in settleBattle.
export function bonusObjective(s) {
  const b = s.def.bonus;
  if (!b) return null;
  let met = false, progress = '';
  if (b.kind === 'swift') { met = s.turn <= b.turns; progress = 'turn ' + s.turn + '/' + b.turns; }
  else if (b.kind === 'village') { met = s.villageHp >= b.hp; progress = 'village ' + Math.max(0, s.villageHp) + '/' + b.hp + ' HP'; }
  else if (b.kind === 'mira') { const m = s.units.find(u => u.npc); met = !!m && m.alive && m.hp >= b.hp; progress = m ? 'Mira ' + Math.max(0, m.hp) + '/' + b.hp + ' HP' : ''; }
  else if (b.kind === 'flawless') { const fallen = s.units.filter(u => u.side === 'player' && !u.npc && !u.alive).length; met = fallen === 0; progress = fallen ? fallen + ' fallen' : 'all standing'; }
  return { ...b, met, progress };
}

// --- between battles ---------------------------------------------------------
export function settleBattle(campaign, s) {
  const won = s.over === 'victory';
  const fallen = [];
  for (const u of s.units) {
    if (u.side !== 'player' || u.npc || !u.heroId) continue;
    const hero = campaign.roster.find(h => h.id === u.heroId);
    if (!hero) continue;
    hero.xp += u.xpEarned + (won ? 40 : 0);
    if (!u.alive) {
      fallen.push(hero.name);
      if (campaign.difficulty === 'hardcore') hero.alive = false;
      else hero.wounded = true;
    }
    while (hero.xp >= hero.level * 80) {
      hero.xp -= hero.level * 80; hero.level++;
      const pool = PERKS[hero.cls].filter(p => !hero.perks.includes(p.id));
      if (pool.length) campaign.pendingPerks.push({ heroId: hero.id, choices: pool.slice(0, 2) });
    }
  }
  let bonus = 0;
  if (won) {
    const bo = bonusObjective(s);
    if (bo && bo.met) { bonus = bo.gold; campaign.stats.bonuses = (campaign.stats.bonuses || 0) + 1; }
    campaign.gold += s.def.gold + bonus; campaign.battleIndex++;
  }
  // wounded heroes who sat this battle out recover for the next
  for (const hero of campaign.roster) {
    if (hero.wounded && !s.units.some(u => u.heroId === hero.id)) hero.wounded = false;
  }
  return { won, fallen, bonus, campaignOver: campaign.battleIndex >= BATTLES.length };
}
export function applyPerk(campaign, heroId, perkId) {
  const hero = campaign.roster.find(h => h.id === heroId);
  if (hero && !hero.perks.includes(perkId)) hero.perks.push(perkId);
  campaign.pendingPerks = campaign.pendingPerks.filter(p => p.heroId !== heroId);
}
export function buyItem(campaign, itemId, heroId) {
  const item = SHOP.find(i => i.id === itemId);
  if (!item || campaign.gold < item.cost) return false;
  const hero = heroId ? campaign.roster.find(h => h.id === heroId) : null;
  if (itemId === 'potion') campaign.potions++;
  else if (itemId === 'whetstone' && hero) hero.gear.atk++;
  else if (itemId === 'plating' && hero) hero.gear.def++;
  else if (itemId === 'boots' && hero) hero.gear.move++;
  else if (itemId === 'surgeon' && hero && hero.wounded) hero.wounded = false;
  else if (itemId === 'recruit') {
    const slot = campaign.roster.find(h => !h.alive);
    if (!slot) return false;
    Object.assign(slot, { name: 'Sellsword ' + slot.name, cls: 'rogue', level: Math.max(1, campaign.battleIndex), xp: 0, perks: [], gear: { atk: 0, def: 0, move: 0 }, wounded: false, alive: true, trait: 'Hired blade: no trait' });
  } else return false;
  campaign.gold -= item.cost;
  return true;
}

export function campaignGrade(campaign, won) {
  const st = campaign.stats;
  if (!won) return { grade: '—', label: 'The frontier falls silent.' };
  let score = 100 - st.losses * 9 - Math.max(0, st.turns - 34) * 1.2 + st.rallies * 2 + (st.bonuses || 0) * 2;
  if (campaign.difficulty === 'hardcore') score += 12;
  if (campaign.difficulty === 'story') score -= 8;
  const grade = score >= 92 ? 'S' : score >= 80 ? 'A' : score >= 66 ? 'B' : score >= 50 ? 'C' : 'D';
  const label = { S: 'Legend of the Thornbanner', A: 'Banner held high', B: 'A hard-won peace', C: 'Scarred but standing', D: 'Barely a banner left' }[grade];
  return { grade, label, score: Math.round(score) };
}
