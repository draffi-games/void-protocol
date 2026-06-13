// VOID PROTOCOL — Input Handling

import { state, player, showMap, mouseDown, set } from './state.js';
import { ST_PLAY, ST_PAUSE } from './constants.js';
import { W, H } from './canvas.js';
import { weapons } from '../entities/weapons.js';

export const keys = {};
export let mouseX = 0;
export let mouseY = 0;

// Last device used for input — drives device-aware tutorial glyphs.
// 'keyboard' on keydown, 'mouse' on mousemove/mousedown.
export let lastInputDevice = 'keyboard';
export function getLastInputDevice() { return lastInputDevice; }

// Accessors for modules that need fresh values (since let exports are live bindings
// only within this module — re-exported primitives won't track updates).
export function getMouseX() { return mouseX; }
export function getMouseY() { return mouseY; }

function cycleWeapon(dir) {
    let c = player.curWeapon;
    for (let i = 0; i < weapons.length; i++) {
        c = (c + dir + weapons.length) % weapons.length;
        if (c === 0 || player.ammo[c] > 0) { player.curWeapon = c; break; }
    }
}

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
//   rumble          fn      (strong,weak,ms) => void — no-op for kbm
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

            // Weapon cycle (Q rising edge → +1)
            let weaponSwitchEdge = 0;
            if (playing && keys['KeyQ'] && !prevKeys['KeyQ']) weaponSwitchEdge = 1;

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
        // weapon select 1-N
        if (state === ST_PLAY && e.code.startsWith('Digit')) {
            let idx = parseInt(e.code.slice(5), 10) - 1;
            if (idx >= 0 && idx < weapons.length && (idx === 0 || player.ammo[idx] > 0)) player.curWeapon = idx;
        }
        if (state === ST_PLAY && e.code === 'KeyQ') {
            cycleWeapon(1);
        }
    });

    window.addEventListener('keyup', e => {
        keys[e.code] = false;
        if (e.code === 'Tab') set('showMap', false);
    });

    window.addEventListener('mousemove', e => { mouseX = e.clientX; mouseY = e.clientY; lastInputDevice = 'mouse'; });
    window.addEventListener('mousedown', e => { if (e.button === 0) { set('mouseDown', true); lastInputDevice = 'mouse'; } });
    window.addEventListener('mouseup', e => { if (e.button === 0) set('mouseDown', false); });
    window.addEventListener('wheel', e => {
        if (state === ST_PLAY) cycleWeapon(e.deltaY > 0 ? 1 : -1);
    });
    window.addEventListener('contextmenu', e => e.preventDefault());

    // Expose to global scope for HTML onclick handlers
    window.pauseGame = pauseGame;
    window.resumeGame = resumeGame;
}
