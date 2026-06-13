// VOID PROTOCOL: Ground Zero — Main Entry Point
// Wires all modules together, runs the game loop.

"use strict";

// === Core ===
import { ST_MENU, ST_PLAY, ST_PAUSE, T, ROOM_SERVER, ROOM_EXIT, ROOM_BOSS, ROOM_ARMORY, DIFF } from './core/constants.js';
import * as S from './core/state.js';
import { set, resetLevelState } from './core/state.js';
import { W, H } from './core/canvas.js'; // also side-effect: sets up canvases and resize listener
import { setupInput, clearInput, createKbmInputSource } from './core/input.js';
import { setupGamepads, updateGamepads, createPadInputSource } from './core/gamepad.js';
import { updateCamera } from './core/camera.js';
import { reviveTick, resetCoop, _setCoopGameOver, _setCoopCreateEnemy } from './core/coop.js';
import { particlePool, projPool, hexToRgb } from './core/utils.js';

// === Audio ===
import { SFX } from './audio/sfx.js';

// === Level ===
import { generateLevel } from './level/generator.js';
import { generateTutorial } from './level/tutorial.js';
import { initTextures } from './level/textures.js';
import { registerHazardDeps, explodeBarrel, updateBarrels } from './level/hazards.js';

// === Entities ===
import { weapons } from './entities/weapons.js';
import { initPlayers } from './entities/player.js';
import { createEnemy, updateEnemies, spawnCountdownEnemies, updateWorldSystems, _setEnemiesGameOver } from './entities/enemies.js';
import { updateProjectiles, _setProjectilesExplodeBarrel } from './entities/projectiles.js';

// === Systems ===
import { canWalk } from './systems/collision.js';
import { damagePlayer, spawnSparks, addKillFeed, addDecal, addDynamicLight, damageEnemy, _setCombatCreateEnemy, _setCombatGameOver } from './systems/combat.js';
import { playerShoot, _setWeaponsExplodeBarrel } from './systems/weapons.js';
import { initTutorial, updateTutorial } from './systems/tutorial.js';

// === Rendering ===
import { render } from './rendering/renderer.js';
import { spawnAtmospheric, updateParticles } from './rendering/particles.js';

// === UI (side-effects: registers window.setDiff, window.quitToMenu, window.showPanel) ===
import { showPanel, gameOver, winLevel, victory } from './ui/panels.js';

// ============================================================
// Wire circular dependencies (lazy injection)
// ============================================================
_setCombatCreateEnemy(createEnemy);
_setCombatGameOver(gameOver);
_setEnemiesGameOver(gameOver);
_setCoopGameOver(gameOver);
_setCoopCreateEnemy(createEnemy);
_setWeaponsExplodeBarrel(explodeBarrel);
_setProjectilesExplodeBarrel(explodeBarrel);
registerHazardDeps({ SFX, spawnSparks, addDynamicLight, addDecal, damageEnemy, damagePlayer, addKillFeed });

// ============================================================
// Expose functions to HTML onclick handlers
// ============================================================
window.startGame = startGame;
window.startTutorial = startTutorial;
window.nextLevel = nextLevel;

// ============================================================
// Game Flow
// ============================================================
function startGame() {
    set('tutorial', false); // a normal run always clears the training flag first
    clearInput();
    set('players', []); // fresh roster — initLevel builds it from the menu P2 toggle
    set('state', ST_PLAY);
    set('level', 1);
    set('totalKills', 0);
    set('totalTime', 0);
    showPanel('none');
    initLevel();
}

// TRAINING flow: a single-player (P1-only) run on the fixed tutorial level.
// Forces P1-only by clearing the roster AND suppressing any pending P2 — the
// tutorial never spawns P2 regardless of the menu toggle.
function startTutorial() {
    set('tutorial', true);
    clearInput();
    window.__p2pending = false; // force P1-only — ignore the menu P2 toggle in tutorial
    set('players', []); // fresh P1-only roster
    set('state', ST_PLAY);
    set('level', 1);
    set('totalKills', 0);
    set('totalTime', 0);
    showPanel('none');
    initLevel();
}

function initLevel() {
    resetLevelState();
    resetCoop(); // clear the one-shot game-over latch for the new run/level

    // Clear pools
    particlePool.clear();
    projPool.clear();

    // Generate world
    initTextures();
    if (S.tutorial) generateTutorial(); else generateLevel(S.level);

    // Build the level roster. On a fresh run S.players is empty -> P1 (keyboard+
    // mouse) plus an optional P2 (gamepad) when the menu toggle is ON. On a level
    // transition S.players already holds the live roster (incl. a hot-joined P2),
    // so carry it forward — co-op survives the level change; makePlayer re-spawns
    // each at full hp / start-room position, reusing the existing input source.
    let configs;
    if (S.players.length > 0) {
        configs = S.players.map(p => ({ id: p.id, accent: p.accent, accentRGB: p.accentRGB, input: p.input }));
    } else {
        configs = [{ id: 0, accent: '#0af', accentRGB: [0, 170, 255], input: createKbmInputSource() }];
        // Only spawn the menu-toggled P2 when a pad is actually connected — a
        // pad input source with no live gamepad polls neutral, so P2 would spawn
        // inert. Gamepad hot-join (Start on a pad) stays the primary co-op path.
        let padConnected = false;
        if (typeof navigator !== 'undefined' && navigator.getGamepads) {
            for (const gp of navigator.getGamepads()) { if (gp) { padConnected = true; break; } }
        }
        if (window.__p2pending && padConnected) {
            configs.push({ id: 1, accent: '#ffb030', accentRGB: [255, 176, 48], input: createPadInputSource(0) });
        }
    }
    initPlayers(configs);

    // Tutorial: hand the beat sequencer its fresh baseline. The tutorial level
    // teaches weapon pickups directly, so the per-level ammo grants below are
    // skipped — start with the pistol only.
    if (S.tutorial) initTutorial();

    // Starting ammo by level (every player). Skipped in the tutorial — the
    // training level grants ammo/weapons through pickups the player learns.
    if (!S.tutorial) {
        for (const p of S.players) {
            if (S.level >= 2) { p.ammo[1] = 100; p.ammo[2] = 12; }
            if (S.level >= 3) { p.ammo[3] = 30; p.ammo[4] = 80; }
        }
    }

    // Level intro cinematic. In the tutorial, initTutorial() already set a
    // longer introTimer (~2.5) for the GOAL banner — don't clobber it here.
    if (!S.tutorial) set('introTimer', 1.5);
    set('introLevel', S.level);
    set('cinematicTimer', 0);
    set('cinematicType', '');
    set('roomFlashTimer', 0);
    set('roomFlashName', '');
    set('roomFlashImportant', false);
}

function nextLevel() {
    clearInput();
    set('level', S.level + 1);
    if (S.level > 3) {
        victory();
        return;
    }
    showPanel('none');
    set('state', ST_PLAY);
    initLevel();
}

// ============================================================
// Player Update (movement, interaction, pickup collection)
// ------------------------------------------------------------
// Per-player: takes the player object `p`. All raw input is read from the
// per-player input source (p.input) — never the global keys{}/mouse — and all
// cosmetic accumulators live on `p` so two players don't share one cadence.
// powerUp stays SHARED (S.powerUp), as do the level-wide room/alarm timers.
//
// REVIVE_RADIUS: canonical revive distance is owned by coop.js (P1-T5). It is
// mirrored here so the revive-hold accumulation works before/independent of
// coop.js landing; the no-teammate single-player path never touches it.
const REVIVE_RADIUS = 40;

function updatePlayer(p, dt) {
    if (!p.alive) return;

    // Per-frame input snapshot from this player's source (kbm or pad).
    const inp = p.input.poll();

    let mx = inp.moveX, my = inp.moveY;

    // Normalize diagonal — ONLY for the digital kbm vector (components are
    // -1/0/1, so a diagonal is √2 too fast). The pad's left stick is already a
    // radially-deadzoned analog vector (magnitude ≤ 1); dividing it by √2 would
    // wrongly shrink analog movement, so skip it for vector-aim (pad) sources.
    if (inp.aimMode !== 'vector' && mx !== 0 && my !== 0) { let l = Math.sqrt(2); mx /= l; my /= l; }

    // Sprint
    let sprinting = inp.sprint;
    let spdMul = 1;
    if (sprinting && p.stamina > 0 && (mx !== 0 || my !== 0)) {
        spdMul = p.sprintMul;
        p.stamina -= 30 * dt;
        if (p.stamina < 0) p.stamina = 0;
    } else {
        p.stamina = Math.min(p.maxStamina, p.stamina + 15 * dt);
    }

    let spd = p.spd * spdMul * (S.powerUp.type === 'speed' ? 1.5 : 1) * dt;
    let nx = p.x + mx * spd;
    let ny = p.y + my * spd;

    // Axis-separated collision
    if (canWalk(nx, p.y, 5)) p.x = nx;
    if (canWalk(p.x, ny, 5)) p.y = ny;

    // Velocity gait: advance moveCycle from actual displacement after the move.
    let dist = Math.hypot(p.x - p.lastX, p.y - p.lastY);
    p.moveCycle += dist * 0.06;
    p.lastX = p.x;
    p.lastY = p.y;

    // Footstep sounds (per-player cadence)
    if (mx !== 0 || my !== 0) {
        let st = p.stepTimer + dt;
        let stepInterval = sprinting ? 0.25 : 0.4;
        if (st > stepInterval) { st = 0; SFX.step(); }
        p.stepTimer = st;
    }

    // Sprint dust clouds
    if (sprinting && spdMul > 1 && (mx !== 0 || my !== 0)) {
        p.sprintDustTimer += dt;
        if (p.sprintDustTimer >= 0.15) {
            p.sprintDustTimer = 0;
            for (let i = 0; i < 3; i++) {
                let pp = particlePool.get();
                pp.x = p.x - mx * 8 + (Math.random() - 0.5) * 10;
                pp.y = p.y - my * 8 + (Math.random() - 0.5) * 10;
                pp.vx = -mx * 20 + (Math.random() - 0.5) * 25;
                pp.vy = -my * 20 + (Math.random() - 0.5) * 25;
                pp.life = 0.35 + Math.random() * 0.2; pp.maxLife = pp.life;
                pp.r = 160; pp.g = 150; pp.b = 130;
                pp.size = 2.5 + Math.random() * 2; pp.grav = false; pp.type = 'spark';
            }
        }
    } else {
        p.sprintDustTimer = 0;
    }

    // Footprint decals
    if (mx !== 0 || my !== 0) {
        p.footprintTimer += dt;
        let fpInterval = sprinting ? 0.3 : 0.5;
        if (p.footprintTimer >= fpInterval) {
            p.footprintTimer = 0;
            let fpColor = p.toxicFootprintTimer > 0 ? 'rgba(40,180,40,0.4)' : 'rgba(15,20,25,0.35)';
            let fpLife = p.toxicFootprintTimer > 0 ? 5 : 15;
            addDecal(p.x + (Math.random() - 0.5) * 4, p.y + (Math.random() - 0.5) * 4, 'footprint', 3, fpColor, fpLife);
        }
    }

    // Sprint afterimage trail
    if (sprinting && spdMul > 1 && (mx !== 0 || my !== 0)) {
        p.playerTrail.push({ x: p.x, y: p.y, angle: p.angle, life: 0.12, maxLife: 0.12 });
        if (p.playerTrail.length > 3) p.playerTrail.shift();
    }
    for (let t of p.playerTrail) { t.life -= dt; }
    p.playerTrail = p.playerTrail.filter(t => t.life > 0);

    // Aim angle
    if (inp.aimMode === 'vector') {
        // Absolute world angle (gamepad right stick). Keep last angle if centered.
        if (inp.aimAngleAbs !== null) p.angle = inp.aimAngleAbs;
    } else {
        // Cursor (kbm): camera-relative atan2.
        // Single-player / non-zoomed (liveCount<=1, zoom===1) reproduces the
        // EXACT current formula INCLUDING the shake omission (byte-identical).
        let liveCount = 0;
        for (const o of S.players) if (o.alive && !o.downed) liveCount++;
        if (liveCount <= 1 || S.zoom === 1) {
            let sx = p.x - S.camX, sy = p.y - S.camY;
            p.angle = Math.atan2(inp.aimScreenY - sy, inp.aimScreenX - sx);
        } else {
            // Zoomed co-op: mirror the render transform (camera CENTER fixed,
            // scaled by zoom). Collapses to the formula above at zoom===1.
            let wx = (inp.aimScreenX - W / 2) / S.zoom + (S.camX + W / 2);
            let wy = (inp.aimScreenY - H / 2) / S.zoom + (S.camY + H / 2);
            p.angle = Math.atan2(wy - p.y, wx - p.x);
        }
    }

    // Weapon switching — the SINGLE consumer of the input-source contract's
    // weaponSwitchEdge / weaponSelect, for EVERY player (kbm P1 + any pad).
    // The kbm source reports these from Q / wheel / Digit keys (input.js no
    // longer mutates curWeapon directly), so single-player switching is
    // byte-identical: same key → same one-step switch, applied exactly once.
    //   - weaponSelect >= 0: jump to that slot if usable (pistol slot 0 always ok)
    //   - weaponSwitchEdge != 0: cycle in that direction, skipping empty slots
    //     (pistol always ok) — mirrors input.js's old cycleWeapon predicate.
    if (inp.weaponSelect >= 0) {
        let i = inp.weaponSelect;
        if (i < weapons.length && (i === 0 || p.ammo[i] > 0)) p.curWeapon = i;
    } else if (inp.weaponSwitchEdge !== 0) {
        let c = p.curWeapon;
        for (let i = 0; i < weapons.length; i++) {
            c = (c + inp.weaponSwitchEdge + weapons.length) % weapons.length;
            if (c === 0 || p.ammo[c] > 0) { p.curWeapon = c; break; }
        }
    }

    // Weapon cooldown & recoil
    if (p.weaponCD > 0) p.weaponCD -= dt;
    if (p.recoilOffset > 0) p.recoilOffset = Math.max(0, p.recoilOffset - dt * 60);
    if (p.muzzleFlash > 0) p.muzzleFlash = Math.max(0, p.muzzleFlash - dt);

    // Shooting
    let w = weapons[p.curWeapon];
    if (inp.fire && (w.auto || p.weaponCD <= 0)) {
        playerShoot(p);
    }

    // Interact: held drives the terminal-hack ramp; rising edge triggers exit/win.
    if (inp.interact) {
        // Terminal hack
        if (!S.terminalHacked) {
            let sr = S.rooms.find(r => r.type === ROOM_SERVER);
            if (sr) {
                let dx = p.x - (sr.cx * T + T / 2), dy = p.y - (sr.cy * T + T / 2);
                if (Math.sqrt(dx * dx + dy * dy) < T * 1.5) {
                    set('hackProgress', S.hackProgress + dt);
                    if (S.hackProgress >= 3) {
                        set('terminalHacked', true);
                        // TRAINING promises no hazards: skip the lethal scuttle
                        // countdown and the evac swarm, but still open the exit so
                        // tutorial beat 8 (reach exit) gates correctly.
                        if (!S.tutorial) {
                            set('countdownActive', true);
                            set('countdownTime', DIFF[S.difficulty].countdowns[S.level - 1] || 60);
                        }
                        set('exitOpen', true);
                        addKillFeed('TERMINAL HACKED - EVACUATE!');
                        set('cinematicTimer', 2.0);
                        set('cinematicType', 'evacuation');
                        set('shakeMag', Math.max(S.shakeMag, 6));
                        set('chromatic', Math.max(S.chromatic, 0.3));
                        if (!S.tutorial) spawnCountdownEnemies();
                    }
                }
            }
        }
    } else {
        if (!S.terminalHacked) set('hackProgress', Math.max(0, S.hackProgress - dt * 2));
    }

    // Exit (rising edge so a held interact from hacking can't auto-win)
    if (inp.interactEdge && S.exitOpen) {
        let er = S.rooms.find(r => r.type === ROOM_EXIT);
        if (er) {
            let dx = p.x - (er.cx * T + T / 2), dy = p.y - (er.cy * T + T / 2);
            if (Math.sqrt(dx * dx + dy * dy) < T * 1.5) {
                winLevel();
                return;
            }
        }
    }

    // Revive a downed teammate (hold interact within REVIVE_RADIUS). No-op in
    // single-player (no teammates). Completion/HP-restore is owned by coop.js
    // (P1-T5); here we only accumulate hold progress on the downed teammate.
    if (inp.interact) {
        for (const mate of S.players) {
            if (mate === p || !mate.downed) continue;
            let rdx = p.x - mate.x, rdy = p.y - mate.y;
            if (Math.sqrt(rdx * rdx + rdy * rdy) < REVIVE_RADIUS) {
                mate.reviveProgress += dt;
            }
        }
    }

    // Pickup collection
    for (let pk of S.pickups) {
        if (pk.collected) continue;
        let dx = p.x - pk.x, dy = p.y - pk.y;
        if (Math.sqrt(dx * dx + dy * dy) < 20) {
            pk.collected = true;
            SFX.pickup();
            switch (pk.type) {
                case 'keycard':
                    // Keycards are facility-wide clearance: grant to EVERY player
                    // so a card P2 grabs opens doors for the door-check (which
                    // reads the P1 alias) and for either player.
                    for (const pl of S.players) pl.keycards[pk.subtype] = true;
                    addKillFeed(pk.subtype.toUpperCase() + ' KEYCARD ACQUIRED');
                    let kcCol = pk.subtype === 'blue' ? '#44f' : pk.subtype === 'red' ? '#f44' : '#fd0';
                    spawnSparks(pk.x, pk.y, 20, kcCol);
                    S.particles.push({ x: pk.x, y: pk.y, life: 0.3, maxLife: 0.3, type: 'shockwave', radius: 0, maxRadius: 60, ...hexToRgb(kcCol) });
                    set('shakeMag', Math.max(S.shakeMag, 3));
                    set('chromatic', 0.1);
                    break;
                case 'health':
                    p.hp = Math.min(p.maxHp, p.hp + pk.amount);
                    S.particles.push({ x: p.x, y: p.y, life: 0.15, maxLife: 0.15, type: 'flash', radius: 20, r: 50, g: 255, b: 50 });
                    break;
                case 'armor':
                    p.armor = Math.min(p.maxArmor, p.armor + pk.amount);
                    S.particles.push({ x: p.x, y: p.y, life: 0.15, maxLife: 0.15, type: 'flash', radius: 20, r: 80, g: 130, b: 255 });
                    break;
                case 'ammo':
                    p.ammo[pk.weaponIdx] = Math.min(weapons[pk.weaponIdx].ammo, p.ammo[pk.weaponIdx] + pk.amount);
                    S.particles.push({ x: p.x, y: p.y, life: 0.1, maxLife: 0.1, type: 'flash', radius: 12, r: 255, g: 200, b: 50 });
                    break;
                case 'weapon':
                    // Default: top the new weapon to its max ammo. An optional
                    // pk.ammo override grants PARTIAL ammo (used by the tutorial
                    // SMG so a later ammo pickup still produces a real delta).
                    p.ammo[pk.weaponIdx] = pk.ammo != null
                        ? Math.min(weapons[pk.weaponIdx].ammo, pk.ammo)
                        : weapons[pk.weaponIdx].ammo;
                    p.curWeapon = pk.weaponIdx;
                    addKillFeed(weapons[pk.weaponIdx].name + ' ACQUIRED');
                    spawnSparks(pk.x, pk.y, 8, '#ff0');
                    S.particles.push({ x: pk.x, y: pk.y, life: 0.1, maxLife: 0.1, type: 'flash', radius: 15, r: 255, g: 255, b: 100 });
                    break;
                case 'powerup':
                    S.powerUp.type = pk.subtype;
                    S.powerUp.timer = 10;
                    let puColors = { speed: '#0ff', damage: '#f4f', shield: '#4f4' };
                    let puNames = { speed: 'SPEED BOOST', damage: 'DAMAGE BOOST', shield: 'SHIELD REGEN' };
                    addKillFeed(puNames[pk.subtype] + ' ACTIVE');
                    spawnSparks(pk.x, pk.y, 15, puColors[pk.subtype]);
                    S.particles.push({ x: pk.x, y: pk.y, life: 0.3, maxLife: 0.3, type: 'shockwave', radius: 0, maxRadius: 80, ...hexToRgb(puColors[pk.subtype]) });
                    set('shakeMag', Math.max(S.shakeMag, 4));
                    set('chromatic', 0.15);
                    break;
            }
        }
    }

    // Airdrop collection
    for (let ad of S.airdrops) {
        if (ad.collected || !ad.landed) continue;
        let dx = p.x - ad.x, dy = p.y - ad.y;
        if (Math.sqrt(dx * dx + dy * dy) < 24) {
            ad.collected = true;
            p.hp = Math.min(p.maxHp, p.hp + 30);
            p.armor = Math.min(p.maxArmor, p.armor + 20);
            let wIdx = 1 + Math.floor(Math.random() * 5);
            p.ammo[wIdx] = Math.min(weapons[wIdx].ammo, p.ammo[wIdx] + Math.floor(weapons[wIdx].ammo * 0.25));
            let puTypes = ['speed', 'damage', 'shield'];
            let puType = puTypes[Math.floor(Math.random() * 3)];
            S.pickups.push({ x: ad.x, y: ad.y, type: 'powerup', subtype: puType, collected: false });
            addKillFeed('SUPPLY CRATE OPENED');
            spawnSparks(ad.x, ad.y, 12, '#fd0');
            S.particles.push({ x: ad.x, y: ad.y, life: 0.2, maxLife: 0.2, type: 'flash', radius: 30, r: 255, g: 220, b: 80 });
            set('shakeMag', Math.max(S.shakeMag, 3));
        }
    }

    // Invulnerability
    if (p.invuln > 0) p.invuln -= dt;

    // Toxic pool damage to player
    let inToxic = false;
    for (let tp of S.toxicPools) {
        let tdx = p.x - tp.x, tdy = p.y - tp.y;
        if (Math.sqrt(tdx * tdx + tdy * tdy) < tp.radius) {
            inToxic = true;
            p.toxicDmgAccum += 5 * dt;
            if (p.toxicDmgAccum >= 1) {
                let wholeDmg = Math.floor(p.toxicDmgAccum);
                p.toxicDmgAccum -= wholeDmg;
                damagePlayer(p, wholeDmg, tp.x, tp.y);
            }
            if (Math.random() < 0.3) {
                let pp = particlePool.get();
                pp.x = p.x + (Math.random() - 0.5) * 8;
                pp.y = p.y + (Math.random() - 0.5) * 8;
                pp.vx = (Math.random() - 0.5) * 15; pp.vy = -20 - Math.random() * 20;
                pp.life = 0.4 + Math.random() * 0.3; pp.maxLife = pp.life;
                pp.r = 50; pp.g = 255; pp.b = 50; pp.size = 1.5; pp.grav = false; pp.type = 'spark';
            }
        }
    }
    if (!inToxic) p.toxicDmgAccum = 0;

    // Toxic footprint timer
    if (inToxic) {
        p.toxicFootprintTimer = 5;
    } else if (p.toxicFootprintTimer > 0) {
        p.toxicFootprintTimer = Math.max(0, p.toxicFootprintTimer - dt);
    }

    // Room entry notification
    let ptx = Math.floor(p.x / T), pty = Math.floor(p.y / T);
    let curRoom = S.rooms.find(r => ptx >= r.x && ptx < r.x + r.w && pty >= r.y && pty < r.y + r.h);
    if (curRoom && curRoom !== S.lastRoom) {
        set('lastRoom', curRoom);
        let names = ['SPAWN BAY', 'EXIT TUNNEL', 'SERVER ROOM', 'ARMORY', 'STORAGE', 'BOSS CHAMBER', 'SECTOR'];
        set('roomAlert', names[curRoom.type]);
        set('roomAlertTimer', 2);
        if (curRoom.type === ROOM_BOSS || curRoom.type === ROOM_SERVER || curRoom.type === ROOM_ARMORY) {
            set('roomFlashName', names[curRoom.type]);
            set('roomFlashTimer', 1.2);
            set('roomFlashImportant', true);
        }
        if (curRoom.type === ROOM_BOSS && curRoom !== S.bossIntroRoom) {
            set('bossIntroTimer', 2.5);
            set('bossIntroRoom', curRoom);
            set('shakeMag', Math.max(S.shakeMag, 5));
            set('chromatic', Math.max(S.chromatic, 0.3));
        }
        if ((curRoom.type === ROOM_BOSS || curRoom.type === ROOM_SERVER) && !S.alarmActive) {
            set('alarmActive', true);
            set('alarmTimer', 15);
            addKillFeed('FACILITY ALARM TRIGGERED');
            set('shakeMag', Math.max(S.shakeMag, 3));
            set('chromatic', 0.1);
            for (let ae of S.enemies) { if (ae.alive) { ae.alert = true; ae.alertTimer = 15; } }
        }
    }
    if (S.roomAlertTimer > 0) set('roomAlertTimer', S.roomAlertTimer - dt);

    // Footstep dust
    if ((mx !== 0 || my !== 0) && Math.random() < (sprinting ? 0.3 : 0.1)) {
        let pp = particlePool.get();
        pp.x = p.x + (Math.random() - 0.5) * 6;
        pp.y = p.y + (Math.random() - 0.5) * 6;
        pp.vx = (Math.random() - 0.5) * 15; pp.vy = (Math.random() - 0.5) * 15;
        pp.life = 0.3 + Math.random() * 0.2; pp.maxLife = pp.life;
        pp.r = 120; pp.g = 115; pp.b = 100;
        pp.size = 1 + Math.random(); pp.grav = false; pp.type = 'spark';
    }

    // Explored map reveal
    let revealR = 4;
    for (let ry = pty - revealR; ry <= pty + revealR; ry++) {
        for (let rx = ptx - revealR; rx <= ptx + revealR; rx++) {
            if (rx >= 0 && rx < S.mapW && ry >= 0 && ry < S.mapH) {
                S.explored[ry * S.mapW + rx] = true;
            }
        }
    }
}

// ============================================================
// Main Update Loop
// ============================================================
function update(dt) {
    if (S.state !== ST_PLAY) return;
    // Poll gamepads first so pause/hot-join/weapon-switch land this frame.
    // (No-op when there is no pad / no Gamepad API.)
    updateGamepads(dt);
    set('gameTime', S.gameTime + dt);
    set('totalTime', S.totalTime + dt);

    // Cinematic timers
    if (S.introTimer > 0) set('introTimer', S.introTimer - dt);
    if (S.cinematicTimer > 0) set('cinematicTimer', S.cinematicTimer - dt);
    if (S.roomFlashTimer > 0) set('roomFlashTimer', S.roomFlashTimer - dt);
    if (S.bossIntroTimer > 0) set('bossIntroTimer', S.bossIntroTimer - dt);

    // Players
    for (const p of S.players) updatePlayer(p, dt);

    // Tutorial beat sequencer — evaluates the active beat against real player
    // actions and advances. No-op outside the TRAINING flow.
    if (S.tutorial) updateTutorial(dt);

    // Co-op: advance bleed-out timers, complete held revives, gate game-over.
    // No-op in single-player (no downed players are ever produced).
    reviveTick(dt);

    // Enemies
    updateEnemies(dt);

    // Projectiles
    updateProjectiles(dt);

    // Barrels (chain-reaction tick)
    updateBarrels(dt);

    // World systems (countdown, airdrops, powerups, alarm, collapse, flicker)
    updateWorldSystems(dt);

    // Particles
    spawnAtmospheric();
    updateParticles(dt);

    // Camera
    updateCamera(dt);
}

// ============================================================
// Game Loop
// ============================================================
let lastTime = 0;

function gameLoop(timestamp) {
    let dt = (timestamp - lastTime) / 1000;
    lastTime = timestamp;
    if (dt > 0.1) dt = 0.1; // cap delta

    // Hit stop: near-freeze on kill for punch feel
    if (S.hitStopTimer > 0) {
        set('hitStopTimer', S.hitStopTimer - dt);
        dt *= 0.05;
    }

    // Last-kill slow-mo
    if (S.lastKillSlowMo > 0) {
        set('lastKillSlowMo', S.lastKillSlowMo - dt);
        if (S.lastKillSlowMo <= 0) {
            set('lastKillSlowMo', 0);
            set('gameSpeed', 1);
        }
        dt *= S.gameSpeed;
    }

    if (S.state === ST_MENU) {
        updateGamepads(dt); // menu focus + A/Start confirm via gamepad
        set('gameTime', S.gameTime + dt);
        render();
    } else if (S.state === ST_PLAY) {
        update(dt);
        render();
    } else if (S.state === ST_PAUSE) {
        updateGamepads(dt); // pad Start resumes from pause
        render();
    }

    requestAnimationFrame(gameLoop);
}

// ============================================================
// Bootstrap
// ============================================================
setupInput();
setupGamepads();
requestAnimationFrame(ts => {
    lastTime = ts;
    requestAnimationFrame(gameLoop);
});
