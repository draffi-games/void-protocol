// VOID PROTOCOL — UI Panels (Game Flow)

import {
    state, level, difficulty, totalKills, totalTime, levelKills,
    countdownActive, countdownTime, explored, player, players, stats,
    tutorial, set
} from '../core/state.js';
import { DIFF, ST_MENU, ST_DEAD, ST_WIN, ST_VICTORY } from '../core/constants.js';
import { clearInput } from '../core/input.js';

// --- DOM Panel Management ---

export function showPanel(id) {
    document.querySelectorAll('.panel').forEach(p => p.classList.remove('show'));
    let el = document.getElementById(id);
    if (el) el.classList.add('show');
    let ov = document.getElementById('overlay');
    ov.classList.toggle('active', id !== null && id !== 'none');
    // SKIP TRAINING lives on the pause panel but only makes sense in the
    // tutorial — hide it in normal paused games. Toggled whenever a panel is
    // (re-)shown, so it tracks the current tutorial flag.
    let skipBtn = document.getElementById('skipTutBtn');
    if (skipBtn) skipBtn.style.display = tutorial ? '' : 'none';
}

// Register on window so input.js (and onclick handlers) can reach it without circular imports
window._showPanel = showPanel;

export function setDiff(d) {
    set('difficulty', d);
    document.querySelectorAll('.diff-row .btn').forEach((b, i) => {
        b.classList.toggle('sel', i === d);
    });
}

// --- Menu P2 (local co-op) toggle ---
//
// Owns the menu's pending-P2 decision as a single window flag. `initLevel`
// (main.js) reads `window.__p2pending` when materializing S.players: false ->
// the current single P1 config (byte-identical solo game); true -> P1 + a P2
// config (cool-amber accent, fresh kbm source). The pending config itself is
// built by the spawn path; the toggle only carries the on/off intent so panels
// stays decoupled from the player factory + main.js's config list.
//
// Default is OFF (flag unset === falsy), so INITIATE PROTOCOL with an untouched
// menu yields today's single-player game.
export function toggleP2() {
    let on = !window.__p2pending;
    window.__p2pending = on;
    let btn = document.getElementById('p2btn');
    if (btn) {
        btn.textContent = on ? 'P2: ON' : 'P2: OFF';
        btn.classList.toggle('sel', on); // accent highlight when armed (same .sel idiom as diff-row)
    }
}

// --- Game Over ---

export function gameOver() {
    set('state', ST_DEAD);
    clearInput(); // drop keys/mouse latched on the final ST_PLAY frame so they don't bleed into RETRY/next run
    let ds = document.getElementById('deathStats');
    let mins = Math.floor(totalTime / 60);
    let secs = Math.floor(totalTime % 60);
    let deathCause = countdownActive && countdownTime <= 0 ? 'Time expired' : 'Destroyed by androids';
    let accuracy = stats.shotsFired > 0 ? Math.round(stats.shotsHit / stats.shotsFired * 100) : 0;
    ds.innerHTML = `<p class="stat-line" style="color:#f44">${deathCause}</p>
    <p class="stat-line">Kills: <span>${totalKills}</span></p>
    <p class="stat-line">Sector: <span>${level}/3</span></p>
    <p class="stat-line">Time survived: <span>${mins}:${secs.toString().padStart(2, '0')}</span></p>
    <p class="stat-line">Accuracy: <span>${accuracy}%</span> | Best Streak: <span>${stats.bestStreak}</span></p>
    <p class="stat-line">Damage Dealt: <span>${Math.round(stats.dmgDealt)}</span> | Taken: <span>${Math.round(stats.dmgTaken)}</span></p>
    <p class="stat-line">Difficulty: <span>${DIFF[difficulty].name}</span></p>`;
    showPanel('deathPanel');
}

// --- Win Level ---

export function winLevel() {
    set('state', ST_WIN);
    clearInput(); // drop keys/mouse latched on the final ST_PLAY frame so they don't bleed into the next level (no auto-fire/auto-hack on CONTINUE)
    // TRAINING flow: reaching the tutorial exit ends training — show the
    // dedicated done panel and skip the normal winStats fill entirely (the
    // tutorial level has no meaningful stats / next-sector progression).
    if (tutorial) {
        showPanel('tutorialDonePanel');
        return;
    }
    let ws = document.getElementById('winStats');
    let exploredPct = Math.round(explored.filter(Boolean).length / explored.length * 100);
    // HP% source: average across players so a 2-player win shows the squad's
    // remaining health, never crashing on the second player. With a single
    // player this equals players[0] (the `player` alias) — byte-identical to
    // today. Falls back to the alias if the players[] container is somehow empty.
    let hpSrc = (players && players.length) ? players : [player];
    let hpPct = Math.round(hpSrc.reduce((s, p) => s + p.hp / p.maxHp, 0) / hpSrc.length * 100);
    ws.innerHTML = `<p class="stat-line">Kills this level: <span>${levelKills}</span></p>
    <p class="stat-line">Total kills: <span>${totalKills}</span></p>
    <p class="stat-line">HP remaining: <span style="color:${hpPct > 50 ? '#0f0' : hpPct > 25 ? '#fa0' : '#f00'}">${hpPct}%</span></p>
    <p class="stat-line">Explored: <span>${exploredPct}%</span></p>
    <p class="stat-line">Difficulty: <span>${DIFF[difficulty].name}</span></p>`;
    document.getElementById('winMsg').textContent = level >= 3 ? 'All sectors cleared!' : 'Proceeding to next sector...';
    showPanel('winPanel');
}

// --- Victory (all 3 levels complete) ---

export function victory() {
    set('state', ST_VICTORY);
    clearInput(); // drop keys/mouse latched on the final ST_PLAY frame so they don't bleed into the next run
    let vs = document.getElementById('victoryStats');
    let mins = Math.floor(totalTime / 60);
    let secs = Math.floor(totalTime % 60);
    let rating = totalKills > 40 ? 'S' : totalKills > 30 ? 'A' : totalKills > 20 ? 'B' : totalKills > 10 ? 'C' : 'D';
    if (totalTime < 180 && totalKills > 20) rating = 'S+';
    let vAccuracy = stats.shotsFired > 0 ? Math.round(stats.shotsHit / stats.shotsFired * 100) : 0;
    vs.innerHTML = `<p class="stat-line">Total kills: <span>${totalKills}</span></p>
    <p class="stat-line">Total time: <span>${mins}:${secs.toString().padStart(2, '0')}</span></p>
    <p class="stat-line">Accuracy: <span>${vAccuracy}%</span> | Best Streak: <span>${stats.bestStreak}</span></p>
    <p class="stat-line">Damage Dealt: <span>${Math.round(stats.dmgDealt)}</span> | Taken: <span>${Math.round(stats.dmgTaken)}</span></p>
    <p class="stat-line">Difficulty: <span>${DIFF[difficulty].name}</span></p>
    <p class="stat-line" style="font-size:24px;margin-top:10px">Rating: <span style="color:#fd0;font-size:28px">${rating}</span></p>`;
    showPanel('victoryPanel');
}

// --- Quit to Menu ---

export function quitToMenu() {
    set('tutorial', false); // leaving to the menu always clears the training flag
    set('state', ST_MENU);
    clearInput(); // drop keys/mouse latched on the final ST_PLAY frame so they don't bleed into the next run
    showPanel('menuPanel');
}

// --- Expose to global scope for HTML onclick handlers ---
window.setDiff = setDiff;
window.toggleP2 = toggleP2;
window.quitToMenu = quitToMenu;
window.showPanel = showPanel;
