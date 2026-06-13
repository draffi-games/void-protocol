// VOID PROTOCOL — Input Handling

import { state, showMap, mouseDown, set } from './state.js';
import { ST_PLAY, ST_PAUSE } from './constants.js';
import { W, H } from './canvas.js';
import { weapons } from '../entities/weapons.js';

export const keys = {};
// Internal-only — NOT exported, so no module can capture a stale snapshot of a
// live `let` binding across the module boundary. Consumers read fresh values via
// the getMouseX()/getMouseY() getters below.
let mouseX = 0;
let mouseY = 0;

// One-shot wheel cycle accumulator. The wheel handler adds ±1 per notch; the
// kbm input source consumes and zeroes it on poll(), folding it into
// weaponSwitchEdge so updatePlayer() applies the switch (single consumer).
let wheelDelta = 0;

// Last device used for input — drives device-aware tutorial glyphs.
// 'keyboard' on keydown, 'mouse' on mousemove/mousedown, 'gamepad' when a pad
// button/stick is active this frame (set by gamepad.js via setLastInputDevice).
export let lastInputDevice = 'keyboard';
export function getLastInputDevice() { return lastInputDevice; }
// Setter so other input subsystems (gamepad.js) can report the active device
// without importing the live `let` binding (re-exported primitives don't track).
export function setLastInputDevice(dev) { lastInputDevice = dev; }

// Accessors for modules that need fresh values (since let exports are live bindings
// only within this module — re-exported primitives won't track updates).
export function getMouseX() { return mouseX; }
export function getMouseY() { return mouseY; }

// ============================================================
// Input-source CONTRACT
// ------------------------------------------------------------
// Every input source (keyboard+mouse, gamepad) exposes a poll()
// that returns a frame snapshot with this exact shape. The
// consumer (updatePlayer) reads ONLY these fields — never the raw
// keys{}/mouse globals — so a second source can be swapped in
// per-player without touching the player update logic.
//
//   moveX           number  -1..1 horizontal intent (NOT normalized; consumer normalizes diagonals)
//   moveY           number  -1..1 vertical intent
//   sprint          bool    sprint held this frame
//   fire            bool    fire held this frame (level, not edge)
//   aimMode         string  'cursor' (screen-space point) | 'vector' (absolute world angle)
//   aimAngleAbs     number  absolute aim angle in radians, or null — used only when aimMode==='vector'
//   aimScreenX      number  screen-space aim point X (used when aimMode==='cursor')
//   aimScreenY      number  screen-space aim point Y
//   interact        bool    interact (E) held this frame (level)
//   interactEdge    bool    interact pressed THIS frame (rising edge)
//   weaponSwitchEdge number -1 | 0 | +1 — cycle weapon this frame (Q / wheel etc.)
//   weaponSelect    number  0-based weapon slot requested this frame, or -1 for none
//   pausePressed    bool    pause toggle pressed this frame (Escape rising edge)
//   mapHeld         bool    map view held this frame (Tab)
//   type            string  'kbm' | 'pad'
//   padIndex        number  Gamepad API index, or null for kbm
//   rumble          fn      (ms,weak,strong) => void — no-op for kbm
// ============================================================

// Keyboard + mouse input source. Reports a per-frame contract snapshot from the
// keys{}/getMouseX/getMouseY/mouseDown globals. Edge values (Digit/Q/Escape) are
// computed here against a prevKeys snapshot rather than inside the keydown handler.
export function createKbmInputSource() {
    const prevKeys = {};
    return {
        type: 'kbm',
        padIndex: null,
        rumble() { /* no-op: keyboard+mouse has no rumble */ },
        poll() {
            let moveX = 0, moveY = 0;
            if (keys['KeyW'] || keys['ArrowUp']) moveY = -1;
            if (keys['KeyS'] || keys['ArrowDown']) moveY = 1;
            if (keys['KeyA'] || keys['ArrowLeft']) moveX = -1;
            if (keys['KeyD'] || keys['ArrowRight']) moveX = 1;

            const playing = state === ST_PLAY;

            // Weapon select (1-N): use e.code.startsWith('Digit') equivalent +
            // numeric bounds-check against weapons.length (not lexicographic range).
            let weaponSelect = -1;
            if (playing) {
                for (let i = 0; i < weapons.length; i++) {
                    const code = 'Digit' + (i + 1);
                    if (keys[code] && !prevKeys[code]) { weaponSelect = i; break; }
                }
            }

            // Weapon cycle: Q rising edge (+1) or a queued wheel notch (±1).
            // The wheel accumulator is consumed and zeroed here regardless, so a
            // notch produces exactly one cycle step (no double-switch, no carry).
            let weaponSwitchEdge = 0;
            if (playing && keys['KeyQ'] && !prevKeys['KeyQ']) weaponSwitchEdge = 1;
            else if (playing && wheelDelta !== 0) weaponSwitchEdge = wheelDelta > 0 ? 1 : -1;
            wheelDelta = 0;

            // Interact (E)
            const interact = !!keys['KeyE'];
            const interactEdge = !!keys['KeyE'] && !prevKeys['KeyE'];

            // Pause toggle (Escape rising edge)
            const pausePressed = !!keys['Escape'] && !prevKeys['Escape'];

            // snapshot for next-frame edge detection
            for (const k in prevKeys) prevKeys[k] = false;
            prevKeys['KeyQ'] = !!keys['KeyQ'];
            prevKeys['KeyE'] = !!keys['KeyE'];
            prevKeys['Escape'] = !!keys['Escape'];
            for (let i = 0; i < weapons.length; i++) {
                const code = 'Digit' + (i + 1);
                prevKeys[code] = !!keys[code];
            }

            return {
                moveX, moveY,
                sprint: !!(keys['ShiftLeft'] || keys['ShiftRight']),
                fire: mouseDown,
                aimMode: 'cursor',
                aimAngleAbs: null,
                aimScreenX: getMouseX(),
                aimScreenY: getMouseY(),
                interact,
                interactEdge,
                weaponSwitchEdge,
                weaponSelect,
                pausePressed,
                mapHeld: !!keys['Tab'],
                type: 'kbm',
                padIndex: null,
                rumble: this.rumble,
            };
        },
    };
}

// Zero all held input. Called on every transition out of ST_PLAY (win/death/
// victory/quit) and on fresh starts so a key/mouse held at the instant of a
// state flip cannot stay latched into the next ST_PLAY frame (phantom
// movement / auto-fire / instant re-hack). NOT wired into pause/resume —
// pausing keeps the same playthrough, so a held key must survive unpause.
export function clearInput() {
    for (const k in keys) keys[k] = false;
    set('mouseDown', false);
}

// Declared here so panels.js can import them for onclick handlers
export function pauseGame() {
    if (state !== ST_PLAY) return;
    set('state', ST_PAUSE);
    // showPanel imported lazily to avoid circular dep — called via global bridge
    window._showPanel('pausePanel');
}

export function resumeGame() {
    set('state', ST_PLAY);
    window._showPanel('none');
}

export function setupInput() {
    // Initialize mouse position to screen center
    mouseX = W / 2;
    mouseY = H / 2;

    window.addEventListener('keydown', e => {
        keys[e.code] = true;
        lastInputDevice = 'keyboard';
        if (e.code === 'Tab' || e.code === 'Escape') e.preventDefault();
        if (state === ST_PLAY && e.code === 'Escape') pauseGame();
        if (state === ST_PAUSE && e.code === 'Escape') resumeGame();
        if (e.code === 'Tab' && state === ST_PLAY) set('showMap', true);
        // Weapon select (Digit) / cycle (Q) are NOT mutated here anymore — the
        // kbm input source reports them as weaponSelect / weaponSwitchEdge from
        // keys{}, and updatePlayer() is the single consumer that applies them
        // to players[0]. keydown only records the raw key into keys{} (above).
    });

    window.addEventListener('keyup', e => {
        keys[e.code] = false;
        if (e.code === 'Tab') set('showMap', false);
    });

    window.addEventListener('mousemove', e => { mouseX = e.clientX; mouseY = e.clientY; lastInputDevice = 'mouse'; });
    window.addEventListener('mousedown', e => { if (e.button === 0) { set('mouseDown', true); lastInputDevice = 'mouse'; } });
    window.addEventListener('mouseup', e => { if (e.button === 0) set('mouseDown', false); });
    window.addEventListener('wheel', e => {
        // Wheel no longer mutates curWeapon directly — it queues a one-shot
        // cycle direction that the kbm source folds into weaponSwitchEdge on its
        // next poll(), so updatePlayer() remains the single weapon-switch
        // consumer (no double-switch path).
        if (state === ST_PLAY) wheelDelta += e.deltaY > 0 ? 1 : -1;
    });
    window.addEventListener('contextmenu', e => e.preventDefault());

    // Expose to global scope for HTML onclick handlers
    window.pauseGame = pauseGame;
    window.resumeGame = resumeGame;
}
