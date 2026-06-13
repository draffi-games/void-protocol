// VOID PROTOCOL — Co-op Spine (downed/revive model, all-down game-over, camera framing)
//
// This module owns the multiplayer SEAM that combat.js, camera.js and the
// renderer consume:
//   - the downed/revive lifecycle (killPlayer / reviveTick / checkAllDown)
//   - the nearest-/framing-player queries (nearestLivePlayer / liveFramingPlayers)
//   - the shared auto-framing camera tuning constants (CAM_*)
//
// SINGLE-PLAYER (S.players.length === 1, the default) is byte-identical to
// today by construction: with no teammate able to revive, killPlayer skips the
// downed model entirely and goes straight to alive=false + _gameOver(),
// reproducing the current lose flow exactly. The revive/bleed-out paths only
// ever run when a second player exists.

import { players } from './state.js';

// ========== REVIVE / DOWNED CONSTANTS ==========
// REVIVE_RADIUS mirrors the value in main.js updatePlayer (the revive-hold
// accumulator). Keep them in lockstep.
export const REVIVE_RADIUS = 40;   // how close a teammate must be to revive
export const REVIVE_TIME = 3;      // seconds of held interact to complete a revive
export const REVIVE_HP = 50;       // hp restored to a revived player
export const BLEEDOUT = 10;        // seconds a downed player survives before dying

// ========== CAMERA FRAMING CONSTANTS (consumed by camera.js / P1-T7) ==========
export const CAM_MARGIN = 120;     // world-px padding kept around the framed players
export const CAM_MIN_ZOOM = 0.5;   // never zoom out past this (clamped at 1 on the high end)
export const CAM_LERP = 6;         // camera ease factor (1 - exp(-dt * CAM_LERP))

// ========== LAZY DEPS (mirror combat.js's _setCombatGameOver style) ==========
// gameOver lives in ui/game-flow (panels.js); createEnemy lives in enemies.js.
// Both are injected post-bootstrap to break the circular import, exactly like
// combat.js does for the same two functions.
let _gameOver = null;
export function _setCoopGameOver(fn) { _gameOver = fn; }

let _createEnemy = null;
export function _setCoopCreateEnemy(fn) { _createEnemy = fn; }

// Guards _gameOver against firing twice (a down can land in the same frame as a
// bleed-out tick). Reset by initPlayers/level start via resetCoop().
let _gameOverFired = false;
export function resetCoop() { _gameOverFired = false; }

function fireGameOver() {
    if (_gameOverFired) return;
    _gameOverFired = true;
    if (_gameOver) _gameOver();
}

// ========== PLAYER QUERIES ==========

// True when this player could still be revived by a teammate (i.e. there is at
// least one OTHER player who is alive and not downed). Single-player → false.
function reviveAvailableFor(target) {
    for (const o of players) {
        if (o === target) continue;
        if (o.alive && !o.downed) return true;
    }
    return false;
}

// Nearest standing (alive && !downed) player to a world point. Returns null when
// nobody is standing (callers must null-guard). Single-player → players[0] while
// it is alive/standing.
export function nearestLivePlayer(x, y) {
    let best = null, bestD = Infinity;
    for (const p of players) {
        if (!p.alive || p.downed) continue;
        let dx = p.x - x, dy = p.y - y;
        let d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = p; }
    }
    return best;
}

// Players the camera should keep in frame: alive players, including downed ones
// (a downed player is still framed until they bleed out so a teammate can find
// them). Single-player → [players[0]] while alive.
export function liveFramingPlayers() {
    let out = [];
    for (const p of players) {
        if (p.alive) out.push(p);
    }
    return out;
}

// ========== DOWNED / KILL MODEL ==========

// Take a player to zero. DOWNED MODEL: if a teammate can still revive this
// player, drop into the downed state (bleed-out countdown); otherwise this is a
// real death. When every player is down/dead with no revive possible, fire
// game-over once.
//
// SINGLE-PLAYER: reviveAvailableFor() is false (no teammate), so this is the
// immediate alive=false + _gameOver() path — byte-identical to today.
export function killPlayer(p) {
    if (!p.alive || p.downed) return; // already out

    p.hp = 0;

    if (reviveAvailableFor(p)) {
        // A teammate can save them → go downed, start bleed-out.
        p.downed = true;
        p.downedTimer = BLEEDOUT;
        p.reviveProgress = 0;
    } else {
        // No revive possible → real death.
        p.alive = false;
    }

    checkAllDown();
}

// Game-over gate: only when every player is down or dead AND no revive is
// possible (a downed player with a standing teammate is not "all down" yet).
// Fires _gameOver() at most once per run.
export function checkAllDown() {
    let anyReviveable = false;
    for (const p of players) {
        if (p.alive && !p.downed) return; // someone is still standing → not over
        if (p.downed && reviveAvailableFor(p)) anyReviveable = true;
    }
    if (anyReviveable) return; // a downed player can still be saved
    fireGameOver();
}

// Per-frame co-op tick: advance bleed-out timers, complete revives, and gate
// game-over. NO-OP for single-player (no downed players are ever produced).
// Wired into the update loop alongside the other update* functions.
export function reviveTick(dt) {
    for (const p of players) {
        if (!p.downed) continue;

        // Revive completion (main.js accumulates reviveProgress while a teammate
        // holds interact within REVIVE_RADIUS).
        if (p.reviveProgress >= REVIVE_TIME) {
            p.downed = false;
            p.downedTimer = 0;
            p.reviveProgress = 0;
            p.hp = REVIVE_HP;
            p.invuln = 1.0; // brief grace after standing up
            continue;
        }

        // Bleed-out countdown.
        p.downedTimer -= dt;
        if (p.downedTimer <= 0) {
            p.downed = false;
            p.alive = false;
        }
    }
    checkAllDown();
}
