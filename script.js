'use strict';

/* =========================================================
   Wort-Versteck
   ========================================================= */

const STORAGE_KEY = 'wordRevealData';
const DATA_VERSION = 2;

// Ein "Wort" = Buchstaben/Ziffern (alle Sprachen), optional mit Binde- oder Apostroph-Teilen.
// split() mit Capture-Gruppe: ungerade Indizes sind immer Wörter.
const WORD_SPLIT = /([\p{L}\p{M}\p{N}]+(?:[-'’][\p{L}\p{M}\p{N}]+)*)/u;
const BRACKET_RE = /\[([^\[\]\n]{1,80})\]/g;

const THEMES = [
    { id: 'light',    name: 'Papier',   bg: '#fbf8f1', fg: '#1c1a16', gap: '#ffd23f' },
    { id: 'dark',     name: 'Dunkel',   bg: '#121212', fg: '#f1eee8', gap: '#ffd23f' },
    { id: 'blue',     name: 'Nacht',    bg: '#0d1a2c', fg: '#e5ecf6', gap: '#4fd1a1' },
    { id: 'chalk',    name: 'Tafel',    bg: '#23392f', fg: '#f1efe4', gap: 'rgba(241,239,228,.45)' },
    { id: 'contrast', name: 'Kontrast', bg: '#000000', fg: '#ffffff', gap: '#ffeb00' },
];
const FONTS = ['atkinson', 'andika', 'serif', 'opendyslexic', 'mono'];
const LEGACY_FONTS = { inter: 'atkinson', crimson: 'serif', jetbrains: 'mono', opendyslexic: 'opendyslexic' };

const DEFAULT_SETTINGS = {
    theme: 'light',
    font: 'atkinson',
    fontSize: 40,
    autoFit: true,
    showBank: true,
    bankOrder: 'shuffle',
    gapStyle: 'word',
};

const GAP_TYPES = {
    terms: 'wichtige Fachbegriffe, die für das Verständnis des Themas zentral sind',
    nouns: 'inhaltlich bedeutsame Nomen (Substantive)',
    verbs: 'Verben in der Form, in der sie im Satz stehen',
    adjectives: 'Adjektive',
    mixed: 'eine ausgewogene Mischung aus inhaltlich wichtigen Nomen, Verben und Adjektiven',
    function: 'Artikel und Präpositionen (zum Üben der Grammatik)',
};

const DEMO_TEXT = `Die Honigbiene ist eines der wichtigsten [Nutztiere] des Menschen. Ein einzelnes Bienenvolk besteht im Sommer aus bis zu 50.000 Tieren. An der Spitze steht die [Königin], die als einziges Weibchen Eier legt – an guten Tagen über 1.500 Stück.

Die meiste Arbeit erledigen die [Arbeiterinnen]. Sie bauen Waben aus [Wachs], füttern die Larven und sammeln [Nektar] und Pollen. Aus dem Nektar entsteht im Stock der [Honig]. Ihren Schwestern zeigen sie gute Futterquellen mit einem besonderen [Tanz].

Beim Blütenbesuch tragen Bienen Pollen von Blüte zu Blüte. Diese [Bestäubung] ist für viele Obstbäume unverzichtbar: Ohne Bienen gäbe es deutlich weniger Äpfel, Kirschen und [Erdbeeren].`;

const EXAMPLE_JSON = `{
  "texte": [
    {
      "titel": "Der Wasserkreislauf",
      "text": "Die [Sonne] erwärmt das Wasser in Meeren, Seen und Flüssen. Dabei [verdunstet] es und steigt als unsichtbarer [Wasserdampf] in die Luft.\\n\\nIn der Höhe kühlt der Dampf ab und bildet [Wolken]. Werden die Tropfen zu schwer, fällt [Niederschlag] als Regen, Schnee oder Hagel. Ein Teil versickert im Boden und wird zu [Grundwasser], der Rest fließt über Bäche zurück ins [Meer]."
    },
    {
      "titel": "Aggregatzustände",
      "text": "Wasser kommt in drei Zuständen vor: [fest], flüssig und [gasförmig]. Unter 0 °C wird es zu [Eis]. Bei 100 °C beginnt es zu [sieden]."
    }
  ]
}`;

/* ---------------- Zustand ---------------- */

const state = {
    sections: [],
    current: 0,
    step: 1,
    mode: 'write',
    settings: { ...DEFAULT_SETTINGS },
    promptForm: null,
};

// Laufzeitzustand der Präsentation
const stage = {
    revealOrder: [],
    idleTimer: null,
};

const $ = (id) => document.getElementById(id);

/* ---------------- Hilfsfunktionen ---------------- */

function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function newSeed() {
    return Math.floor(Math.random() * 2 ** 31);
}

function tokenize(text) {
    return (text || '').split(WORD_SPLIT);
}

function countWords(text) {
    return Math.floor(tokenize(text).length / 2);
}

function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function sectionTitle(section, index) {
    return (section.title || '').trim() || `Text ${index + 1}`;
}

function cur() {
    return state.sections[state.current];
}

function hasText(section = cur()) {
    return !!(section && section.text && section.text.trim());
}

function createSection(text = '', title = '', selected = []) {
    return { id: uid(), title, text, selected, seed: newSeed() };
}

function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => el.classList.remove('show'), 2400);
}

async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch (e) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (_) { /* ignore */ }
        ta.remove();
        return ok;
    }
}

/* ---------------- Auswahl-Logik ---------------- */

/**
 * Hält die Lücken-Auswahl stabil, wenn der Text bearbeitet wird:
 * Jede Lücke merkt sich Position + Wort. Passt die Position nicht mehr,
 * wird das gleiche Wort in der Nähe gesucht; sonst fällt die Lücke weg.
 */
function reconcile(section) {
    const tokens = tokenize(section.text);
    const taken = new Set();
    const result = [];
    for (const { i, w } of section.selected || []) {
        let found = -1;
        if (i % 2 === 1 && tokens[i] === w && !taken.has(i)) {
            found = i;
        } else {
            for (let d = 2; d <= 120 && found < 0; d += 2) {
                for (const j of [i - d, i + d]) {
                    if (j > 0 && j % 2 === 1 && tokens[j] === w && !taken.has(j)) { found = j; break; }
                }
            }
        }
        if (found >= 0) {
            taken.add(found);
            result.push({ i: found, w });
        }
    }
    result.sort((a, b) => a.i - b.i);
    section.selected = result;
}

function selectedSet(section = cur()) {
    return new Set((section.selected || []).map((s) => s.i));
}

/**
 * Entfernt [Klammern] aus einem Text und markiert die eingeklammerten Wörter als Lücken.
 */
function parseBracketed(raw) {
    let plain = '';
    let last = 0;
    const ranges = [];
    raw.replace(BRACKET_RE, (match, inner, offset) => {
        plain += raw.slice(last, offset);
        const start = plain.length;
        plain += inner;
        ranges.push([start, plain.length]);
        last = offset + match.length;
        return match;
    });
    plain += raw.slice(last);

    const tokens = tokenize(plain);
    const selected = [];
    let pos = 0;
    let r = 0;
    for (let i = 0; i < tokens.length; i++) {
        const start = pos;
        const end = pos + tokens[i].length;
        pos = end;
        if (i % 2 === 0) continue;
        while (r < ranges.length && ranges[r][1] <= start) r++;
        if (r < ranges.length && ranges[r][0] < end && start < ranges[r][1]) {
            selected.push({ i, w: tokens[i] });
        }
    }
    return { text: plain, selected };
}

/** Markiert eine Liste von Lückenwörtern (für JSON ohne Klammern). */
function selectFromList(text, words) {
    const tokens = tokenize(text);
    const taken = new Set();
    let cursor = 1;
    const find = (word, from, ci) => {
        for (let j = from; j < tokens.length; j += 2) {
            if (taken.has(j)) continue;
            if (ci ? tokens[j].toLowerCase() === word.toLowerCase() : tokens[j] === word) return j;
        }
        return -1;
    };
    for (const entry of words) {
        for (const word of tokenize(String(entry)).filter((_, k) => k % 2 === 1)) {
            let j = find(word, cursor, false);
            if (j < 0) j = find(word, 1, false);
            if (j < 0) j = find(word, 1, true);
            if (j >= 0) { taken.add(j); cursor = j + 2; }
        }
    }
    return [...taken].sort((a, b) => a - b).map((i) => ({ i, w: tokens[i] }));
}

/** Wandelt [Klammern] im aktuellen Text in Lücken um (z. B. nach Einfügen in Schritt 1). */
function applyBrackets(section = cur()) {
    if (!section || !BRACKET_RE.test(section.text)) { BRACKET_RE.lastIndex = 0; return 0; }
    BRACKET_RE.lastIndex = 0;
    const parsed = parseBracketed(section.text);
    const old = section.selected;
    section.text = parsed.text;
    section.selected = old;
    reconcile(section);
    const set = selectedSet(section);
    for (const s of parsed.selected) if (!set.has(s.i)) section.selected.push(s);
    section.selected.sort((a, b) => a.i - b.i);
    save();
    return parsed.selected.length;
}

function toBracketed(section) {
    const tokens = tokenize(section.text);
    const set = selectedSet(section);
    return tokens.map((t, i) => (set.has(i) ? `[${t}]` : t)).join('');
}

/* ---------------- Speicher ---------------- */

function save() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
            v: DATA_VERSION,
            sections: state.sections,
            current: state.current,
            settings: state.settings,
            promptForm: state.promptForm,
        }));
    } catch (e) {
        console.warn('Speichern nicht möglich:', e);
    }
}

function migrateLegacy(data) {
    // Version 1: Token-Indizes beruhten auf einer anderen Zerlegung -> über Zeichenpositionen umrechnen.
    const sections = (data.textSections || []).map((old) => {
        const text = old.originalText || '';
        const oldTokens = text.split(/(\s+|[.!?;,])/);
        const startByOldIndex = [];
        let pos = 0;
        for (const t of oldTokens) { startByOldIndex.push(pos); pos += (t || '').length; }

        const newTokens = tokenize(text);
        const newIndexByStart = new Map();
        pos = 0;
        newTokens.forEach((t, i) => { if (i % 2 === 1) newIndexByStart.set(pos, i); pos += t.length; });

        const selected = [];
        for (const oi of old.selectedWordIndices || []) {
            const ni = newIndexByStart.get(startByOldIndex[oi]);
            if (ni !== undefined) selected.push({ i: ni, w: newTokens[ni] });
        }
        selected.sort((a, b) => a.i - b.i);
        return { id: old.id || uid(), title: old.title || '', text, selected, seed: newSeed() };
    });

    const settings = { ...DEFAULT_SETTINGS };
    if (data.settings) {
        if (THEMES.some((t) => t.id === data.settings.theme)) settings.theme = data.settings.theme;
        const f = String(data.settings.font || '').replace('font-', '');
        if (LEGACY_FONTS[f]) settings.font = LEGACY_FONTS[f];
    }
    return { sections, current: data.currentSectionIndex || 0, settings };
}

function load() {
    let raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    if (!raw) return;
    try {
        let data = JSON.parse(raw);
        if (!data.v) data = migrateLegacy(data);
        state.sections = (data.sections || []).map((s) => ({
            id: s.id || uid(),
            title: s.title || '',
            text: s.text || '',
            selected: Array.isArray(s.selected) ? s.selected : [],
            seed: Number.isFinite(s.seed) ? s.seed : newSeed(),
        }));
        state.sections.forEach(reconcile);
        state.current = Math.min(Math.max(0, data.current || 0), Math.max(0, state.sections.length - 1));
        state.settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
        if (!THEMES.some((t) => t.id === state.settings.theme)) state.settings.theme = 'light';
        if (!FONTS.includes(state.settings.font)) state.settings.font = 'atkinson';
        state.promptForm = data.promptForm || null;
    } catch (e) {
        console.error('Fehler beim Laden der Daten:', e);
    }
}

/* ---------------- Tabs & Schritte ---------------- */

function renderTabs() {
    const wrap = $('tabs');
    wrap.innerHTML = '';
    state.sections.forEach((section, index) => {
        const tab = document.createElement('div');
        tab.className = 'tab' + (index === state.current ? ' active' : '');

        const name = document.createElement('button');
        name.className = 'tab-name';
        name.setAttribute('role', 'tab');
        name.setAttribute('aria-selected', index === state.current ? 'true' : 'false');
        name.textContent = sectionTitle(section, index);
        if (section.selected.length) {
            const c = document.createElement('span');
            c.className = 'tab-count';
            c.textContent = section.selected.length;
            c.title = `${section.selected.length} Lücken`;
            name.appendChild(c);
        }
        name.addEventListener('click', () => switchSection(index));
        tab.appendChild(name);

        if (state.sections.length > 1) {
            const close = document.createElement('button');
            close.className = 'tab-close';
            close.innerHTML = '&times;';
            close.title = `„${sectionTitle(section, index)}“ löschen`;
            close.setAttribute('aria-label', close.title);
            close.addEventListener('click', () => deleteSection(index));
            tab.appendChild(close);
        }
        wrap.appendChild(tab);
    });
}

function renderStepper() {
    const ready = hasText();
    document.querySelectorAll('.stepper-item').forEach((btn) => {
        const n = Number(btn.dataset.goto);
        btn.classList.toggle('active', n === state.step);
        btn.classList.toggle('done', n < state.step);
        btn.disabled = n > 1 && !ready;
        if (n === state.step) btn.setAttribute('aria-current', 'step'); else btn.removeAttribute('aria-current');
    });
}

function showStep(n) {
    if (n > 1 && !hasText()) n = 1;
    if (n > 1) applyBrackets();
    if (n === 3) { enterPresentation(); return; }

    state.step = n;
    $('step-1').hidden = n !== 1;
    $('step-2').hidden = n !== 2;
    if (n === 1) renderStep1();
    if (n === 2) renderStep2();
    renderTabs();
    renderStepper();
    window.scrollTo({ top: 0 });
}

function switchSection(index) {
    if (index < 0 || index >= state.sections.length) return;
    state.current = index;
    save();
    if (state.step === 3) { renderTabs(); renderStage(); return; }
    showStep(state.step);
}

function addSection() {
    state.sections.push(createSection());
    state.current = state.sections.length - 1;
    save();
    setMode('write');
    showStep(1);
    $('text-input').focus();
}

function deleteSection(index) {
    if (state.sections.length <= 1) return;
    const section = state.sections[index];
    if (hasText(section) && !confirm(`„${sectionTitle(section, index)}“ wirklich löschen?`)) return;
    state.sections.splice(index, 1);
    if (state.current >= index) state.current = Math.max(0, state.current - 1);
    save();
    showStep(state.step);
}

/* ---------------- Schritt 1 ---------------- */

function setMode(mode) {
    state.mode = mode;
    document.querySelectorAll('.segmented-btn').forEach((b) => {
        const on = b.dataset.mode === mode;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('mode-write').hidden = mode !== 'write';
    $('mode-ai').hidden = mode !== 'ai';
}

function renderStep1() {
    const section = cur();
    $('title-input').value = section.title || '';
    $('title-input').placeholder = `Titel (optional) – sonst „Text ${state.current + 1}“`;
    $('text-input').value = section.text;
    updateStep1Meta();
}

function updateStep1Meta() {
    const section = cur();
    const words = countWords(section.text);
    const gaps = section.selected.length;
    let meta = `${words} ${words === 1 ? 'Wort' : 'Wörter'}`;
    if (gaps) meta += ` · ${gaps} ${gaps === 1 ? 'Lücke' : 'Lücken'}`;
    $('word-count').textContent = meta;
    $('to-step-2').disabled = !hasText();
    renderStepper();
}

/* ---------------- KI: Prompt & Import ---------------- */

function readPromptForm() {
    const form = $('prompt-form');
    const data = Object.fromEntries(new FormData(form).entries());
    return data;
}

function restorePromptForm() {
    if (!state.promptForm) return;
    const form = $('prompt-form');
    for (const [key, value] of Object.entries(state.promptForm)) {
        const el = form.elements[key];
        if (el) el.value = value;
    }
}

function buildPrompt(f) {
    const topic = (f.topic || '').trim();
    if (!topic) return '';
    const count = Math.min(10, Math.max(1, parseInt(f.count, 10) || 1));
    const gaps = Math.min(60, Math.max(1, parseInt(f.gaps, 10) || 10));
    const subject = (f.subject || '').trim();
    const notes = (f.notes || '').trim();

    const lines = [];
    lines.push('Du bist eine erfahrene Lehrkraft und erstellst Lückentexte für den Unterricht.');
    lines.push('');
    lines.push('AUFGABE');
    lines.push(`Schreibe ${count === 1 ? 'einen Lückentext' : `${count} unterschiedliche Lückentexte`} zum Thema „${topic}“${subject ? ` für das Fach ${subject}` : ''}.`);
    lines.push('');
    lines.push('VORGABEN');
    lines.push(`- Zielgruppe: ${f.level}`);
    lines.push(`- Sprache des Textes: ${f.language}${f.cefr ? ` (Sprachniveau ${f.cefr} nach GER)` : ''}`);
    lines.push(`- Länge: ca. ${f.length} Wörter pro Text`);
    lines.push(`- Anzahl Lücken: genau ${gaps} pro Text`);
    lines.push(`- Lückenwörter: ${GAP_TYPES[f.gapType] || GAP_TYPES.terms}`);
    if (count > 1) lines.push('- Jeder Text behandelt einen anderen Teilaspekt des Themas und hat einen eigenen, kurzen Titel.');
    if (notes) lines.push(`- Zusätzlich: ${notes}`);
    lines.push('');
    lines.push('REGELN FÜR DIE LÜCKEN');
    lines.push('1. Markiere jedes Lückenwort direkt im Text mit eckigen Klammern, z. B. [Beispiel].');
    lines.push('2. In jede Klammer gehört genau EIN Wort – keine Wortgruppen, keine Leerzeichen, keine Satzzeichen.');
    lines.push('3. Jedes Lückenwort muss sich aus dem Zusammenhang erschließen lassen.');
    lines.push('4. Verteile die Lücken gleichmäßig über den ganzen Text und verwende dasselbe Wort nicht mehrfach als Lücke.');
    lines.push('5. Der Text ist sachlich korrekt, altersgerecht und flüssig lesbar. Trenne Absätze mit \\n\\n.');
    lines.push('');
    lines.push('AUSGABEFORMAT');
    lines.push('Antworte ausschließlich mit gültigem JSON in genau dieser Struktur – ohne Einleitung, ohne Erklärung, ohne Markdown-Codeblock:');
    lines.push('{"texte":[{"titel":"Kurzer Titel","text":"Ein Satz mit einer [Lücke] und einem weiteren [Wort]."}]}');
    return lines.join('\n');
}

function updatePrompt() {
    const form = readPromptForm();
    state.promptForm = form;
    save();
    const prompt = buildPrompt(form);
    $('prompt-output').textContent = prompt;
    const ok = !!prompt;
    $('copy-prompt').disabled = !ok;
    $('prompt-hint').textContent = ok ? `${prompt.length} Zeichen` : 'Bitte zuerst ein Thema eingeben';
    for (const [id, base] of [['open-chatgpt', 'https://chatgpt.com/?q='], ['open-claude', 'https://claude.ai/new?q=']]) {
        const a = $(id);
        a.href = ok ? base + encodeURIComponent(prompt) : '#';
        a.setAttribute('aria-disabled', ok ? 'false' : 'true');
    }
}

/** Repariert typische KI-Fehler: echte Zeilenumbrüche in Strings, Komma vor } oder ]. */
function repairJson(s) {
    let out = '';
    let inString = false;
    let escaped = false;
    for (const ch of s) {
        if (inString) {
            if (escaped) { escaped = false; out += ch; continue; }
            if (ch === '\\') { escaped = true; out += ch; continue; }
            if (ch === '"') { inString = false; out += ch; continue; }
            if (ch === '\n') { out += '\\n'; continue; }
            if (ch === '\r') continue;
            if (ch === '\t') { out += '\\t'; continue; }
            out += ch;
        } else {
            if (ch === '"') inString = true;
            out += ch;
        }
    }
    return out.replace(/,\s*([}\]])/g, '$1');
}

function tryParseJson(s) {
    const candidates = [s];
    const o1 = s.indexOf('{'), o2 = s.lastIndexOf('}');
    if (o1 >= 0 && o2 > o1) candidates.push(s.slice(o1, o2 + 1));
    const a1 = s.indexOf('['), a2 = s.lastIndexOf(']');
    if (a1 >= 0 && a2 > a1) candidates.push(s.slice(a1, a2 + 1));
    for (const c of candidates) {
        for (const variant of [c, repairJson(c)]) {
            try {
                const v = JSON.parse(variant);
                if (v && typeof v === 'object') return v;
            } catch (e) { /* weiter */ }
        }
    }
    return null;
}

function pick(obj, keys) {
    for (const k of keys) if (obj[k] !== undefined && obj[k] !== null) return obj[k];
    return undefined;
}

function normalizeImport(data) {
    let list = null;
    if (Array.isArray(data)) list = data;
    else if (data && typeof data === 'object') {
        list = pick(data, ['texte', 'texts', 'textes', 'items', 'lueckentexte', 'lückentexte', 'data']);
        if (!Array.isArray(list) && (data.text || data.inhalt || data.content)) list = [data];
    }
    if (!Array.isArray(list)) return [];

    return list.map((item) => {
        if (typeof item === 'string') item = { text: item };
        if (!item || typeof item !== 'object') return null;
        const title = String(pick(item, ['titel', 'title', 'name', 'ueberschrift', 'überschrift']) || '').trim();
        let text = pick(item, ['text', 'inhalt', 'content', 'lueckentext', 'lückentext']);
        if (typeof text !== 'string' || !text.trim()) return null;
        text = text.replace(/\r\n/g, '\n').trim();
        const gaps = pick(item, ['luecken', 'lücken', 'gaps', 'woerter', 'wörter', 'words', 'loesungen', 'lösungen', 'solutions']);

        BRACKET_RE.lastIndex = 0;
        if (BRACKET_RE.test(text)) {
            BRACKET_RE.lastIndex = 0;
            const parsed = parseBracketed(text);
            return { title, text: parsed.text, selected: parsed.selected };
        }
        BRACKET_RE.lastIndex = 0;
        if (Array.isArray(gaps)) return { title, text, selected: selectFromList(text, gaps) };
        return { title, text, selected: [] };
    }).filter(Boolean);
}

function parseImport(raw) {
    let s = (raw || '').trim();
    if (!s) throw new Error('Das Feld ist noch leer.');
    s = s.replace(/^```[a-zA-Z]*\s*/, '').replace(/\s*```\s*$/, '').trim();

    const data = tryParseJson(s);
    let items = data ? normalizeImport(data) : [];

    if (!items.length) {
        BRACKET_RE.lastIndex = 0;
        if (BRACKET_RE.test(s)) {
            BRACKET_RE.lastIndex = 0;
            const parsed = parseBracketed(s);
            items = [{ title: '', text: parsed.text, selected: parsed.selected }];
        }
        BRACKET_RE.lastIndex = 0;
    }
    if (!items.length) {
        throw new Error(data
            ? 'JSON erkannt, aber kein Text gefunden. Erwartet wird z. B. {"texte":[{"titel":"…","text":"…"}]}.'
            : 'Das ist kein gültiges JSON. Am besten die komplette Antwort der KI kopieren – oder Text mit [Klammern] einfügen.');
    }
    return items;
}

function updateImportState() {
    const raw = $('json-input').value.trim();
    $('import-present').disabled = !raw;
    $('import-edit').disabled = !raw;
    const status = $('import-status');
    if (!raw) { status.textContent = ''; status.className = 'import-status'; return; }
    try {
        const items = parseImport(raw);
        const gaps = items.reduce((n, it) => n + it.selected.length, 0);
        status.textContent = `✓ ${items.length} ${items.length === 1 ? 'Text' : 'Texte'} mit ${gaps} ${gaps === 1 ? 'Lücke' : 'Lücken'} erkannt`;
        status.className = 'import-status ok';
    } catch (e) {
        status.textContent = e.message;
        status.className = 'import-status error';
    }
}

function runImport(thenStep) {
    let items;
    try {
        items = parseImport($('json-input').value);
    } catch (e) {
        $('import-status').textContent = e.message;
        $('import-status').className = 'import-status error';
        return;
    }
    const newSections = items.map((it) => createSection(it.text, it.title, it.selected));
    let firstIndex;
    if (!hasText()) {
        // Leeren aktuellen Text ersetzen
        state.sections.splice(state.current, 1, ...newSections);
        firstIndex = state.current;
    } else {
        firstIndex = state.sections.length;
        state.sections.push(...newSections);
    }
    state.current = firstIndex;
    save();
    $('json-input').value = '';
    updateImportState();
    const gaps = items.reduce((n, it) => n + it.selected.length, 0);
    toast(`${items.length} ${items.length === 1 ? 'Text' : 'Texte'} mit ${gaps} Lücken importiert`);
    showStep(thenStep);
}

/* ---------------- Schritt 2 ---------------- */

function applyFontClass(el) {
    FONTS.forEach((f) => el.classList.remove('font-' + f));
    el.classList.add('font-' + state.settings.font);
}

function renderStep2() {
    const section = cur();
    $('select-title').textContent = sectionTitle(section, state.current);
    renderPicker();
    renderSettings();
}

function renderPicker() {
    const picker = $('word-picker');
    const section = cur();
    picker.innerHTML = '';
    applyFontClass(picker);
    if (!hasText(section)) {
        picker.innerHTML = '<p class="empty">Noch kein Text vorhanden.</p>';
        updateGapCount();
        return;
    }
    const set = selectedSet(section);
    const frag = document.createDocumentFragment();
    tokenize(section.text).forEach((token, i) => {
        if (i % 2 === 1) {
            const span = document.createElement('span');
            span.className = 'w' + (set.has(i) ? ' sel' : '');
            span.dataset.i = i;
            span.textContent = token;
            frag.appendChild(span);
        } else if (token) {
            frag.appendChild(document.createTextNode(token));
        }
    });
    picker.appendChild(frag);
    updateGapCount();
}

function toggleWord(span) {
    const section = cur();
    const i = Number(span.dataset.i);
    const idx = section.selected.findIndex((s) => s.i === i);
    if (idx >= 0) {
        section.selected.splice(idx, 1);
        span.classList.remove('sel');
    } else {
        section.selected.push({ i, w: span.textContent });
        section.selected.sort((a, b) => a.i - b.i);
        span.classList.add('sel');
    }
    save();
    updateGapCount();
    renderTabs();
}

function updateGapCount() {
    const n = cur().selected.length;
    $('gap-count').textContent = `${n} ${n === 1 ? 'Lücke' : 'Lücken'}`;
    $('clear-selection').disabled = n === 0;
    $('start-presentation').disabled = !hasText();
}

function renderSettings() {
    const s = state.settings;

    const sw = $('theme-swatches');
    sw.innerHTML = '';
    THEMES.forEach((t) => {
        const cell = document.createElement('div');
        cell.className = 'swatch-cell';
        const b = document.createElement('button');
        b.className = 'swatch';
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', t.id === s.theme ? 'true' : 'false');
        b.setAttribute('aria-label', t.name);
        b.title = t.name;
        b.style.background = t.bg;
        b.innerHTML = `<span class="swatch-aa" style="color:${t.fg}">Aa</span><span class="swatch-gap" style="background:${t.gap}"></span>`;
        b.addEventListener('click', () => { s.theme = t.id; save(); renderSettings(); });
        const name = document.createElement('span');
        name.className = 'swatch-name';
        name.textContent = t.name;
        cell.append(b, name);
        sw.appendChild(cell);
    });

    $('font-select').value = s.font;
    $('autofit').checked = s.autoFit;
    $('font-size').value = s.fontSize;
    $('font-size').disabled = s.autoFit;
    $('font-size-out').textContent = s.autoFit ? 'auto' : `${s.fontSize} px`;

    document.querySelectorAll('[data-gapstyle]').forEach((b) => {
        b.setAttribute('aria-checked', b.dataset.gapstyle === s.gapStyle ? 'true' : 'false');
    });
    $('show-bank').checked = s.showBank;
    $('bank-order').classList.toggle('is-disabled', !s.showBank);
    document.querySelectorAll('[data-order]').forEach((b) => {
        b.setAttribute('aria-checked', b.dataset.order === s.bankOrder ? 'true' : 'false');
    });
}

/* ---------------- Präsentation ---------------- */

function enterPresentation() {
    if (!hasText()) return;
    state.step = 3;
    document.body.style.overflow = 'hidden';
    document.body.classList.add('presenting');
    $('stage').hidden = false;
    renderTabs();
    renderStage();
    $('stage').focus({ preventScroll: true });
    wakeBar();
}

function exitPresentation() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    $('stage').hidden = true;
    document.body.style.overflow = '';
    document.body.classList.remove('presenting');
    clearTimeout(stage.idleTimer);
    showStep(2);
}

function bankOrder(section, gaps) {
    const list = gaps.slice();
    const mode = state.settings.bankOrder;
    if (mode === 'alpha') {
        list.sort((a, b) => a.w.localeCompare(b.w, 'de', { sensitivity: 'base' }));
    } else if (mode === 'shuffle') {
        const rnd = mulberry32(section.seed);
        for (let k = list.length - 1; k > 0; k--) {
            const j = Math.floor(rnd() * (k + 1));
            [list[k], list[j]] = [list[j], list[k]];
        }
        // Nie zufällig genau die Textreihenfolge zeigen
        if (list.length > 1 && list.every((g, k) => g.i === gaps[k].i)) list.push(list.shift());
    }
    return list;
}

function renderStage() {
    const section = cur();
    const s = state.settings;
    const el = $('stage');
    const text = $('stage-text');
    el.dataset.theme = s.theme;
    applyFontClass(text);
    applyFontClass($('bank-list'));
    stage.revealOrder = [];

    const title = section.title && section.title.trim();
    $('stage-title').textContent = title || '';

    const set = selectedSet(section);
    const frag = document.createDocumentFragment();
    tokenize(section.text).forEach((token, i) => {
        if (i % 2 === 1 && set.has(i)) {
            const b = document.createElement('button');
            b.className = 'gap' + (s.gapStyle === 'uniform' ? ' uniform' : '');
            b.dataset.i = i;
            b.setAttribute('aria-label', 'Lücke – zum Aufdecken klicken');
            const w = document.createElement('span');
            w.className = 'gap-word';
            w.textContent = token;
            b.appendChild(w);
            frag.appendChild(b);
        } else if (token) {
            frag.appendChild(document.createTextNode(token));
        }
    });
    text.innerHTML = '';
    text.appendChild(frag);

    const bank = $('bank-list');
    bank.innerHTML = '';
    bankOrder(section, section.selected).forEach((g) => {
        const d = document.createElement('div');
        d.className = 'bank-word';
        d.dataset.i = g.i;
        d.textContent = g.w;
        bank.appendChild(d);
    });

    const hasGaps = section.selected.length > 0;
    el.classList.toggle('no-bank', !s.showBank || !hasGaps);
    $('sb-bank').classList.toggle('on', s.showBank);
    $('sb-bank').disabled = !hasGaps;
    $('sb-bank').setAttribute('aria-pressed', s.showBank ? 'true' : 'false');

    const multi = state.sections.length > 1;
    $('sb-textnav').hidden = !multi;
    $('sb-text-label').textContent = `${state.current + 1} / ${state.sections.length}`;
    $('sb-prev').disabled = state.current <= 0;
    $('sb-next').disabled = state.current >= state.sections.length - 1;

    updateProgress();
    fitText();
}

function gapButtons() {
    return Array.from($('stage-text').querySelectorAll('.gap'));
}

function updateProgress() {
    const gaps = gapButtons();
    const done = gaps.filter((g) => g.classList.contains('revealed')).length;
    $('sb-progress').textContent = gaps.length ? `${done} / ${gaps.length}` : 'keine Lücken';
    $('sb-reveal-next').disabled = done >= gaps.length;
    $('sb-reveal-all').disabled = done >= gaps.length;
    $('sb-reset').disabled = done === 0;
}

function revealGap(btn) {
    if (!btn || btn.classList.contains('revealed')) return;
    btn.classList.add('revealed');
    btn.setAttribute('aria-label', btn.textContent);
    stage.revealOrder.push(btn);
    const chip = $('bank-list').querySelector(`[data-i="${btn.dataset.i}"]`);
    if (chip) chip.classList.add('used');
    updateProgress();
    if (state.settings.autoFit && overflowing()) fitText();
}

function hideGap(btn) {
    if (!btn) return;
    btn.classList.remove('revealed');
    btn.setAttribute('aria-label', 'Lücke – zum Aufdecken klicken');
    const chip = $('bank-list').querySelector(`[data-i="${btn.dataset.i}"]`);
    if (chip) chip.classList.remove('used');
    updateProgress();
}

function revealNext() {
    revealGap(gapButtons().find((g) => !g.classList.contains('revealed')));
}

function hideLast() {
    hideGap(stage.revealOrder.pop());
}

function revealAll() {
    gapButtons().forEach(revealGap);
}

function resetAll() {
    gapButtons().forEach(hideGap);
    stage.revealOrder = [];
    if (state.settings.autoFit) fitText();
}

function navigateText(dir) {
    const next = state.current + dir;
    if (next < 0 || next >= state.sections.length) return;
    state.current = next;
    save();
    renderTabs();
    renderStage();
}

function overflowing() {
    const wrap = $('stage-text-wrap');
    return wrap.scrollHeight > wrap.clientHeight + 1;
}

/** Passt die Schriftgröße so an, dass der ganze Text ohne Scrollen auf den Bildschirm passt. */
function fitText() {
    const text = $('stage-text');
    if (!state.settings.autoFit) {
        text.style.fontSize = state.settings.fontSize + 'px';
        return;
    }
    let lo = 14;
    let hi = Math.max(24, Math.min(96, Math.round(window.innerHeight / 7)));
    text.style.fontSize = hi + 'px';
    if (!overflowing()) return;
    for (let k = 0; k < 9; k++) {
        const mid = (lo + hi) / 2;
        text.style.fontSize = mid + 'px';
        if (overflowing()) hi = mid; else lo = mid;
    }
    text.style.fontSize = Math.floor(lo) + 'px';
}

function toggleBank() {
    if (!cur().selected.length) return;
    state.settings.showBank = !state.settings.showBank;
    save();
    $('stage').classList.toggle('no-bank', !state.settings.showBank);
    $('sb-bank').classList.toggle('on', state.settings.showBank);
    $('sb-bank').setAttribute('aria-pressed', state.settings.showBank ? 'true' : 'false');
    fitText();
}

function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
}

function wakeBar() {
    const el = $('stage');
    el.classList.remove('idle');
    clearTimeout(stage.idleTimer);
    stage.idleTimer = setTimeout(() => {
        if (!$('stage-bar').matches(':hover')) el.classList.add('idle');
    }, 2800);
}

/* ---------------- Events ---------------- */

function bindEvents() {
    // Stepper & Tabs
    document.querySelectorAll('.stepper-item').forEach((b) => {
        b.addEventListener('click', () => showStep(Number(b.dataset.goto)));
    });
    $('tab-add').addEventListener('click', addSection);
    document.querySelector('.brand').addEventListener('click', (e) => { e.preventDefault(); showStep(1); });

    // Schritt 1
    document.querySelectorAll('.segmented-btn').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

    $('title-input').addEventListener('input', (e) => {
        cur().title = e.target.value;
        save();
        renderTabs();
    });
    $('text-input').addEventListener('input', (e) => {
        const section = cur();
        section.text = e.target.value;
        reconcile(section);
        save();
        updateStep1Meta();
        renderTabs();
    });
    $('load-demo').addEventListener('click', () => {
        const section = cur();
        if (hasText(section) && !confirm('Den aktuellen Text durch den Beispieltext ersetzen?')) return;
        section.text = DEMO_TEXT;
        section.selected = [];
        if (!section.title) section.title = 'Die Honigbiene';
        save();
        renderStep1();
        renderTabs();
        toast('Beispieltext geladen – Wörter in [Klammern] werden zu Lücken');
    });
    $('to-step-2').addEventListener('click', () => {
        const n = applyBrackets();
        showStep(2);
        if (n) toast(`${n} Wörter aus [Klammern] als Lücken übernommen`);
    });

    // KI
    $('prompt-form').addEventListener('input', updatePrompt);
    $('prompt-form').addEventListener('submit', (e) => e.preventDefault());
    $('copy-prompt').addEventListener('click', async () => {
        const ok = await copyText($('prompt-output').textContent);
        toast(ok ? 'Prompt kopiert – jetzt in die KI einfügen' : 'Kopieren nicht möglich – bitte manuell markieren');
    });
    $('json-input').addEventListener('input', updateImportState);
    $('import-present').addEventListener('click', () => runImport(3));
    $('import-edit').addEventListener('click', () => runImport(2));
    $('load-json-example').addEventListener('click', () => {
        $('json-input').value = EXAMPLE_JSON;
        updateImportState();
        $('json-input').focus();
    });

    // Schritt 2
    $('word-picker').addEventListener('click', (e) => {
        const span = e.target.closest('.w');
        if (span) toggleWord(span);
    });
    $('clear-selection').addEventListener('click', () => {
        cur().selected = [];
        save();
        renderPicker();
        renderTabs();
    });
    $('font-select').addEventListener('change', (e) => {
        state.settings.font = e.target.value;
        save();
        applyFontClass($('word-picker'));
    });
    $('autofit').addEventListener('change', (e) => {
        state.settings.autoFit = e.target.checked;
        save();
        renderSettings();
    });
    $('font-size').addEventListener('input', (e) => {
        state.settings.fontSize = Number(e.target.value);
        $('font-size-out').textContent = `${state.settings.fontSize} px`;
        save();
    });
    document.querySelectorAll('[data-gapstyle]').forEach((b) => b.addEventListener('click', () => {
        state.settings.gapStyle = b.dataset.gapstyle;
        save();
        renderSettings();
    }));
    $('show-bank').addEventListener('change', (e) => {
        state.settings.showBank = e.target.checked;
        save();
        renderSettings();
    });
    document.querySelectorAll('[data-order]').forEach((b) => b.addEventListener('click', () => {
        if (b.dataset.order === 'shuffle' && state.settings.bankOrder === 'shuffle') {
            cur().seed = newSeed();
            toast('Wortspeicher neu gemischt');
        }
        state.settings.bankOrder = b.dataset.order;
        save();
        renderSettings();
    }));
    $('start-presentation').addEventListener('click', () => showStep(3));
    $('back-to-1').addEventListener('click', () => showStep(1));
    $('export-json').addEventListener('click', async () => {
        const data = {
            texte: state.sections.filter((s) => hasText(s)).map((s) => ({
                titel: sectionTitle(s, state.sections.indexOf(s)),
                text: toBracketed(s),
            })),
        };
        const ok = await copyText(JSON.stringify(data, null, 2));
        toast(ok ? `${data.texte.length} ${data.texte.length === 1 ? 'Text' : 'Texte'} als JSON kopiert` : 'Kopieren nicht möglich');
    });

    // Präsentation
    $('stage-text').addEventListener('click', (e) => {
        const gap = e.target.closest('.gap');
        if (gap) revealGap(gap);
    });
    $('sb-exit').addEventListener('click', exitPresentation);
    $('sb-prev').addEventListener('click', () => navigateText(-1));
    $('sb-next').addEventListener('click', () => navigateText(1));
    $('sb-reveal-next').addEventListener('click', revealNext);
    $('sb-reveal-all').addEventListener('click', revealAll);
    $('sb-reset').addEventListener('click', resetAll);
    $('sb-bank').addEventListener('click', toggleBank);
    $('sb-fullscreen').addEventListener('click', toggleFullscreen);
    $('stage').addEventListener('mousemove', wakeBar);
    $('stage').addEventListener('touchstart', wakeBar, { passive: true });
    $('stage').setAttribute('tabindex', '-1');

    let resizeFrame = 0;
    const refit = () => {
        cancelAnimationFrame(resizeFrame);
        resizeFrame = requestAnimationFrame(() => { if (state.step === 3) fitText(); });
    };
    window.addEventListener('resize', refit);
    document.addEventListener('fullscreenchange', () => {
        $('sb-fullscreen').classList.toggle('on', !!document.fullscreenElement);
        refit();
    });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(refit);

    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('beforeunload', save);
}

function onKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (state.step === 3) {
        const onButton = e.target.closest && e.target.closest('button');
        if (onButton && (e.key === ' ' || e.key === 'Enter')) return; // native Aktivierung
        switch (e.key) {
            case ' ': case 'Enter': case 'PageDown': case 'ArrowDown':
                e.preventDefault(); revealNext(); break;
            case 'Backspace': case 'PageUp': case 'ArrowUp':
                e.preventDefault(); hideLast(); break;
            case 'ArrowRight': e.preventDefault(); navigateText(1); break;
            case 'ArrowLeft': e.preventDefault(); navigateText(-1); break;
            case 'a': case 'A': revealAll(); break;
            case 'r': case 'R': resetAll(); break;
            case 'w': case 'W': toggleBank(); break;
            case 'f': case 'F': toggleFullscreen(); break;
            case 'Escape': exitPresentation(); break;
            default: return;
        }
        return;
    }

    if (e.key === 'Escape') {
        const tag = (e.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') { e.target.blur(); return; }
        if (state.step === 2) showStep(1);
    }
}

/* ---------------- Start ---------------- */

function init() {
    load();
    if (!state.sections.length) state.sections.push(createSection());
    bindEvents();
    restorePromptForm();
    updatePrompt();
    setMode('write');
    showStep(1);
}

document.addEventListener('DOMContentLoaded', init);
