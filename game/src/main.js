// Thornbanner UI — canvas rendering, input, animation and screens.
// All rules live in engine.js; this file only presents and animates them.
import * as E from './engine.js';
import { Sfx } from './audio.js';

const cv = document.getElementById('game');
const ctx = cv.getContext('2d');
const statusEl = document.getElementById('status');
const sfx = new Sfx();
const LW = 1280, LH = 720, TILE = 64, BX = 28, BY = 104;
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
const say = (m) => { statusEl.textContent = m; };

const ui = {
  screen: 'title', overlay: null, // help | pause
  difficulty: 'standard', seedText: params.get('seed') || 'thornbanner', seedFocused: false,
  campaign: null, battle: null, battleStartCampaign: null,
  selected: null, inspected: null, mode: 'normal', // normal | ability
  reach: null, undo: null, hover: { x: -1, y: -1 }, mouse: { x: 0, y: 0 },
  cursor: { x: 1, y: 4 }, buttons: [], intents: new Map(),
  visuals: new Map(), queue: [], current: null, animating: false,
  particles: [], floaters: [], projectiles: [], shake: 0,
  phaseBanner: null, toast: null, result: null, shopTarget: null, danger: false, dangerMap: new Map(),
  time: 0, lastTs: 0, saveExists: false,
};
try { ui.saveExists = !!localStorage.getItem('thornbanner-save'); } catch { /* private mode */ }

const clone = (o) => JSON.parse(JSON.stringify(o));
const tileCenter = (x, y) => ({ x: BX + x * TILE + TILE / 2, y: BY + y * TILE + TILE / 2 });
function hash2(x, y, s = 0) { let h = (x * 374761393 + y * 668265263 + s * 974634211) >>> 0; h = (h ^ (h >> 13)) * 1274126177 >>> 0; return ((h ^ (h >> 16)) >>> 0) / 4294967296; }

// ---------------------------------------------------------------- campaign flow
function startCampaign(seed, difficulty) {
  ui.campaign = E.newCampaign(seed, difficulty);
  beginBattle();
}
function beginBattle() {
  ui.battleStartCampaign = clone(ui.campaign);
  ui.battle = E.startBattle(ui.campaign);
  ui.screen = 'battle'; ui.overlay = null; ui.selected = null; ui.mode = 'normal'; ui.undo = null;
  syncVisuals(); refreshIntents();
  ui.toast = { title: ui.battle.def.name, text: ui.battle.def.intro + (ui.battle.def.bonus ? '  Bonus: ' + ui.battle.def.bonus.desc + ' (+' + ui.battle.def.bonus.gold + ' gold).' : ''), until: ui.time + 5 };
  say(ui.battle.def.name + '. ' + ui.battle.def.intro);
  const first = ui.battle.units.find(u => u.side === 'player' && !u.npc);
  if (first) selectUnit(first);
}
function restartBattle() {
  ui.campaign = clone(ui.battleStartCampaign);
  beginBattle();
}
function finishBattle() {
  const s = ui.battle;
  const res = E.settleBattle(ui.campaign, s);
  ui.result = { ...res, reason: s.overReason, battleName: s.def.name, gold: s.def.gold, bonus: res.bonus || 0 };
  if (!res.won || res.campaignOver) {
    ui.screen = 'end';
    sfx.play(res.won ? 'win' : 'lose');
    try { localStorage.removeItem('thornbanner-save'); ui.saveExists = false; } catch { /* ignore */ }
  } else {
    ui.screen = 'intermission';
    ui.shopTarget = (ui.campaign.roster.find(h => h.alive) || {}).id;
    sfx.play('win');
    if (!SHOT) try { localStorage.setItem('thornbanner-save', JSON.stringify(ui.campaign)); ui.saveExists = true; } catch { /* ignore */ }
  }
  say(s.overReason);
}
function continueSave() {
  try {
    const raw = localStorage.getItem('thornbanner-save');
    if (!raw) return;
    ui.campaign = JSON.parse(raw);
    ui.screen = 'intermission';
    ui.result = { won: true, fallen: [], reason: 'The campaign continues.', battleName: 'Camp', gold: 0 };
    ui.shopTarget = (ui.campaign.roster.find(h => h.alive) || {}).id;
  } catch { /* corrupted save ignored */ }
}

// ---------------------------------------------------------------- selection & actions
function selectUnit(u) {
  ui.selected = u; ui.inspected = u; ui.mode = 'normal';
  ui.reach = (u && u.side === 'player' && !u.npc && !u.moved && !u.acted) ? E.reachable(ui.battle, u) : null;
  if (u) { ui.cursor = { x: u.x, y: u.y }; say(u.name + ', ' + E.CLASSES[u.cls].name + ', ' + u.hp + ' of ' + u.maxHp + ' health.'); }
}
function refreshIntents() {
  ui.intents.clear();
  ui.dangerMap = ui.battle && !ui.battle.over ? E.dangerTiles(ui.battle) : new Map();
  if (!ui.battle || ui.battle.over) return;
  for (const u of E.allies(ui.battle, 'enemy')) {
    try { ui.intents.set(u.uid, E.intentOf(ui.battle, u)); } catch { /* intent is advisory */ }
  }
}
function afterAction() {
  syncVisuals(true);
  if (ui.battle.over) { setTimeout(finishBattle, SHOT ? 0 : 650); return; }
  refreshIntents();
  const next = ui.battle.units.find(u => u.side === 'player' && !u.npc && u.alive && !u.acted);
  if (next && (!ui.selected || ui.selected.acted || !ui.selected.alive)) selectUnit(next);
  else if (ui.selected) selectUnit(ui.selected.alive ? ui.selected : next);
}
function doMove(u, dest) {
  const before = { x: u.x, y: u.y };
  const events = [];
  if (!E.moveUnit(ui.battle, u, dest, events)) { sfx.play('error'); return; }
  ui.undo = events.some(e => e.type === 'burnTick' || e.type === 'death') || ui.battle.seized ? null : { unit: u, ...before };
  ui.reach = null;
  playEvents(events, afterAction);
}
function doAttack(u, target) {
  const events = [];
  E.performAttack(ui.battle, u, target, events);
  u.acted = true; u.moved = true; ui.undo = null;
  playEvents(events, afterAction);
}
function doAbility(u, targetTile) {
  const events = [];
  E.performAbility(ui.battle, u, targetTile, events);
  u.acted = true; u.moved = true; ui.undo = null; ui.mode = 'normal';
  playEvents(events, afterAction);
}
function doWait(u) {
  u.acted = true; u.moved = true; ui.undo = null;
  sfx.play('select'); afterAction();
}
function doPotion(u) {
  const events = [];
  if (!E.usePotion(ui.battle, u, events)) { sfx.play('error'); return; }
  u.acted = true; u.moved = true; ui.undo = null;
  playEvents(events, afterAction);
}
function doRally() {
  const events = [];
  if (!E.rally(ui.battle, events)) { sfx.play('error'); return; }
  playEvents(events, afterAction);
}
function endTurn() {
  if (ui.animating || !ui.battle || ui.battle.over) return;
  ui.selected = null; ui.reach = null; ui.undo = null; ui.mode = 'normal';
  const events = [];
  E.endPlayerPhase(ui.battle, events);
  playEvents(events, afterAction);
}
function undoMove() {
  if (!ui.undo || ui.animating) return;
  const { unit, x, y } = ui.undo;
  unit.x = x; unit.y = y; unit.moved = false; ui.undo = null;
  syncVisuals(); selectUnit(unit); refreshIntents(); sfx.play('select');
}

function clickTile(x, y) {
  const s = ui.battle;
  if (!s || ui.animating || ui.overlay || s.over || s.phase !== 'player') return;
  const u = ui.selected;
  const clicked = E.unitAt(s, x, y);
  if (ui.mode === 'ability' && u) {
    const t = E.abilityTargets(s, u).find(t => t.x === x && t.y === y);
    if (t) { doAbility(u, t); return; }
    ui.mode = 'normal'; sfx.play('select'); return;
  }
  if (u && u.alive && !u.acted && clicked && clicked.side === 'enemy' && E.canAttackFrom(s, u, u, clicked)) {
    doAttack(u, clicked); return;
  }
  if (clicked && clicked.side === 'player' && !clicked.npc) { selectUnit(clicked); sfx.play('select'); return; }
  if (u && u.alive && !u.moved && !u.acted && ui.reach && ui.reach.has(E.key(x, y)) && !(x === u.x && y === u.y)) {
    doMove(u, { x, y }); return;
  }
  ui.inspected = clicked || null;
  if (clicked) say(clicked.name + ', ' + clicked.hp + ' health.');
}

// ---------------------------------------------------------------- event playback
function syncVisuals(keepHp = false) {
  if (!ui.battle) return;
  for (const u of ui.battle.units) {
    const v = ui.visuals.get(u.uid);
    if (!v) ui.visuals.set(u.uid, { x: u.x, y: u.y, hp: u.hp, alpha: u.alive ? 1 : 0, lungeX: 0, lungeY: 0, flash: 0 });
    else { v.x = u.x; v.y = u.y; if (!keepHp || !ui.animating) v.hp = u.hp; v.alpha = u.alive ? 1 : 0; }
  }
}
function playEvents(events, done) {
  if (SHOT) { syncVisuals(); done && done(); return; }
  const steps = events.filter(e => e.type !== 'bannerReady').map(ev => ({ ev, started: false, t: 0, dur: stepDur(ev) }));
  if (events.some(e => e.type === 'bannerReady')) sfx.play('banner');
  if (!steps.length) { syncVisuals(); done && done(); return; }
  ui.queue.push(...steps);
  ui.queue.push({ ev: { type: '__done', done }, started: false, t: 0, dur: 0.01 });
  ui.animating = true;
}
function stepDur(ev) {
  switch (ev.type) {
    case 'move': return Math.max(0.22, (ev.path.length - 1) * 0.16);
    case 'attack': case 'counter': return ev.ranged ? 0.34 : 0.3;
    case 'hit': case 'crit': case 'miss': case 'heal': return 0.34;
    case 'death': return 0.55;
    case 'phase': return 0.7;
    case 'rally': case 'bossPhase': case 'battleEnd': return 0.8;
    case 'splash': case 'ability': return 0.45;
    default: return 0.28;
  }
}
function burst(x, y, color, n = 14, speed = 130, life = 0.6, size = 3) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = speed * (0.3 + Math.random() * 0.7);
    ui.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40, life: life * (0.5 + Math.random() * 0.7), maxLife: life, color, size: size * (0.6 + Math.random()) });
  }
}
function floater(x, y, text, color, big = false) {
  ui.floaters.push({ x, y, text, color, t: 0, big });
}
function startStep(ev) {
  const s = ui.battle;
  const c = (x, y) => tileCenter(x, y);
  switch (ev.type) {
    case 'move': sfx.play('move'); break;
    case 'teleport': { const v = ui.visuals.get(ev.unit.uid); burst(c(ev.fromX, ev.fromY).x, c(ev.fromX, ev.fromY).y, '#c39bd3', 18); if (v) { v.x = ev.x; v.y = ev.y; } burst(c(ev.x, ev.y).x, c(ev.x, ev.y).y, '#c39bd3', 18); sfx.play('shield'); break; }
    case 'attack': case 'counter': {
      const a = ui.visuals.get(ev.unit.uid), t = c(ev.target.x, ev.target.y), f = c(ev.unit.x, ev.unit.y);
      if (ev.ranged || E.dist(ev.unit, ev.target) > 1) {
        ui.projectiles.push({ x0: f.x, y0: f.y - 14, x1: t.x, y1: t.y - 10, t: 0, kind: ev.unit.cls === 'pyro' || ev.unit.cls === 'cultist' || ev.unit.cls === 'boss' ? 'fire' : 'arrow' });
        sfx.play(ev.unit.cls === 'archer' || ev.unit.cls === 'marauder' ? 'bow' : 'fire');
      } else if (a) { a.lungeX = Math.sign(ev.target.x - ev.unit.x) * 16; a.lungeY = Math.sign(ev.target.y - ev.unit.y) * 16; sfx.play('sword'); }
      break;
    }
    case 'hit': case 'crit': case 'burnTick': case 'poisonTick': {
      const v = ui.visuals.get(ev.unit.uid); if (v) { v.hp = Math.max(0, v.hp - ev.amount); v.flash = 1; }
      const p = c(ev.x, ev.y);
      floater(p.x, p.y - 34, (ev.type === 'crit' ? 'CRIT ' : '') + '-' + ev.amount, ev.type === 'crit' ? '#ffd166' : ev.type === 'hit' ? '#ff8fa3' : '#ffb703', ev.type === 'crit');
      burst(p.x, p.y - 8, ev.type === 'poisonTick' ? '#95d5b2' : '#ff9e6d', ev.type === 'crit' ? 24 : 12);
      if (ev.type === 'crit' || ev.amount >= 12) ui.shake = Math.max(ui.shake, ev.type === 'crit' ? 7 : 4);
      if (ev.type === 'crit') sfx.play('crit');
      break;
    }
    case 'miss': { const p = c(ev.x, ev.y); floater(p.x, p.y - 34, 'MISS', '#ced4da'); sfx.play('miss'); break; }
    case 'heal': { const v = ui.visuals.get(ev.unit.uid); if (v) v.hp = Math.min(ev.unit.maxHp, v.hp + ev.amount);
      const p = c(ev.x, ev.y); floater(p.x, p.y - 34, '+' + ev.amount, '#8ce99a'); burst(p.x, p.y - 10, '#b2f2bb', 12, 70, 0.8); sfx.play('heal'); break; }
    case 'death': { const p = c(ev.x, ev.y); burst(p.x, p.y - 8, '#e9ecef', 26, 160, 0.9); floater(p.x, p.y - 40, 'FALLEN', '#f8f9fa', true); sfx.play('death'); ui.shake = Math.max(ui.shake, 5); break; }
    case 'status': { const p = c(ev.unit.x, ev.unit.y); floater(p.x, p.y - 38, ev.status.toUpperCase(), ev.status === 'shield' ? '#a5d8ff' : ev.status === 'burn' ? '#ffa94d' : '#b2f2bb'); if (ev.status === 'shield') sfx.play('shield'); break; }
    case 'shieldAbsorb': { const p = c(ev.unit.x, ev.unit.y); floater(p.x, p.y - 38, '⛨' + ev.amount, '#a5d8ff'); break; }
    case 'splash': { for (const t of ev.tiles) if (E.inBounds(t.x, t.y)) { const p = c(t.x, t.y); burst(p.x, p.y, ev.from && (ev.from.cls === 'archer') ? '#d8f3dc' : '#ff9e6d', 10, 110, 0.55); } sfx.play(ev.from && ev.from.cls === 'archer' ? 'bow' : 'fire'); ui.shake = Math.max(ui.shake, 4); break; }
    case 'ability': { const p = c(ev.x, ev.y); burst(p.x, p.y - 10, '#e5dbff', 16, 120, 0.7); break; }
    case 'rally': ui.phaseBanner = { text: '⚑ RALLY! ⚑', sub: 'The Thornbanner rises', until: ui.time + 1.1 }; sfx.play('rally'); break;
    case 'phase': ui.phaseBanner = { text: ev.phase === 'enemy' ? 'Enemy Phase' : 'Turn ' + ev.turn, sub: ev.phase === 'enemy' ? 'Hold the line…' : 'Your move, commander', until: ui.time + 0.95 }; sfx.play(ev.phase === 'enemy' ? 'enemyTurn' : 'turn'); break;
    case 'villageHit': { const p = c(ev.x, ev.y); floater(p.x, p.y - 36, '🔥 -' + ev.amount, '#ffa94d', true); burst(p.x, p.y, '#ff9e6d', 20, 140); sfx.play('fire'); ui.shake = Math.max(ui.shake, 5); break; }
    case 'reinforce': { const p = c(ev.unit.x, ev.unit.y); floater(p.x, p.y - 38, 'REINFORCEMENT', '#ff8fa3'); const v = ui.visuals.get(ev.unit.uid); if (v) { v.alpha = 1; v.hp = ev.unit.hp; v.x = ev.unit.x; v.y = ev.unit.y; } break; }
    case 'bossPhase': ui.phaseBanner = { text: 'VEX BURNS BRIGHTER', sub: 'The Herald sheds the ash', until: ui.time + 1.2 }; sfx.play('fire'); ui.shake = 8; break;
    case 'stunned': { const p = c(ev.unit.x, ev.unit.y); floater(p.x, p.y - 38, 'STUNNED', '#ffe066'); break; }
    case 'battleEnd': ui.phaseBanner = { text: ev.result === 'victory' ? 'VICTORY' : 'DEFEAT', sub: ev.reason, until: ui.time + 1.4 }; break;
  }
  if (s && ev.unit && ev.type === 'move') { /* position interpolated in update */ }
}
function updateQueue(dt) {
  if (!ui.current) {
    ui.current = ui.queue.shift() || null;
    if (!ui.current) { if (ui.animating) { ui.animating = false; syncVisuals(); } return; }
    ui.current.started = true; ui.current.t = 0;
    if (ui.current.ev.type === '__done') { const d = ui.current.ev.done; ui.current = null; ui.animating = ui.queue.length > 0; syncVisuals(); d && d(); return; }
    startStep(ui.current.ev);
  }
  const cur = ui.current; cur.t += dt;
  const ev = cur.ev, k = Math.min(1, cur.t / cur.dur);
  if (ev.type === 'move') {
    const v = ui.visuals.get(ev.unit.uid);
    const total = ev.path.length - 1;
    if (v && total > 0) {
      const pos = k * total, i = Math.min(total - 1, Math.floor(pos)), f = pos - i;
      v.x = ev.path[i].x + (ev.path[i + 1].x - ev.path[i].x) * f;
      v.y = ev.path[i].y + (ev.path[i + 1].y - ev.path[i].y) * f;
    }
  }
  if (ev.type === 'death') { const v = ui.visuals.get(ev.unit.uid); if (v) v.alpha = 1 - k; }
  if (k >= 1) {
    if (ev.type === 'move') { const v = ui.visuals.get(ev.unit.uid); if (v) { v.x = ev.x; v.y = ev.y; } }
    ui.current = null;
  }
}

// ---------------------------------------------------------------- drawing helpers
function rr(x, y, w, h, r = 8) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function panel(x, y, w, h, fill = 'rgba(32,24,18,0.92)', stroke = '#8a6d3b') {
  rr(x, y, w, h, 10); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke();
}
function text(str, x, y, size = 15, color = '#f1e6d2', align = 'left', weight = '400', font = 'system-ui, sans-serif') {
  ctx.font = weight + ' ' + size + 'px ' + font; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
function wrap(str, x, y, maxW, size = 14, color = '#e8dcc4', lh = 19, align = 'left') {
  ctx.font = '400 ' + size + 'px system-ui, sans-serif';
  const words = String(str).split(' '); let line = '', yy = y;
  for (const w of words) {
    if (ctx.measureText(line + ' ' + w).width > maxW && line) { text(line, x, yy, size, color, align); yy += lh; line = w; }
    else line = line ? line + ' ' + w : w;
  }
  if (line) text(line, x, yy, size, color, align);
  return yy + lh;
}
function button(x, y, w, h, label, action, opts = {}) {
  const dis = !!opts.disabled;
  const hov = !dis && ui.mouse.x >= x && ui.mouse.x <= x + w && ui.mouse.y >= y && ui.mouse.y <= y + h;
  rr(x, y, w, h, 8);
  ctx.fillStyle = dis ? 'rgba(70,60,50,0.55)' : opts.primary ? (hov ? '#c9852e' : '#a86a1f') : hov ? 'rgba(122,92,52,0.95)' : 'rgba(74,56,36,0.92)';
  ctx.fill();
  ctx.strokeStyle = opts.glow ? '#ffd166' : '#c9a35c'; ctx.lineWidth = opts.glow ? 2.5 : 1.2; ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, opts.size || 15, dis ? '#9a8d7a' : '#fff3d6', 'center', '700');
  if (!dis) ui.buttons.push({ x, y, w, h, action });
  return hov;
}
const SERIF = 'Georgia, "Times New Roman", serif';

// ---------------------------------------------------------------- tiles & units
function drawTile(x, y, t) {
  const px = BX + x * TILE, py = BY + y * TILE, ch = ui.battle.grid[y][x], h = hash2(x, y);
  const grad = (c1, c2) => { const g = ctx.createLinearGradient(px, py, px, py + TILE); g.addColorStop(0, c1); g.addColorStop(1, c2); return g; };
  let base;
  switch (ch) {
    case 'F': base = grad('#2d4a22', '#1e3317'); break;
    case 'H': base = grad('#8a7a52', '#6b5d3e'); break;
    case '~': base = grad('#1d5f7a', '#123f57'); break;
    case '=': base = grad('#8a6a42', '#6e5433'); break;
    case '#': base = grad('#6e6259', '#4c443d'); break;
    case 'R': base = grad('#a98d5f', '#8f7449'); break;
    case 'V': base = grad('#7d9b4e', '#5f7a3a'); break;
    case 'K': base = grad('#7a6a55', '#57493a'); break;
    case 'L': base = grad('#3a1c10', '#241008'); break;
    case 'A': base = grad('#5c554e', '#423c36'); break;
    default: base = grad(h > 0.5 ? '#6f9a4a' : '#679244', '#4e7334');
  }
  ctx.fillStyle = base; ctx.fillRect(px, py, TILE, TILE);
  // painterly speckle
  for (let i = 0; i < 7; i++) {
    const sx = px + hash2(x, y, i + 1) * TILE, sy = py + hash2(x, y, i + 11) * TILE;
    ctx.fillStyle = hash2(x, y, i + 21) > 0.5 ? 'rgba(255,255,230,0.07)' : 'rgba(0,0,0,0.10)';
    ctx.beginPath(); ctx.ellipse(sx, sy, 3 + hash2(x, y, i + 31) * 6, 2 + hash2(x, y, i + 41) * 3, 0, 0, 7); ctx.fill();
  }
  if (ch === '.' || ch === 'V') { // grass blades + occasional flower
    ctx.strokeStyle = 'rgba(220,255,180,0.35)'; ctx.lineWidth = 1.4;
    for (let i = 0; i < 5; i++) { const gx = px + 8 + hash2(x, y, i + 51) * 48, gy = py + 14 + hash2(x, y, i + 61) * 42; ctx.beginPath(); ctx.moveTo(gx, gy); ctx.quadraticCurveTo(gx + 2, gy - 6, gx + 4, gy - 9); ctx.stroke(); }
    if (h > 0.72) { ctx.fillStyle = '#ffd6e0'; ctx.beginPath(); ctx.arc(px + 14 + h * 34, py + 16 + h * 30, 2.6, 0, 7); ctx.fill(); }
  }
  if (ch === 'R') { ctx.strokeStyle = 'rgba(80,60,38,0.45)'; ctx.lineWidth = 3; for (const rx of [18, 46]) { ctx.beginPath(); ctx.moveTo(px + rx, py); ctx.quadraticCurveTo(px + rx + (h - 0.5) * 8, py + 32, px + rx, py + TILE); ctx.stroke(); } ctx.fillStyle = 'rgba(90,70,45,0.5)'; for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.ellipse(px + 8 + hash2(x, y, i + 71) * 48, py + 8 + hash2(x, y, i + 81) * 48, 4, 2.6, h, 0, 7); ctx.fill(); } }
  if (ch === 'H') {
    ctx.strokeStyle = 'rgba(255,240,200,0.4)'; ctx.lineWidth = 2.5;
    for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(px + 32, py + 52, 12 + i * 9, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke(); }
    text('▲', px + 52, py + 13, 12, 'rgba(255,240,200,0.75)', 'center');
  }
  if (ch === '~') {
    ctx.strokeStyle = 'rgba(180,230,255,0.55)'; ctx.lineWidth = 2;
    for (let i = 0; i < 3; i++) { const wy = py + 16 + i * 18, off = Math.sin(t * 2 + x + i) * 4; ctx.beginPath(); ctx.moveTo(px + 8 + off, wy); ctx.quadraticCurveTo(px + 22 + off, wy - 5, px + 36 + off, wy); ctx.quadraticCurveTo(px + 48 + off, wy + 4, px + 57 + off, wy); ctx.stroke(); }
  }
  if (ch === '=') { ctx.fillStyle = 'rgba(60,40,20,0.55)'; for (let i = 0; i < 4; i++) ctx.fillRect(px + 4, py + 6 + i * 15, TILE - 8, 3); }
  if (ch === '#') {
    ctx.fillStyle = '#7d7166'; ctx.fillRect(px + 5, py + 12, TILE - 10, TILE - 18);
    ctx.strokeStyle = 'rgba(30,25,20,0.6)'; ctx.lineWidth = 1.6;
    for (let r = 0; r < 3; r++) { ctx.beginPath(); ctx.moveTo(px + 5, py + 26 + r * 14); ctx.lineTo(px + TILE - 5, py + 26 + r * 14); ctx.stroke(); }
    for (let r = 0; r < 3; r++) for (let cc = 0; cc < 3; cc++) { const bx = px + 16 + cc * 17 + (r % 2) * 8; ctx.beginPath(); ctx.moveTo(bx, py + 12 + r * 14); ctx.lineTo(bx, py + 26 + r * 14); ctx.stroke(); }
    ctx.fillStyle = 'rgba(90,130,60,0.8)'; ctx.beginPath(); ctx.ellipse(px + 16, py + 14, 11, 5, 0.4, 0, 7); ctx.fill();
  }
  if (ch === 'F') {
    const trees = [[20, 40, 17], [42, 34, 20], [31, 52, 14]];
    for (const [tx, ty, tr] of trees) {
      ctx.fillStyle = '#4a3220'; ctx.fillRect(px + tx - 2.5, py + ty, 5, 12);
      for (let i = 0; i < 3; i++) { ctx.fillStyle = ['#1d3a18', '#2a5222', '#3a6b2e'][i]; ctx.beginPath(); ctx.arc(px + tx, py + ty - i * 7, tr - i * 4.5, 0, 7); ctx.fill(); }
      ctx.fillStyle = 'rgba(255,220,150,0.18)'; ctx.beginPath(); ctx.arc(px + tx - 5, py + ty - 12, 6, 0, 7); ctx.fill();
    }
  }
  if (ch === 'V') { // cottage
    ctx.fillStyle = '#e8dcc0'; ctx.fillRect(px + 13, py + 30, 38, 26);
    ctx.fillStyle = '#9c4a2f'; ctx.beginPath(); ctx.moveTo(px + 8, py + 32); ctx.lineTo(px + 32, py + 12); ctx.lineTo(px + 56, py + 32); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#5a3a22'; ctx.fillRect(px + 28, py + 40, 9, 16);
    ctx.fillStyle = '#ffd166'; ctx.fillRect(px + 17, py + 38, 7, 7); ctx.fillRect(px + 41, py + 38, 7, 7);
    ctx.fillStyle = '#6e6259'; ctx.fillRect(px + 42, py + 14, 7, 12); // chimney
    for (let i = 0; i < 3; i++) { const sy = py + 10 - ((t * 9 + i * 9 + x * 3) % 26); ctx.fillStyle = 'rgba(235,230,220,' + (0.32 - i * 0.08) + ')'; ctx.beginPath(); ctx.arc(px + 45 + Math.sin(t * 2 + i + x) * 3, sy, 3.4 + i * 1.6, 0, 7); ctx.fill(); }
  }
  if (ch === 'K') { // keep tower + banner
    ctx.fillStyle = '#8d7d68'; ctx.fillRect(px + 12, py + 16, 40, 44);
    ctx.fillStyle = '#6e5f4c'; for (let i = 0; i < 4; i++) ctx.fillRect(px + 12 + i * 11, py + 8, 7, 10);
    ctx.fillStyle = '#3a2e22'; ctx.beginPath(); ctx.arc(px + 32, py + 52, 9, Math.PI, 0); ctx.fillRect(px + 23, py + 52, 18, 8); ctx.fill();
    ctx.strokeStyle = '#d8c9a3'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(px + 32, py + 8); ctx.lineTo(px + 32, py - 2); ctx.stroke();
    const wave = Math.sin(t * 4 + x) * 2;
    ctx.fillStyle = '#a86a1f'; ctx.beginPath(); ctx.moveTo(px + 32, py - 2); ctx.lineTo(px + 47, py + 2 + wave); ctx.lineTo(px + 32, py + 7); ctx.closePath(); ctx.fill();
  }
  if (ch === 'L') {
    ctx.strokeStyle = 'rgba(255,120,40,' + (0.65 + Math.sin(t * 3 + x * 2 + y) * 0.3) + ')'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(px + 6, py + 44); ctx.lineTo(px + 24, py + 30); ctx.lineTo(px + 38, py + 42); ctx.lineTo(px + 58, py + 24); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,190,80,0.8)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(px + 10, py + 52); ctx.lineTo(px + 30, py + 44); ctx.lineTo(px + 52, py + 50); ctx.stroke();
  }
  if (ch === 'A') { // drifting embers over ash
    for (let i = 0; i < 4; i++) { const ex = px + ((hash2(x, y, i + 91) * TILE + t * (6 + i * 3)) % TILE), ey = py + ((hash2(x, y, i + 97) * TILE - t * 7) % TILE + TILE) % TILE; ctx.fillStyle = 'rgba(255,' + (130 + i * 25) + ',50,0.75)'; ctx.beginPath(); ctx.arc(ex, ey, 1.6, 0, 7); ctx.fill(); }
    ctx.strokeStyle = 'rgba(20,16,12,0.5)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(px + 10 + h * 20, py + 50); ctx.lineTo(px + 30, py + 34); ctx.lineTo(px + 46, py + 44); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(20,14,8,0.28)'; ctx.lineWidth = 1; ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
}
function drawFire(x, y, t) {
  const px = BX + x * TILE, py = BY + y * TILE;
  const g = ctx.createRadialGradient(px + 32, py + 40, 4, px + 32, py + 40, 38);
  g.addColorStop(0, 'rgba(255,160,60,0.55)'); g.addColorStop(1, 'rgba(255,80,20,0)');
  ctx.fillStyle = g; ctx.fillRect(px - 6, py - 6, TILE + 12, TILE + 12);
  for (let i = 0; i < 4; i++) {
    const fx = px + 14 + i * 12, fh = 18 + Math.sin(t * 9 + i * 2.1 + x) * 7;
    ctx.fillStyle = i % 2 ? 'rgba(255,140,40,0.9)' : 'rgba(255,190,70,0.9)';
    ctx.beginPath(); ctx.moveTo(fx - 6, py + 54); ctx.quadraticCurveTo(fx, py + 54 - fh, fx + 3, py + 54 - fh - 8); ctx.quadraticCurveTo(fx + 7, py + 54 - fh * 0.5, fx + 6, py + 54); ctx.closePath(); ctx.fill();
  }
}

// Painted class portrait: same silhouettes/weapons as the board units, used on
// title cards, the unit card, roster strip and camp rows (no emoji stand-ins).
function drawPortrait(cls, cx, cy, scale = 1, side = 'player') {
  const base = E.CLASSES[cls];
  ctx.save(); ctx.translate(cx, cy); ctx.scale(scale, scale); ctx.lineCap = 'round';
  const col = base.color, dark = base.dark;
  if (cls === 'wolf') {
    ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(-2, 8, 19, 10, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(15, 1, 8.5, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.moveTo(10, -6); ctx.lineTo(13, -14); ctx.lineTo(16, -6); ctx.moveTo(17, -6); ctx.lineTo(21, -13); ctx.lineTo(22, -5); ctx.fill();
    ctx.fillStyle = dark; ctx.beginPath(); ctx.moveTo(21, 3); ctx.lineTo(29, 6); ctx.lineTo(21, 8); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = dark; ctx.lineWidth = 4.5; for (const lx of [-14, -6, 6, 13]) { ctx.beginPath(); ctx.moveTo(lx, 14); ctx.lineTo(lx, 23); ctx.stroke(); }
    ctx.fillStyle = '#ffb703'; ctx.beginPath(); ctx.arc(17, -1, 2, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,110,40,0.9)'; ctx.beginPath(); ctx.moveTo(-8, -2); ctx.quadraticCurveTo(-2, -13, 3, -3); ctx.quadraticCurveTo(-2, -7, -8, -2); ctx.fill();
    ctx.restore(); return;
  }
  // team pennant behind the shoulder
  ctx.strokeStyle = 'rgba(30,20,12,0.85)'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(-14, 20); ctx.lineTo(-14, -26); ctx.stroke();
  ctx.fillStyle = side === 'player' ? '#c9852e' : '#a63d50';
  ctx.beginPath(); ctx.moveTo(-14, -26); ctx.lineTo(-1, -22); ctx.lineTo(-14, -17); ctx.closePath(); ctx.fill();
  // cloak + tunic
  ctx.fillStyle = dark;
  ctx.beginPath(); ctx.moveTo(-13, 24); ctx.quadraticCurveTo(-15, -6, -7, -14); ctx.lineTo(7, -14); ctx.quadraticCurveTo(15, -6, 13, 24); ctx.closePath(); ctx.fill();
  ctx.fillStyle = col;
  ctx.beginPath(); ctx.moveTo(-10, 24); ctx.quadraticCurveTo(-11, -4, -5, -13); ctx.lineTo(5, -13); ctx.quadraticCurveTo(11, -4, 10, 24); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(20,14,8,0.55)'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(-10, 6, 20, 3.4);
  ctx.fillStyle = 'rgba(255,243,214,0.92)'; ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(4, -4); ctx.lineTo(0, 1); ctx.lineTo(-4, -4); ctx.closePath(); ctx.fill();
  // head + class headgear
  ctx.fillStyle = side === 'enemy' ? '#c9a189' : '#f0c8a0';
  ctx.beginPath(); ctx.arc(0, -20, 8.5, 0, 7); ctx.fill();
  ctx.fillStyle = dark;
  if (cls === 'knight') { ctx.beginPath(); ctx.arc(0, -21, 9.5, Math.PI, 0); ctx.fill(); ctx.fillRect(-9.5, -22, 19, 3.4); ctx.fillStyle = '#c1121f'; ctx.beginPath(); ctx.moveTo(0, -31); ctx.quadraticCurveTo(9, -30, 11, -24); ctx.quadraticCurveTo(4, -26, 0, -27); ctx.fill(); }
  else if (cls === 'rogue' || cls === 'cultist' || cls === 'marauder') { ctx.beginPath(); ctx.arc(0, -20, 10.5, Math.PI * 0.95, Math.PI * 2.05); ctx.lineTo(9, -12); ctx.lineTo(-9, -12); ctx.closePath(); ctx.fill(); }
  else if (cls === 'cleric') { ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.ellipse(0, -31, 8, 3, 0, 0, 7); ctx.stroke(); ctx.fillStyle = '#e8dcc0'; ctx.beginPath(); ctx.arc(0, -24, 8.5, Math.PI, 0); ctx.fill(); }
  else if (cls === 'boss') {
    ctx.strokeStyle = dark; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(-8, -26); ctx.quadraticCurveTo(-17, -32, -15, -40); ctx.moveTo(8, -26); ctx.quadraticCurveTo(17, -32, 15, -40); ctx.stroke();
    ctx.fillStyle = 'rgba(255,120,40,0.95)'; ctx.beginPath(); ctx.moveTo(-5, -28); ctx.quadraticCurveTo(0, -42, 5, -28); ctx.quadraticCurveTo(0, -33, -5, -28); ctx.fill();
  } else if (cls === 'brute') { ctx.fillRect(-9, -27, 18, 5); }
  else if (cls === 'pyro') { ctx.beginPath(); ctx.moveTo(-10, -24); ctx.lineTo(2, -40); ctx.lineTo(10, -24); ctx.closePath(); ctx.fill(); ctx.fillRect(-12, -25, 24, 3.4); }
  else { ctx.beginPath(); ctx.arc(0, -23, 8.5, Math.PI, 0); ctx.fill(); }
  ctx.fillStyle = '#241a12'; ctx.beginPath(); ctx.arc(-3, -20, 1.3, 0, 7); ctx.arc(3, -20, 1.3, 0, 7); ctx.fill();
  // weapon
  if (cls === 'knight') {
    ctx.fillStyle = '#c9a35c'; ctx.beginPath(); ctx.moveTo(-17, -8); ctx.lineTo(-6, -8); ctx.lineTo(-6, 7); ctx.quadraticCurveTo(-11.5, 15, -17, 7); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#7a5c22'; ctx.lineWidth = 2; ctx.stroke();
    text('⚑', -11.5, 1, 10, '#7a5c22', 'center', '900');
    ctx.strokeStyle = '#e9ecef'; ctx.lineWidth = 3.4; ctx.beginPath(); ctx.moveTo(11, 4); ctx.lineTo(19, -16); ctx.stroke();
    ctx.strokeStyle = '#7a5c22'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(8, 7); ctx.lineTo(12, 2); ctx.stroke();
  } else if (cls === 'archer' || cls === 'marauder') {
    ctx.strokeStyle = '#6e4a26'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(13, -6, 15, -1.25, 1.25); ctx.stroke();
    ctx.strokeStyle = 'rgba(240,240,220,0.9)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(13 + Math.cos(-1.25) * 15, -6 + Math.sin(-1.25) * 15); ctx.lineTo(13 + Math.cos(1.25) * 15, -6 + Math.sin(1.25) * 15); ctx.stroke();
    ctx.strokeStyle = '#e8dcc0'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(2, -6); ctx.lineTo(19, -6); ctx.stroke();
  } else if (cls === 'pyro' || cls === 'cultist' || cls === 'cleric' || cls === 'villager' || cls === 'boss') {
    ctx.strokeStyle = '#5a3a22'; ctx.lineWidth = 3.4; ctx.beginPath(); ctx.moveTo(12, 20); ctx.lineTo(15, -22); ctx.stroke();
    const orbCol = cls === 'cleric' ? '#ffe9a8' : cls === 'villager' ? '#c9a35c' : '#ff7b33';
    const g = ctx.createRadialGradient(15, -27, 1, 15, -27, 12);
    g.addColorStop(0, '#fff6e0'); g.addColorStop(0.4, orbCol); g.addColorStop(1, 'rgba(255,120,40,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(15, -27, 12, 0, 7); ctx.fill();
  } else if (cls === 'rogue') {
    ctx.strokeStyle = '#e9ecef'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(10, 6); ctx.lineTo(20, -6); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-10, 6); ctx.lineTo(-18, -4); ctx.stroke();
  } else if (cls === 'brute') {
    ctx.strokeStyle = '#5a3a22'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(11, 8); ctx.lineTo(20, -14); ctx.stroke();
    ctx.fillStyle = '#6e6259'; ctx.beginPath(); ctx.arc(21, -16, 7.5, 0, 7); ctx.fill();
  } else {
    ctx.strokeStyle = '#5a3a22'; ctx.lineWidth = 3.4; ctx.beginPath(); ctx.moveTo(11, 10); ctx.lineTo(18, -12); ctx.stroke();
    ctx.fillStyle = '#adb5bd'; ctx.beginPath(); ctx.moveTo(18, -19); ctx.quadraticCurveTo(28, -12, 20, -4); ctx.lineTo(16, -10); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

function drawUnit(u, t) {
  const v = ui.visuals.get(u.uid) || { x: u.x, y: u.y, hp: u.hp, alpha: 1, lungeX: 0, lungeY: 0, flash: 0 };
  if (v.alpha <= 0.01) return;
  const base = E.CLASSES[u.cls];
  const cx = BX + v.x * TILE + TILE / 2 + (v.lungeX || 0);
  const bob = Math.sin(t * 3 + u.uid * 1.7) * 1.6;
  const cy = BY + v.y * TILE + TILE / 2 + 8 + (v.lungeY || 0) + bob;
  const scale = u.cls === 'boss' ? 1.48 : u.cls === 'brute' ? 1.3 : 1.14;
  ctx.save(); ctx.globalAlpha = v.alpha;
  // side ring
  ctx.beginPath(); ctx.ellipse(cx, BY + v.y * TILE + 54, 22, 8, 0, 0, 7);
  ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fill();
  ctx.strokeStyle = u.side === 'player' ? '#ffd166' : '#ef476f'; ctx.lineWidth = 2.4; ctx.stroke();
  if (ui.selected === u && ui.screen === 'battle') {
    ctx.beginPath(); ctx.ellipse(cx, BY + v.y * TILE + 54, 27 + Math.sin(t * 6) * 2.5, 10, 0, 0, 7);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.6; ctx.stroke();
  }
  ctx.translate(cx, cy); ctx.scale(scale, scale);
  const flash = v.flash > 0.4;
  const col = flash ? '#ffffff' : base.color, dark = flash ? '#ffd6d6' : base.dark;
  if (u.cls === 'wolf') {
    ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(0, 2, 19, 10, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(17, -5, 8.5, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.moveTo(12, -12); ctx.lineTo(15, -20); ctx.lineTo(18, -12); ctx.moveTo(19, -12); ctx.lineTo(23, -19); ctx.lineTo(24, -11); ctx.fill();
    ctx.fillStyle = dark; ctx.beginPath(); ctx.moveTo(23, -3); ctx.lineTo(31, 0); ctx.lineTo(23, 2); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = dark; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(-17, 0); ctx.quadraticCurveTo(-26, -6, -24, -13); ctx.stroke();
    ctx.lineWidth = 4.5; for (const lx of [-12, -4, 8, 15]) { ctx.beginPath(); ctx.moveTo(lx, 8); ctx.lineTo(lx, 17); ctx.stroke(); }
    ctx.fillStyle = '#ffb703'; ctx.beginPath(); ctx.arc(19, -7, 2, 0, 7); ctx.fill();
    if (u.side === 'enemy') { ctx.fillStyle = 'rgba(255,110,40,0.85)'; ctx.beginPath(); ctx.moveTo(-6, -8); ctx.quadraticCurveTo(0, -19, 5, -9); ctx.quadraticCurveTo(0, -13, -6, -8); ctx.fill(); }
  } else {
    // cloak / body
    ctx.fillStyle = dark;
    ctx.beginPath(); ctx.moveTo(-13, 18); ctx.quadraticCurveTo(-15, -6, -7, -14); ctx.lineTo(7, -14); ctx.quadraticCurveTo(15, -6, 13, 18); ctx.closePath(); ctx.fill();
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.moveTo(-10, 18); ctx.quadraticCurveTo(-11, -4, -5, -13); ctx.lineTo(5, -13); ctx.quadraticCurveTo(11, -4, 10, 18); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(-10, 4, 20, 3.4); // belt
    ctx.fillStyle = 'rgba(255,243,214,0.9)'; ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(4, -4); ctx.lineTo(0, 1); ctx.lineTo(-4, -4); ctx.closePath(); ctx.fill();
    // head
    ctx.fillStyle = flash ? '#fff' : (u.side === 'enemy' ? '#c9a189' : '#f0c8a0');
    ctx.beginPath(); ctx.arc(0, -20, 8.5, 0, 7); ctx.fill();
    // headgear / hair per class
    ctx.fillStyle = dark;
    if (u.cls === 'knight') { ctx.beginPath(); ctx.arc(0, -21, 9.5, Math.PI, 0); ctx.fill(); ctx.fillRect(-9.5, -22, 19, 3.4); ctx.fillStyle = '#c1121f'; ctx.beginPath(); ctx.moveTo(0, -31); ctx.quadraticCurveTo(9, -30, 11, -24); ctx.quadraticCurveTo(4, -26, 0, -27); ctx.fill(); }
    else if (u.cls === 'rogue' || u.cls === 'cultist' || u.cls === 'marauder') { ctx.beginPath(); ctx.arc(0, -20, 10.5, Math.PI * 0.95, Math.PI * 2.05); ctx.lineTo(9, -12); ctx.lineTo(-9, -12); ctx.closePath(); ctx.fill(); }
    else if (u.cls === 'cleric') { ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.ellipse(0, -31, 8, 3, 0, 0, 7); ctx.stroke(); ctx.fillStyle = '#e8dcc0'; ctx.beginPath(); ctx.arc(0, -24, 8.5, Math.PI, 0); ctx.fill(); }
    else if (u.cls === 'boss') {
      ctx.strokeStyle = dark; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(-8, -26); ctx.quadraticCurveTo(-17, -32, -15, -40); ctx.moveTo(8, -26); ctx.quadraticCurveTo(17, -32, 15, -40); ctx.stroke();
      ctx.fillStyle = 'rgba(255,120,40,0.95)'; ctx.beginPath(); ctx.moveTo(-5, -28); ctx.quadraticCurveTo(0, -42 - Math.sin(t * 8) * 3, 5, -28); ctx.quadraticCurveTo(0, -33, -5, -28); ctx.fill();
    } else if (u.cls === 'brute') { ctx.fillRect(-9, -27, 18, 5); }
    else { ctx.beginPath(); ctx.arc(0, -23, 8.5, Math.PI, 0); ctx.fill(); }
    // eyes
    ctx.fillStyle = '#241a12'; ctx.beginPath(); ctx.arc(-3, -20, 1.3, 0, 7); ctx.arc(3, -20, 1.3, 0, 7); ctx.fill();
    // weapons
    ctx.lineCap = 'round';
    if (u.cls === 'knight') {
      ctx.fillStyle = '#c9a35c'; ctx.beginPath(); ctx.moveTo(-16, -8); ctx.lineTo(-6, -8); ctx.lineTo(-6, 6); ctx.quadraticCurveTo(-11, 13, -16, 6); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#7a5c22'; ctx.lineWidth = 2; ctx.stroke();
      ctx.strokeStyle = '#e9ecef'; ctx.lineWidth = 3.4; ctx.beginPath(); ctx.moveTo(11, 2); ctx.lineTo(19, -16); ctx.stroke();
      ctx.strokeStyle = '#7a5c22'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(8, 5); ctx.lineTo(12, 0); ctx.stroke();
    } else if (u.cls === 'archer' || u.cls === 'marauder') {
      ctx.strokeStyle = '#6e4a26'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(13, -6, 14, -1.25, 1.25); ctx.stroke();
      ctx.strokeStyle = 'rgba(240,240,220,0.85)'; ctx.lineWidth = 1.2;
      const bx2 = 13 + Math.cos(1.25) * 14, by2 = -6 + Math.sin(1.25) * 14, bx3 = 13 + Math.cos(-1.25) * 14, by3 = -6 + Math.sin(-1.25) * 14;
      ctx.beginPath(); ctx.moveTo(bx3, by3); ctx.lineTo(bx2, by2); ctx.stroke();
    } else if (u.cls === 'pyro' || u.cls === 'cultist' || u.cls === 'cleric' || u.cls === 'villager' || u.cls === 'boss') {
      ctx.strokeStyle = '#5a3a22'; ctx.lineWidth = 3.4; ctx.beginPath(); ctx.moveTo(12, 16); ctx.lineTo(15, -22); ctx.stroke();
      const orbCol = u.cls === 'cleric' ? '#ffe9a8' : u.cls === 'villager' ? '#c9a35c' : '#ff7b33';
      const g = ctx.createRadialGradient(15, -26, 1, 15, -26, 11);
      g.addColorStop(0, '#fff6e0'); g.addColorStop(0.4, orbCol); g.addColorStop(1, 'rgba(255,120,40,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(15, -26, 11, 0, 7); ctx.fill();
    } else if (u.cls === 'rogue') {
      ctx.strokeStyle = '#e9ecef'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(10, 4); ctx.lineTo(19, -6); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-10, 4); ctx.lineTo(-17, -4); ctx.stroke();
    } else if (u.cls === 'brute') {
      ctx.strokeStyle = '#5a3a22'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(11, 6); ctx.lineTo(20, -14); ctx.stroke();
      ctx.fillStyle = '#6e6259'; ctx.beginPath(); ctx.arc(21, -16, 7, 0, 7); ctx.fill();
    } else { // raider axe
      ctx.strokeStyle = '#5a3a22'; ctx.lineWidth = 3.4; ctx.beginPath(); ctx.moveTo(11, 8); ctx.lineTo(18, -12); ctx.stroke();
      ctx.fillStyle = '#adb5bd'; ctx.beginPath(); ctx.moveTo(18, -18); ctx.quadraticCurveTo(27, -12, 20, -4); ctx.lineTo(16, -10); ctx.closePath(); ctx.fill();
    }
  }
  ctx.restore();
  // acted dimming + check
  if (u.side === 'player' && u.acted && ui.battle && ui.battle.phase === 'player' && !ui.animating) {
    ctx.fillStyle = 'rgba(20,16,12,0.38)'; ctx.beginPath(); ctx.ellipse(cx, cy - 4, 24, 30, 0, 0, 7); ctx.fill();
    text('✓', cx + 17, cy - 26, 16, '#8ce99a', 'center', '900');
  }
  // HP bar
  const bw = 44, bx = cx - bw / 2, byy = BY + v.y * TILE + 2;
  ctx.fillStyle = 'rgba(10,8,6,0.72)'; rr(bx - 1.5, byy - 1.5, bw + 3, 9, 4); ctx.fill();
  const frac = Math.max(0, v.hp / u.maxHp);
  ctx.fillStyle = frac > 0.5 ? '#69db7c' : frac > 0.25 ? '#ffd43b' : '#ff6b6b';
  if (frac > 0) { rr(bx, byy, bw * frac, 6, 3); ctx.fill(); }
  if (u.status.shield > 0) { ctx.fillStyle = '#74c0fc'; rr(bx, byy, bw * Math.min(1, u.status.shield / u.maxHp), 2.6, 2); ctx.fill(); }
  text(Math.ceil(v.hp) + '', cx, byy + 3.2, 9.5, '#fff', 'center', '800');
  // status icons
  const icons = [];
  if (u.status.burn > 0) icons.push(['B', '#e8590c']);
  if (u.status.poison > 0) icons.push(['P', '#2b8a3e']);
  if (u.status.stun > 0) icons.push(['Z', '#e6b800']);
  if (u.status.shield > 0) icons.push(['⛨' + u.status.shield, '#1971c2']);
  if (u.status.regen > 0) icons.push(['+', '#2f9e44']);
  icons.forEach(([glyph, col], i) => {
    const ix = cx - (icons.length - 1) * 9 + i * 18, iy = byy - 11;
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(ix, iy, 8, 0, 7); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1.2; ctx.stroke();
    text(glyph, ix, iy + 0.5, glyph.length > 1 ? 8.5 : 10, '#fff', 'center', '900');
  });
  // enemy intent bubble
  if (u.side === 'enemy' && ui.battle && ui.battle.phase === 'player' && !ui.animating) {
    const intent = ui.intents.get(u.uid);
    if (intent) {
      const ix = cx + 24, iy = byy - 12;
      ctx.fillStyle = 'rgba(30,20,16,0.88)'; ctx.beginPath(); ctx.arc(ix, iy, 10.5, 0, 7); ctx.fill();
      ctx.strokeStyle = '#ef476f'; ctx.lineWidth = 1.4; ctx.stroke();
      text(intent.icon, ix, iy + 0.5, 11, '#ffd6dd', 'center', '700');
    }
  }
}

// ---------------------------------------------------------------- battle screen
function objectiveText(s) {
  switch (s.def.objective) {
    case 'rout': return 'Rout all foes (' + E.allies(s, 'enemy').length + ' remain)';
    case 'defend': return 'Hold Thornwick — survive to turn ' + (s.def.turns + 1) + ' · Village HP ' + Math.max(0, s.villageHp);
    case 'seize': return 'Seize the keep gate (banner tile, top right)';
    case 'protect': return 'Protect Elder Mira · rout the cult (' + E.allies(s, 'enemy').length + ' remain)';
    case 'boss': return 'Slay Vex, the Ashen Herald';
    default: return '';
  }
}
function drawBattle(t) {
  const s = ui.battle;
  // backdrop
  const g = ctx.createLinearGradient(0, 0, 0, LH);
  g.addColorStop(0, '#241a12'); g.addColorStop(1, '#17110d');
  ctx.fillStyle = g; ctx.fillRect(0, 0, LW, LH);
  // top bar
  panel(16, 12, LW - 32, 76, 'rgba(38,28,19,0.95)');
  text('⚑ ' + s.def.name, 34, 33, 22, '#ffd166', 'left', '700', SERIF);
  text(objectiveText(s), 34, 56, 13.5, '#e8dcc4');
  const bo = E.bonusObjective(s);
  if (bo) text('★ Bonus: ' + bo.desc + ' (+' + bo.gold + 'g) · ' + bo.progress, 34, 76, 12, bo.met ? '#8ce99a' : '#c9b896', 'left', '700');
  const phaseTxt = s.over ? (s.over === 'victory' ? 'Victory' : 'Defeat') : s.phase === 'player' ? 'Turn ' + s.turn + ' · Your phase' : 'Turn ' + s.turn + ' · Enemy phase';
  text(phaseTxt, 640, 34, 19, s.phase === 'player' ? '#8ce99a' : '#ff8fa3', 'center', '800');
  // banner meter
  text('Thornbanner', 640, 58, 12, '#c9b896', 'center', '700');
  rr(545, 66, 190, 12, 6); ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fill();
  if (s.banner > 0) { rr(545, 66, 190 * s.banner / 100, 12, 6); ctx.fillStyle = s.banner >= 100 ? '#ffd166' : '#c9852e'; ctx.fill(); }
  if (s.banner >= 100) text('RALLY READY (R)', 640, 72, 10.5, '#3a2a10', 'center', '900');
  text('🪙 ' + ui.campaign.gold + '   🧪 ' + s.potions + '   ' + E.DIFFS[ui.campaign.difficulty].name, 838, 36, 14.5, '#f1e6d2', 'center', '700');
  text('Seed: ' + ui.campaign.seed, 838, 62, 12, '#a89880', 'center');
  button(930, 26, 86, 48, '⚠ Danger', () => { ui.danger = !ui.danger; sfx.play('select'); }, { size: 13.5, glow: ui.danger, primary: ui.danger });
  button(1022, 26, 68, 48, '❓ Help', () => { ui.overlay = 'help'; }, { size: 13.5 });
  button(1096, 26, 66, 48, sfx.muted ? '🔇 Off' : '🔊 On', () => { sfx.toggleMute(); }, { size: 13.5 });
  button(1168, 26, 80, 48, '⏸ Pause', () => { ui.overlay = 'pause'; }, { size: 13.5 });

  ctx.save();
  if (ui.shake > 0.2) ctx.translate((Math.random() - 0.5) * ui.shake, (Math.random() - 0.5) * ui.shake);
  // board frame + tiles
  rr(BX - 8, BY - 8, E.W * TILE + 16, E.H * TILE + 16, 12);
  ctx.fillStyle = '#3a2a1a'; ctx.fill(); ctx.strokeStyle = '#8a6d3b'; ctx.lineWidth = 2; ctx.stroke();
  for (let y = 0; y < E.H; y++) for (let x = 0; x < E.W; x++) drawTile(x, y, t);
  for (const k of Object.keys(s.fire)) { const [x, y] = k.split(',').map(Number); drawFire(x, y, t); }
  // seize marker pulse
  if (s.def.objective === 'seize' && s.def.seize) {
    const c = tileCenter(s.def.seize[0], s.def.seize[1]);
    ctx.beginPath(); ctx.arc(c.x, c.y, 24 + Math.sin(t * 5) * 4, 0, 7);
    ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 3; ctx.stroke();
  }
  const u = ui.selected;
  const interactive = !ui.animating && s.phase === 'player' && !s.over && !ui.overlay;
  // danger zone: tiles enemies can strike next activation (G / Danger button)
  if (ui.danger && !s.over) {
    for (const cell of ui.dangerMap.values()) {
      const a = Math.min(0.30, 0.07 + cell.count * 0.04);
      ctx.fillStyle = 'rgba(220,40,60,' + a + ')';
      ctx.fillRect(BX + cell.x * TILE + 1, BY + cell.y * TILE + 1, TILE - 2, TILE - 2);
      ctx.strokeStyle = 'rgba(255,90,110,' + Math.min(0.6, 0.18 + cell.count * 0.08) + ')'; ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(BX + cell.x * TILE + 6, BY + cell.y * TILE + TILE - 6);
      ctx.lineTo(BX + cell.x * TILE + TILE - 6, BY + cell.y * TILE + 6);
      ctx.stroke();
      if (cell.count >= 4) text('×' + cell.count, BX + cell.x * TILE + TILE - 11, BY + cell.y * TILE + 11, 11, '#ffd6dd', 'center', '900');
    }
  }
  // move overlay
  if (interactive && u && u.alive && !u.acted && ui.mode === 'normal' && ui.reach) {
    for (const cell of ui.reach.values()) {
      if (cell.x === u.x && cell.y === u.y) continue;
      ctx.fillStyle = 'rgba(80,160,255,0.34)'; ctx.fillRect(BX + cell.x * TILE + 2, BY + cell.y * TILE + 2, TILE - 4, TILE - 4);
      ctx.strokeStyle = 'rgba(160,210,255,0.8)'; ctx.lineWidth = 1.6; ctx.strokeRect(BX + cell.x * TILE + 2, BY + cell.y * TILE + 2, TILE - 4, TILE - 4);
    }
    // path preview to hovered reachable tile
    const hov = ui.reach.get(E.key(ui.hover.x, ui.hover.y));
    if (hov && hov.path.length > 1) {
      ctx.fillStyle = '#ffffff';
      for (const p of hov.path) { const c = tileCenter(p.x, p.y); ctx.beginPath(); ctx.arc(c.x, c.y, 5, 0, 7); ctx.fill(); }
      text('move ' + hov.cost + '/' + u.move, BX + ui.hover.x * TILE + 32, BY + ui.hover.y * TILE - 6, 12, '#fff', 'center', '800');
    }
  }
  // attackable targets
  if (interactive && u && u.alive && !u.acted && ui.mode === 'normal') {
    for (const foe of E.foesOf(s, u)) {
      if (!E.canAttackFrom(s, u, u, foe)) continue;
      const c = tileCenter(foe.x, foe.y);
      ctx.beginPath(); ctx.arc(c.x, c.y, 29 + Math.sin(t * 6) * 2, 0, 7);
      ctx.strokeStyle = '#ff4757'; ctx.lineWidth = 3.2; ctx.stroke();
      text('!', c.x, BY + foe.y * TILE - 8, 17, '#ff6b81', 'center', '900');
    }
  }
  // ability targets
  if (interactive && u && ui.mode === 'ability') {
    for (const tg of E.abilityTargets(s, u)) {
      ctx.fillStyle = 'rgba(177,116,255,0.38)'; ctx.fillRect(BX + tg.x * TILE + 2, BY + tg.y * TILE + 2, TILE - 4, TILE - 4);
      ctx.strokeStyle = '#d0bfff'; ctx.lineWidth = 2; ctx.strokeRect(BX + tg.x * TILE + 2, BY + tg.y * TILE + 2, TILE - 4, TILE - 4);
    }
    const ab = E.CLASSES[u.cls].ability;
    if ((ab.kind === 'tile') && ui.hover.x >= 0) {
      ctx.fillStyle = 'rgba(255,120,60,0.35)';
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = ui.hover.x + dx, y = ui.hover.y + dy;
        if (E.inBounds(x, y)) ctx.fillRect(BX + x * TILE + 5, BY + y * TILE + 5, TILE - 10, TILE - 10);
      }
    }
  }
  // hover + keyboard cursor
  if (ui.hover.x >= 0) { ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2.2; ctx.strokeRect(BX + ui.hover.x * TILE + 1, BY + ui.hover.y * TILE + 1, TILE - 2, TILE - 2); }
  ctx.strokeStyle = 'rgba(255,209,102,0.55)'; ctx.lineWidth = 1.6;
  ctx.strokeRect(BX + ui.cursor.x * TILE + 5, BY + ui.cursor.y * TILE + 5, TILE - 10, TILE - 10);
  // units
  const sorted = [...s.units].sort((a, b) => a.y - b.y);
  for (const unit of sorted) drawUnit(unit, t);
  drawFx();
  ctx.restore();
  drawPanel(t);
  // first-battle guided hints (turns 1-2 of battle I)
  if (s.battleIndex === 0 && s.turn <= 2 && s.phase === 'player' && !s.over && !ui.overlay && !ui.animating && !(ui.toast && t < ui.toast.until && !SHOT)) {
    const heroes = s.units.filter(v => v.side === 'player' && !v.npc && v.alive);
    const acted = heroes.filter(v => v.acted).length;
    let hint;
    if (acted >= heroes.length) hint = 'All heroes have acted — press End Turn (E) and watch the enemy bubbles resolve.';
    else if (u && u.alive && !u.acted && u.moved) hint = u.name + ' moved. Hover a red-ringed foe for the forecast, then click to strike — or use ✦ ' + (E.CLASSES[u.cls].ability ? E.CLASSES[u.cls].ability.name : 'an ability') + ' / Wait.';
    else if (u && u.alive && !u.acted) hint = 'Move ' + u.name + ': click a blue tile (undo is free). Press G / ⚠ Danger to see every tile foes can strike next turn.';
    else hint = 'Click a hero (gold ring) or press Tab. Blue = move, red ring = attack, bubbles = enemy intent.';
    panel(44, 614, 740, 54, 'rgba(26,18,12,0.93)', '#ffd166');
    text('✦ Commander', 62, 632, 12.5, '#ffd166', 'left', '900');
    wrap(hint, 62, 652, 706, 13.5, '#f1e6d2', 17);
  }
  // toast (battle intro)
  if (ui.toast && t < ui.toast.until && !SHOT) {
    const a = Math.min(1, (ui.toast.until - t) / 0.8);
    ctx.save(); ctx.globalAlpha = a;
    panel(180, 292, 620, 120, 'rgba(26,18,12,0.94)', '#ffd166');
    text(ui.toast.title, 490, 326, 27, '#ffd166', 'center', '700', SERIF);
    wrap(ui.toast.text, 490, 360, 560, 15, '#f1e6d2', 20, 'center');
    ctx.restore();
  }
  if (ui.phaseBanner && t < ui.phaseBanner.until) {
    panel(300, 288, 680, 118, 'rgba(26,18,12,0.9)', '#ffd166');
    text(ui.phaseBanner.text, 640, 332, 40, '#ffd166', 'center', '700', SERIF);
    text(ui.phaseBanner.sub, 640, 374, 17, '#f1e6d2', 'center');
  }
}

function unitCard(u, x, y, w) {
  const base = E.CLASSES[u.cls];
  panel(x, y, w, 132, 'rgba(38,28,19,0.95)', u.side === 'player' ? '#c9a35c' : '#a63d50');
  // portrait swatch
  const g = ctx.createLinearGradient(x + 12, y + 12, x + 12, y + 84);
  g.addColorStop(0, base.color); g.addColorStop(1, base.dark);
  rr(x + 12, y + 12, 64, 72, 9); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = 'rgba(255,240,210,0.5)'; ctx.stroke();
  drawPortrait(u.cls, x + 44, y + 50, 1.12, u.side);
  text(u.name, x + 88, y + 26, 19, '#ffd166', 'left', '800', SERIF);
  text(base.name + (u.level ? ' · Lv ' + u.level : '') + ' · ' + base.role, x + 88, y + 49, 12.5, '#c9b896');
  const st = [];
  if (u.status.burn) st.push('Burn ' + u.status.burn);
  if (u.status.poison) st.push('Poison ' + u.status.poison);
  if (u.status.stun) st.push('Stunned');
  if (u.status.shield) st.push('Shield ' + u.status.shield);
  if (u.status.regen) st.push('Regen ' + u.status.regen);
  text(st.length ? st.join(' · ') : (u.trait || 'No status effects'), x + 88, y + 69, 12, st.length ? '#ffb703' : '#a89880');
  // hp bar
  rr(x + 88, y + 80, w - 104, 13, 6); ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fill();
  const frac = Math.max(0, u.hp / u.maxHp);
  if (frac > 0) { rr(x + 88, y + 80, (w - 104) * frac, 13, 6); ctx.fillStyle = frac > 0.5 ? '#69db7c' : frac > 0.25 ? '#ffd43b' : '#ff6b6b'; ctx.fill(); }
  text('HP ' + u.hp + '/' + u.maxHp, x + 89 + (w - 104) / 2, y + 88, 11.5, 'rgba(20,12,4,0.9)', 'center', '800');
  text('HP ' + u.hp + '/' + u.maxHp, x + 88 + (w - 104) / 2, y + 87, 11.5, '#fff', 'center', '800');
  const stats = 'ATK ' + u.atk + '   DEF ' + u.def + '   MOV ' + u.move + '   RNG ' + u.range[0] + '–' + u.range[1] + '   HIT ' + u.hit + '   CRIT ' + u.crit + '%';
  text(stats, x + 14, y + 106, 13.5, '#f1e6d2', 'left', '700');
  if (base.ability) text('✦ ' + base.ability.name + (u.cd > 0 ? ' (ready in ' + u.cd + ')' : ' (ready)') + ' — ' + base.ability.desc, x + 14, y + 123, 11.5, u.cd > 0 ? '#a89880' : '#d0bfff');
}

function drawPanel(t) {
  const s = ui.battle, x = 820, w = 432;
  const hoverUnit = ui.hover.x >= 0 ? E.unitAt(s, ui.hover.x, ui.hover.y) : null;
  const shown = hoverUnit || ui.selected || ui.inspected;
  if (shown) unitCard(shown, x, BY, w);
  else { panel(x, BY, w, 132); wrap('Select a hero (gold ring). Blue tiles are movement; red-ringed foes can be attacked. Hover anything to inspect it; enemy bubbles show their intent.', x + 16, BY + 34, w - 32, 14.5, '#e8dcc4', 21); }
  // terrain / intent line
  let info = '';
  if (ui.hover.x >= 0 && E.inBounds(ui.hover.x, ui.hover.y)) {
    const terr = E.terrainAt(s, ui.hover.x, ui.hover.y);
    info = terr.name + (terr.cover ? ' · cover ' + terr.cover : '') + (terr.def ? ' · +' + terr.def + ' DEF' : '') + (terr.rangeBonus ? ' · +1 range' : '') + (isFinite(terr.cost) && terr.cost > 1 ? ' · move cost ' + terr.cost : '') + (terr.los ? ' · blocks sight' : '') + (s.fire[E.key(ui.hover.x, ui.hover.y)] ? ' · 🔥 burning' : '');
    if (hoverUnit && hoverUnit.side === 'enemy') { const it = ui.intents.get(hoverUnit.uid); if (it) info += '  |  Intent: ' + it.label; }
    const dz = ui.dangerMap.get(E.key(ui.hover.x, ui.hover.y)); if (dz) info += '  |  ⚠ danger ×' + dz.count;
  }
  text(info || 'Forest = cover · hills = range · walls block sight · G = danger zone', x + 4, BY + 148, 12.5, '#c9b896');

  const u = ui.selected;
  const canAct = !ui.animating && s.phase === 'player' && !s.over && u && u.alive && !u.acted;
  // forecast box
  const fy = BY + 162;
  panel(x, fy, w, 118, 'rgba(30,22,16,0.92)');
  let forecastDrawn = false;
  if (u && hoverUnit && hoverUnit.side === 'enemy' && E.canAttackFrom(s, u, u, hoverUnit) && !u.acted) {
    const f = E.forecast(s, u, hoverUnit);
    text('⚔ Forecast — ' + u.name + ' → ' + hoverUnit.name, x + 14, fy + 20, 15, '#ffd166', 'left', '800');
    text('Damage ' + f.dmg + (f.lethal ? '  ☠ LETHAL' : '') + '    Hit ' + f.hit + '%    Crit ' + f.crit + '% (' + f.critDmg + ')' + (f.flank ? '    ⚑ FLANKING' : ''), x + 14, fy + 46, 14.5, '#f1e6d2', 'left', '700');
    text(f.counter ? 'Counter: ' + f.counter.dmg + ' dmg at ' + f.counter.hit + '% hit' : 'No counterattack', x + 14, fy + 70, 13.5, f.counter ? '#ff8fa3' : '#8ce99a');
    text('Click the foe to strike. Esc cancels.', x + 14, fy + 94, 12.5, '#a89880');
    forecastDrawn = true;
  } else if (ui.mode === 'ability' && u) {
    const ab = E.CLASSES[u.cls].ability;
    text('✦ ' + ab.name, x + 14, fy + 20, 16, '#d0bfff', 'left', '800');
    wrap(ab.desc + '  Click a violet tile to unleash it; click elsewhere to cancel.', x + 14, fy + 48, w - 28, 14, '#f1e6d2', 20);
    forecastDrawn = true;
  }
  if (!forecastDrawn) {
    text(u && u.alive ? (u.acted ? u.name + ' has acted. Tab for the next hero.' : u.moved ? u.name + ' moved — attack, use an ability, or Wait.' : u.name + ' is ready — move, attack, or use an ability.') : 'Choose a hero.', x + 14, fy + 24, 14.5, '#f1e6d2', 'left', '700');
    wrap('Flank a foe (ally beside it) for +hit/+damage. Press G for the danger zone — every tile foes can strike next turn. Fill the Thornbanner to Rally; chase the ★ bonus for gold.', x + 14, fy + 54, w - 28, 13, '#c9b896', 18);
  }
  // action buttons
  const ay = fy + 128;
  const ab = u ? E.CLASSES[u.cls].ability : null;
  button(x, ay, 138, 46, ab ? '✦ ' + ab.name : '✦ Ability', () => {
    if (ab.kind === 'self') doAbility(u, { x: u.x, y: u.y, unit: u });
    else { ui.mode = ui.mode === 'ability' ? 'normal' : 'ability'; sfx.play('select'); }
  }, { disabled: !canAct || !ab || u.cd > 0, size: 13.5, glow: ui.mode === 'ability' });
  button(x + 147, ay, 138, 46, '🧪 Potion (' + s.potions + ')', () => doPotion(u), { disabled: !canAct || s.potions <= 0 || u.hp >= u.maxHp, size: 13.5 });
  button(x + 294, ay, 138, 46, '⏳ Wait', () => doWait(u), { disabled: !canAct, size: 14 });
  button(x, ay + 54, 138, 46, '↩ Undo move', () => undoMove(), { disabled: !ui.undo || ui.animating, size: 13.5 });
  button(x + 147, ay + 54, 138, 46, '⚑ Rally!', () => doRally(), { disabled: ui.animating || s.banner < 100 || s.over, size: 15, glow: s.banner >= 100, primary: s.banner >= 100 });
  button(x + 294, ay + 54, 138, 46, '▶ End Turn', () => endTurn(), { disabled: ui.animating || s.phase !== 'player' || !!s.over, size: 15, primary: true });
  // roster strip
  const ry = ay + 112;
  const heroes = s.units.filter(v => v.side === 'player' && !v.npc);
  heroes.forEach((hero, i) => {
    const hx = x + i * 88;
    const dead = !hero.alive;
    rr(hx, ry, 80, 62, 8);
    ctx.fillStyle = dead ? 'rgba(60,40,40,0.8)' : ui.selected === hero ? 'rgba(122,92,52,0.95)' : 'rgba(46,36,26,0.92)';
    ctx.fill(); ctx.strokeStyle = hero.acted ? '#6b5d4a' : '#ffd166'; ctx.lineWidth = ui.selected === hero ? 2.4 : 1.2; ctx.stroke();
    if (dead) text('☠', hx + 40, ry + 16, 17, '#ff8fa3', 'center'); else drawPortrait(hero.cls, hx + 40, ry + 17, 0.52, 'player');
    text(hero.name, hx + 40, ry + 35, 12.5, '#f1e6d2', 'center', '800');
    text(dead ? 'fallen' : hero.hp + '/' + hero.maxHp + (hero.acted ? ' ✓' : ''), hx + 40, ry + 51, 11.5, hero.acted ? '#8ce99a' : '#c9b896', 'center', '700');
    if (!dead && !ui.animating) ui.buttons.push({ x: hx, y: ry, w: 80, h: 62, action: () => { selectUnit(hero); sfx.play('select'); } });
  });
  // log
  const ly = ry + 72;
  panel(x, ly, w, BY + 576 - ly, 'rgba(26,20,15,0.9)');
  ctx.font = '400 12px system-ui, sans-serif';
  const wrapped = [];
  for (const line of s.log.slice(-3)) {
    let cur = '· ';
    for (const word of line.split(' ')) {
      if (ctx.measureText(cur + word).width > w - 24 && cur.length > 2) { wrapped.push(cur.trimEnd()); cur = '   ' + word + ' '; }
      else cur += word + ' ';
    }
    wrapped.push(cur.trimEnd());
  }
  const lines = wrapped.slice(-4);
  lines.forEach((line, i) => text(line, x + 12, ly + 16 + i * 17, 12, i === lines.length - 1 ? '#f1e6d2' : '#a89880'));
}

function drawFx() {
  for (const p of ui.projectiles) {
    const k = Math.min(1, p.t / 0.3);
    const x = p.x0 + (p.x1 - p.x0) * k, y = p.y0 + (p.y1 - p.y0) * k - Math.sin(k * Math.PI) * 34;
    if (p.kind === 'fire') {
      const g = ctx.createRadialGradient(x, y, 1, x, y, 16);
      g.addColorStop(0, '#fff3d6'); g.addColorStop(0.45, '#ff8c42'); g.addColorStop(1, 'rgba(255,80,20,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 16, 0, 7); ctx.fill();
    } else {
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.atan2(p.y1 - p.y0, p.x1 - p.x0));
      ctx.strokeStyle = '#e8dcc0'; ctx.lineWidth = 2.6; ctx.beginPath(); ctx.moveTo(-11, 0); ctx.lineTo(9, 0); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(9, -3); ctx.lineTo(15, 0); ctx.lineTo(9, 3); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }
  for (const p of ui.particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (const f of ui.floaters) {
    ctx.globalAlpha = Math.max(0, 1 - f.t / 1.15);
    ctx.font = '900 ' + (f.big ? 24 : 18) + 'px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(20,12,6,0.85)';
    ctx.strokeText(f.text, f.x, f.y - f.t * 42);
    ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y - f.t * 42);
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- title / camp / end
function drawBackdrop(t, burning = 0.5) {
  const g = ctx.createLinearGradient(0, 0, 0, LH);
  g.addColorStop(0, '#2b1d2e'); g.addColorStop(0.45, '#59331f'); g.addColorStop(0.72, '#8a4a24'); g.addColorStop(1, '#241a12');
  ctx.fillStyle = g; ctx.fillRect(0, 0, LW, LH);
  // low sun
  const sg = ctx.createRadialGradient(980, 430, 10, 980, 430, 260);
  sg.addColorStop(0, 'rgba(255,190,90,0.95)'); sg.addColorStop(0.25, 'rgba(255,130,50,0.55)'); sg.addColorStop(1, 'rgba(255,100,40,0)');
  ctx.fillStyle = sg; ctx.fillRect(640, 120, 640, 600);
  ctx.fillStyle = '#ffd9a0'; ctx.beginPath(); ctx.arc(980, 430, 52, 0, 7); ctx.fill();
  // hill layers
  const hills = [['#3d2b33', 470, 46], ['#2e2118', 540, 60], ['#1d150f', 620, 70]];
  for (const [col, base, amp] of hills) {
    ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, LH);
    for (let x = 0; x <= LW; x += 40) ctx.lineTo(x, base + Math.sin(x * 0.006 + base) * amp * 0.5 + Math.sin(x * 0.017 + base * 2) * amp * 0.22);
    ctx.lineTo(LW, LH); ctx.closePath(); ctx.fill();
  }
  // village silhouettes with lit windows
  for (let i = 0; i < 9; i++) {
    const hx = 60 + i * 135 + hash2(i, 3) * 40, hy = 618 + hash2(i, 7) * 26, hw = 54 + hash2(i, 9) * 30, hh = 34 + hash2(i, 11) * 22;
    ctx.fillStyle = '#140f0b'; ctx.fillRect(hx, hy - hh, hw, hh);
    ctx.beginPath(); ctx.moveTo(hx - 6, hy - hh); ctx.lineTo(hx + hw / 2, hy - hh - 24); ctx.lineTo(hx + hw + 6, hy - hh); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,190,90,0.9)';
    if (hash2(i, 13) > 0.25) ctx.fillRect(hx + hw * 0.3, hy - hh * 0.55, 6, 8);
    if (hash2(i, 17) > 0.45) ctx.fillRect(hx + hw * 0.62, hy - hh * 0.4, 6, 8);
  }
  // thorn banner pole
  ctx.strokeStyle = '#120d09'; ctx.lineWidth = 9; ctx.beginPath(); ctx.moveTo(150, 660); ctx.lineTo(150, 250); ctx.stroke();
  ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(150, 272); ctx.lineTo(268, 272); ctx.stroke();
  const wave = Math.sin(t * 2.6) * 7;
  ctx.fillStyle = '#7c2d12';
  ctx.beginPath(); ctx.moveTo(158, 272); ctx.lineTo(262, 272); ctx.quadraticCurveTo(248, 340 + wave, 256, 408 + wave);
  ctx.lineTo(210, 372 + wave); ctx.lineTo(164, 412); ctx.quadraticCurveTo(156, 340, 158, 272); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 3; ctx.stroke();
  text('⚑', 210, 330 + wave * 0.4, 52, '#ffd166', 'center');
  // thorn vines
  ctx.strokeStyle = 'rgba(20,32,16,0.9)'; ctx.lineWidth = 3;
  for (let i = 0; i < 5; i++) {
    ctx.beginPath(); ctx.moveTo(i * 300, LH);
    ctx.quadraticCurveTo(i * 300 + 70, 640, i * 300 + 40, 580 + hash2(i, 21) * 40); ctx.stroke();
  }
  // drifting embers
  for (let i = 0; i < 70; i++) {
    const ex = (hash2(i, 31) * LW + t * (14 + hash2(i, 33) * 26)) % LW;
    const ey = LH - ((hash2(i, 35) * LH + t * (22 + hash2(i, 37) * 40)) % LH);
    ctx.fillStyle = 'rgba(255,' + (140 + Math.floor(hash2(i, 39) * 80)) + ',60,' + (0.25 + burning * 0.55) + ')';
    ctx.beginPath(); ctx.arc(ex, ey, 1.4 + hash2(i, 41) * 2.2, 0, 7); ctx.fill();
  }
}
function drawTitle(t) {
  drawBackdrop(t);
  text('THORNBANNER', 720, 118, 84, '#ffd166', 'center', '700', SERIF);
  text('— turn-based tactics on a burning frontier —', 720, 172, 21, '#f1e6d2', 'center', '400', SERIF);
  wrap('Command five heroes through five battles: hold the village, seize the keep, escort the elder, and break the Ashen Herald. Terrain, flanking, fire and the Rally decide who stands.', 720, 214, 760, 16, '#e8dcc4', 23, 'center');
  // hero cards
  E.HEROES.forEach((h, i) => {
    const x = 330 + i * 158, y = 292, base = E.CLASSES[h.cls];
    panel(x, y, 146, 128, 'rgba(26,18,12,0.88)', base.color);
    const g = ctx.createLinearGradient(x, y, x, y + 62); g.addColorStop(0, base.color); g.addColorStop(1, base.dark);
    rr(x + 10, y + 10, 126, 52, 8); ctx.fillStyle = g; ctx.fill();
    drawPortrait(h.cls, x + 73, y + 38, 0.95, 'player');
    text(h.name, x + 73, y + 80, 17, '#ffd166', 'center', '800', SERIF);
    text(base.name, x + 73, y + 100, 13, '#f1e6d2', 'center', '700');
    text(base.role, x + 73, y + 116, 10.5, '#c9b896', 'center');
  });
  // difficulty
  text('Difficulty', 720, 452, 15, '#c9b896', 'center', '800');
  Object.entries(E.DIFFS).forEach(([id, d], i) => {
    const x = 470 + i * 172;
    button(x, 468, 160, 52, (ui.difficulty === id ? '● ' : '○ ') + d.name, () => { ui.difficulty = id; sfx.play('select'); }, { primary: ui.difficulty === id, size: 16 });
  });
  text(E.DIFFS[ui.difficulty].desc, 720, 538, 14, '#e8dcc4', 'center');
  // seed field
  text('Campaign seed:', 520, 574, 15, '#c9b896', 'right', '700');
  rr(532, 556, 250, 38, 8); ctx.fillStyle = 'rgba(20,14,10,0.9)'; ctx.fill();
  ctx.strokeStyle = ui.seedFocused ? '#ffd166' : '#8a6d3b'; ctx.lineWidth = 2; ctx.stroke();
  text(ui.seedText + (ui.seedFocused && Math.floor(t * 2) % 2 ? '|' : ''), 546, 576, 16, '#fff3d6', 'left', '700');
  ui.buttons.push({ x: 532, y: 556, w: 250, h: 38, action: () => { ui.seedFocused = true; } });
  button(796, 556, 130, 38, '🎲 Random', () => { ui.seedText = 'ember-' + Math.floor(Math.random() * 99999); }, { size: 14 });
  button(470, 610, 300, 58, '⚑  Begin the Campaign', () => { ui.seedFocused = false; sfx.ensure(); sfx.startMusic(); startCampaign(ui.seedText || 'thornbanner', ui.difficulty); }, { primary: true, size: 19, glow: true });
  if (ui.saveExists) button(782, 610, 190, 58, '↻ Continue', () => { sfx.ensure(); sfx.startMusic(); continueSave(); }, { size: 16 });
  button(984, 610, 150, 58, '❓ How to Play', () => { ui.overlay = 'help'; }, { size: 15 });
  text('Mouse + keyboard · G danger zone · H help · M mute · offline, no assets — every tile painted in code', 720, 696, 13, '#a89880', 'center');
}
function drawIntermission(t) {
  drawBackdrop(t, 0.3);
  const c = ui.campaign;
  panel(36, 28, LW - 72, LH - 56, 'rgba(24,17,12,0.94)');
  text('⚑ ' + (ui.result ? ui.result.battleName + ' — Victory' : 'Camp'), 64, 66, 30, '#ffd166', 'left', '700', SERIF);
  text((ui.result ? ui.result.reason : '') + (ui.result && ui.result.gold ? '   +' + ui.result.gold + ' gold' : '') + (ui.result && ui.result.bonus ? '   ★ bonus +' + ui.result.bonus + ' gold' : '') + (ui.result && ui.result.fallen.length ? '   Fallen: ' + ui.result.fallen.join(', ') + (c.difficulty === 'hardcore' ? ' (gone)' : ' (wounded — misses next battle)') : ''), 64, 98, 14.5, '#e8dcc4');
  text('🪙 ' + c.gold + ' gold    🧪 ' + c.potions + ' potions    Next: ' + (E.BATTLES[c.battleIndex] ? E.BATTLES[c.battleIndex].name : '—'), 1216, 66, 16, '#f1e6d2', 'right', '800');
  // roster + perks (left)
  text('The Company — click a hero to target shop gear', 64, 132, 16, '#ffd166', 'left', '800');
  c.roster.forEach((h, i) => {
    const y = 150 + i * 78, base = E.CLASSES[h.cls];
    const dead = !h.alive;
    panel(64, y, 560, 68, ui.shopTarget === h.id ? 'rgba(74,56,36,0.95)' : 'rgba(38,28,19,0.92)', dead ? '#6b3a3a' : base.color);
    const g = ctx.createLinearGradient(76, y + 10, 76, y + 58); g.addColorStop(0, base.color); g.addColorStop(1, base.dark);
    rr(76, y + 10, 48, 48, 8); ctx.fillStyle = g; ctx.fill();
    if (dead) text('☠', 100, y + 35, 22, '#fff8e6', 'center'); else drawPortrait(h.cls, 100, y + 36, 0.72, 'player');
    text(h.name + ' · ' + base.name + ' Lv ' + h.level, 138, y + 24, 16.5, dead ? '#ff8fa3' : '#ffd166', 'left', '800', SERIF);
    const gear = [h.gear.atk ? '+' + h.gear.atk + ' ATK' : '', h.gear.def ? '+' + h.gear.def + ' DEF' : '', h.gear.move ? '+' + h.gear.move + ' MOV' : ''].filter(Boolean).join(' ');
    text(dead ? 'Lost to the frontier' : h.wounded ? 'Wounded — will miss the next battle' : 'Ready', 138, y + 46, 13, h.wounded || dead ? '#ffb703' : '#8ce99a', 'left', '700');
    text('XP ' + h.xp + '/' + h.level * 80 + (h.perks.length ? ' · ' + h.perks.join(', ') : '') + (gear ? ' · ' + gear : ''), 612, y + 46, 12, '#c9b896', 'right');
    if (!dead) ui.buttons.push({ x: 64, y, w: 560, h: 68, action: () => { ui.shopTarget = h.id; sfx.play('select'); } });
  });
  // pending perks
  let py = 150 + 5 * 78 + 8;
  if (c.pendingPerks.length) {
    text('✦ Level up! Choose a perk for each hero:', 64, py, 16, '#d0bfff', 'left', '800'); py += 16;
    for (const p of c.pendingPerks) {
      const hero = c.roster.find(h => h.id === p.heroId);
      text(hero.name + ':', 64, py + 20, 15, '#f1e6d2', 'left', '800');
      p.choices.forEach((choice, i) => {
        button(150 + i * 242, py, 232, 42, choice.name + ' — ' + choice.desc, () => { E.applyPerk(c, p.heroId, choice.id); sfx.play('banner'); }, { size: 12 });
      });
      py += 50;
    }
  }
  // shop (right)
  text('Camp Shop', 664, 132, 16, '#ffd166', 'left', '800');
  E.SHOP.forEach((item, i) => {
    const y = 150 + i * 62;
    const targetHero = c.roster.find(h => h.id === ui.shopTarget);
    let dis = c.gold < item.cost;
    if (item.id === 'surgeon' && !(targetHero && targetHero.wounded)) dis = true;
    if (item.id === 'recruit' && !c.roster.some(h => !h.alive)) dis = true;
    if (item.target && !targetHero) dis = true;
    panel(664, y, 552, 54, 'rgba(38,28,19,0.92)');
    text(item.name, 680, y + 19, 15.5, '#f1e6d2', 'left', '800');
    text(item.desc + (item.target && targetHero ? '  → ' + targetHero.name : ''), 680, y + 39, 12, '#c9b896');
    button(1106, y + 8, 96, 38, '🪙 ' + item.cost, () => {
      if (E.buyItem(c, item.id, ui.shopTarget)) { sfx.play('coin'); if (!SHOT) try { localStorage.setItem('thornbanner-save', JSON.stringify(c)); } catch { /* ignore */ } }
      else sfx.play('error');
    }, { disabled: dis, size: 14 });
  });
  const next = E.BATTLES[c.battleIndex];
  if (next) wrap('Next — ' + next.name + ': ' + next.intro + (next.bonus ? '  ★ Bonus: ' + next.bonus.desc + ' (+' + next.bonus.gold + ' gold).' : ''), 664, 150 + 6 * 62 + 22, 552, 14, '#e8dcc4', 20);
  button(664, LH - 104, 552, 58, c.pendingPerks.length ? 'Choose perks to march on' : '⚑  March to ' + (next ? next.name : 'battle'), () => { sfx.play('turn'); beginBattle(); }, { primary: true, size: 18, disabled: c.pendingPerks.length > 0, glow: !c.pendingPerks.length });
  button(64, LH - 104, 200, 58, '⌂ Title', () => { ui.screen = 'title'; }, { size: 15 });
}
function drawEnd(t) {
  drawBackdrop(t, ui.result && ui.result.won ? 0.25 : 0.8);
  const c = ui.campaign, won = ui.result && ui.result.won && c.battleIndex >= E.BATTLES.length;
  const g = E.campaignGrade(c, won);
  panel(340, 92, 600, 500, 'rgba(24,17,12,0.94)', won ? '#ffd166' : '#a63d50');
  text(won ? 'THE FRONTIER STANDS' : 'THE BANNER FALLS', 640, 150, 36, won ? '#ffd166' : '#ff8fa3', 'center', '700', SERIF);
  text(ui.result ? ui.result.reason : '', 640, 192, 16, '#f1e6d2', 'center');
  text(g.grade, 640, 292, 120, won ? '#ffd166' : '#a89880', 'center', '700', SERIF);
  text(g.label, 640, 368, 19, '#e8dcc4', 'center', '400', SERIF);
  const st = c.stats;
  const rows = [
    ['Difficulty / seed', E.DIFFS[c.difficulty].name + ' · ' + c.seed],
    ['Battles won', Math.min(c.battleIndex, 5) + ' / 5'],
    ['Turns fought', st.turns], ['Foes felled', st.kills], ['Heroes fallen', st.losses],
    ['Damage dealt / taken', st.damageDealt + ' / ' + st.damageTaken],
    ['Healing done', st.heals], ['Rallies sounded', st.rallies], ['Bonus objectives', (st.bonuses || 0) + ' / 5'],
  ];
  rows.forEach(([k, v], i) => {
    text(k, 440, 400 + i * 22, 14, '#c9b896');
    text(String(v), 840, 400 + i * 22, 14, '#f1e6d2', 'right', '800');
  });
  button(420, 612, 200, 52, '↻ Same seed again', () => startCampaign(c.seed, c.difficulty), { primary: true, size: 15 });
  button(640, 612, 200, 52, '⌂ Title', () => { ui.screen = 'title'; }, { size: 15 });
}
function drawHelp() {
  ctx.fillStyle = 'rgba(10,7,5,0.72)'; ctx.fillRect(0, 0, LW, LH);
  panel(150, 56, 980, 608, 'rgba(28,20,14,0.98)', '#ffd166');
  text('How to Play — Thornbanner', 640, 96, 30, '#ffd166', 'center', '700', SERIF);
  const cols = [
    ['Your phase', 'Click a hero, then a blue tile to move (undo is free until you act). Click a red-ringed foe to attack — hover first for the forecast: damage, hit, crit and the counterattack. Each hero moves and acts once, in any order. Tab cycles heroes, E ends the turn. Press G (or ⚠ Danger) to paint every tile enemies can strike next activation — the count marks overlapping threats.'],
    ['Terrain decides', 'Thornwood: cover −20 hit, +1 DEF, slow. High ground: +1 range and +hit for shooters. Ruined walls block arrows and sight. Roads are exposed. Rivers and lava cannot be crossed (bridges can). Fire tiles burn anyone standing in them.'],
    ['Flank & focus', 'Attack a foe with an ally beside it to flank: +15 hit, +2 damage, more crit — Rin crits hardest. Kill healers and finish the wounded; the enemy does the same to you. Enemy bubbles telegraph intent.'],
    ['Abilities & Rally', 'Every hero has a cooldown ability (Shield Wall, Thorn Volley, Fireball, Mend, Shadowstep). Fighting fills the Thornbanner; at 100, Rally heals and shields the whole company. Potions heal 12 but use the action.'],
    ['Status', 'Burn and poison tick at phase start, stun steals a turn, shields absorb damage, regen heals. Odette\'s Mend cleanses. Watch the icons over heads.'],
    ['The campaign', 'Five battles, five objectives: rout, defend the village 6 turns, seize the keep, protect Elder Mira, slay Vex. Each battle also has an optional ★ bonus objective for extra gold, shown under the objective. Between battles: level-up perks (pick 1 of 2), gold, shop gear. The fallen are wounded and miss a battle — on Hardcore they are gone.'],
    ['Controls', 'Mouse, or arrows/WASD + Enter. 1–5 select heroes, Tab next, E end turn, R rally, G danger zone, H help, M mute, Esc cancel/pause. Seed + difficulty on the title screen; ?seed= in the URL works too.'],
  ];
  let y = 138;
  for (const [head, body] of cols) {
    text(head, 190, y, 16, '#ffd166', 'left', '800');
    y = wrap(body, 190, y + 24, 900, 14, '#e8dcc4', 19) + 12;
  }
  button(540, 606, 200, 46, 'Close (H / Esc)', () => { ui.overlay = null; }, { primary: true, size: 15 });
}
function drawPause() {
  ctx.fillStyle = 'rgba(10,7,5,0.66)'; ctx.fillRect(0, 0, LW, LH);
  panel(440, 196, 400, 328, 'rgba(28,20,14,0.98)', '#ffd166');
  text('Paused', 640, 246, 34, '#ffd166', 'center', '700', SERIF);
  button(510, 292, 260, 52, '▶ Resume', () => { ui.overlay = null; }, { primary: true, size: 17 });
  button(510, 356, 260, 52, '↻ Restart battle', () => { ui.overlay = null; restartBattle(); }, { size: 16 });
  button(510, 420, 260, 52, sfx.muted ? '🔇 Sound: off' : '🔊 Sound: on', () => sfx.toggleMute(), { size: 16 });
  button(510, 484 - 24, 260, 52, '⌂ Abandon to title', () => { ui.overlay = null; ui.screen = 'title'; }, { size: 16 });
}

// ---------------------------------------------------------------- loop & input
function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.floor(innerWidth * dpr); cv.height = Math.floor(innerHeight * dpr);
}
addEventListener('resize', resize); resize();
function toLogical(e) {
  const scale = Math.min(cv.width / LW, cv.height / LH);
  const ox = (cv.width - LW * scale) / 2, oy = (cv.height - LH * scale) / 2;
  return { x: (e.clientX * (cv.width / innerWidth) - ox) / scale, y: (e.clientY * (cv.height / innerHeight) - oy) / scale };
}
cv.addEventListener('pointermove', (e) => {
  ui.mouse = toLogical(e);
  const tx = Math.floor((ui.mouse.x - BX) / TILE), ty = Math.floor((ui.mouse.y - BY) / TILE);
  ui.hover = E.inBounds(tx, ty) ? { x: tx, y: ty } : { x: -1, y: -1 };
});
cv.addEventListener('pointerdown', (e) => {
  sfx.ensure(); sfx.startMusic();
  ui.mouse = toLogical(e);
  const btn = [...ui.buttons].reverse().find(b => ui.mouse.x >= b.x && ui.mouse.x <= b.x + b.w && ui.mouse.y >= b.y && ui.mouse.y <= b.y + b.h);
  if (btn) { if (ui.screen !== 'title' || btn.action) ui.seedFocused = false; btn.action(); return; }
  ui.seedFocused = false;
  if (ui.screen === 'battle' && !ui.overlay) {
    const tx = Math.floor((ui.mouse.x - BX) / TILE), ty = Math.floor((ui.mouse.y - BY) / TILE);
    if (E.inBounds(tx, ty)) { ui.cursor = { x: tx, y: ty }; ui.hover = { x: tx, y: ty }; clickTile(tx, ty); }
  }
});
addEventListener('keydown', (e) => {
  const k = e.key;
  if (ui.seedFocused && ui.screen === 'title') {
    if (k === 'Enter') { ui.seedFocused = false; sfx.ensure(); sfx.startMusic(); startCampaign(ui.seedText || 'thornbanner', ui.difficulty); }
    else if (k === 'Backspace') ui.seedText = ui.seedText.slice(0, -1);
    else if (k.length === 1 && ui.seedText.length < 24) ui.seedText += k;
    else if (k === 'Escape') ui.seedFocused = false;
    e.preventDefault(); return;
  }
  if (k === 'h' || k === 'H') { ui.overlay = ui.overlay === 'help' ? null : 'help'; return; }
  if (k === 'm' || k === 'M') { sfx.toggleMute(); return; }
  if (k === 'Escape') {
    if (ui.overlay) ui.overlay = null;
    else if (ui.screen === 'battle' && ui.mode === 'ability') ui.mode = 'normal';
    else if (ui.screen === 'battle' && ui.undo) undoMove();
    else if (ui.screen === 'battle') ui.overlay = 'pause';
    return;
  }
  if (ui.screen !== 'battle' || ui.overlay) return;
  const moves = { ArrowLeft: [-1, 0], a: [-1, 0], A: [-1, 0], ArrowRight: [1, 0], d: [1, 0], D: [1, 0], ArrowUp: [0, -1], w: [0, -1], W: [0, -1], ArrowDown: [0, 1], s: [0, 1], S: [0, 1] };
  if (moves[k]) {
    ui.cursor.x = Math.max(0, Math.min(E.W - 1, ui.cursor.x + moves[k][0]));
    ui.cursor.y = Math.max(0, Math.min(E.H - 1, ui.cursor.y + moves[k][1]));
    ui.hover = { ...ui.cursor };
    e.preventDefault(); return;
  }
  if (k === 'Enter' || k === ' ') { clickTile(ui.cursor.x, ui.cursor.y); e.preventDefault(); return; }
  if (k === 'Tab') {
    const heroes = ui.battle.units.filter(u => u.side === 'player' && !u.npc && u.alive && !u.acted);
    if (heroes.length) { const i = heroes.indexOf(ui.selected); selectUnit(heroes[(i + 1) % heroes.length]); sfx.play('select'); }
    e.preventDefault(); return;
  }
  if (k === 'e' || k === 'E') { endTurn(); return; }
  if (k === 'r' || k === 'R') { if (!ui.animating) doRally(); return; }
  if (k === 'g' || k === 'G') { ui.danger = !ui.danger; sfx.play('select'); return; }
  if (k >= '1' && k <= '5') {
    const heroes = ui.battle.units.filter(u => u.side === 'player' && !u.npc && u.alive);
    const hero = heroes[Number(k) - 1];
    if (hero) selectUnit(hero);
  }
});

function frame(ts) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, ui.lastTs ? (ts - ui.lastTs) / 1000 : 0.016);
  ui.lastTs = ts;
  if (!SHOT) ui.time += dt; else ui.time = 1.35;
  const t = ui.time;
  updateQueue(SHOT ? 0 : dt);
  ui.shake *= Math.pow(0.001, dt); if (ui.shake < 0.05) ui.shake = 0;
  for (const v of ui.visuals.values()) { v.flash = Math.max(0, (v.flash || 0) - dt * 3); v.lungeX *= Math.pow(0.0001, dt); v.lungeY *= Math.pow(0.0001, dt); }
  ui.particles = ui.particles.filter(p => (p.life -= dt) > 0);
  for (const p of ui.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 190 * dt; }
  ui.floaters = ui.floaters.filter(f => (f.t += dt) < 1.15);
  ui.projectiles = ui.projectiles.filter(p => (p.t += dt) < 0.32);
  // letterbox transform
  const scale = Math.min(cv.width / LW, cv.height / LH);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#100b08'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.setTransform(scale, 0, 0, scale, (cv.width - LW * scale) / 2, (cv.height - LH * scale) / 2);
  ui.buttons = [];
  if (ui.screen === 'title') drawTitle(t);
  else if (ui.screen === 'battle' && ui.battle) drawBattle(t);
  else if (ui.screen === 'intermission' && ui.campaign) drawIntermission(t);
  else if (ui.screen === 'end' && ui.campaign) drawEnd(t);
  if (ui.overlay === 'help') drawHelp();
  else if (ui.overlay === 'pause') drawPause();
}

// ---------------------------------------------------------------- screenshot scenes
function setupShot(name) {
  ui.seedText = 'thornbanner';
  if (name === 'title') { ui.screen = 'title'; return; }
  if (name === 'campaign') {
    ui.campaign = E.newCampaign('thornbanner', 'standard');
    ui.campaign.battleIndex = 2; ui.campaign.gold = 186; ui.campaign.potions = 3;
    ui.campaign.roster.forEach((h, i) => { h.level = 2 + (i % 2); h.xp = 30 + i * 9; });
    ui.campaign.roster[0].perks = ['bulwark']; ui.campaign.roster[1].perks = ['deadeye'];
    ui.campaign.roster[4].wounded = true;
    ui.campaign.pendingPerks = [{ heroId: 'kael', choices: E.PERKS.pyro }];
    ui.result = { won: true, fallen: ['Rin'], reason: 'Thornwick stands!', battleName: 'II. Hold Thornwick', gold: 110, bonus: 40 };
    ui.shopTarget = 'brann'; ui.screen = 'intermission';
    return;
  }
  // battle / boss: staged mid-fight states through the real engine
  ui.campaign = E.newCampaign('thornbanner', 'standard');
  if (name === 'boss') {
    ui.campaign.battleIndex = 4;
    ui.campaign.roster.forEach((h, i) => { h.level = 4; h.perks = [E.PERKS[h.cls][i % 2].id]; h.gear.atk = 1; });
    ui.campaign.gold = 140; ui.campaign.potions = 3;
  } else {
    ui.campaign.battleIndex = 1;
    ui.campaign.roster.forEach(h => { h.level = 2; });
  }
  ui.battleStartCampaign = clone(ui.campaign);
  ui.battle = E.startBattle(ui.campaign);
  const s = ui.battle;
  const place = (pred, x, y, hpFrac = 1) => { const u = s.units.find(pred); if (u) { u.x = x; u.y = y; u.hp = Math.max(1, Math.round(u.maxHp * hpFrac)); } return u; };
  if (name === 'boss') {
    s.turn = 5; s.banner = 100; s.bossPhase2 = true;
    place(u => u.heroId === 'brann', 6, 4, 0.62);
    place(u => u.heroId === 'sylvi', 4, 2, 0.85);
    const kael = place(u => u.heroId === 'kael', 7, 5, 0.9);
    place(u => u.heroId === 'odette', 4, 6, 1);
    place(u => u.heroId === 'rin', 7, 7, 0.55);
    const boss = place(u => u.cls === 'boss', 9, 4, 0.44);
    boss.status.burn = 2;
    place(u => u.cls === 'brute', 8, 3, 0.7);
    s.fire[E.key(8, 4)] = 2; s.fire[E.key(8, 5)] = 2; s.fire[E.key(9, 5)] = 1; s.fire[E.key(7, 3)] = 2;
    s.log.push('Vex sheds the ash — the Herald burns brighter!', 'Brann holds the burning line.', 'The Thornbanner is ready — Rally!');
    syncVisuals(); refreshIntents();
    selectUnit(kael); ui.mode = 'ability'; ui.hover = { x: 9, y: 4 }; ui.cursor = { x: 9, y: 4 };
  } else {
    s.turn = 3; s.banner = 72; s.villageHp = 39;
    place(u => u.heroId === 'brann', 6, 4, 0.78);
    const sylvi = place(u => u.heroId === 'sylvi', 6, 5, 1);
    place(u => u.heroId === 'kael', 4, 6, 0.85);
    place(u => u.heroId === 'odette', 3, 5, 1);
    const rin = place(u => u.heroId === 'rin', 7, 5, 0.66);
    rin.status.shield = 5;
    const brute = place(u => u.cls === 'brute', 8, 4, 0.58);
    brute.status.poison = 2;
    place(u => u.cls === 'raider', 9, 6, 0.8);
    s.log.push('Sylvi takes the high ground.', 'Rin poisons the Brute and slips away.', 'Hold Thornwick — 4 turns remain.');
    syncVisuals(); refreshIntents();
    ui.danger = true;
    selectUnit(sylvi);
    ui.hover = { x: brute.x, y: brute.y }; ui.cursor = { x: brute.x, y: brute.y };
  }
  ui.screen = 'battle'; ui.toast = null;
}
if (SHOT) setupShot(SHOT);
requestAnimationFrame(frame);

// Hooks for automated playtests (read-only state + the same actions a player takes).
window.__thorn = {
  ui, engine: E,
  start: (seed, diff) => startCampaign(seed, diff),
  clickTile, endTurn, selectUnit, finishBattle,
  get screen() { return ui.screen; },
  get battle() { return ui.battle; },
  get campaign() { return ui.campaign; },
};
