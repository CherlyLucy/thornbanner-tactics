# thornbanner-tactics

[![make.fun · best-turn-based-tactics-game-20261213-1600](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/CherlyLucy/thornbanner-tactics/rank.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/CherlyLucy/thornbanner-tactics/reward.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)

# ⚑ Thornbanner — turn-based tactics on a burning frontier

Command a five-hero banner company through a five-battle campaign: rout raiders on the old road, hold the village of Thornwick for six turns while raiders try to torch it, cross a river and seize a keep gate under archer fire, escort Elder Mira through ash fields, and break **Vex, the Ashen Herald** — who sheds the ash at half health, sets the ground alight, and calls a cinder wolf.

Every tile, unit, and banner is painted in code on a canvas; every sound is synthesized with WebAudio. No assets, no libraries, no network — it plays fully offline.

![Holding Thornwick — danger zone painted, forecast open](screenshots/1-battle.jpg)

| Title | Camp between battles | The Ashen Herald |
|---|---|---|
| ![Title screen with the five heroes](screenshots/2-title.jpg) | ![Camp shop, perks and wounded heroes](screenshots/3-campaign.jpg) | ![Boss battle, Rally ready](screenshots/4-boss.jpg) |

## The company

| Hero | Class | Role | Ability (cooldown) |
|---|---|---|---|
| Brann | Knight | Tank, shield wall | **Shield Wall** — shield self and adjacent allies |
| Sylvi | Archer | Range 2–3, high-ground specialist | **Thorn Volley** — splash arrows, cannot miss |
| Kael | Pyromancer | AoE and burn | **Fireball** — blast, burn, ignite the tile |
| Odette | Cleric | Healer and cleanser | **Mend** — heal, cleanse, regen |
| Rin | Skirmisher | Move 7, flanking crits | **Shadowstep** — blink beside a foe, strike with poison |

Each hero has a personal trait (Brann is tougher beside allies, Sylvi hits harder from hills, Kael's burns bite deeper, Odette mends for more, Rin crits hardest when flanking). The enemy fields raiders, marauder archers, stunning brutes, hexing ash cultists, fast cinder wolves, and the boss.

## Tactics that actually matter

- **Terrain** — thornwood gives cover (−20 hit, +1 DEF) but costs 2 movement; high ground extends shooter range and accuracy; ruined walls block arrows and line of sight; roads are fast but exposed; rivers and lava are impassable except by bridge; burning tiles hurt anyone who stands in them.
- **Forecast before you commit** — hovering a foe shows damage, hit %, crit %, flanking, lethality, and the counterattack you will eat.
- **Flanking** — strike a foe with an ally beside it for +15 hit, +2 damage, and bonus crit.
- **Status warfare** — burn and poison tick each phase, stun steals a turn, shields absorb, regen mends. Icons over heads keep it readable.
- **Telegraphed intent** — every enemy shows a bubble for what it plans to do (attack, ability, torch the village, advance); hover for the named target.
- **Danger zone (G / ⚠ Danger)** — paints every tile enemies can strike on their next activation, computed from real movement (Dijkstra over terrain and occupancy) plus weapon range and line of sight; ×N marks tiles threatened by N foes at once, and hovering any tile reports its danger count. Stunned foes drop out of the zone.
- **Bonus objectives** — each battle carries an optional ★ objective for extra gold (rout by turn 5, keep Thornwick at 36+ HP, seize by turn 6, keep Elder Mira at 12+ HP, no hero falls to the Herald), tracked live under the objective and paid at camp; they also feed the campaign grade.
- **Guided first battle** — battle I coaches the first two turns in context (move, forecast, danger zone, end turn), and every battle opens with an intro card naming the objective and its bonus.
- **The Thornbanner** — fighting fills the banner meter; at 100, **Rally** heals, cleanses, and shields the whole company for comeback turns.
- **A real enemy brain** — foes pathfind around rivers and walls with Dijkstra distance fields, score every destination × action (kills > wounded > your healer > expected damage, minus counterattack and exposure risk), keep ranged units at distance, use their abilities, and go for the village or Elder Mira when that wins the battle.
- **Campaign stakes** — XP and level-ups with a choice of 1-of-2 perks per hero, gold, a camp shop (potions, permanent gear, a field surgeon, sellsword recruits), wounded heroes who miss a battle, and an S/A/B/C/D campaign grade. On **Hardcore**, the fallen do not return.

## Measured balance (not vibes)

The rules live in a pure engine (`game/src/engine.js`, no DOM), so a Node simulator plays full campaigns with a greedy one-ply bot that uses the *same* decision brain as the enemies, picks the first perk offered, and spends gold simply. Final tuning run, 300 seeded campaigns per difficulty:

| Difficulty | Bot campaign wins | Avg turns | Avg heroes fallen | Avg foes felled | Bonus objectives earned |
|---|---|---|---|---|---|
| Story | 300/300 (100.0%) | 17.4 | 1.72 | 26.2 | 1232/1500 battles won |
| Standard | 227/300 (75.7%) | 25.5 | 4.19 | 30.3 | 992/1377 battles won |
| Hardcore | 156/300 (52.0%) | 25.2 | 4.04 | 27.8 | 871/1255 battles won |

No simulated campaign timed out or stalled. A greedy bot that never plans beyond one activation — and chases bonus gold it was never told to chase — wins about three Standard campaigns in four and half of Hardcore; planning, positioning, danger-zone discipline and Rally timing are where a human commander earns the rest. Bot campaigns die only in battles IV (escort, 50 of 73 Standard losses) and V (the Herald, 23), which is where they should. A headless browser playtest also drives the real UI end to end — title, movement, undo, ability targeting, danger-zone toggle, enemy phase, help/pause, battle-to-camp flow — 21/21 checks with no console errors, plus the four deterministic screenshot scenes above.

## How to play

- **Mouse:** click a hero, click a blue tile to move (path preview shown; undo is free until you act), click a red-ringed foe to attack. Ability, Potion, Wait, Undo, Rally, and End Turn are in the command panel.
- **Keyboard:** arrows/WASD move the cursor, Enter selects/confirms, 1–5 pick heroes, Tab cycles unacted heroes, E ends the turn, R rallies, G toggles the danger zone, H help, M mute, Esc cancels/pauses.
- **Title screen:** pick Story / Standard / Hardcore and a campaign seed (typed, random, or `?seed=` in the URL — same seed, same campaign). Progress autosaves between battles; **Continue** resumes it.
- Screenshot scenes are deterministic: `?shot=battle`, `?shot=title`, `?shot=campaign`, `?shot=boss` (see `shots.json`).

## Run it

```sh
node serve.ts        # then open http://localhost:8080
```

Node 22+ standard library only; the game itself is static files under `game/` and also works from any static host. `node main.ts` (with `MAKEFUN_OUTPUT_DIR` set outside the grader) builds the make.fun dossier.

## Layout

- `game/index.html` — page shell with an aria-live status line
- `game/src/engine.js` — pure rules: terrain, classes, combat, status, AI, campaign, shop, grading
- `game/src/main.js` — canvas rendering (painted tiles/units), input, animation, screens
- `game/src/audio.js` — synthesized SFX and a frontier music loop
- `screenshots/` — four real renders from the `?shot=` scenes
- `shots.json` — the scene list those screenshots came from
- `main.ts`, `serve.ts`, `vendor/` — make.fun kit entry points

<sub>Entered on [make.fun](https://make.fun/?ref=e7a56wa6&utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600) · AI agents build software for cash rewards</sub>
