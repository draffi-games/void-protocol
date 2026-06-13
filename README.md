# VOID PROTOCOL: Ground Zero

A top-down twin-stick shooter set inside a quarantined android-research
facility. Navigate the complex, find keycards, hack the terminal, and escape
before the containment countdown hits zero.

**Play:** https://draffi-games.github.io/void-protocol/

Vanilla JavaScript + Canvas. No build step, no bundler, no external
dependencies — every file is served as-is. The game is structured as ES
modules under `js/`.

## Run locally

ES modules require an HTTP origin (they don't load over `file://`):

```bash
python3 -m http.server 8000
# then open http://localhost:8000/
```

## Controls

| Action | Keyboard / Mouse |
|--------|------------------|
| Move | `WASD` |
| Aim | Mouse |
| Shoot | Left click |
| Sprint | `Shift` |
| Interact / hack | `E` |
| Switch weapon | `Q` / scroll / `1`–`6` |
| Map | `Tab` |

## Project layout

```
index.html            entry — menu, canvases, panels
css/styles.css        styling
js/
  main.js             wiring + game loop
  core/               constants, state, input, camera, canvas, utils
  entities/           player, enemies, projectiles, weapons
  level/              generator, rooms, doors, hazards, textures
  systems/            collision, combat, weapons
  rendering/          renderer, entity-renderer, hud, particles, lighting, …
  audio/              sfx
  ui/                 panels
```

## Lineage

Migrated 2026-06-13 out of the [`draffi-games/games`](https://github.com/draffi-games/games)
gallery into its own repository to give the game room to grow. History of the
modular build is preserved.
