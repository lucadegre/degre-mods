/**
 * DEGRE Chat Translate v1.2
 * Zwift chat with every message translated into your language.
 *
 * Written from scratch on the public Sauce4Zwift mod API (the same calls the
 * built-in Chat window uses: subscribe('chat'), rpc.getChatHistory). No code
 * is copied from Sauce's own chat page, so this file stays under the DEGRE
 * Mods licence.
 *
 * READ ONLY by design: Sauce follows the race with its own Fan View
 * account, so it cannot write in the rider's name and never sees direct
 * messages. The team writes with SpeakOn (voice -> Zwift chat).
 *
 * Translation engines:
 *  - "google" (default): Google Translate's free web endpoint. No key, no
 *    setup. It also tells us the source language, so messages already in
 *    your language are left alone. Unofficial: if Google throttles it (429)
 *    the engine pauses for a while and messages show untranslated.
 *  - "gemini": Google Gemini with the rider's OWN API key (same idea as
 *    SpeakOn). Understands Zwift slang ("RO", "pull", "sit in") instead of
 *    translating word by word. On any Gemini error the message falls back
 *    to the free engine, and a Gemini rate limit pauses Gemini for a minute.
 *
 * Cost control: an LRU cache (same text -> same translation), at most two
 * requests in flight, and no request at all for messages without letters
 * or made only of chat-isms everybody understands ("RO", "gg", "thx").
 */

import * as sauce from '/pages/src/../../shared/sauce/index.mjs';
import * as common from '/pages/src/common.mjs';

const H = sauce.locale.human;

common.settingsStore.setDefault({
    targetLang: 'auto',        // 'auto' = language of this computer
    engine: 'google',          // google | gemini
    geminiKey: '',
    showOriginal: true,
    cleanup: 120,              // seconds before a message fades out (0 = never)
    reverseOrder: false,
    rightAlign: false,
    showLive: true,            // power / HR / gap of the sender under the name
    messageTransparency: 30,
    textSize: 100,             // percent of the normal text size (60-160)
    solidBackground: false,
    backgroundColor: '#00ff00',
    demo: false,               // fake foreign messages, to try it off-game (reopen the window)
    ttsMode: 'team',           // read aloud: off | team | all
                               // (no direct messages: Sauce reads the chat with its own
                               //  Fan View account, DMs to the rider never reach it)
    ttsName: true,             // say who wrote it ("Marco: ...")
    ttsVoice: '',              // voice for men and riders of unknown gender ('' = automatic)
    ttsVoiceFemale: '',        // voice for women ('' = automatic)
    ttsEngine: 'system',       // system (the computer's voices) | gemini (online, Gemini key)
    ttsRate: 1.1,
    ttsVolume: 100,
});

export const LANGUAGES = [
    ['auto', 'Same as this computer'],
    ['en', 'English'], ['it', 'Italiano'], ['de', 'Deutsch'], ['fr', 'Français'],
    ['es', 'Español'], ['nl', 'Nederlands'], ['pt', 'Português'], ['pl', 'Polski'],
    ['da', 'Dansk'], ['sv', 'Svenska'], ['no', 'Norsk'], ['fi', 'Suomi'],
    ['cs', 'Čeština'], ['hu', 'Magyar'], ['ro', 'Română'], ['el', 'Ελληνικά'],
    ['tr', 'Türkçe'], ['ru', 'Русский'], ['uk', 'Українська'], ['ja', '日本語'],
    ['ko', '한국어'], ['zh-CN', '中文 (简体)'], ['zh-TW', '中文 (繁體)'],
];

// Whole messages that every Zwifter reads in any language: never translated
const UNIVERSAL = new Set([
    'ro', 'ride on', 'rideon', 'gg', 'gl', 'glhf', 'thx', 'thanks', 'ty', 'lol',
    'ok', 'okay', 'k', 'yes', 'no', 'go', 'gogogo', 'go go go', 'hi', 'hello',
    'bye', 'brb', 'wtf', 'omg', 'nice', 'gj', 'wp', 'gz', 'grats', 'ciao',
]);

const GOOGLE_URL = 'https://translate.googleapis.com/translate_a/single';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const GOOGLE_PAUSE_MS = 10 * 60 * 1000;
const GEMINI_PAUSE_MS = 60 * 1000;
const GEMINI_TIMEOUT_MS = 5000;
const GOOGLE_TIMEOUT_MS = 5000;
const MAX_IN_FLIGHT = 2;
const CACHE_MAX = 400;
const FADEOUT_S = 5;

const GEMINI_INSTRUCTION =
    'You translate chat messages typed by riders in Zwift, the indoor cycling game. ' +
    'They are short, casual, often with typos and slang: keep the tone. Common terms: ' +
    'RO / Ride On (a cheer, keep as "Ride On"), pull, sit in, draft, gap, sprint, KOM, ' +
    'lap, ZRL, TTT, PowerUp, Watopia, w/kg, FTP, bonk, drop / dropped, attack, regroup. ' +
    'Keep numbers, units, names and emoji as they are. If the message is already in the ' +
    'target language, or has nothing to translate, reply with exactly __SAME__. ' +
    'Otherwise output ONLY the translation: no quotes, no notes, no alternatives.';


// =====================================================
// TRANSLATION
// =====================================================

function targetLang() {
    const t = common.settingsStore.get('targetLang') || 'auto';
    if (t !== 'auto') {
        return t;
    }
    const nav = (navigator.language || 'en').toLowerCase();
    if (nav.startsWith('zh')) {
        return nav.includes('tw') || nav.includes('hk') ? 'zh-TW' : 'zh-CN';
    }
    return nav.split('-')[0];
}

function langLabel(code) {
    return (code || '').toUpperCase().replace('ZH-CN', 'ZH').replace('ZH-TW', 'ZH');
}

function needsTranslation(text) {
    const t = (text || '').trim();
    if (t.length < 2 || !/\p{L}/u.test(t)) {
        return false;
    }
    const norm = t.toLowerCase().replace(/[!.?,:;)(\s]+/g, ' ').trim();
    return !UNIVERSAL.has(norm);
}

const cache = new Map();   // key "lang|text" -> {text, from} ; text null = no translation needed
function cacheGet(k) {
    if (!cache.has(k)) {
        return undefined;
    }
    const v = cache.get(k);
    cache.delete(k);          // refresh LRU position
    cache.set(k, v);
    return v;
}
function cachePut(k, v) {
    cache.set(k, v);
    if (cache.size > CACHE_MAX) {
        cache.delete(cache.keys().next().value);
    }
}

const pausedUntil = {google: 0, gemini: 0};
let lastNotice = '';

function notice(msg) {
    if (msg === lastNotice) {
        return;
    }
    lastNotice = msg;
    const el = document.querySelector('#translate-status');
    if (el) {
        el.textContent = msg;
        el.classList.toggle('visible', !!msg);
    }
}

async function fetchWithTimeout(url, opts, ms) {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), ms);
    try {
        return await fetch(url, {...opts, signal: ctrl.signal});
    } finally {
        clearTimeout(to);
    }
}

async function translateGoogle(text, tl) {
    const url = `${GOOGLE_URL}?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(text)}`;
    const resp = await fetchWithTimeout(url, {}, GOOGLE_TIMEOUT_MS);
    if (resp.status === 429) {
        pausedUntil.google = Date.now() + GOOGLE_PAUSE_MS;
        notice('Translation paused for a few minutes (Google limit)');
        throw new Error('throttled');
    }
    if (!resp.ok) {
        throw new Error(`google ${resp.status}`);
    }
    const data = await resp.json();
    const from = (data?.[2] || '').toLowerCase();
    if (from && (from === tl.toLowerCase() || from.split('-')[0] === tl.split('-')[0])) {
        return {text: null, from};
    }
    const out = (data?.[0] || []).map(seg => seg?.[0] || '').join('').trim();
    if (!out || out === text.trim()) {
        return {text: null, from};
    }
    return {text: out, from};
}

// Gemini model discovery: Google renames models often, so ask the key which
// flash models it can use and take the newest "lite" (fast, free-tier friendly)
let geminiModel = {key: '', name: ''};

async function pickGeminiModel(key) {
    if (geminiModel.key === key && geminiModel.name) {
        return geminiModel.name;
    }
    const resp = await fetchWithTimeout(`${GEMINI_BASE}/models?pageSize=200`,
        {headers: {'x-goog-api-key': key}}, GEMINI_TIMEOUT_MS);
    if (resp.status === 400 || resp.status === 401 || resp.status === 403) {
        throw new Error('Google rejected the key (check that you copied all of it)');
    }
    if (!resp.ok) {
        throw new Error(`Gemini answered ${resp.status}, try again in a minute`);
    }
    const names =((await resp.json()).models || [])
        .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map(m => (m.name || '').replace(/^models\//, ''));
    const ver = n => parseFloat((n.match(/^gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
    const stable = names.filter(n => /^gemini-\d+(\.\d+)?-flash(-lite)?$/.test(n));
    const pool = stable.length ? stable : names.filter(n => /^gemini-\d+(\.\d+)?-flash/.test(n));
    pool.sort((a, b) => ((b.includes('-lite') - a.includes('-lite')) || (ver(b) - ver(a))));
    if (!pool.length) {
        throw new Error('no flash model for this key');
    }
    geminiModel = {key, name: pool[0]};
    return pool[0];
}

async function translateGemini(text, tl, key) {
    const model = await pickGeminiModel(key);
    const langName = (LANGUAGES.find(l => l[0] === tl) || [tl, tl])[1];
    const thinking = ver => ver >= 3 ? {thinkingLevel: 'minimal'} : {thinkingBudget: 0};
    const v = parseFloat((model.match(/^gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
    const body = withThinking => ({
        system_instruction: {parts: [{text: GEMINI_INSTRUCTION}]},
        contents: [{role: 'user', parts: [{text: `Target language: ${langName} (${tl}).\n\nMessage: ${text}`}]}],
        generationConfig: Object.assign({temperature: 0.2, maxOutputTokens: 512},
            withThinking ? {thinkingConfig: thinking(v)} : {}),
    });
    const url = `${GEMINI_BASE}/models/${model}:generateContent`;
    const post = b => fetchWithTimeout(url, {
        method: 'POST',
        headers: {'content-type': 'application/json', 'x-goog-api-key': key},
        body: JSON.stringify(b),
    }, GEMINI_TIMEOUT_MS);
    let resp = await post(body(true));
    if (resp.status === 400) {
        resp = await post(body(false));   // model doesn't accept the thinking knob
    }
    if (resp.status === 404) {
        geminiModel = {key: '', name: ''};   // model retired: rediscover next time
    }
    if (resp.status === 429 || resp.status === 503) {
        pausedUntil.gemini = Date.now() + GEMINI_PAUSE_MS;
        notice('Gemini busy: using the free translator for a minute');
        throw new Error(`gemini ${resp.status}`);
    }
    if (!resp.ok) {
        throw new Error(`gemini ${resp.status}`);
    }
    const data = await resp.json();
    const out = (data?.candidates?.[0]?.content?.parts || [])
        .map(p => p.text || '').join('').trim().replace(/^["“]|["”]$/g, '');
    if (!out || out.includes('__SAME__') || out === text.trim()) {
        return {text: null, from: ''};
    }
    return {text: out, from: ''};
}

let inFlight = 0;
const waiting = [];

async function withSlot(fn) {
    if (inFlight >= MAX_IN_FLIGHT) {
        await new Promise(resolve => waiting.push(resolve));
    }
    inFlight++;
    try {
        return await fn();
    } finally {
        inFlight--;
        const next = waiting.shift();
        if (next) {
            next();
        }
    }
}

/**
 * Resolves to {text, from} where text is the translation or null when the
 * message should be shown as is (already in your language, nothing to
 * translate, or every engine unavailable).
 */
async function translate(text) {
    const tl = targetLang();
    if (!needsTranslation(text)) {
        return {text: null, from: ''};
    }
    const k = `${tl}|${text}`;
    const hit = cacheGet(k);
    if (hit !== undefined) {
        return hit;
    }
    const s = common.settingsStore.get();
    const now = Date.now();
    const useGemini = s.engine === 'gemini' && s.geminiKey && pausedUntil.gemini < now;
    let result = null;
    await withSlot(async () => {
        if (useGemini) {
            try {
                result = await translateGemini(text, tl, s.geminiKey.trim());
            } catch (e) {
                console.warn('Gemini translation failed, falling back:', e.message);
            }
        }
        if (!result && pausedUntil.google < Date.now()) {
            try {
                result = await translateGoogle(text, tl);
            } catch (e) {
                console.warn('Google translation failed:', e.message);
            }
        }
    });
    if (!result) {
        return {text: null, from: '', failed: true};   // not cached: try again next time
    }
    if (pausedUntil.google < Date.now() && pausedUntil.gemini < Date.now()) {
        notice('');
    }
    cachePut(k, result);
    return result;
}

/** One-shot check for the settings page: {ok, message}. */
export async function testGeminiKey(key) {
    key = (key || '').trim();
    if (!key) {
        return {ok: false, message: 'Paste your key first.'};
    }
    try {
        geminiModel = {key: '', name: ''};
        const model = await pickGeminiModel(key);
        const r = await translateGemini('Nice pull, sit in for a bit and then we go!', targetLang() === 'en' ? 'it' : targetLang(), key);
        return {ok: true, message: `Key OK (${model}): “${r.text || 'no translation needed'}”`};
    } catch (e) {
        return {ok: false, message: `Key not working: ${e.message}`};
    }
}


// =====================================================
// READ ALOUD (text to speech, the computer's own voices)
// =====================================================

// Missed messages older than this are not recovered (10 min)
const RECOVER_MAX_AGE_S = 600;
const TTS_MAX_QUEUE = 3;        // a burst of messages: the oldest unread are dropped
const TTS_MAX_CHARS = 220;
const ttsState = {muted: false, selfId: null, selfTeam: null, queue: [], speaking: false, current: null};

// Voice by the rider's gender (Luca 10/11): the Zwift profile Sauce reads has
// gender 'male' / 'female'. The speech API does not say a voice's gender, so
// "automatic" goes by the voice name (Windows: Elsa / Cosimo for Italian...)
const FEMALE_VOICES = /\b(elsa|lucia|zira|hazel|susan|eva|linda|catherine|heera|hedda|katja|hortense|julie|helena|laura|sabina|paulina|maria|irina|haruka|ayumi|huihui|yaoyao|heami|zuzana|vlasta|paulina|hanna|helle|frida|karen|samantha|victoria|alice|amelie|anna|ioana|sara|nora|zosia|monica|paulina|female|woman)\b/i;
const MALE_VOICES = /\b(cosimo|david|mark|george|james|richard|ravi|stefan|paul|pablo|raul|ivan|ichiro|kangkang|daniel|andika|claude|bart|filip|jakub|adam|pavel|jon|male|man|luca|diego|thomas|alex|fred|jorge|juan|yuri|reed)\b/i;
const genderCache = new Map();      // athleteId -> 'male' | 'female' | null

async function riderGender(id) {
    if (id == null) {
        return null;
    }
    if (genderCache.has(id)) {
        return genderCache.get(id);
    }
    let g = null;
    try {
        const a = await common.rpc.getAthlete(id);
        g = a?.gender === 'female' ? 'female' : a?.gender === 'male' ? 'male' : null;
    } catch {
        // unknown: default voice
    }
    genderCache.set(id, g);
    return g;
}

function ttsVoice(gender) {
    if (!('speechSynthesis' in window)) {
        return null;
    }
    const vs = speechSynthesis.getVoices();
    const s = common.settingsStore.get();
    const female = gender === 'female';
    const chosen = female ? s.ttsVoiceFemale : s.ttsVoice;
    const byName = chosen && vs.find(v => v.name === chosen);
    if (byName) {
        return byName;
    }
    const tl = targetLang().toLowerCase().split('-')[0];
    const inLang = vs.filter(v => v.lang?.toLowerCase().startsWith(tl));
    const want = female ? FEMALE_VOICES : MALE_VOICES;
    return inLang.find(v => want.test(v.name)) || inLang[0] || null;
}

// Gemini voices (Luca 11/11): online, natural, with the same key as the
// translation. Newest model first; a 404 moves to the next one. Any error
// or a used-up quota falls back to the computer's voices for a while.
const GEMINI_TTS_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts',
    'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts'];
const GEMINI_TTS_TIMEOUT_MS = 8000;
const GEMINI_TTS_PAUSE_MS = 5 * 60 * 1000;
// Prebuilt voices: the API does not say the gender, these are the known ones
export const GEMINI_VOICES = {
    male: ['Charon', 'Puck', 'Fenrir', 'Orus', 'Enceladus', 'Iapetus', 'Algieba', 'Algenib',
        'Rasalgethi', 'Alnilam', 'Schedar', 'Achird', 'Zubenelgenubi', 'Sadachbia', 'Sadaltager', 'Umbriel'],
    female: ['Kore', 'Aoede', 'Leda', 'Zephyr', 'Autonoe', 'Callirrhoe', 'Despina', 'Erinome',
        'Gacrux', 'Laomedeia', 'Pulcherrima', 'Sulafat', 'Vindemiatrix', 'Achernar'],
};
const geminiTts = {model: 0, form: 0, pausedUntil: 0, lastMs: 0, lastError: '', sent: []};

// Free keys have a per-minute and a per-day limit (Luca 15/11: a burst of
// greetings used up the minute and the voice went silent for 5 minutes).
// The per-minute limit Google reports in the 429 is remembered, and the
// widget stays one request below it: over it, the computer voice reads.
const RPM_KEY = 'degre-chat-gemini-tts-rpm';
function rpmLimit() {
    try {
        return Number(localStorage.getItem(RPM_KEY)) || 0;
    } catch {
        return 0;
    }
}
function geminiBudgetLeft() {
    const now = Date.now();
    geminiTts.sent = geminiTts.sent.filter(t => now - t < 60000);
    const lim = rpmLimit();
    return !lim || geminiTts.sent.length < Math.max(1, lim - 1);
}

/** Reads Google's 429: per minute or per day, how long to wait, the limit. */
async function quotaError(resp) {
    let info = {};
    try {
        info = (await resp.json())?.error || {};
    } catch {
        // no body
    }
    const details = info.details || [];
    const ids = details.flatMap(d => (d.violations || []).map(v => v.quotaId || '')).join(' ');
    const daily = /PerDay/i.test(ids) || (!/PerMinute/i.test(ids) && /per day|daily/i.test(info.message || ''));
    const retry = details.find(d => d.retryDelay)?.retryDelay;
    let waitMs = retry ? parseFloat(retry) * 1000 : 0;
    const lim = Number(((info.message || '').match(/limit:\s*(\d+)/) || [])[1]) || 0;
    if (!daily && lim) {
        try {
            localStorage.setItem(RPM_KEY, String(lim));
        } catch {
            // private mode: guessed again next time
        }
    }
    if (!waitMs) {
        waitMs = daily ? 60 * 60 * 1000 : 30 * 1000;
    }
    const e = new Error(daily ? 'free quota for today used up' : 'per-minute limit reached');
    e.status = 429;
    e.waitMs = Math.min(waitMs + 1000, daily ? 6 * 60 * 60 * 1000 : 5 * 60 * 1000);
    e.daily = daily;
    return e;
}

function pcmToWav(pcm, rate = 24000) {
    const h = new DataView(new ArrayBuffer(44));
    const w = (o, str) => [...str].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); h.setUint32(4, 36 + pcm.length, true); w(8, 'WAVE'); w(12, 'fmt ');
    h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
    h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true);
    h.setUint16(34, 16, true); w(36, 'data'); h.setUint32(40, pcm.length, true);
    return new Blob([h.buffer, pcm], {type: 'audio/wav'});
}

/** Text -> audio Blob (wav) from Gemini. Throws on any problem. */
// One voice per rider (Luca 11/11): picked from the rider's Zwift id, so the
// same rider always has the same voice, in every race and on every PC. Men
// and riders of unknown gender from the male voices, women from the female.
function geminiVoiceFor(riderId, gender) {
    const list = gender === 'female' ? GEMINI_VOICES.female : GEMINI_VOICES.male;
    const n = Math.abs(Math.imul(Number(riderId) || 0, 2654435761)) >>> 0;
    return list[n % list.length];
}

export async function geminiSpeech(text, gender, key, riderId) {
    const voice = geminiVoiceFor(riderId, gender);
    const t0 = performance.now();
    // the voice field changed name over the API versions: new form first
    const bodies = [
        {voiceConfig: {voice}},
        {voiceConfig: {prebuiltVoiceConfig: {voiceName: voice}}},
    ];
    while (geminiTts.model < GEMINI_TTS_MODELS.length) {
        const model = GEMINI_TTS_MODELS[geminiTts.model];
        let resp;
        for (let i = geminiTts.form; i < bodies.length; i++) {
            const speechConfig = bodies[i];
            geminiTts.sent.push(Date.now());
            resp = await fetchWithTimeout(`${GEMINI_BASE}/models/${model}:generateContent`, {
                method: 'POST',
                headers: {'content-type': 'application/json', 'x-goog-api-key': key},
                body: JSON.stringify({
                    contents: [{role: 'user', parts: [{text}]}],
                    generationConfig: {responseModalities: ['AUDIO'], speechConfig},
                }),
            }, GEMINI_TTS_TIMEOUT_MS);
            if (resp.status !== 400) {
                if (resp.ok) {
                    geminiTts.form = i;     // remember the form this model accepts
                }
                break;
            }
        }
        if (resp.status === 404) {
            geminiTts.model++;      // model not there (any more): next one
            geminiTts.form = 0;
            continue;
        }
        if (resp.status === 429) {
            throw await quotaError(resp);
        }
        if (!resp.ok) {
            const e = new Error(resp.status === 401 || resp.status === 403 ? 'key rejected' : `Gemini answered ${resp.status}`);
            e.status = resp.status;
            throw e;
        }
        const data = await resp.json();
        const part = (data?.candidates?.[0]?.content?.parts || []).find(p => p.inlineData?.data);
        if (!part) {
            throw new Error('no audio in the answer');
        }
        const bin = Uint8Array.from(atob(part.inlineData.data), c => c.charCodeAt(0));
        const mime = part.inlineData.mimeType || '';
        const isWav = bin[0] === 0x52 && bin[1] === 0x49 && bin[2] === 0x46 && bin[3] === 0x46;   // "RIFF"
        const rate = Number((mime.match(/rate=(\d+)/) || [])[1]) || 24000;
        geminiTts.lastMs = Math.round(performance.now() - t0);
        return {blob: isWav ? new Blob([bin], {type: 'audio/wav'}) : pcmToWav(bin, rate), model, voice};
    }
    geminiTts.model = 0;
    throw new Error('no Gemini voice model available for this key');
}

function speakSystem(text, gender, done) {
    if (!('speechSynthesis' in window)) {
        done();
        return;
    }
    const s = common.settingsStore.get();
    const u = new SpeechSynthesisUtterance(text);
    const v = ttsVoice(gender);
    if (v) {
        u.voice = v;
        u.lang = v.lang;
    } else {
        u.lang = targetLang();
    }
    u.rate = Number(s.ttsRate) || 1;
    u.volume = Math.min(1, Math.max(0, (Number(s.ttsVolume) || 100) / 100));
    // Chromium sometimes never fires 'end' (utterance garbage collected,
    // audio device changed...): 'speaking' stayed true and the voice went
    // silent for good until the window was reopened (Luca 10/11, second
    // race in a row). Keep a reference and give up after a generous time.
    ttsState.current = u;
    const watchdog = setTimeout(() => {
        speechSynthesis.cancel();
        done();
    }, 4000 + text.length * 150 / (u.rate || 1));
    const end = () => {
        clearTimeout(watchdog);
        done();
    };
    u.onend = end;
    u.onerror = end;
    speechSynthesis.speak(u);
}

async function speakGemini(text, gender, riderId, done) {
    const s = common.settingsStore.get();
    let url;
    try {
        const {blob} = await geminiSpeech(text, gender, s.geminiKey.trim(), riderId);
        url = URL.createObjectURL(blob);
    } catch (e) {
        geminiTts.lastError = e.message;
        const wait = e.waitMs || GEMINI_TTS_PAUSE_MS;
        geminiTts.pausedUntil = Date.now() + wait;
        const mins = Math.round(wait / 60000);
        addSysNote(`Gemini voice: ${e.message}. Computer voices for ` +
            (wait < 90000 ? `${Math.round(wait / 1000)} seconds` : mins >= 90 ? `${Math.round(mins / 60)} hours` : `${mins} minutes`));
        speakSystem(text, gender, done);
        return;
    }
    const a = new Audio(url);
    a.volume = Math.min(1, Math.max(0, (Number(s.ttsVolume) || 100) / 100));
    a.playbackRate = Number(s.ttsRate) || 1;
    ttsState.current = a;
    let watchdog;
    const end = () => {
        clearTimeout(watchdog);
        URL.revokeObjectURL(url);
        done();
    };
    a.onended = end;
    a.onerror = end;
    a.onloadedmetadata = () => {
        clearTimeout(watchdog);
        watchdog = setTimeout(end, (a.duration / a.playbackRate) * 1000 + 3000);
    };
    watchdog = setTimeout(end, 30000);
    a.play().catch(end);
}

// Gemini voice notes go into the chat itself, black, and scroll away with
// the messages (Luca 15/11: the status line vanished before he could read it)
let addSysNote = msg => notice(msg);
let budgetNoteAt = 0;

function useGeminiVoice() {
    const s = common.settingsStore.get();
    return s.ttsEngine === 'gemini' && !!(s.geminiKey || '').trim() && geminiTts.pausedUntil < Date.now() &&
        geminiBudgetLeft();
}

function ttsNext() {
    if (ttsState.speaking || !ttsState.queue.length) {
        return;
    }
    const item = ttsState.queue.shift();
    let {text, gender, from} = typeof item === 'string' ? {text: item, gender: null} : item;
    // The same rider wrote again while waiting: one reading (one request),
    // no extra wait, only what is already in the queue
    while (from != null && ttsState.queue[0]?.from === from) {
        text += '. ' + ttsState.queue.shift().body;
    }
    ttsState.speaking = true;
    let finished = false;
    const done = () => {
        if (finished) {
            return;
        }
        finished = true;
        ttsState.current = null;
        ttsState.speaking = false;
        ttsNext();
    };
    const st = common.settingsStore.get();
    if (st.ttsEngine === 'gemini' && (st.geminiKey || '').trim() && geminiTts.pausedUntil < Date.now() &&
        !geminiBudgetLeft() && Date.now() - budgetNoteAt > 60000) {
        budgetNoteAt = Date.now();
        addSysNote(`Gemini voice: near the free limit of ${rpmLimit()} messages per minute. ` +
            'Computer voices for the next messages');
    }
    if (useGeminiVoice()) {
        speakGemini(text, gender, from, done);
    } else {
        speakSystem(text, gender, done);
    }
}

function teamKey(t) {
    return String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Decide whether a message is read aloud, and queue it. */
async function maybeSpeak(chat, text) {
    const s = common.settingsStore.get();
    const mode = s.ttsMode || 'off';
    if (mode === 'off' || ttsState.muted || chat.muted || !text ||
        (!('speechSynthesis' in window) && !useGeminiVoice())) {
        return;
    }
    if (ttsState.selfId && chat.from === ttsState.selfId) {
        return;   // my own messages
    }
    const mate = ttsState.selfTeam && teamKey(chat.team) === ttsState.selfTeam;
    // 'dm' was an option of the first lab build: treated as 'team'
    if ((mode === 'team' || mode === 'dm') && !mate) {
        return;
    }
    let line = String(text).replace(/\s+/g, ' ').trim();
    if (line.length > TTS_MAX_CHARS) {
        line = line.slice(0, TTS_MAX_CHARS) + '…';
    }
    const body = line;
    if (s.ttsName !== false && chat.firstName) {
        line = `${chat.firstName}: ${line}`;
    }
    const gender = await riderGender(chat.from);
    ttsState.queue.push({text: line, body, gender, from: chat.from});
    while (ttsState.queue.length > TTS_MAX_QUEUE) {
        ttsState.queue.shift();
    }
    ttsNext();
}

async function refreshSelf() {
    try {
        const me = await common.rpc.getAthlete('self');
        if (me) {
            ttsState.selfId = me.id ?? ttsState.selfId;
            ttsState.selfTeam = teamKey(me.team) || null;
        }
    } catch {
        // not connected yet: try again later
    }
}

function syncTtsButton() {
    const off = ttsState.muted || (common.settingsStore.get('ttsMode') || 'off') === 'off';
    // title bar button and the always visible one in the corner (Luca 15/11)
    for (const b of document.querySelectorAll('#tts-toggle, #tts-float')) {
        b.innerHTML = `<ms>${off ? 'volume_off' : 'record_voice_over'}</ms>`;
        b.title = off ? 'Read aloud: off (click to turn on)' : 'Read aloud: on (click to mute)';
        b.classList.toggle('off', off);
    }
}


// =====================================================
// CHAT WINDOW
// =====================================================

function escapeHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, c =>
        ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
}

function nowTs() {
    const ts = common.getRealTime();
    return (ts instanceof Promise) ? Date.now() : ts;
}

function fmtAge(ts) {
    const age = (nowTs() - ts) / 1000 | 0;
    return age < 15 ? 'now' : H.relTime(ts, {short: true, maxParts: 1, html: true});
}

function fmtLive(data) {
    if (!data) {
        return '';
    }
    const parts = [];
    const p = data.stats?.power?.smooth?.[15];
    if (p != null) {
        parts.push(H.power(p, {suffix: true, html: true}));
    }
    if (data.state?.heartrate) {
        parts.push(H.number(data.state.heartrate, {suffix: 'bpm', html: true}));
    }
    if (!data.watching && data.gap != null) {
        const d = H.duration(Math.abs(data.gap), {short: true, separator: ' ', html: true});
        parts.push(`${d} <abbr class="unit">${data.gap > 0 ? 'behind' : 'ahead'}</abbr>`);
    }
    return parts.join(', ');
}

function applyLook(doc, content) {
    const s = common.settingsStore.get();
    const op = s.messageTransparency == null ? 0.7 : 1 - (s.messageTransparency / 100);
    doc.style.setProperty('--msg-opacity', op);
    const ts = Math.min(160, Math.max(60, Number(s.textSize) || 100));
    doc.style.setProperty('--text-scale', ts / 100);
    content.classList.toggle('reverse-order', !!s.reverseOrder);
    content.classList.toggle('right-align', !!s.rightAlign);
    doc.classList.toggle('hide-original', !s.showOriginal);
    doc.classList.toggle('hide-live', s.showLive === false);
    common.setBackground(s);
}

export async function main() {
    common.initInteractionListeners();
    const doc = document.documentElement;
    const content = document.querySelector('#content');
    const liveEls = new Map();       // athleteId -> Set of entry elements

    // Keep the newest message in view. No scrollbar: the window follows the
    // chat by itself. Newest at the bottom (normal) or on top (reverse
    // order: with column-reverse Chromium counts scrollTop from the bottom,
    // so the top is the most negative value).
    let pinUntil = 0;
    function pin() {
        content.scrollTop = content.classList.contains('reverse-order') ? -content.scrollHeight : content.scrollHeight;
    }
    function follow(ms = 1300) {
        // Bubbles grow for about a second (slide-in, translation arriving):
        // keep pinning while they do
        const start = !pinUntil || performance.now() > pinUntil;
        pinUntil = Math.max(pinUntil, performance.now() + ms);
        pin();
        if (start) {
            const loop = () => {
                pin();
                if (performance.now() < pinUntil) {
                    requestAnimationFrame(loop);
                } else {
                    pinUntil = 0;
                }
            };
            requestAnimationFrame(loop);
        }
    }
    new ResizeObserver(() => pin()).observe(content);
    document.addEventListener('degre-chat-grew', () => follow(400));
    let connected = false;

    applyLook(doc, content);
    common.settingsStore.addEventListener('changed', () => {
        applyLook(doc, content);
        for (const el of content.querySelectorAll('.entry')) {
            el._armCleanup?.();
        }
        follow(400);
    });

    refreshSelf();
    setInterval(refreshSelf, 60000);
    for (const ttsBtn of document.querySelectorAll('#tts-toggle, #tts-float')) {
        ttsBtn.addEventListener('click', ev => {
            ev.stopPropagation();
            if ((common.settingsStore.get('ttsMode') || 'off') === 'off') {
                common.settingsStore.set('ttsMode', 'team');
                ttsState.muted = false;
            } else {
                ttsState.muted = !ttsState.muted;
                if (ttsState.muted) {
                    ttsState.queue = [];
                    if ('speechSynthesis' in window) {
                        speechSynthesis.cancel();
                    }
                    if (ttsState.current instanceof HTMLAudioElement) {
                        ttsState.current.pause();
                    }
                    ttsState.current = null;
                    ttsState.speaking = false;
                }
            }
            syncTtsButton();
        });
    }
    syncTtsButton();
    common.settingsStore.addEventListener('changed', syncTtsButton);

    const setConn = st => doc.classList.toggle('connected', (connected = !!st?.connected));
    common.subscribe('status', setConn, {source: 'gameConnection', persistent: true});
    setConn(await common.rpc.getGameConnectionStatus());

    function onLive(data) {
        const html = fmtLive(data);
        for (const el of liveEls.get(data.athleteId) || []) {
            const live = el.querySelector('.live');
            if (live && live._html !== html) {
                live.innerHTML = html;
                live._html = html;
            }
        }
    }

    function trackLive(athleteId, el) {
        if (!liveEls.has(athleteId)) {
            liveEls.set(athleteId, new Set());
        }
        const set = liveEls.get(athleteId);
        if (!set.size) {
            common.subscribe(`athlete/${athleteId}`, onLive);
        }
        set.add(el);
        return () => {
            set.delete(el);
            if (!set.size) {
                common.unsubscribe(`athlete/${athleteId}`, onLive);
            }
        };
    }

    // A chunk = one message line: translation on top, original (small) below
    function makeChunk(message, chat = null, speakIt = false) {
        const chunk = document.createElement('div');
        chunk.className = 'chunk pending';
        chunk.innerHTML = `<div class="text">${escapeHtml(message)}</div>`;
        translate(message).then(r => {
            chunk.classList.remove('pending');
            requestAnimationFrame(() => document.dispatchEvent(new Event('degre-chat-grew')));
            if (r.text) {
                chunk.classList.add('translated');
                chunk.innerHTML =
                    `<div class="text">${escapeHtml(r.text)}</div>` +
                    `<div class="original">${r.from ? `<b>${escapeHtml(langLabel(r.from))}</b> ` : ''}${escapeHtml(message)}</div>`;
            } else if (r.failed) {
                chunk.classList.add('untranslated');
                chunk.title = 'Translation not available right now';
            }
            if (speakIt && chat) {
                maybeSpeak(chat, r.text || message);
            }
        });
        return chunk;
    }

    function lastEntry() {
        const all = content.querySelectorAll(':scope > .entry');
        return all[all.length - 1];
    }

    function armCleanup(el, ageS, untrack) {
        let to;
        el._armCleanup = () => {
            clearTimeout(to);
            const secs = common.settingsStore.get('cleanup');
            if (!secs) {
                return;
            }
            to = setTimeout(() => {
                el.classList.add('fadeout');
                el._armCleanup = null;
                untrack?.();
                setTimeout(() => el.remove(), FADEOUT_S * 1000);
            }, Math.max(0, secs - (ageS || 0)) * 1000);
        };
        el._armCleanup();
    }

    // Every message shown, to add the ones missed without doubles
    const seen = new Set();
    const chatKey = c => `${c.from}|${c.ts}|${c.message}`;

    function onChat(chat, ageS, opts = {}) {
        const key = chatKey(chat);
        if (seen.has(key)) {
            return null;
        }
        seen.add(key);
        if (seen.size > 2000) {
            seen.delete(seen.values().next().value);
        }
        const dm = !!chat.to;
        const prev = lastEntry();
        // Consecutive messages from the same rider go in the same bubble
        if (prev && Number(prev.dataset.from) === chat.from && prev.classList.contains('dm') === dm &&
            !prev.classList.contains('fadeout') && !chat.muted && !prev.classList.contains('muted')) {
            prev.dataset.ts = chat.ts;
            prev.querySelector('.message').appendChild(makeChunk(chat.message, chat, !opts.instant && !opts.quiet));
            follow();
            prev._armCleanup?.();
            return prev;
        }
        const el = document.createElement('div');
        el.className = 'entry' + (dm ? ' dm' : '');
        el.dataset.from = chat.from;
        el.dataset.ts = chat.ts;
        const name = [chat.firstName, chat.lastName].filter(x => x).join(' ');
        let untrack = null;
        if (chat.muted) {
            el.classList.add('muted');
            el.innerHTML = `<div class="body">Muted message from ${escapeHtml(name)}</div>`;
        } else {
            el.style.setProperty('--hue', `${chat.from % 360}deg`);
            el.innerHTML = `
                <a class="avatar" href="/pages/profile.html?id=${chat.from}&windowType=profile"
                   target="profile_popup_${chat.from}"><img src="${escapeHtml(chat.avatar || '/pages/images/blankavatar.png')}"/></a>
                <div class="body">
                    <div class="header">
                        <span class="name">${escapeHtml(name)}</span>
                        ${common.teamBadge(chat.team)}
                        <span class="age">${fmtAge(chat.ts)}</span>
                    </div>
                    <div class="live"></div>
                    <div class="message"></div>
                </div>`;
            el.querySelector('.message').appendChild(makeChunk(chat.message, chat, !opts.instant && !opts.quiet));
            untrack = trackLive(chat.from, el);
        }
        el.addEventListener('dblclick', () => connected && common.rpc.watch(chat.from));
        content.appendChild(el);
        follow();
        if (!opts.instant) {
            void el.offsetLeft;   // reflow so the slide-in animation runs
        }
        el.classList.add('shown');
        armCleanup(el, ageS, untrack);
        return el;
    }

    addSysNote = msg => {
        const el = document.createElement('div');
        el.className = 'entry sysnote';
        el.innerHTML = `<div class="body"><div class="message">${escapeHtml(msg)}</div></div>`;
        content.appendChild(el);
        follow();
        void el.offsetLeft;
        el.classList.add('shown');
        armCleanup(el, 0, null);
    };

    setInterval(() => {
        for (const el of content.querySelectorAll('.entry:not(.muted):not(.sysnote)')) {
            const age = fmtAge(Number(el.dataset.ts));
            if (el._age !== age) {
                el.querySelector('.header .age').innerHTML = age;
                el._age = age;
            }
        }
    }, 5000);

    // History first (oldest -> newest), then live messages
    const cleanup = common.settingsStore.get('cleanup');
    let newest;
    for (const x of (await common.rpc.getChatHistory()).reverse()) {
        const age = (nowTs() - x.ts) / 1000;
        if (cleanup && age > cleanup) {
            continue;
        }
        newest = onChat(x, age, {instant: true}) || newest;
    }
    if (newest) {
        follow(300);
    }
    const onLiveChat = chat => onChat(chat);
    common.subscribe('chat', onLiveChat, {persistent: true});

    // Safety net (Luca 10/11: at the second race in a row no new message
    // arrived, Sauce had them: reopening the window showed them). Every
    // minute, and when the event changes, ask Sauce for the latest messages
    // and add the ones missing; on an event change also subscribe again.
    async function recoverMissed() {
        let history;
        try {
            history = await common.rpc.getChatHistory();
        } catch {
            return;
        }
        const secs = common.settingsStore.get('cleanup');
        let added = 0;
        for (const x of (history || []).slice().reverse()) {
            if (seen.has(chatKey(x))) {
                continue;
            }
            const age = (nowTs() - x.ts) / 1000;
            if ((secs && age > secs) || age > RECOVER_MAX_AGE_S) {
                seen.add(chatKey(x));
                continue;
            }
            // read aloud only what is still fresh
            onChat(x, age, {quiet: age > 30});
            added++;
        }
        if (added) {
            console.warn(`Chat: recovered ${added} missed message(s)`);
        }
    }
    async function resubscribe() {
        try {
            await common.unsubscribe('chat', onLiveChat);
        } catch {
            // not subscribed (any more): fine
        }
        try {
            await common.subscribe('chat', onLiveChat, {persistent: true});
        } catch (e) {
            console.warn('Chat: subscribe again failed', e);
        }
    }
    setInterval(recoverMissed, 60000);
    let lastSubgroup = null;
    common.subscribe('athlete/watching', data => {
        const sg = data?.state?.eventSubgroupId || 0;
        if (lastSubgroup !== null && sg !== lastSubgroup) {
            resubscribe().then(() => setTimeout(recoverMissed, 3000));
        }
        lastSubgroup = sg;
    });

    // "Demo messages" setting (or ?test in the URL): fake foreign-language
    // messages every few seconds, to try the translation without riding
    if (location.search.includes('test') || common.settingsStore.get('demo')) {
        const samples = [
            ['Hans', 'Müller', 'Gute Arbeit, wir holen sie auf der nächsten Runde!'],
            ['Pierre', 'Dubois', 'Qui veut faire le relais avec moi ?'],
            ['Sanne', 'de Vries', 'Ik zit kapot, ik laat me zakken'],
            ['Marta', 'García', 'Vamos equipo, último kilómetro!'],
            ['Kenji', 'Sato', 'ナイスプル！ありがとう'],
            ['Luca', 'Rossi', 'Ragazzi aspettiamo il gruppo alla curva'],
            ['Tom', 'Baker', 'RO'],
            ['Tom', 'Baker', 'Sit in for a bit, I will pull to the KOM'],
        ];
        let i = 0;
        setInterval(() => {
            const [f, l, m] = samples[i++ % samples.length];
            onChat({firstName: f, lastName: l, message: m, from: 1000 + (i % samples.length),
                to: 0, ts: nowTs(), team: i % 3 ? 'DEGRE' : null});
        }, 2500);
    }
}


// =====================================================
// SETTINGS PAGE
// =====================================================

export async function settingsMain() {
    common.initInteractionListeners();
    const sel = document.querySelector('select[name="targetLang"]');
    for (const [code, label] of LANGUAGES) {
        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = code === 'auto' ? `${label} (${navigator.language || 'en'})` : label;
        sel.appendChild(opt);
    }
    const fillVoices = () => {
        if (!('speechSynthesis' in window)) {
            return;
        }
        const opts = speechSynthesis.getVoices().map(v =>
            `<option value="${escapeHtml(v.name)}">${escapeHtml(v.name)} (${escapeHtml(v.lang)})</option>`).join('');
        for (const name of ['ttsVoice', 'ttsVoiceFemale']) {
            const vsel = document.querySelector(`select[name="${name}"]`);
            if (vsel) {
                vsel.innerHTML = '<option value="">automatic (target language)</option>' + opts;
                vsel.value = common.settingsStore.get(name) || '';
            }
        }
    };
    fillVoices();
    if ('speechSynthesis' in window) {
        speechSynthesis.addEventListener('voiceschanged', fillVoices);
    }
    await common.initSettingsForm('form#options')();
    fillVoices();
    document.querySelector('#try-tts')?.addEventListener('click', async ev => {
        ev.preventDefault();
        const tl = targetLang();
        const sample = tl.startsWith('it') ? 'Marco: aspettatemi in cima, arrivo.' :
            tl.startsWith('de') ? 'Marco: wartet oben auf mich, ich komme.' :
            tl.startsWith('fr') ? 'Marco: attendez-moi en haut, j\'arrive.' :
            tl.startsWith('es') ? 'Marco: esperadme arriba, ya llego.' : 'Marco: wait for me at the top, coming.';
        const sampleF = tl.startsWith('it') ? 'Giulia: ok, rallento un attimo.' :
            tl.startsWith('de') ? 'Giulia: ok, ich warte kurz.' :
            tl.startsWith('fr') ? 'Giulia: ok, je ralentis un peu.' :
            tl.startsWith('es') ? 'Giulia: vale, freno un poco.' : 'Giulia: ok, easing off a bit.';
        const out = document.querySelector('#try-result');
        const st = common.settingsStore.get();
        if (st.ttsEngine === 'gemini' && (st.geminiKey || '').trim()) {
            // Gemini: measure how long each sentence takes to arrive
            out.className = 'test-result';
            out.textContent = 'Asking Gemini...';
            const times = [];
            const play = blob => new Promise(resolve => {
                const a = new Audio(URL.createObjectURL(blob));
                a.volume = Math.min(1, Math.max(0, (Number(st.ttsVolume) || 100) / 100));
                a.playbackRate = Number(st.ttsRate) || 1;
                a.onended = a.onerror = resolve;
                a.play().catch(resolve);
            });
            try {
                for (const [text, g, id] of [[sample, 'male', 1001], [sampleF, 'female', 1002]]) {
                    const t0 = performance.now();
                    const r = await geminiSpeech(text, g, st.geminiKey.trim(), id);
                    times.push(`${r.voice} ${((performance.now() - t0) / 1000).toFixed(1)} s`);
                    out.textContent = `Model ${r.model}: ${times.join(', ')}`;
                    await play(r.blob);
                }
                out.classList.add('ok');
            } catch (e) {
                out.textContent = `Gemini voice failed: ${e.message}`;
                out.classList.add('err');
            }
            return;
        }
        if (out) {
            out.textContent = '';
        }
        ttsState.queue = [{text: sample, gender: 'male'}, {text: sampleF, gender: 'female'}];
        ttsState.speaking = false;
        speechSynthesis.cancel();
        ttsNext();
    });

    const testBtn = document.querySelector('#test-key');
    const result = document.querySelector('#test-result');
    testBtn.addEventListener('click', async ev => {
        ev.preventDefault();
        testBtn.disabled = true;
        result.className = 'test-result';
        result.textContent = 'Testing...';
        const r = await testGeminiKey(document.querySelector('input[name="geminiKey"]').value);
        result.textContent = r.message;
        result.classList.add(r.ok ? 'ok' : 'err');
        testBtn.disabled = false;
    });

    document.querySelector('#copy-question').addEventListener('click', async ev => {
        ev.preventDefault();
        const q = 'I need a free Google Gemini API key to translate chat messages in an app. ' +
            "I'm not a developer: explain step by step, with the exact buttons to click in " +
            'Google AI Studio, how to create the key and copy it.';
        try {
            await navigator.clipboard.writeText(q);
            ev.target.textContent = 'Question copied: paste it into Gemini';
        } catch {
            ev.target.textContent = 'Copy failed';
        }
    });
}
