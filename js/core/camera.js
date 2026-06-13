// VOID PROTOCOL — Camera System

import { player, zoom, camX, camY, shakeMag, shakeX, shakeY, mapW, mapH, set } from './state.js';
import { W, H } from './canvas.js';
import { T } from './constants.js';
import { liveFramingPlayers, CAM_MARGIN, CAM_MIN_ZOOM, CAM_LERP } from './coop.js';

// Update camera position: follow player(s), auto-frame in co-op, apply screen shake decay
export function updateCamera(dt) {
    // Shake decay
    let sm = shakeMag * Math.max(0, 1 - dt * 8);
    if (sm < 0.1) sm = 0;
    set('shakeMag', sm);

    const framing = liveFramingPlayers();

    if (framing.length <= 1) {
        // SINGLE-PLAYER / solo-framing path — byte-identical to today:
        // instant center on the player alias (players[0]) at zoom 1.
        set('zoom', 1);
        set('camX', player.x - W / 2);
        set('camY', player.y - H / 2);
    } else {
        // CO-OP auto-framing: keep every live (incl. downed-until-bleed-out)
        // player in frame. Compute bounds, target the midpoint, zoom to fit.
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of framing) {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
        }
        const spanX = maxX - minX;
        const spanY = maxY - minY;

        // Target zoom: fit the span + margin into the viewport. Never past 1
        // (no zoom-IN), never below CAM_MIN_ZOOM.
        let targetZoom = Math.min(
            W / (spanX + CAM_MARGIN * 2),
            H / (spanY + CAM_MARGIN * 2)
        );
        targetZoom = Math.max(CAM_MIN_ZOOM, Math.min(1, targetZoom));

        // Target center: midpoint of the framed players.
        let centerX = (minX + maxX) / 2;
        let centerY = (minY + maxY) / 2;

        // Clamp the camera CENTER so the viewport stays inside the level pixel
        // bounds. On levels smaller than the viewport the clamp range inverts —
        // center the level instead of producing a negative clamp.
        const levelW = mapW * T;
        const levelH = mapH * T;
        const halfW = (W / 2) / targetZoom;
        const halfH = (H / 2) / targetZoom;
        if (levelW <= halfW * 2) centerX = levelW / 2;
        else centerX = Math.max(halfW, Math.min(levelW - halfW, centerX));
        if (levelH <= halfH * 2) centerY = levelH / 2;
        else centerY = Math.max(halfH, Math.min(levelH - halfH, centerY));

        // Lerp camera + zoom toward target (frame-rate independent ease).
        const k = 1 - Math.exp(-dt * CAM_LERP);
        const newZoom = zoom + (targetZoom - zoom) * k;
        const targetCamX = centerX - W / 2;
        const targetCamY = centerY - H / 2;
        set('zoom', newZoom);
        set('camX', camX + (targetCamX - camX) * k);
        set('camY', camY + (targetCamY - camY) * k);
    }

    // Apply shake offset
    if (sm > 0) {
        set('shakeX', (Math.random() - 0.5) * sm * 2);
        set('shakeY', (Math.random() - 0.5) * sm * 2);
    } else {
        set('shakeX', 0);
        set('shakeY', 0);
    }
}

// Screen → world AIM angle for player `p`, inverting the render transform
// (camera CENTER fixed, scaled by zoom). Shake is intentionally NOT inverted
// here so that at zoom===1 this collapses EXACTLY to the current aim formula
// `atan2(sy - (p.y - camY), sx - (p.x - camX))` (byte-identical solo aim).
export function screenToWorldAngle(p, sx, sy) {
    const wx = (sx - W / 2) / zoom + (camX + W / 2);
    const wy = (sy - H / 2) / zoom + (camY + H / 2);
    return Math.atan2(wy - p.y, wx - p.x);
}

// World → screen point, mirroring the literal render transform (camera CENTER
// fixed, scaled by zoom, shake applied). At zoom===1 this is the standard
// `x - camX + shakeX` mapping used throughout the renderers.
export function worldToScreen(wx, wy) {
    return {
        x: (wx - (camX + W / 2)) * zoom + W / 2 + shakeX,
        y: (wy - (camY + H / 2)) * zoom + H / 2 + shakeY
    };
}
