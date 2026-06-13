// VOID PROTOCOL — Tutorial Beat Sequencer (TRAINING flow)
//
// Drives the 8 onboarding beats over the FIXED training level (level/tutorial.js).
// Each beat advances ONLY when the player performs the REAL action through the
// REAL game systems — there is NO new input.js hook. The sequencer polls live
// shared state + the player object each frame and compares against a
// sequencer-local `prev` snapshot, so detection is fully passive:
//
//   (1) MOVE          — player displaced from spawn (WASD / left stick)
//   (2) SPRINT        — stamina dropped while moving (Shift / L3)
//   (3) SHOOT DUMMY   — the inert tutorialDummy took damage (aim + fire)
//   (4) SWITCH WEAPON — curWeapon changed to a usable 2nd weapon (owned)
//   (5) PICK UP AMMO  — an 'ammo' pickup was collected (the game has no reload)
//   (6) HACK TERMINAL — S.terminalHacked flipped true (interact ramp)
//   (7) KEYCARD+DOOR  — blue keycard owned AND player crossed past the blue door
//   (8) REACH EXIT    — state === ST_WIN (winLevel fired from the real exit)
//
// Every beat's prompt copy also teaches the GOAL: you are an expendable VOID
// operative escaping Helix Station before the scuttle countdown burns it.
//
// renderTutorial() draws the active beat prompt with a device-aware glyph
// (keyboard/mouse vs gamepad, via getLastInputDevice()), a SKIP hint, the GOAL
// banner, and the confirm flash — reusing the existing HUD prompt visual style.

import * as S from '../core/state.js';
import { set } from '../core/state.js';
import { ST_PLAY, ST_WIN, T, TILE_DOOR_B } from '../core/constants.js';
import { W, H } from '../core/canvas.js';
import { SFX } from '../audio/sfx.js';
import { getLastInputDevice } from '../core/input.js';

// GOAL copy (from story.json — HELIX / escape before the countdown).
const GOAL_TITLE = 'OBJECTIVE: ESCAPE HELIX STATION';
const GOAL_SUB = 'Override the sector, then ride the scuttle-clock out — or burn on it.';

// Sequencer-local previous-frame snapshot. Reset every initTutorial().
let prev = null;
// Cached reference to the dummy + its baseline hp (for the SHOOT beat).
let dummyRef = null;
let dummyBaseHp = 0;
// The blue-door world X (for the KEYCARD+DOOR beat), resolved at init.
let blueDoorWorldX = null;

// --- Beat definitions ------------------------------------------------------
// Each beat is a standalone fn returning { id, glyphKbm, glyphPad, copy, done() }.
// done(p) returns true when the REAL action is detected this frame. The copy
// always carries a beat of the escape GOAL so the player learns the why.

function beatMove() {
  return {
    id: 'MOVE',
    kbm: 'W A S D', pad: 'LEFT STICK',
    copy: 'MOVE — punch inward through the facility.',
    done(p) {
      // Displaced from spawn by a meaningful margin.
      let dx = p.x - prev.spawnX, dy = p.y - prev.spawnY;
      return (dx * dx + dy * dy) > (T * 1.2) * (T * 1.2);
    }
  };
}

function beatSprint() {
  return {
    id: 'SPRINT',
    kbm: 'SHIFT', pad: 'L3 (PRESS STICK)',
    copy: 'SPRINT — outrun what HELIX sends after you.',
    done(p) {
      // Stamina dropped this frame => sprinting while moving (real sprint path).
      return p.stamina < prev.stamina - 0.01;
    }
  };
}

function beatShoot() {
  return {
    id: 'SHOOT',
    kbm: 'AIM + CLICK', pad: 'RIGHT STICK + RT',
    copy: 'AIM & FIRE — drop the rogue unit ahead.',
    done() {
      // The inert dummy took damage from real player fire (hp below baseline).
      return dummyRef && dummyRef.hp < dummyBaseHp;
    }
  };
}

function beatSwitch() {
  return {
    id: 'SWITCH',
    kbm: 'Q / SCROLL / 1-6', pad: 'LB / RB',
    copy: 'SWITCH WEAPON — pick up the SMG, then cycle to it.',
    done(p) {
      // Require a DELIBERATE switch: the held weapon differs from the beat-4
      // baseline snapshot AND is usable (ammo > 0; pistol slot 0 is Infinity).
      // This is softlock-proof regardless of pickup order:
      //   - entered beat 4 on the pistol (curWeapon 0) → grabbing+equipping the
      //     SMG (or cycling to it) flips curWeapon ≠ snapshot → done.
      //   - entered beat 4 already holding the SMG (auto-equipped during the
      //     SHOOT beat) → cycling back to the pistol (always usable) flips
      //     curWeapon ≠ snapshot → done.
      // Gated on owning ≥2 usable weapons so a no-2nd-weapon state can't pass.
      if (!ownsTwoUsable(p)) return false;
      return p.curWeapon !== prev.curWeapon && p.ammo[p.curWeapon] > 0;
    }
  };
}

// True when the player owns at least two USABLE weapons — the pistol (slot 0,
// Infinity ammo) plus any other slot with ammo > 0. Used by the SWITCH beat so
// a real switch is always possible before it can complete.
function ownsTwoUsable(p) {
  let n = 1; // pistol slot 0 is always usable
  for (let i = 1; i < p.ammo.length; i++) { if (p.ammo[i] > 0) { n++; break; } }
  return n >= 2;
}

function beatAmmo() {
  return {
    id: 'AMMO',
    kbm: 'WALK OVER AMMO', pad: 'WALK OVER AMMO',
    copy: 'PICK UP AMMO — no reload here; resupply from the floor.',
    done(p) {
      // An ammo pickup was collected: total carried ammo rose this frame.
      return ammoTotal(p) > prev.ammoTotal;
    }
  };
}

function beatHack() {
  return {
    id: 'HACK',
    kbm: 'HOLD E', pad: 'HOLD A',
    copy: 'HACK THE TERMINAL — force the sector override to open the evac route.',
    done() {
      return S.terminalHacked === true;
    }
  };
}

function beatKeycard() {
  return {
    id: 'KEYCARD',
    kbm: 'GRAB CARD · WALK', pad: 'GRAB CARD · WALK',
    copy: 'GRAB THE BLUE KEYCARD — then push through the blue clearance door.',
    done(p) {
      if (!p.keycards.blue) return false;
      // Crossed PAST the blue door toward the exit (door is left of the exit room).
      return blueDoorWorldX !== null && p.x > blueDoorWorldX + T * 0.5;
    }
  };
}

function beatExit() {
  return {
    id: 'EXIT',
    kbm: 'HOLD E AT EXIT', pad: 'HOLD A AT EXIT',
    copy: 'REACH THE EXIT — ride the clock out before Helix seals it.',
    done() {
      // winLevel() already fired from the real exit interaction.
      return S.state === ST_WIN;
    }
  };
}

const BEATS = [beatMove, beatSprint, beatShoot, beatSwitch, beatAmmo, beatHack, beatKeycard, beatExit];

// Sum of carried ammo across finite slots (Infinity pistol slot excluded).
function ammoTotal(p) {
  let t = 0;
  for (let i = 1; i < p.ammo.length; i++) { if (isFinite(p.ammo[i])) t += p.ammo[i]; }
  return t;
}

// Build the prev snapshot from the live player/state — call after each advance.
function snapshot(p) {
  prev = {
    spawnX: prev ? prev.spawnX : p.x,
    spawnY: prev ? prev.spawnY : p.y,
    stamina: p.stamina,
    curWeapon: p.curWeapon,
    ammoTotal: ammoTotal(p),
  };
}

// ============================================================
// Public API (wired in main.js: initTutorial / updateTutorial; renderer calls
// renderTutorial after renderHUD).
// ============================================================

// initTutorial — reset the sequencer, snapshot a baseline of the relevant
// player/state values, and surface the GOAL intro via the existing introTimer.
export function initTutorial() {
  set('tutorialStep', 0);
  set('tutorialBeatFlash', 0);
  window.__skipTut = false;

  const p = S.player;
  // Baseline snapshot. spawnX/Y seed the MOVE beat; the rest seed edge checks.
  prev = null; // force snapshot() to capture spawn as the origin
  snapshot(p);
  prev.spawnX = p.x;
  prev.spawnY = p.y;

  // Cache the dummy + its baseline hp for the SHOOT beat (object persists in
  // S.enemies even after death, so reading .hp stays valid).
  dummyRef = S.enemies.find(e => e.tutorialDummy) || null;
  dummyBaseHp = dummyRef ? dummyRef.hp : 0;

  // Resolve the blue-door world X for the KEYCARD beat by scanning the map.
  blueDoorWorldX = null;
  for (let i = 0; i < S.map.length; i++) {
    if (S.map[i] === TILE_DOOR_B) {
      let tx = i % S.mapW;
      blueDoorWorldX = tx * T + T / 2;
      break;
    }
  }

  // GOAL intro: lean on the level-intro timer so the banner shows on entry.
  set('introTimer', Math.max(S.introTimer, 2.5));
}

// updateTutorial(dt) — evaluate the current beat against the prev snapshot; on
// completion advance the step, play a confirm SFX, and set tutorialBeatFlash.
// Early-returns when not in play (paused / dead / win panel showing).
export function updateTutorial(dt) {
  // SKIP: jump straight to the done panel via the SAME path as beat 8. This is
  // also checked here (in addition to the direct window.skipTutorial call) so a
  // skip raised mid-PLAY is honoured even if the panel path is bypassed.
  if (window.__skipTut) {
    window.__skipTut = false;
    finishTutorial();
    return;
  }

  if (S.tutorialBeatFlash > 0) set('tutorialBeatFlash', Math.max(0, S.tutorialBeatFlash - dt));

  if (S.state !== ST_PLAY) return;

  const p = S.player;
  if (!p || !p.alive) return;

  let step = S.tutorialStep;
  if (step >= BEATS.length) return;

  const beat = BEATS[step]();
  if (beat.done(p)) {
    // Advance.
    if (step >= BEATS.length - 1) {
      // Last beat (EXIT) — winLevel already showed the done panel via panels.js.
      set('tutorialStep', step + 1);
      return;
    }
    set('tutorialStep', step + 1);
    set('tutorialBeatFlash', 0.7);
    SFX.pickup(); // confirm SFX (reuse the bright pickup blip)
    // Re-baseline edge values for the new beat so prior frames don't trip it.
    snapshot(p);
  }
}

// Shared finish path (SKIP). Mirrors how beat 8 ends a run: flip to ST_WIN and
// show the done panel. winLevel() in panels.js routes tutorial wins to the done
// panel too, but SKIP can fire from any beat, so do it directly here (cycle-free
// — uses the window bridge, not a panels.js import).
function finishTutorial() {
  set('tutorialStep', BEATS.length);
  set('state', ST_WIN);
  if (typeof window.showPanel === 'function') window.showPanel('tutorialDonePanel');
}

// renderTutorial(ctx) — draw the GOAL banner, the active beat prompt with a
// device-aware glyph + SKIP hint, and the confirm flash. Reuses the HUD prompt
// visual idiom (dark pill + monospace text). Called AFTER renderHUD.
export function renderTutorial(ctx) {
  if (!S.tutorial) return;
  if (S.state !== ST_PLAY) return;

  ctx.save();
  ctx.textAlign = 'center';

  // --- GOAL banner (top-center, under the HUD objective strip) ---
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(W / 2 - 240, 78, 480, 30);
  ctx.fillStyle = '#0df';
  ctx.font = 'bold 12px monospace';
  ctx.fillText(GOAL_TITLE, W / 2, 92);
  ctx.fillStyle = 'rgba(180,230,255,0.8)';
  ctx.font = '10px monospace';
  ctx.fillText(GOAL_SUB, W / 2, 104);
  ctx.globalAlpha = 1;

  let step = S.tutorialStep;

  // Confirm flash (brief green "STEP COMPLETE" pulse on advance).
  if (S.tutorialBeatFlash > 0) {
    let a = Math.min(1, S.tutorialBeatFlash / 0.7);
    ctx.globalAlpha = a;
    ctx.fillStyle = '#0f0';
    ctx.font = 'bold 16px monospace';
    ctx.fillText('✓ STEP COMPLETE', W / 2, H / 2 - 70);
    ctx.globalAlpha = 1;
  }

  // Active beat prompt (bottom-center pill — same idiom as the HUD hack/exit
  // prompts). When all beats are done there is nothing left to prompt.
  if (step < BEATS.length) {
    const beat = BEATS[step]();
    const device = getLastInputDevice(); // 'keyboard' | 'mouse' | 'gamepad'
    const usePad = device === 'gamepad';
    const glyph = usePad ? beat.pad : beat.kbm;

    let py = H - 110;
    let pulse = 0.6 + Math.sin(S.gameTime * 4) * 0.2;

    // Step counter + title row.
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(W / 2 - 200, py, 400, 52);
    ctx.strokeStyle = 'rgba(0,221,255,0.4)';
    ctx.lineWidth = 1;
    ctx.strokeRect(W / 2 - 200, py, 400, 52);

    ctx.fillStyle = '#0df';
    ctx.font = 'bold 10px monospace';
    ctx.fillText('TRAINING  ' + (step + 1) + ' / ' + BEATS.length, W / 2, py + 14);

    // Prompt copy (teaches the action + the GOAL).
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 12px monospace';
    ctx.fillText(beat.copy, W / 2, py + 30);

    // Device-aware glyph (the actual control to use), pulsing.
    ctx.globalAlpha = pulse;
    ctx.fillStyle = usePad ? '#ffb030' : '#7fe0ff';
    ctx.font = 'bold 13px monospace';
    ctx.fillText('[ ' + glyph + ' ]', W / 2, py + 46);
    ctx.globalAlpha = 1;

    // SKIP hint (bottom edge).
    ctx.fillStyle = 'rgba(150,170,190,0.6)';
    ctx.font = '9px monospace';
    ctx.fillText('SKIP TRAINING — pause and press SKIP', W / 2, py + 66);
  }

  ctx.restore();
}

// window.skipTutorial — assigned HERE (cycle-free: no panels.js import; uses the
// window.showPanel bridge + set()). Ends training without softlock from ANY
// state. The SKIP button lives on the pause panel, so by the time it's clicked
// the game is PAUSED and the update loop (hence updateTutorial) is NOT running —
// so we finish synchronously here rather than only raising a flag. The flag is
// still set as a backstop for any in-PLAY skip path. Routes through the SAME end
// path as beat 8 (finishTutorial -> ST_WIN -> tutorialDonePanel).
window.skipTutorial = function () {
  if (!S.tutorial) return;
  window.__skipTut = true; // backstop for an in-PLAY skip
  finishTutorial();
};
