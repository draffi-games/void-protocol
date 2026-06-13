// VOID PROTOCOL — Tutorial (TRAINING) Level
//
// A FIXED, fully deterministic 5-room training layout. Unlike generator.js this
// uses NO Math.random — TRAINING loads the exact same facility every time so the
// beat sequencer (systems/tutorial.js) can rely on stable room/pickup/terminal
// positions. It writes the SAME shared-state keys generateLevel writes so every
// downstream consumer (winLevel HP%/explored math, HUD objective, lighting,
// collision) works unchanged:
//   mapW mapH map explored floorDetail rooms decals pickups enemies
//   barrels toxicPools collapseWalls secretWalls airdrops
//
// Layout is an L of five rooms — START -> PATROL -> SERVER -> (blue door) -> EXIT.
// The BLUE keycard sits in an open alcove that is reachable BEFORE the blue door
// (no deadlock). The single enemy is an inert tutorialDummy Scout (alert=false);
// the enemies.js per-enemy guard keeps it from ever moving/aggroing, but it still
// takes player fire normally (beat 3).

import {
  TILE_VOID, TILE_WALL, TILE_FLOOR, TILE_FLOOR2, TILE_FLOOR3,
  TILE_DOOR_B, TILE_TERMINAL, TILE_EXIT,
  ROOM_START, ROOM_EXIT, ROOM_SERVER, ROOM_PATROL,
  EN_SCOUT, DIFF
} from '../core/constants.js';
import * as S from '../core/state.js';
import { set } from '../core/state.js';
import { isFloorTile } from './generator.js';
import { createEnemy } from './rooms.js';

// Tile coords of the training layout (small fixed map). All positions below are
// authored against this grid; nothing here is randomized.
const MW = 64;
const MH = 48;

export function generateTutorial() {
  const mW = MW, mH = MH;
  set('mapW', mW);
  set('mapH', mH);
  set('map', new Array(mW * mH).fill(TILE_VOID));
  // MUST allocate explored (winLevel HP%/clear math divides by explored.length).
  set('explored', new Array(mW * mH).fill(false));
  set('floorDetail', new Array(mW * mH).fill(null));
  set('rooms', []);
  set('decals', []);

  // After set(), S.map / S.rooms / S.floorDetail are live bindings to the arrays.

  // --- Inline private carve helpers (generator.carveCorridor is module-local;
  //     do NOT import it — re-implement the same 3-wide L corridor here). ---
  function carveRoom(rx, ry, rw, rh, variant) {
    for (let yy = ry; yy < ry + rh; yy++) {
      for (let xx = rx; xx < rx + rw; xx++) {
        if (xx > 0 && xx < mW - 1 && yy > 0 && yy < mH - 1) {
          S.map[yy * mW + xx] = variant;
        }
      }
    }
  }
  function carveCorridor(x1, y1, x2, y2) {
    let cx = x1, cy = y1;
    while (cx !== x2) {
      for (let w = -1; w <= 1; w++) {
        let yy = cy + w;
        if (cx >= 1 && cx < mW - 1 && yy >= 1 && yy < mH - 1) {
          if (S.map[yy * mW + cx] === TILE_VOID) S.map[yy * mW + cx] = TILE_FLOOR;
        }
      }
      cx += cx < x2 ? 1 : -1;
    }
    while (cy !== y2) {
      for (let w = -1; w <= 1; w++) {
        let xx = cx + w;
        if (xx >= 1 && xx < mW - 1 && cy >= 1 && cy < mH - 1) {
          if (S.map[cy * mW + xx] === TILE_VOID) S.map[cy * mW + xx] = TILE_FLOOR;
        }
      }
      cy += cy < y2 ? 1 : -1;
    }
  }

  // --- FIXED five-room layout (deterministic) -------------------------------
  // START (left)  -> PATROL (right of start) -> SERVER (right of patrol)
  //   then the SERVER's far wall carries the BLUE door into the EXIT room,
  //   with a small open alcove off the SERVER room holding the BLUE keycard.
  // Helper to register a room (mirrors generator's room object shape).
  function makeRoom(x, y, w, h, type) {
    const r = {
      x, y, w, h,
      cx: x + Math.floor(w / 2), cy: y + Math.floor(h / 2),
      type, connected: true, lightColor: null, enemies: []
    };
    S.rooms.push(r);
    return r;
  }

  const start  = makeRoom(4, 18, 10, 10, ROOM_START);   // index 0
  const patrol = makeRoom(20, 18, 12, 10, ROOM_PATROL); // index 1
  const server = makeRoom(38, 18, 11, 10, ROOM_SERVER); // index 2
  const exit   = makeRoom(53, 18, 8, 10, ROOM_EXIT);    // index 3
  // Keycard alcove — a small open room off the SERVER room, reachable BEFORE
  // the blue door (no deadlock). Sits just above the server room.
  const alcove = makeRoom(40, 6, 7, 7, ROOM_PATROL);    // index 4

  // Room light colors (same palette generateLevel uses).
  for (let r of S.rooms) {
    switch (r.type) {
      case ROOM_SERVER: r.lightColor = 'rgba(0,200,100,0.12)'; break;
      case ROOM_EXIT: r.lightColor = 'rgba(0,220,255,0.11)'; break;
      case ROOM_START: r.lightColor = 'rgba(100,200,255,0.08)'; break;
      default: r.lightColor = 'rgba(80,130,200,0.06)';
    }
  }

  // Carve room floors (fixed variants — no randomness).
  carveRoom(start.x, start.y, start.w, start.h, TILE_FLOOR);
  carveRoom(patrol.x, patrol.y, patrol.w, patrol.h, TILE_FLOOR);
  carveRoom(server.x, server.y, server.w, server.h, TILE_FLOOR3); // server-tinted
  carveRoom(exit.x, exit.y, exit.w, exit.h, TILE_FLOOR);
  carveRoom(alcove.x, alcove.y, alcove.w, alcove.h, TILE_FLOOR2);

  // Connect them in an L/line. The SERVER->EXIT corridor is where the blue door
  // goes; the SERVER->ALCOVE corridor stays open (keycard reachable first).
  carveCorridor(start.cx, start.cy, patrol.cx, patrol.cy);
  carveCorridor(patrol.cx, patrol.cy, server.cx, server.cy);
  carveCorridor(server.cx, server.cy, exit.cx, exit.cy);
  carveCorridor(server.cx, server.y, alcove.cx, alcove.cy); // up into the alcove

  // Build walls around floors (same neighbor scan as generateLevel).
  for (let y = 0; y < mH; y++) {
    for (let x = 0; x < mW; x++) {
      if (isFloorTile(S.map[y * mW + x])) continue;
      let adj = false;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          let nx = x + dx, ny = y + dy;
          if (nx >= 0 && nx < mW && ny >= 0 && ny < mH && isFloorTile(S.map[ny * mW + nx])) adj = true;
        }
      }
      if (adj) S.map[y * mW + x] = TILE_WALL;
    }
  }

  // Terminal in the SERVER room center (HACK target — same tile generateLevel uses).
  S.map[server.cy * mW + server.cx] = TILE_TERMINAL;

  // Exit portal in the EXIT room center.
  S.map[exit.cy * mW + exit.cx] = TILE_EXIT;

  // --- BLUE DOOR (deterministic) --------------------------------------------
  // Place the blue door on the single-tile corridor seam between SERVER and EXIT
  // so the player must own the blue keycard to pass. The SERVER->EXIT corridor
  // ran along server.cy; the seam tile is just outside the server's right wall.
  // Scan that corridor row for the first floor tile that is OUTSIDE both rooms.
  let doorY = server.cy;
  for (let x = server.x + server.w; x < exit.x; x++) {
    if (isFloorTile(S.map[doorY * mW + x])) {
      S.map[doorY * mW + x] = TILE_DOOR_B;
      break;
    }
  }

  // Floor details — a few fixed cosmetic marks (deterministic positions).
  const detailSpots = [
    [start.cx, start.cy + 2, 'cable'],
    [patrol.cx + 2, patrol.cy, 'crack'],
    [server.cx - 2, server.cy + 1, 'cable'],
    [server.cx + 2, server.cy - 1, 'drain']
  ];
  for (const [dx, dy, kind] of detailSpots) {
    if (dx >= 0 && dx < mW && dy >= 0 && dy < mH && isFloorTile(S.map[dy * mW + dx])) {
      S.floorDetail[dy * mW + dx] = kind;
    }
  }

  // --- Pickups (fixed positions) --------------------------------------------
  set('pickups', []);
  // A usable 2nd weapon (SMG, slot 1) in the PATROL room — teaches WEAPON SWITCH.
  // Placed OFF the START->PATROL entry corridor row (which runs along patrol.cy)
  // so it is NOT auto-collected on entry — the player must walk to it and the
  // switch (beat 4) is a deliberate action against the pistol baseline.
  // PARTIAL ammo (below the SMG max of 250) so the later ammo pickup (beat 5)
  // still raises carried ammo by a real delta instead of capping to no change.
  S.pickups.push({ x: (patrol.cx - 2) * 32 + 16, y: (patrol.cy - 3) * 32 + 16, type: 'weapon', weaponIdx: 1, ammo: 150, collected: false });
  // An AMMO pickup (SMG ammo) in the PATROL room — teaches PICK UP AMMO.
  S.pickups.push({ x: (patrol.cx + 2) * 32 + 16, y: (patrol.cy + 2) * 32 + 16, type: 'ammo', weaponIdx: 1, amount: 100, collected: false });
  // The BLUE keycard in the open alcove (reachable BEFORE the blue door).
  S.pickups.push({ x: alcove.cx * 32 + 16, y: alcove.cy * 32 + 16, type: 'keycard', subtype: 'blue', collected: false });

  // --- Enemies: ONE inert tutorial dummy Scout in the PATROL room -----------
  set('enemies', []);
  const diff = DIFF[S.difficulty] || DIFF[1];
  const dummy = createEnemy((patrol.cx + 1) * 32 + 16, (patrol.cy - 2) * 32 + 16, EN_SCOUT, diff, patrol);
  dummy.tutorialDummy = true; // enemies.js skips its AI update (never aggros/moves)
  dummy.alert = false;
  dummy.alertTimer = 0;
  S.enemies.push(dummy);

  // --- Hazards: NONE in training (keep the level clean) ---------------------
  // Still allocate the arrays so downstream readers never crash on undefined.
  set('barrels', []);
  set('toxicPools', []);
  set('collapseWalls', []);
  set('secretWalls', []);
  set('airdrops', []);
}
