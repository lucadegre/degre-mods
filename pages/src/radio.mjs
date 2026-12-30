/**
 * DEGRE Radio v1.6
 * Native Sauce4Zwift widget for the NowPlay web radio: synced stream (same
 * clock as www.lucadegre.it/nowplay/radio and the Discord bot), stations,
 * thumbs, listener requests. No iframe: it talks to the radio API directly.
 *
 * Two windows:
 *  - radio.html       the compact "now playing" bar (this file: main())
 *  - radio-panel.html stations / votes / requests, opened as a child window
 *                     from the bar's arrow button (panelMain()). It shares
 *                     the settings store with the bar: changing the station
 *                     there retunes the bar through the 'changed' event.
 *
 * How the sync works (same model as the web player):
 *  - api.php?action=now tells which track is on air and at which second;
 *    we load the file, seek to that offset and play.
 *  - 20 s before the end we preload next_track (a hidden Audio warms the
 *    cache); when the current file ends we swap to it at 0 immediately,
 *    then ask the server again in the background to true-up metadata.
 *  - A poll every 10 s catches station changes, DJ overrides and listener
 *    requests (which the server announces as next_track).
 *  - While playing, each poll carries an anonymous listener token (lid) and
 *    src=sauce so the listener shows up in the radio stats as "Sauce".
 */

import * as common from '/pages/src/common.mjs';
import * as bus from './degre-bus.mjs';

const BASE = 'https://www.lucadegre.it';
const RADIO_API = `${BASE}/nowplay/radio/api.php`;
const RADIO_SITE = 'https://radio.lucadegre.it';
const LID_KEY = 'degre-radio-lid';
const SOURCE = 'sauce';

const POLL_MS = 10000;
const PRELOAD_LEAD_S = 20;
const NEW_TRACK_THRESHOLD_MS = 6000;  // started less than this ago -> play from 0
const END_SWITCH_GUARD_S = 8;         // server changed track while we are about to end -> let it end
const SWAP_GRACE_MS = 15000;          // server still on the track we just closed -> ignore

common.settingsStore.setDefault({
    channel: 'zwift-time',
    autoplay: 'none',          // none | immediate | on_event_start
    hideWhen: 'never',         // never | speed0 | watts0
    volume: 0.7,
    requesterName: '',
    opacity: 1,
    songToChat: false,         // write "Listening to: Title - Artist 🎵" in the Zwift chat (needs Sauce's Game Connection)
});

// Anonymous listener token (hex, 32 chars), same mechanism as the web player
let listenerId = localStorage.getItem(LID_KEY) || '';
if (!/^[a-f0-9]{16,64}$/.test(listenerId)) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    listenerId = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(LID_KEY, listenerId);
}

// =====================================================
// SHARED HELPERS (bar + panel)
// =====================================================

function currentChannel() {
    return common.settingsStore.get('channel') || '';
}

function channelParam(ch = currentChannel()) {
    return ch ? `&channel=${encodeURIComponent(ch)}` : '';
}

function absUrl(path) {
    return path.startsWith('http') ? path : BASE + path;
}

function escapeHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
}

function icon(name) {
    const paths = {
        play: 'M8 5v14l11-7z',
        stop: 'M6 6h12v12H6z',
        volume: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z',
        more: 'M10 17l5-5-5-5v10z',
        mic: 'M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z',
        up: 'M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z',
        down: 'M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05c-.09.23-.14.47-.14.73v2c0 1.1.9 2 2 2h6.31l-.95 4.57-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5c0-1.1-.9-2-2-2zm4 0v12h4V3h-4z',
        external: 'M19 19H5V5h7V3H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z',
        volumeOn: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z',
        volumeOff: 'M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z',
        radio: 'M3.24 6.15C2.51 6.43 2 7.17 2 8v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8c0-1.11-.89-2-2-2H8.3l8.26-3.34L15.88 1 3.24 6.15zM7 20a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm13-8h-2v-2h-2v2H4V8h16v4z',
        chevron: 'M7 10l5 5 5-5z',
    };
    return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="${paths[name]}"/></svg>`;
}

function button(cls, name, title) {
    const b = document.createElement('button');
    b.className = `ibtn ${cls}`;
    b.title = title;
    b.innerHTML = icon(name);
    return b;
}

async function apiNow(withHeartbeat, ch) {
    const lid = withHeartbeat ? `&lid=${listenerId}&src=${SOURCE}` : '';
    const res = await fetch(`${RADIO_API}?action=now${channelParam(ch)}${lid}&_t=${Date.now()}`);
    const data = await res.json();
    if (!data.success) {
        throw new Error(data.error || 'API error');
    }
    return data;
}

async function apiChannels() {
    try {
        const res = await fetch(`${RADIO_API}?action=channels`);
        const data = await res.json();
        if (data.success && Array.isArray(data.channels)) {
            return data.channels;
        }
    } catch (e) {
        console.error('[Radio] channels failed:', e);
    }
    return [];
}

function stationName(channels, slug) {
    const ch = channels.find(c => (c.slug || '') === (slug || ''));
    return ch ? ch.name : (slug || 'All Songs');
}

/** "Up next … requested by …" line from a 'now' payload */
function requestLine(data) {
    if (data.track && data.track.requested_by) {
        return 'Requested by ' + data.track.requested_by;
    }
    const q = data.requests && data.requests.queue ? data.requests.queue : [];
    if (data.next_track && data.next_track.requested_by != null) {
        return 'Up next: ' + data.next_track.title + ' · requested by ' + data.next_track.requested_by;
    }
    if (data.next_track && q.length && q[0].track_id === data.next_track.id) {
        return 'Up next: ' + data.next_track.title + ' · by request';
    }
    return '';
}

// =====================================================
// BAR WINDOW
// =====================================================

const state = {
    isPlaying: false,
    wantPlaying: false,
    currentTrack: null,
    nextTrack: null,
    preload: null,          // { trackId, audio }
    swappedFrom: null,      // { id, at }
    isOverride: false,
    channels: [],
    tunedChannel: '',       // station the audio and the bar belong to
    pollTimer: null,
    isInRace: false,
    currentSpeed: 0,
    currentPower: 0,
    playRegistered: false,
};

const el = {};
let audio;
let playSeq = 0;            // a newer play()/stop() cancels an older play()

async function registerPlay(trackId) {
    try {
        await fetch(`${BASE}/nowplay/api/play.php`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({track_id: trackId, source: 'radio'}),
        });
    } catch (e) {
        console.error('[Radio] play register failed:', e);
    }
}

function waitCanPlay(a) {
    return new Promise((resolve, reject) => {
        const ok = () => { cleanup(); resolve(); };
        const ko = e => { cleanup(); reject(e); };
        const cleanup = () => {
            a.removeEventListener('canplay', ok);
            a.removeEventListener('error', ko);
        };
        a.addEventListener('canplay', ok);
        a.addEventListener('error', ko);
        a.load();
    });
}

function clearPreload() {
    if (state.preload && state.preload.audio) {
        state.preload.audio.removeAttribute('src');
    }
    state.preload = null;
}

function maybePreloadNext() {
    if (!state.isPlaying || !state.nextTrack || !state.nextTrack.audio_url) return;
    if (state.preload && state.preload.trackId === state.nextTrack.id) return;
    const remaining = audio.duration - audio.currentTime;
    if (!isFinite(remaining) || remaining > PRELOAD_LEAD_S) return;
    clearPreload();
    const warm = new Audio();
    warm.preload = 'auto';
    warm.src = absUrl(state.nextTrack.audio_url);
    warm.load();
    state.preload = {trackId: state.nextTrack.id, audio: warm};
}

async function loadAndPlay(track, offsetMs) {
    audio.src = absUrl(track.audio_url);
    await waitCanPlay(audio);
    audio.currentTime = (offsetMs < NEW_TRACK_THRESHOLD_MS ? 0 : offsetMs) / 1000;
    if (state.wantPlaying) {
        await audio.play();
    }
}

/**
 * Station changed (panel, settings or a missed 'changed' event): drop the
 * old station's track and tune in again. v1.5: Luca (22/10) changed station
 * from the panel, the bar showed the new name and kept playing the old one.
 */
function retune() {
    state.tunedChannel = currentChannel();
    state.currentTrack = null;
    state.nextTrack = null;
    state.swappedFrom = null;
    clearPreload();
    if (state.wantPlaying) play(); else syncPlayer(true);
}

/** Poll: detect track changes (schedule, override, requests) and resync. */
async function syncPlayer(refreshMeta = false) {
    // Safety net: every poll checks the chosen station against the tuned one
    if (state.tunedChannel !== currentChannel()) {
        retune();
        return;
    }
    const ch = state.tunedChannel;
    let data;
    try {
        data = await apiNow(state.isPlaying, ch);
    } catch (e) {
        console.error('[Radio] sync failed:', e);
        el.live.textContent = 'OFFLINE';
        el.live.title = 'Radio unreachable';
        return;
    }
    // Answer for a station that is no longer the chosen one: ignore it
    if (ch !== state.tunedChannel || ch !== currentChannel()) {
        return;
    }
    state.isOverride = !!data.is_override;
    updateListeners(data.listeners);
    el.nextreq.textContent = requestLine(data);
    requestAnimationFrame(fitAll);

    const changed = !state.currentTrack || state.currentTrack.id !== data.track.id;

    // Grace after a gapless swap: the server may lag a fraction of a second
    if (changed && !data.is_override && state.swappedFrom &&
        data.track.id === state.swappedFrom.id && Date.now() - state.swappedFrom.at < SWAP_GRACE_MS) {
        if (refreshMeta) setTimeout(() => syncPlayer(true), 2500);
        return;
    }
    state.swappedFrom = null;

    // About to end naturally: do not cut the tail, the swap handles it
    if (changed && state.currentTrack && state.isPlaying && !data.is_override && !audio.paused && !audio.ended) {
        const remaining = audio.duration - audio.currentTime;
        if (isFinite(remaining) && remaining > 0 && remaining < END_SWITCH_GUARD_S) {
            state.nextTrack = data.track;
            return;
        }
    }
    state.nextTrack = data.next_track || null;

    if (changed) {
        clearPreload();
        state.currentTrack = data.track;
        state.playRegistered = false;
        updateTrackInfo(data.track);
        if (state.wantPlaying) {
            try {
                await loadAndPlay(data.track, data.offset_ms);
            } catch (e) {
                console.error('[Radio] load failed:', e);
            }
        }
    } else if (refreshMeta) {
        state.currentTrack = data.track;
        updateTrackInfo(data.track);
    }
}

async function onEnded() {
    const next = state.nextTrack;
    if (next && next.audio_url && !state.isOverride && state.wantPlaying) {
        state.swappedFrom = {id: state.currentTrack ? state.currentTrack.id : null, at: Date.now()};
        state.currentTrack = next;
        state.nextTrack = null;
        state.playRegistered = false;
        clearPreload();
        updateTrackInfo(next);
        audio.src = absUrl(next.audio_url);
        try {
            await audio.play();
        } catch (e) {
            console.error('[Radio] swap failed:', e);
            syncPlayer();
            return;
        }
        setTimeout(() => syncPlayer(true), 1500);
        return;
    }
    // No preloaded next: ask the server until it moves on
    const endedId = state.currentTrack ? state.currentTrack.id : null;
    for (let i = 0; i < 6; i++) {
        await syncPlayer();
        if (!state.currentTrack || state.currentTrack.id !== endedId) return;
        await new Promise(r => setTimeout(r, 1000));
    }
}

async function play() {
    const seq = ++playSeq;
    state.wantPlaying = true;
    state.tunedChannel = currentChannel();
    const ch = state.tunedChannel;
    const stale = () => seq !== playSeq || ch !== currentChannel();
    updatePlayButton();
    updateStationLabel();
    try {
        const data = await apiNow(false, ch);
        if (stale()) return;
        state.isOverride = !!data.is_override;
        state.nextTrack = data.next_track || null;
        updateListeners(data.listeners);
        el.nextreq.textContent = requestLine(data);
        const isNew = !state.currentTrack || state.currentTrack.id !== data.track.id;
        if (isNew) {
            state.currentTrack = data.track;
            state.playRegistered = false;
            updateTrackInfo(data.track);
        }
        // Compare with the file really loaded in the player, not with the
        // track on screen: with the radio off the poll keeps the screen up to
        // date but leaves the old file in the player (Luca 09/11: after a
        // pause it restarted the song of when he had pressed stop)
        const url = absUrl(data.track.audio_url);
        if (audio.src !== new URL(url, location.href).href) {
            audio.src = url;
            await waitCanPlay(audio);
        }
        if (stale()) return;
        // A radio: always resync to the live position when (re)starting
        audio.currentTime = data.offset_ms / 1000;
        await audio.play();
        startPolling();
    } catch (e) {
        if (stale()) return;
        console.error('[Radio] play failed:', e);
        state.wantPlaying = false;
        updatePlayButton();
        el.live.textContent = 'OFFLINE';
    }
}

function stop() {
    playSeq++;
    state.wantPlaying = false;
    audio.pause();
    stopPolling();
    clearPreload();
    updatePlayButton();
    updateStationLabel();
}

function togglePlay() {
    if (state.isPlaying) stop(); else play();
}

function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(() => syncPlayer(), POLL_MS);
}

function stopPolling() {
    if (state.pollTimer) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
    }
}

function onTimeUpdate() {
    maybePreloadNext();
    if (!state.playRegistered && state.currentTrack && audio.currentTime > 10) {
        state.playRegistered = true;
        registerPlay(state.currentTrack.id);
    }
}

function buildBar() {
    const content = document.getElementById('content');
    el.root = document.createElement('div');
    el.root.className = 'radio';

    // Layout (grid): cover | station + on air | power/volume
    //                title · artist across the whole width, underneath
    el.bar = document.createElement('div');
    el.bar.className = 'bar';
    el.coverBox = document.createElement('div');
    el.coverBox.className = 'coverbox';
    el.cover = document.createElement('div');
    el.cover.className = 'cover';
    el.cover.title = 'Open in NowPlay';
    el.coverBox.appendChild(el.cover);
    el.cover.addEventListener('click', () => {
        const t = state.currentTrack;
        window.open(t && t.album_slug ? `${BASE}/nowplay/album/${t.album_slug}` : `${BASE}/nowplay/radio/`, '_blank');
    });

    el.top = document.createElement('div');
    el.top.className = 'top';
    // The station label IS the button to change station: it opens the panel
    // (stations, votes, requests) as a Sauce child window
    el.more = document.createElement('a');
    el.more.className = 'station-btn open-settings';
    el.more.title = 'Change station · votes · song requests';
    el.more.href = './radio-panel.html?width=380&height=520&child-window';
    el.more.target = 'degre-radio-panel';
    el.more.innerHTML = `<span class="station"></span><span class="chev">${icon('chevron')}</span>`;
    el.station = el.more.querySelector('.station');
    el.live = document.createElement('span');
    el.live.className = 'live';
    el.listeners = document.createElement('span');
    el.listeners.className = 'listeners';
    el.top.appendChild(el.more);
    el.top.appendChild(el.live);
    el.top.appendChild(el.listeners);

    // Cards (16:9, square, tall; Luca's sketch 10/11): one column of lines
    // next to / under the cover. applyLayout() moves the shared elements
    // (station, live, listeners, title...) between the bar and the card.
    el.info = document.createElement('div');
    el.info.className = 'info';
    el.brand = document.createElement('a');
    el.brand.className = 'brand';
    el.brand.textContent = 'radio.lucadegre.it';
    el.brand.title = 'Open the radio website';
    el.brand.addEventListener('click', ev => {
        ev.preventDefault();
        window.open(RADIO_SITE, '_blank');
    });
    el.stat = document.createElement('div');
    el.stat.className = 'stat';
    el.ch = document.createElement('div');
    el.ch.className = 'ch';
    el.chLabel = document.createElement('span');
    el.chLabel.className = 'chlabel';
    el.chLabel.textContent = 'Ch: ';
    el.ch.appendChild(el.chLabel);

    // One big button: click = radio on / off; mouse wheel = volume (the ring
    // around it shows the level); a slim slider appears on hover as well
    el.power = document.createElement('div');
    el.power.className = 'power';
    el.play = document.createElement('button');
    el.play.className = 'pbtn';
    el.play.title = 'Radio on / off · volume: hover here or mouse wheel on the widget';
    el.play.addEventListener('click', togglePlay);
    el.volPct = document.createElement('span');
    el.volPct.className = 'volpct';
    el.volSlider = document.createElement('input');
    el.volSlider.type = 'range';
    el.volSlider.min = '0';
    el.volSlider.max = '100';
    el.volSlider.className = 'volslider';
    el.volSlider.title = 'Volume';
    el.volSlider.addEventListener('input', () => {
        setVolume(el.volSlider.value / 100);
        flashVolume();
    });
    el.power.appendChild(el.play);
    // Volume (Luca 10/11): the slider opens right from the speaker button,
    // sideways when the widget is wider than tall, upwards otherwise, so the
    // mouse goes from the button onto the slider without leaving them
    el.volBox = document.createElement('div');
    el.volBox.className = 'volbox';
    el.volBox.appendChild(el.volPct);
    el.volBox.appendChild(el.volSlider);
    el.power.appendChild(el.volBox);

    el.now = document.createElement('div');
    el.now.className = 'now';
    el.now.innerHTML = '<span class="title">NowPlay radio</span><span class="artist"></span><span class="nextreq"></span>';
    el.title = el.now.querySelector('.title');
    el.artist = el.now.querySelector('.artist');
    el.nextreq = el.now.querySelector('.nextreq');

    el.bar.appendChild(el.coverBox);
    el.bar.appendChild(el.top);
    el.bar.appendChild(el.power);
    el.bar.appendChild(el.now);
    // The slider stays open while the mouse is on the button or on it, and
    // for 1.5 s after it leaves them
    let volCloseTimer = null;
    el.power.addEventListener('mouseenter', () => {
        clearTimeout(volCloseTimer);
        el.volPct.textContent = `${Math.round((audio?.volume ?? 0) * 100)}%`;
        el.root.classList.add('vol-open');
    });
    el.power.addEventListener('mouseleave', () => {
        clearTimeout(volCloseTimer);
        volCloseTimer = setTimeout(() => el.root.classList.remove('vol-open'), 1500);
    });
    // Mouse wheel anywhere on the widget = volume
    el.root.addEventListener('wheel', ev => {
        ev.preventDefault();
        const v = Math.min(1, Math.max(0, (audio?.volume ?? 0.7) + (ev.deltaY < 0 ? 0.05 : -0.05)));
        setVolume(Math.round(v * 100) / 100);
        flashVolume();
    }, {passive: false});
    new ResizeObserver(() => {
        applyLayout();
        fitAll();
    }).observe(document.body);
    applyLayout();
    el.root.appendChild(el.bar);
    content.appendChild(el.root);

    audio = new Audio();
    audio.preload = 'auto';
    audio.addEventListener('play', () => { state.isPlaying = true; updatePlayButton(); updateStationLabel(); });
    audio.addEventListener('pause', () => { state.isPlaying = false; updatePlayButton(); updateStationLabel(); });
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('error', () => console.error('[Radio] audio error'));
    // Silent while the rider speaks to the chat (Chat Translate, degre-bus):
    // the stream keeps running, so the radio stays in sync with the others
    let micTimer;
    bus.listen(msg => {
        if (msg.type !== 'mic') return;
        clearTimeout(micTimer);
        audio.muted = !!msg.on;
        if (msg.on) {
            micTimer = setTimeout(() => { audio.muted = false; }, bus.MIC_MAX_MS);
        }
    });
}

// Layout by window shape (the window is the viewport):
//  wide   (w/h >= 2.4): cover | station line | button, title row underneath
//                       (w/h < 3.4: station / title / artist on three lines)
//  side   (1.6 - 2.4, ~16:9): cover | brand, status, Ch:, title, artist;
//                       button in the bottom right corner
//  square (0.6 - 1.6):  cover | brand, status, Ch: on top; title and artist
//                       across the width underneath; button bottom right
//  tall   (< 0.6):      cover on top, lines below, button centred at the end
// In the cards the text has a fixed size (no shrinking titles): the title
// goes on two lines at most, then "…" (Luca 10/11)
const WIDE_MIN = 2.4;
const SIDE_MIN = 1.6;
const SQUARE_MIN = 0.6;
const PORTRAIT_MAX = 0.85;
const WIDE_3LINES_MAX = 3.4;
// Long bar (Luca 10/11, ~500×100): three rows
//   ON AIR · 🎧 · Ch: station ▾ / title / artist (no brand: Luca 10/11)
// Very low bars (w/h >= 8, e.g. 600×50) keep the two rows: no room for three
const WIDE_LONG_MAX = 8;
function applyLayout() {
    const a = innerWidth / Math.max(1, innerHeight);
    const mode = a >= WIDE_MIN ? 'wide' : a >= SIDE_MIN ? 'side' : a >= SQUARE_MIN ? 'square' : 'tall';
    const lines = mode !== 'wide' ? '' : a < WIDE_3LINES_MAX ? '3' : a < WIDE_LONG_MAX ? 'long' : '';
    if (el.root.dataset.layout === mode && (el.root.dataset.lines || '') === lines &&
        el.root.dataset.vol === (a >= 1 ? 'h' : 'v') && ('portrait' in el.root.dataset) === (mode === 'square' && a < PORTRAIT_MAX)) {
        return;
    }
    if (lines) el.root.dataset.lines = lines; else delete el.root.dataset.lines;
    el.root.dataset.vol = a >= 1 ? 'h' : 'v';
    // narrow portrait windows (~2:3): bigger text and cover, they fill the height
    if (mode === 'square' && a < PORTRAIT_MAX) el.root.dataset.portrait = ''; else delete el.root.dataset.portrait;
    el.root.dataset.layout = mode;
    if (mode === 'wide') {
        el.ch.style.fontSize = '';
        if (lines === 'long') {
            el.ch.append(el.chLabel, el.more);
            el.top.append(el.live, el.listeners, el.ch);
            el.brand.remove();
            el.bar.append(el.coverBox, el.top, el.power, el.now);
        } else {
            el.top.append(el.more, el.live, el.listeners);
            el.ch.remove();
            el.bar.append(el.coverBox, el.top, el.power, el.now);
        }
        el.info.remove();
    } else {
        el.top.style.fontSize = '';
        el.now.style.fontSize = '';
        el.ch.style.fontSize = '';
        el.stat.append(el.live, el.listeners);
        el.ch.append(el.chLabel, el.more);
        el.info.append(el.brand, el.stat, el.ch);
        el.top.remove();
        if (mode === 'square' && 'portrait' in el.root.dataset) {
            // cover and button side by side, every line below at full width
            el.info.append(el.now);
            el.bar.append(el.coverBox, el.power, el.info);
        } else if (mode === 'square') {
            el.bar.append(el.coverBox, el.info, el.now, el.power);
        } else if (mode === 'side') {
            el.info.append(el.now);
            el.bar.append(el.coverBox, el.info, el.power);
        } else {
            el.info.append(el.now, el.power);
            el.bar.append(el.coverBox, el.info);
        }
    }
}

// Text that always fits its box: as big as the row height allows, smaller
// when the width says so (Luca: "better small than cut, it reads anyway").
// A column box (title and artist on two lines) shares the height among them.
function fitText(box, heightRatio, shrinkToWidth = true) {
    if (!box) {
        return;
    }
    const h = box.clientHeight;
    if (!h) {
        return;
    }
    const column = getComputedStyle(box).flexDirection === 'column';
    const lines = column ? Math.max(1, [...box.children].filter(c => c.textContent.trim()).length) : 1;
    let size = Math.max(6, h * heightRatio / (column ? lines * 0.85 : 1));
    box.style.fontSize = `${size}px`;
    if (!shrinkToWidth) {
        return;     // the row cuts with "…" instead (long bar title)
    }
    const over = () => box.scrollWidth > box.clientWidth + 0.5 || box.scrollHeight > box.clientHeight + 1;
    for (let i = 0; i < 40 && over() && size > 6; i++) {
        size = Math.max(6, size * 0.92);
        box.style.fontSize = `${size}px`;
    }
}

function fitAll() {
    // Only the bar fits its text to the box; the cards use fixed sizes
    const wide = el.root.dataset.layout === 'wide';
    if (!wide) {
        return;
    }
    const lines = el.root.dataset.lines;
    if (lines === 'long') {
        fitText(el.top, 0.62);
        // Title and artist rows: size from the height only, long texts end
        // with "…" instead of becoming tiny (Luca 10/11)
        fitText(el.now, 0.62, false);
        return;
    }
    const three = lines === '3';
    fitText(el.top, three ? 0.5 : 0.36);
    fitText(el.now, three ? 0.5 : 0.42);
}

let volFlashTimer = null;
function flashVolume() {
    el.volPct.textContent = `${Math.round((audio?.volume ?? 0) * 100)}%`;
    el.root.classList.add('show-vol');
    clearTimeout(volFlashTimer);
    volFlashTimer = setTimeout(() => el.root.classList.remove('show-vol'), 1200);
}

function updatePlayButton() {
    const on = state.isPlaying;
    const tuning = state.wantPlaying && !on;
    el.play.innerHTML = icon(on || tuning ? 'volumeOn' : 'volumeOff');
    el.root.classList.toggle('playing', on);
    el.root.classList.toggle('tuning', tuning);
}

function updateStationLabel() {
    el.station.textContent = stationName(state.channels, common.settingsStore.get('channel'));
    el.live.textContent = state.isPlaying ? 'ON AIR' : (state.wantPlaying ? 'TUNING' : 'OFF');
    fitAll();
}

function updateListeners(counts) {
    if (!counts) { el.listeners.textContent = ''; return; }
    el.listeners.textContent = `🎧 ${counts.channel}`;
    requestAnimationFrame(fitAll);
    el.listeners.title = `${counts.channel} listening on this station · ${counts.total} on the whole radio`;
}


// =====================================================
// SONG TO THE ZWIFT CHAT
// Only with Sauce's Game Connection (Sauce writes with the rider's name).
// Quiet rules shared by the DEGRE widgets that write on their own: radio
// off / volume 0, last 3 km of an event, 30 s after the rider wrote, while
// the rider speaks to the chat (degre-bus 'mic'). Never the same song twice.
const SONG_FINAL_M = 3000;
const SONG_AFTER_OWN_MS = 30000;
const songChat = {
    connected: false, selfId: null, pending: null, lastSentId: null, lastSentText: '',
    lastOwnAt: 0, micOn: false, remaining: Infinity, eventDist: new Map(),
};

function songTrackChanged(track) {
    if (track && track.id !== songChat.lastSentId) {
        songChat.pending = track;
    }
}

async function songEventRemaining(st) {
    const sg = st.eventSubgroupId || 0;
    if (!sg) {
        songChat.remaining = Infinity;
        return;
    }
    if (!songChat.eventDist.has(sg)) {
        songChat.eventDist.set(sg, 0);
        try {
            const sub = await common.rpc.getEventSubgroup(sg);
            songChat.eventDist.set(sg, sub?.distanceInMeters || sub?.routeDistance || 0);
        } catch (e) {/* unknown length */}
    }
    const total = songChat.eventDist.get(sg);
    songChat.remaining = total > 0 ? Math.max(0, total - (st.eventDistance || 0)) : Infinity;
}

async function songTick() {
    const t = songChat.pending;
    if (!t || !common.settingsStore.get('songToChat') || !songChat.connected) return;
    if (!state.isPlaying || audio.paused || audio.muted || audio.volume === 0) return;
    if (songChat.micOn || songChat.remaining <= SONG_FINAL_M) return;
    if (Date.now() - songChat.lastOwnAt < SONG_AFTER_OWN_MS) return;
    // only the song that is really on air now
    if (!state.currentTrack || state.currentTrack.id !== t.id || !t.title) return;
    // Zwift's chat drops ♪: plain words, the emoji note at the end (Luca 22/11)
    // the artist only when it isn't Luca DEGRE himself (Luca 22/11)
    const ownArtist = /^\s*luca\s*de\s*gre(gorio)?\s*$/i.test(t.artist || '');
    const text = `Listening to: ${t.title}${t.artist && !ownArtist ? ' - ' + t.artist : ''} \u{1F3B5}`;
    songChat.pending = null;
    songChat.lastSentId = t.id;
    songChat.lastSentText = text;
    try {
        await common.rpc.chatMessage(text);
    } catch (e) {
        console.warn('[Radio] song to chat failed:', e.message);
        songChat.lastSentId = null;   // try again at the next tick
        songChat.pending = t;
    }
}

function initSongToChat() {
    const setConn = st => { songChat.connected = !!st?.connected; };
    common.subscribe('status', setConn, {source: 'gameConnection', persistent: true});
    common.rpc.getGameConnectionStatus().then(setConn).catch(() => {});
    common.rpc.getAthlete('self').then(a => { songChat.selfId = a?.id ?? null; }).catch(() => {});
    common.subscribe('chat', chat => {
        if (songChat.selfId != null && chat?.from === songChat.selfId &&
            chat.message !== songChat.lastSentText) {
            songChat.lastOwnAt = Date.now();
        }
    }, {persistent: true});
    bus.listen(msg => {
        if (msg.type === 'mic') {
            songChat.micOn = !!msg.on;
            if (msg.on) {
                songChat.lastOwnAt = Date.now();   // what follows is the rider's own message
            }
        }
    });
    common.subscribe('athlete/self', ad => { if (ad?.state) songEventRemaining(ad.state); });
    setInterval(songTick, 5000);
}

function updateTrackInfo(track) {
    songTrackChanged(track);
    el.title.textContent = track.title || 'Unknown';
    el.artist.textContent = track.artist || '';
    el.now.title = [track.title, track.artist, track.album].filter(Boolean).join(' · ');
    fitAll();
    el.cover.style.backgroundImage = track.cover_url ? `url('${absUrl(track.cover_url)}')` : '';
    updateStationLabel();
}

function setVolume(v) {
    audio.volume = v;
    el.volSlider.value = Math.round(v * 100);
    // the ring around the power button shows the volume
    el.power.style.setProperty('--vol', `${Math.round(v * 100)}%`);
    common.settingsStore.set('volume', v);
}

function updateVisibility() {
    const s = common.settingsStore.get();
    let hide = false;
    if (s.hideWhen === 'speed0' && state.currentSpeed === 0) hide = true;
    else if (s.hideWhen === 'watts0' && state.currentPower === 0) hide = true;
    el.root.classList.toggle('hidden-by-setting', hide);
    // v1.5: "Opacity" is the background only (1 = solid); cover, text and
    // button always stay sharp
    el.root.style.setProperty('--bg-alpha', s.opacity ?? 1);
}

export async function main() {
    common.initInteractionListeners();
    buildBar();
    const settings = common.settingsStore.get();
    setVolume(settings.volume ?? 0.7);
    updatePlayButton();
    updateVisibility();

    state.channels = await apiChannels();
    state.tunedChannel = currentChannel();
    updateStationLabel();
    // Show what is on air even before pressing play
    syncPlayer(true);

    if (settings.autoplay === 'immediate') {
        setTimeout(() => { if (!state.isPlaying) play(); }, 2000);
    }

    initSongToChat();
    common.subscribe('athlete/watching', watching => {
        if (!watching?.state) return;
        const eventPosition = watching.state.eventPosition || watching.eventPosition || 0;
        const wasInRace = state.isInRace;
        state.isInRace = eventPosition > 0;
        state.currentSpeed = watching.state.speed || 0;
        state.currentPower = watching.state.power || 0;
        const s = common.settingsStore.get();
        if (s.autoplay === 'on_event_start' && !wasInRace && state.isInRace && !state.isPlaying) {
            play();
        }
        updateVisibility();
    });

    common.settingsStore.addEventListener('changed', ev => {
        const changed = ev.data.changed;
        if (changed.has('channel') && state.tunedChannel !== currentChannel()) {
            retune();
        }
        if (changed.has('volume') && audio) {
            audio.volume = changed.get('volume');
            el.volSlider.value = Math.round(changed.get('volume') * 100);
            el.power.style.setProperty('--vol', `${Math.round(changed.get('volume') * 100)}%`);
        }
        updateVisibility();
    });

    // Radio off: keep cover and title of what is on air fresh anyway. The
    // info comes from the radio API (a few hundred bytes), not from the MP3,
    // so nothing is streamed and the listener is not counted
    setInterval(() => { if (!state.isPlaying && !state.wantPlaying) syncPlayer(true); }, POLL_MS);

    // Station names: if the list did not arrive at start (radio unreachable
    // for a moment) the bar showed the slug "zwift-time": try again
    setInterval(async () => {
        if (!state.channels.length) {
            state.channels = await apiChannels();
            updateStationLabel();
        }
    }, POLL_MS);

    console.log('[Radio v1.5] Initialized');
}

// =====================================================
// PANEL WINDOW (stations, votes, requests)
// =====================================================

const panel = {
    channels: [],
    now: null,
    requests: null,
    searchTimer: null,
    lastQuery: '',
    votedTrackId: null,
    el: {},
};

async function panelRefresh() {
    try {
        const data = await apiNow(false);
        panel.now = data;
        panel.requests = data.requests || null;
        const t = data.track;
        panel.el.nowTitle.textContent = t.title || '—';
        panel.el.nowArtist.textContent = (t.artist || '') + (t.album ? ' · ' + t.album : '');
        panel.el.nowCover.style.backgroundImage = t.cover_url ? `url('${absUrl(t.cover_url)}')` : '';
        panel.el.nowLine.textContent = requestLine(data);
        panel.el.voteUp.classList.toggle('voted', panel.votedTrackId === t.id);
        if (panel.votedTrackId !== t.id) panel.el.voteDown.classList.remove('voted');
        panelRenderQueue();
        if (panel.requests && panel.requests.enabled === false) {
            panelStatus('Requests are off on this station right now.', true);
        } else if (panel.requests && panel.requests.cooldown_s > 0 && !panel.el.status.textContent.startsWith('🎙️')) {
            panelStatus('⏳ You can request another track in ' + (panel.requests.cooldown_s >= 90 ? Math.ceil(panel.requests.cooldown_s / 60) + ' min' : panel.requests.cooldown_s + ' s') + '.');
        }
    } catch (e) {
        console.error('[Radio panel] refresh failed:', e);
    }
}

function panelRenderChips() {
    const current = common.settingsStore.get('channel') || '';
    panel.el.chips.innerHTML = '';
    for (const ch of panel.channels) {
        const slug = ch.slug || '';
        const b = document.createElement('button');
        b.className = 'chip' + (slug === current ? ' active' : '');
        b.textContent = ch.name;
        b.addEventListener('click', () => {
            common.settingsStore.set('channel', slug);   // the bar retunes on 'changed'
            panelRenderChips();
            panel.now = null;
            panelRefresh();
        });
        panel.el.chips.appendChild(b);
    }
}

function panelRenderQueue() {
    const q = panel.requests && panel.requests.queue ? panel.requests.queue : [];
    if (!q.length) {
        panel.el.queue.innerHTML = '<span class="muted">No requests yet. Yours could be the first!</span>';
        return;
    }
    panel.el.queue.innerHTML = q.map(r => `
        <div class="reqitem"><span class="rpos">${r.position}</span>
            <img src="${escapeHtml(absUrl(r.cover_url || '/nowplay/covers/default.png'))}" alt="">
            <div class="rt"><b>${escapeHtml(r.title)}</b><small>${escapeHtml(r.artist || '')}${r.requested_by ? ' · requested by ' + escapeHtml(r.requested_by) : ''}${r.via_discord ? ' · via Discord' : ''}</small></div>
        </div>`).join('');
}

function panelStatus(msg, isErr) {
    panel.el.status.textContent = msg || '';
    panel.el.status.classList.toggle('err', !!isErr);
}

function panelFeedback(msg) {
    panel.el.feedback.textContent = msg;
    setTimeout(() => { panel.el.feedback.textContent = ''; }, 2500);
}

async function panelVote(vote) {
    const id = panel.now && panel.now.track && panel.now.track.id;
    if (!id) return;
    try {
        const res = await fetch(`${BASE}/nowplay/api/vote.php`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({track_id: id, vote}),
        });
        const data = await res.json();
        panelFeedback(data.success ? (vote === 8 ? '👍 Thanks!' : '👎 Noted!') : (data.message || 'Vote error'));
        if (data.success) {
            panel.votedTrackId = id;
            panel.el.voteUp.classList.toggle('voted', vote === 8);
            panel.el.voteDown.classList.toggle('voted', vote !== 8);
        }
    } catch (e) {
        panelFeedback('Vote error');
    }
}

function panelSearchInput() {
    const q = panel.el.search.value.trim();
    clearTimeout(panel.searchTimer);
    if (q.length < 2) { panel.el.results.innerHTML = ''; panel.lastQuery = ''; return; }
    panel.searchTimer = setTimeout(() => panelSearch(q), 300);
}

async function panelSearch(q) {
    if (q === panel.lastQuery) return;
    panel.lastQuery = q;
    try {
        const res = await fetch(`${RADIO_API}?action=request_search${channelParam()}&q=${encodeURIComponent(q)}`);
        const data = await res.json();
        if (panel.el.search.value.trim() !== q) return;
        const tracks = (data && data.tracks) || [];
        if (!tracks.length) {
            panel.el.results.innerHTML = `<span class="muted">Nothing on this station matches "${escapeHtml(q)}".</span>`;
            return;
        }
        panel.el.results.innerHTML = tracks.map(t => `
            <div class="reqitem">
                <img src="${escapeHtml(absUrl(t.cover_url || '/nowplay/covers/default.png'))}" alt="">
                <div class="rt"><b>${escapeHtml(t.title)}</b><small>${escapeHtml(t.artist || '')}${t.album ? ' · ' + escapeHtml(t.album) : ''}</small></div>
                <button class="rbtn" data-id="${t.id}" ${t.already_queued ? 'disabled' : ''}>${t.already_queued ? 'Queued' : 'Request'}</button>
            </div>`).join('');
    } catch (e) {
        console.error('[Radio panel] search failed:', e);
    }
}

async function panelRequest(trackId, btn) {
    btn.disabled = true;
    btn.textContent = '…';
    const name = (common.settingsStore.get('requesterName') || '').trim().slice(0, 40);
    try {
        const fd = new FormData();
        const ch = common.settingsStore.get('channel');
        if (ch) fd.append('channel', ch);
        fd.append('track_id', String(trackId));
        fd.append('lid', listenerId);
        fd.append('name', name);
        fd.append('src', SOURCE);
        const res = await fetch(`${RADIO_API}?action=request`, {method: 'POST', body: fd});
        const data = await res.json();
        if (!data.success) {
            panelStatus(data.error || 'Request failed', true);
            btn.disabled = false;
            btn.textContent = 'Request';
            return;
        }
        panel.requests = panel.requests || {};
        panel.requests.queue = data.queue || [];
        panel.requests.cooldown_s = data.cooldown_s || 0;
        panelRenderQueue();
        btn.textContent = 'Queued';
        panelStatus(`🎙️ "${data.track.title}" is in the queue (#${data.position}). It plays after the current track${data.position > 1 ? ' and the requests before it' : ''}.`);
        setTimeout(() => {
            panel.el.search.value = '';
            panel.el.results.innerHTML = '';
            panel.lastQuery = '';
        }, 2500);
    } catch (e) {
        panelStatus('Network error, try again', true);
        btn.disabled = false;
        btn.textContent = 'Request';
    }
}

function buildPanel() {
    const content = document.getElementById('content');
    const root = document.createElement('div');
    root.className = 'panel';
    root.innerHTML = `
        <div class="nowrow">
            <div class="cover"></div>
            <div class="info"><div class="title"></div><div class="artist"></div><div class="nextreq"></div></div>
        </div>
        <div class="row votes"></div>
        <div class="phead">Stations</div>
        <div class="chips"></div>
        <div class="phead">Request a song</div>
        <input type="text" class="reqsearch" placeholder="Type part of a title…" autocomplete="off">
        <div class="reqlist results"></div>
        <div class="status"></div>
        <div class="phead">Up next by request</div>
        <div class="reqlist queue"><span class="muted">No requests yet.</span></div>`;
    content.appendChild(root);
    const e = panel.el;
    e.nowCover = root.querySelector('.nowrow .cover');
    e.nowTitle = root.querySelector('.nowrow .title');
    e.nowArtist = root.querySelector('.nowrow .artist');
    e.nowLine = root.querySelector('.nowrow .nextreq');
    e.chips = root.querySelector('.chips');
    e.search = root.querySelector('.reqsearch');
    e.results = root.querySelector('.results');
    e.status = root.querySelector('.status');
    e.queue = root.querySelector('.queue');

    const votes = root.querySelector('.votes');
    e.voteUp = button('vote', 'up', 'I like this track');
    e.voteDown = button('vote', 'down', 'Not my cup of tea');
    e.voteUp.addEventListener('click', () => panelVote(8));
    e.voteDown.addEventListener('click', () => panelVote(3));
    e.feedback = document.createElement('span');
    e.feedback.className = 'feedback';
    const filler = document.createElement('span');
    filler.className = 'filler';
    const openSite = button('ext', 'external', 'Open the radio on lucadegre.it');
    openSite.addEventListener('click', () => {
        const ch = common.settingsStore.get('channel');
        window.open(`${BASE}/nowplay/radio/${ch ? encodeURIComponent(ch) : ''}`, '_blank');
    });
    votes.append(e.voteUp, e.voteDown, e.feedback, filler, openSite);

    e.search.addEventListener('input', panelSearchInput);
    e.results.addEventListener('click', ev => {
        const b = ev.target.closest('button.rbtn[data-id]');
        if (b && !b.disabled) panelRequest(parseInt(b.dataset.id, 10), b);
    });
}

export async function panelMain() {
    common.initInteractionListeners();
    buildPanel();
    panel.channels = await apiChannels();
    panelRenderChips();
    await panelRefresh();
    setInterval(panelRefresh, POLL_MS);
    common.settingsStore.addEventListener('changed', ev => {
        if (ev.data.changed.has('channel')) {
            panelRenderChips();
            panelRefresh();
        }
    });
}

// =====================================================
// SETTINGS WINDOW
// =====================================================

export async function settingsMain() {
    common.initInteractionListeners();
    await common.initSettingsForm('form#options')();
    const sc = document.querySelector('#song-conn');
    if (sc) {
        // the only warning always in sight: without it the option silently does nothing
        const show = st => {
            sc.style.display = !st?.connected && common.settingsStore.get('songToChat') ? '' : 'none';
        };
        let last = null;
        common.subscribe('status', st => show(last = st), {source: 'gameConnection', persistent: true});
        common.rpc.getGameConnectionStatus().then(st => show(last = st)).catch(() => show(null));
        common.settingsStore.addEventListener('changed', () => show(last));
    }
    const select = document.querySelector('select[name="channel"]');
    if (!select) return;
    const channels = await apiChannels();
    for (const ch of channels) {
        const opt = document.createElement('option');
        opt.value = ch.slug || '';
        opt.textContent = ch.name;
        select.appendChild(opt);
    }
    select.value = common.settingsStore.get('channel') || '';
}
