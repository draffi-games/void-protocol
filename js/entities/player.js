// VOID PROTOCOL — Player Initialization

import { T, ROOM_START } from '../core/constants.js';
import { rooms, set } from '../core/state.js';

// Build a single player object. Spine-owned factory — the ONE place a
// player is constructed. Returns the existing per-player fields PLUS the
// canonical co-op fields (id, input, accent/accentRGB, downed model) and
// the cosmetic timers that used to live as module-level globals in state.js
// (now per-player so two players don't share one cadence).
//   x, y           — spawn position (already includes any per-id offset)
//   id             — player slot index (0 = P1)
//   input          — input source (kbm or pad); null until wired by P1-T3
//   accent         — tint hex string  (P1 = '#0af', current teal)
//   accentRGB      — tint [r,g,b]     (P1 = [0,170,255], current teal)
export function makePlayer(x, y, { id = 0, input = null, accent = '#0af', accentRGB = [0, 170, 255] } = {}) {
    return {
        // --- existing fields (preserved exactly) ---
        x: x,
        y: y,
        angle: 0,
        hp: 100, maxHp: 100,
        armor: 0, maxArmor: 100,
        stamina: 100, maxStamina: 100,
        spd: 150,
        sprintMul: 1.8,
        curWeapon: 0,
        ammo: [Infinity, 0, 0, 0, 0, 0],
        weaponCD: 0,
        keycards: { blue: false, red: false, gold: false },
        size: 12,
        alive: true,
        invuln: 1.5, // brief spawn invulnerability
        recoilOffset: 0, // weapon recoil bob (kicks back on shoot, decays)
        muzzleFlash: 0, // bright starburst timer at muzzle
        // --- canonical co-op fields ---
        id: id,
        input: input,                 // per-player input source (NOT inputSource)
        accent: accent,               // per-player tint hex
        accentRGB: accentRGB,         // per-player tint [r,g,b]
        downed: false,                // downed/revive model (inert until P1-T4/T5)
        downedTimer: 0,
        reviveProgress: 0,
        // --- per-player cosmetics (moved IN from state.js globals) ---
        playerTrail: [],
        sprintDustTimer: 0,
        footprintTimer: 0,
        toxicFootprintTimer: 0,
        toxicDmgAccum: 0,
        lastHitAngle: 0,
        lastHitTimer: 0,
        // --- velocity gait + per-player footstep cadence ---
        moveCycle: 0,
        lastX: x,
        lastY: y,
        stepTimer: 0
    };
}

// Build S.players from a list of configs and re-point the `player` alias.
// Spawns every player from ROOM_START, applying a per-id horizontal offset
// (+24px for P2) so two players don't stack on the same tile.
export function initPlayers(configs) {
    let sr = rooms.find(r => r.type === ROOM_START) || rooms[0];
    let baseX = sr.cx * T + T / 2;
    let baseY = sr.cy * T + T / 2;
    let list = configs.map((cfg, i) => {
        let id = cfg.id != null ? cfg.id : i;
        let offset = id === 0 ? 0 : 24; // P2 spawns +24px to the right
        return makePlayer(baseX + offset, baseY, { ...cfg, id });
    });
    set('players', list); // re-points the `player` alias to list[0]
}

// Back-compat wrapper: single-player init. Byte-identical spawn to today —
// P1 at ROOM_START center, current teal accent, no offset.
export function initPlayer() {
    initPlayers([{ id: 0, accent: '#0af', accentRGB: [0, 170, 255] }]);
}
