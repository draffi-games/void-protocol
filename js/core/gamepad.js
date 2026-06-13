// VOID PROTOCOL — Gamepad Subsystem (W3C 'standard' mapping, pure Gamepad API)
//
// Two surfaces, both driven by updateGamepads(dt) once per frame:
//   - createPadInputSource(padIndex): a per-player input source implementing the
//     SAME contract as createKbmInputSource (see input.js) — left stick move,
//     right stick absolute aim, RT/RB fire, A interact, bumpers/Y weapon cycle,
//     L3 sprint, Start pause, Back map, rumble. Consumed by updatePlayer(p,dt).
//   - menu navigation + hot-join: in ST_MENU we move focus through the active
//     panel's buttons and synthesize .click() on A/Start; in ST_PLAY, Start on an
//     UNBOUND pad hot-joins a P2 (capped at 2 players).
//
// Polling is independent of hit-stop / slow-mo: button/axis level+edge are
// computed from the RAW navigator.getGamepads() snapshot every frame, NOT from
// the scaled dt the game loop passes. With NO pad / no Gamepad API the whole
// thing early-returns and the game is identical to today.

import * as S from './state.js';
import { ST_MENU, ST_PLAY, T } from './constants.js';
import { weapons } from '../entities/weapons.js';
import { makePlayer } from '../entities/player.js';
import { rooms } from './state.js';
import { setLastInputDevice } from './input.js';

// --- W3C 'standard' gamepad button indices ---
const BTN_A = 0;       // bottom face — interact / confirm
const BTN_B = 1;       // right face
const BTN_Y = 3;       // top face — weapon select-cycle
const BTN_LB = 4;      // left bumper — weapon cycle -1
const BTN_RB = 5;      // right bumper — weapon cycle +1 / fire
const BTN_LT = 6;      // left trigger
const BTN_RT = 7;      // right trigger — fire
const BTN_BACK = 8;    // back/select — map
const BTN_START = 9;   // start — pause / P2 join
const BTN_L3 = 10;     // left stick click — sprint
const BTN_DPAD_UP = 12;
const BTN_DPAD_DOWN = 13;

const AX_LX = 0, AX_LY = 1;   // left stick
const AX_RX = 2, AX_RY = 3;   // right stick

const TRIGGER_THRESHOLD = 0.5; // analog trigger considered "pressed" past this
const DZ_MOVE = 0.25;          // left-stick radial deadzone (rescaled past it)
const DZ_AIM = 0.30;           // right-stick radial deadzone for absolute aim

// Per-pad runtime state: previous button-pressed snapshot for edge detection,
// the bound player (or null), and a menu-focus index for menu navigation.
// Keyed by Gamepad API index.
const pads = {};

// Lazy createPadInputSource is wired below; defined later in this file.
// (No injection needed — same module.)

function ensurePadState(index) {
    if (!pads[index]) {
        pads[index] = {
            prev: {},         // prev[btnIndex] = bool pressed last poll
            player: null,     // bound player object, or null (unbound)
            menuIndex: 0,     // current menu-button focus
            menuPrevNav: 0,   // prev frame's menu nav direction (for edge)
        };
    }
    return pads[index];
}

// ============================================================
// Setup: connect/disconnect listeners + registry
// ============================================================
export function setupGamepads() {
    if (typeof window === 'undefined' || !('getGamepads' in navigator)) return;
    window.addEventListener('gamepadconnected', e => {
        ensurePadState(e.gamepad.index);
    });
    window.addEventListener('gamepaddisconnected', e => {
        const st = pads[e.gamepad.index];
        if (st && st.player) {
            // Drop the binding so the pad can be re-claimed; the player object
            // stays in S.players (still rendered/damageable) — disconnect should
            // not vanish a co-op partner mid-fight.
            st.player = null;
        }
        delete pads[e.gamepad.index];
    });
}

// ============================================================
// Per-frame raw poll helpers (independent of game-loop dt scaling)
// ============================================================
function btnPressed(gp, idx) {
    const b = gp.buttons[idx];
    if (!b) return false;
    return typeof b === 'object' ? b.pressed || b.value > TRIGGER_THRESHOLD : b > TRIGGER_THRESHOLD;
}
function btnValue(gp, idx) {
    const b = gp.buttons[idx];
    if (!b) return 0;
    return typeof b === 'object' ? b.value : b;
}
function axis(gp, idx) {
    return gp.axes && gp.axes.length > idx ? gp.axes[idx] : 0;
}

// Radial deadzone: returns scaled [x,y] (magnitude rescaled from deadzone..1)
// or [0,0] inside the deadzone.
function radialDeadzone(x, y, dz) {
    const mag = Math.hypot(x, y);
    if (mag < dz) return [0, 0];
    const scaled = (mag - dz) / (1 - dz);
    return [(x / mag) * scaled, (y / mag) * scaled];
}

// True when this pad shows real intent this frame: any pressed button, or
// either stick pushed out of the move deadzone. Used to flip lastInputDevice to
// 'gamepad' (drives device-aware tutorial glyphs).
function padActive(gp) {
    if (gp.buttons) {
        for (let b = 0; b < gp.buttons.length; b++) if (btnPressed(gp, b)) return true;
    }
    if (Math.hypot(axis(gp, AX_LX), axis(gp, AX_LY)) >= DZ_MOVE) return true;
    if (Math.hypot(axis(gp, AX_RX), axis(gp, AX_RY)) >= DZ_AIM) return true;
    return false;
}

// ============================================================
// Update: poll all pads, drive menu nav / pause / hot-join.
// dt is accepted for signature symmetry with the other update*()s but is NOT
// used for poll math (raw snapshot only) — so hit-stop/slow-mo never alter
// gamepad responsiveness.
// ============================================================
export function updateGamepads(dt) {
    if (typeof navigator === 'undefined' || !('getGamepads' in navigator)) return;
    const gps = navigator.getGamepads ? navigator.getGamepads() : [];
    if (!gps) return;

    for (let i = 0; i < gps.length; i++) {
        const gp = gps[i];
        if (!gp) continue;
        const st = ensurePadState(gp.index);

        // Mark the last-used device as 'gamepad' when this pad is active this
        // frame (any pressed button or a stick out of its deadzone), so
        // getLastInputDevice() can report 'gamepad' and the tutorial shows pad
        // glyphs. Keyboard/mouse handlers flip it back on the next kbd/mouse use.
        if (padActive(gp)) setLastInputDevice('gamepad');

        // Edge: Start rising this frame.
        const startNow = btnPressed(gp, BTN_START);
        const startEdge = startNow && !st.prev[BTN_START];
        const aNow = btnPressed(gp, BTN_A);
        const aEdge = aNow && !st.prev[BTN_A];

        if (S.state === ST_MENU) {
            menuNav(gp, st, aEdge, startEdge);
        } else if (S.state === ST_PLAY) {
            if (st.player) {
                // Bound pad in play: pause on Start (toggles via window bridge).
                if (startEdge) {
                    if (S.state === ST_PLAY && typeof window.pauseGame === 'function') window.pauseGame();
                }
            } else if (startEdge) {
                // Hot-join: Start on an UNBOUND pad spawns a P2 (cap at 2).
                tryHotJoin(gp.index, st);
            }
        } else if (S.state === ST_PAUSE) {
            // Bound pad resumes on Start while paused.
            if (st.player && startEdge && typeof window.resumeGame === 'function') window.resumeGame();
        }

        // Snapshot prev button state for next-frame edge detection.
        snapshotPrev(gp, st);
    }
}

// Move focus through `.panel.show .btn` and synthesize .click() on A/Start.
function menuNav(gp, st, aEdge, startEdge) {
    const panel = document.querySelector('.panel.show');
    if (!panel) return;
    const btns = Array.from(panel.querySelectorAll('.btn'));
    if (btns.length === 0) return;

    // Vertical nav: dpad up/down or left stick Y (edge-triggered).
    let nav = 0;
    if (btnPressed(gp, BTN_DPAD_DOWN) || axis(gp, AX_LY) > 0.5) nav = 1;
    else if (btnPressed(gp, BTN_DPAD_UP) || axis(gp, AX_LY) < -0.5) nav = -1;
    if (nav !== 0 && st.menuPrevNav === 0) {
        st.menuIndex = (st.menuIndex + nav + btns.length) % btns.length;
    }
    st.menuPrevNav = nav;

    // Clamp focus into range (panel may have changed).
    if (st.menuIndex >= btns.length) st.menuIndex = 0;
    btns.forEach((b, i) => { if (i === st.menuIndex) b.focus(); });

    // Confirm on A or Start.
    if (aEdge || startEdge) {
        const target = btns[st.menuIndex] || btns[0];
        if (target) target.click();
    }
}

// Hot-join a second player on slot id 1 with the P2 accent.
function tryHotJoin(padIndex, st) {
    if (S.tutorial) return; // TRAINING is a P1-only flow — no hot-join
    if (S.players.length >= 2) return; // cap at 2
    // Spawn P2 near P1 (or a start room) with the P2 accent + a fresh pad source.
    const p1 = S.players[0];
    let sx, sy;
    if (p1) { sx = p1.x + 24; sy = p1.y; }
    else {
        const sr = rooms[0];
        sx = sr ? sr.cx * T + T / 2 : 0;
        sy = sr ? sr.cy * T + T / 2 : 0;
    }
    const p2 = makePlayer(sx, sy, {
        id: 1,
        input: createPadInputSource(padIndex),
        accent: '#ffb030',
        accentRGB: [255, 176, 48],
    });
    // Match the per-level starting ammo P1 received (so a late join isn't gimped).
    if (S.level >= 2) { p2.ammo[1] = 100; p2.ammo[2] = 12; }
    if (S.level >= 3) { p2.ammo[3] = 30; p2.ammo[4] = 80; }
    // Inherit P1's already-collected keycards so a late joiner can pass doors
    // whose tier was already opened before they joined (keycards are facility-wide).
    if (p1) p2.keycards = { ...p1.keycards };
    // Re-set the container so the `player` alias is re-pointed to players[0] (P1).
    S.set('players', [...S.players, p2]);
    st.player = p2;
}

function snapshotPrev(gp, st) {
    for (let b = 0; b < gp.buttons.length; b++) st.prev[b] = btnPressed(gp, b);
}

// ============================================================
// Per-player gamepad input source — implements the input-source contract.
// ------------------------------------------------------------
// Mirrors createKbmInputSource() in input.js field-for-field. Each poll()
// reads the live gamepad for THIS padIndex and returns a frame snapshot. Edge
// values (interact, pause, weapon cycle/select) are computed against a private
// prev snapshot — independent of the menu/hot-join prev tracked above.
// ============================================================
export function createPadInputSource(padIndex) {
    const prev = {};
    const getGp = () => {
        if (typeof navigator === 'undefined' || !navigator.getGamepads) return null;
        const gps = navigator.getGamepads();
        return gps ? gps[padIndex] || null : null;
    };

    // Rumble via the standard vibrationActuator.playEffect, guarded by a
    // feature-detect so it is a safe no-op where unsupported.
    const rumble = (ms, weak, strong) => {
        const gp = getGp();
        if (!gp) return;
        const act = gp.vibrationActuator;
        if (act && typeof act.playEffect === 'function') {
            try {
                act.playEffect('dual-rumble', {
                    duration: ms,
                    strongMagnitude: strong,
                    weakMagnitude: weak,
                });
            } catch (e) { /* no-op: actuator rejected the effect */ }
        }
    };

    return {
        type: 'pad',
        padIndex,
        rumble,
        poll() {
            const gp = getGp();
            if (!gp) {
                // Pad vanished between frames — return a neutral snapshot.
                return {
                    moveX: 0, moveY: 0, sprint: false, fire: false,
                    aimMode: 'vector', aimAngleAbs: null, aimScreenX: 0, aimScreenY: 0,
                    interact: false, interactEdge: false,
                    weaponSwitchEdge: 0, weaponSelect: -1,
                    pausePressed: false, mapHeld: false,
                    type: 'pad', padIndex, rumble,
                };
            }

            // Move: left stick with radial deadzone, rescaled past it.
            const [mvX, mvY] = radialDeadzone(axis(gp, AX_LX), axis(gp, AX_LY), DZ_MOVE);

            // Aim: right stick absolute world angle. Inside deadzone → null
            // (consumer keeps last angle / centered = keep last).
            const [aimX, aimY] = radialDeadzone(axis(gp, AX_RX), axis(gp, AX_RY), DZ_AIM);
            const aimAngleAbs = (aimX !== 0 || aimY !== 0) ? Math.atan2(aimY, aimX) : null;

            // Fire: RT or RB.
            const fire = btnPressed(gp, BTN_RT) || btnPressed(gp, BTN_RB);

            // Interact: A (held + rising edge).
            const aHeld = btnPressed(gp, BTN_A);
            const interact = aHeld;
            const interactEdge = aHeld && !prev[BTN_A];

            // Weapon cycle: LB (-1) / RB (+1) rising edge. RB also fires, but the
            // cycle is edge-only so a held RB fires continuously without spinning
            // weapons. (RB doubles as fire by design; the bumper cycle is the LB
            // partner. To keep RB primarily fire, weapon cycle +1 is LB->RB pair:
            // LB cycles down, RB cycles up on the rising edge.)
            let weaponSwitchEdge = 0;
            const lbEdge = btnPressed(gp, BTN_LB) && !prev[BTN_LB];
            const rbEdge = btnPressed(gp, BTN_RB) && !prev[BTN_RB];
            if (lbEdge) weaponSwitchEdge = -1;
            else if (rbEdge) weaponSwitchEdge = 1;

            // Weapon select-cycle: Y rising edge also advances (+1), same as a
            // "next weapon" tap. weaponSelect stays -1 (pad has no numeric row);
            // Y is folded into the cycle edge.
            const yEdge = btnPressed(gp, BTN_Y) && !prev[BTN_Y];
            if (weaponSwitchEdge === 0 && yEdge) weaponSwitchEdge = 1;
            const weaponSelect = -1;

            // Sprint: L3 (left stick click).
            const sprint = btnPressed(gp, BTN_L3);

            // Pause: Start rising edge (consumer-facing; menu/hot-join handle
            // their own Start in updateGamepads).
            const startHeld = btnPressed(gp, BTN_START);
            const pausePressed = startHeld && !prev[BTN_START];

            // Map: Back held.
            const mapHeld = btnPressed(gp, BTN_BACK);

            // Snapshot prev for next-frame edges.
            prev[BTN_A] = aHeld;
            prev[BTN_LB] = btnPressed(gp, BTN_LB);
            prev[BTN_RB] = btnPressed(gp, BTN_RB);
            prev[BTN_Y] = btnPressed(gp, BTN_Y);
            prev[BTN_START] = startHeld;

            return {
                moveX: mvX, moveY: mvY,
                sprint,
                fire,
                aimMode: 'vector',
                aimAngleAbs,
                aimScreenX: 0,
                aimScreenY: 0,
                interact,
                interactEdge,
                weaponSwitchEdge,
                weaponSelect,
                pausePressed,
                mapHeld,
                type: 'pad',
                padIndex,
                rumble,
            };
        },
    };
}
