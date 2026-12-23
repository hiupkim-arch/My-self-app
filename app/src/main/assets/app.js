'use strict';

/* ============================================================
   범용 웹소설 번역기 v2.0 — app.js
   - Pure core functions first (testable in quickjs)
   - UI wiring at the bottom (only runs when DOM exists)
   ============================================================ */

/* ===================== Constants ===================== */

var APP_VERSION = '2.0';
var STORAGE_KEYS = {
  settings: 'nt_settings_v2',
  packs: 'nt_packs_v2',
  history: 'nt_history_v2'
};
var ENGINE_LABELS = {
  free: '무료 기본 (Google)',
  gemini: 'Gemini API',
  openai: 'OpenAI API'
};
var ENGINE_SHORT = {
  free: '무료 기본',
  gemini: 'Gemini',
  openai: 'OpenAI'
};
var CATEGORIES = ['전체', '인물', '지명', '마술·검술', '세력·설정'];
var TERM_CATEGORIES = ['인물', '지명', '마술·검술', '세력·설정'];
var BUILTIN_PACK_ID = 'mushoku-namuwiki';
var BUILTIN_PACK_NAME = '무직전생 (나무위키 114)';
var DEFAULT_SETTINGS = {
  engine: 'free',
  geminiKey: '',
  geminiModel: 'gemini-2.5-flash',
  openaiKey: '',
  openaiModel: 'gpt-4o-mini',
  theme: 'sepia',
  font: 'serif',
  fontSize: 18,
  highlight: true
};
var GOOGLE_PRIMARY = 'https://translate.googleapis.com/translate_a/single';
var GOOGLE_FALLBACK = 'https://clients5.google.com/translate_a/t';
var GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
var OPENAI_URL = 'https://api.openai.com/v1/chat/completions';
var MOBILE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
var BROWSER_HOME_MARKER = 'browser-home.html';

var LLM_SYSTEM_BASE = '당신은 일본어 웹소설을 한국어로 번역하는 전문 번역가입니다. 입력된 일본어 본문을 자연스럽고 매끄러운 한국어 소설 문체로 완역하세요. 원문의 단락 구분과 줄바꿈을 그대로 유지하고, 대사와 의성어·의태어는 한국어 소설에서 자연스럽게 옮기세요. 번역문만 출력하고 설명·머리말·주석은 붙이지 마세요.';
var LLM_TITLE_SYSTEM = '당신은 일본어 웹소설 제목을 한국어로 번역하는 번역가입니다. 자연스러운 한국어 제목 하나만 출력하고 따옴표나 설명은 붙이지 마세요.';

/* ===================== Pure utilities ===================== */

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hasJapanese(s) {
  return /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff66-\uff9f]/.test(String(s || ''));
}

function dedupeStrings(arr) {
  var out = [];
  var seen = {};
  for (var i = 0; i < arr.length; i++) {
    var v = arr[i];
    if (typeof v !== 'string') continue;
    if (!v) continue;
    if (seen[v]) continue;
    seen[v] = true;
    out.push(v);
  }
  return out;
}

function uid(prefix) {
  return (prefix || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function sleep(ms) {
  return new Promise(function (resolve) {
    if (typeof setTimeout === 'function') setTimeout(resolve, ms);
    else resolve();
  });
}

function normalizeLookupKey(s) {
  return String(s || '').replace(/[・･=＝\s\u3000]+/g, '');
}

function normalizeAlt(alt) {
  if (Array.isArray(alt)) {
    return dedupeStrings(alt.map(function (a) { return String(a == null ? '' : a).trim(); }).filter(Boolean));
  }
  if (typeof alt === 'string') {
    return dedupeStrings(alt.split(/[,，;；\/\n]+/).map(function (a) { return a.trim(); }).filter(Boolean));
  }
  return [];
}

function normalizeCategory(cat) {
  var c = String(cat == null ? '' : cat).trim();
  if (!c) return '기타';
  if (TERM_CATEGORIES.indexOf(c) !== -1) return c;
  if (c.indexOf('인물') !== -1 || c.indexOf('캐릭') !== -1) return '인물';
  if (c.indexOf('지명') !== -1 || c.indexOf('장소') !== -1 || c.indexOf('지역') !== -1) return '지명';
  if (c.indexOf('마술') !== -1 || c.indexOf('마법') !== -1 || c.indexOf('검술') !== -1 || c.indexOf('기술') !== -1) return '마술·검술';
  if (c.indexOf('세력') !== -1 || c.indexOf('설정') !== -1 || c.indexOf('조직') !== -1) return '세력·설정';
  return c;
}

function sanitizeTerm(raw) {
  if (!raw || typeof raw !== 'object') return null;
  var ja = String(raw.ja != null ? raw.ja : (raw.jp != null ? raw.jp : '')).trim();
  var ko = String(raw.ko != null ? raw.ko : (raw.kr != null ? raw.kr : '')).trim();
  if (!ja || !ko) return null;
  return {
    ja: ja,
    ko: ko,
    alt: normalizeAlt(raw.alt),
    category: normalizeCategory(raw.category),
    note: String(raw.note != null ? raw.note : (raw.desc != null ? raw.desc : (raw.description != null ? raw.description : ''))).trim()
  };
}

function normalizeSettings(raw) {
  var s = Object.assign({}, DEFAULT_SETTINGS, (raw && typeof raw === 'object') ? raw : {});
  s.engine = (s.engine === 'gemini' || s.engine === 'openai') ? s.engine : 'free';
  s.theme = (s.theme === 'white' || s.theme === 'dark') ? s.theme : 'sepia';
  s.font = s.font === 'sans' ? 'sans' : 'serif';
  var fs = parseInt(s.fontSize, 10);
  if (isNaN(fs)) fs = 18;
  s.fontSize = Math.min(30, Math.max(14, fs));
  s.highlight = s.highlight !== false;
  s.geminiKey = String(s.geminiKey || '');
  s.openaiKey = String(s.openaiKey || '');
  s.geminiModel = String(s.geminiModel || 'gemini-2.5-flash').trim() || 'gemini-2.5-flash';
  s.openaiModel = String(s.openaiModel || 'gpt-4o-mini').trim() || 'gpt-4o-mini';
  return s;
}

/* ===================== Glossary core ===================== */

function createBuiltinPack(glossaryData) {
  var termsRaw = Array.isArray(glossaryData) ? glossaryData : ((glossaryData && Array.isArray(glossaryData.terms)) ? glossaryData.terms : []);
  var terms = [];
  for (var i = 0; i < termsRaw.length; i++) {
    var t = sanitizeTerm(termsRaw[i]);
    if (t) terms.push(t);
  }
  return {
    id: BUILTIN_PACK_ID,
    name: '무직전생 (나무위키 ' + terms.length + ')',
    enabled: true,
    builtin: true,
    terms: terms
  };
}

function sanitizePack(raw, fallbackName) {
  if (!raw || typeof raw !== 'object') return null;
  var termsRaw = Array.isArray(raw.terms) ? raw.terms : [];
  var terms = [];
  for (var i = 0; i < termsRaw.length; i++) {
    var t = sanitizeTerm(termsRaw[i]);
    if (t) terms.push(t);
  }
  var name = String(raw.name != null ? raw.name : (fallbackName || '가져온 용어집')).trim() || '가져온 용어집';
  return {
    id: String(raw.id || '').trim() || uid('pack'),
    name: name,
    enabled: raw.enabled !== false,
    builtin: !!raw.builtin,
    terms: terms
  };
}

function normalizePacksState(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.packs)) return null;
  var packs = [];
  for (var i = 0; i < raw.packs.length; i++) {
    var p = sanitizePack(raw.packs[i]);
    if (p) packs.push(p);
  }
  if (!packs.length) return null;
  var activeId = raw.activePackId;
  var exists = packs.some(function (p) { return p.id === activeId; });
  if (!exists) activeId = packs[0].id;
  return { packs: packs, activePackId: activeId };
}

function collectActiveEntries(packsState) {
  var out = [];
  var packs = (packsState && Array.isArray(packsState.packs)) ? packsState.packs : [];
  for (var pi = 0; pi < packs.length; pi++) {
    var pack = packs[pi];
    if (!pack || pack.enabled === false) continue;
    var terms = Array.isArray(pack.terms) ? pack.terms : [];
    for (var ti = 0; ti < terms.length; ti++) {
      var t = sanitizeTerm(terms[ti]);
      if (!t) continue;
      var jp = [t.ja];
      var koForms = [t.ko];
      for (var ai = 0; ai < t.alt.length; ai++) {
        var a = t.alt[ai];
        if (hasJapanese(a)) jp.push(a);
        else if (a) koForms.push(a);
      }
      out.push({
        packId: pack.id,
        packName: pack.name,
        termIndex: ti,
        ja: t.ja,
        ko: t.ko,
        alt: t.alt,
        category: t.category,
        note: t.note,
        sourceForms: dedupeStrings(jp),
        koForms: dedupeStrings(koForms)
      });
    }
  }
  return out;
}

function sourceFormToPattern(form) {
  return escapeRegExp(form).replace(/[・･=＝\s\u3000]+/g, '[・･=＝\\s\\u3000]*');
}

function buildSourceIndex(entries) {
  var pairs = [];
  for (var i = 0; i < entries.length; i++) {
    var e = entries[i];
    var forms = (e.sourceForms && e.sourceForms.length) ? e.sourceForms : [e.ja];
    for (var j = 0; j < forms.length; j++) {
      var form = String(forms[j] || '').trim();
      if (!form) continue;
      var norm = normalizeLookupKey(form);
      if (!norm) continue;
      pairs.push({ form: form, norm: norm, entry: e });
    }
  }
  pairs.sort(function (a, b) {
    if (b.form.length !== a.form.length) return b.form.length - a.form.length;
    if (b.norm.length !== a.norm.length) return b.norm.length - a.norm.length;
    return 0;
  });
  var seen = {};
  var unique = [];
  for (var k = 0; k < pairs.length; k++) {
    if (seen[pairs[k].norm]) continue;
    seen[pairs[k].norm] = true;
    unique.push(pairs[k]);
  }
  var normIndex = new Map();
  for (var u = 0; u < unique.length; u++) normIndex.set(unique[u].norm, unique[u].entry);
  var pattern = null;
  if (unique.length) {
    pattern = unique.map(function (p) { return sourceFormToPattern(p.form); }).join('|');
  }
  return { pattern: pattern, normIndex: normIndex, unique: unique };
}

function findMatchedEntries(text, entries) {
  var src = String(text || '');
  if (!src || !entries || !entries.length) return [];
  var idx = buildSourceIndex(entries);
  if (!idx.pattern) return [];
  var re = new RegExp(idx.pattern, 'g');
  var found = new Set();
  var order = [];
  var m;
  while ((m = re.exec(src)) !== null) {
    if (!m[0] || m[0].length === 0) { re.lastIndex++; continue; }
    var entry = idx.normIndex.get(normalizeLookupKey(m[0]));
    if (entry && !found.has(entry)) {
      found.add(entry);
      order.push(entry);
    }
  }
  return order;
}

function buildMasker(entries) {
  var idx = buildSourceIndex(entries || []);
  var tokenMap = new Map();   // token -> entry
  var entryToken = new Map(); // entry -> token
  var used = [];

  function tokenForEntry(entry) {
    var token = entryToken.get(entry);
    if (token) return token;
    var num = used.length + 1;
    token = '[[G' + String(num).padStart(3, '0') + ']]';
    entryToken.set(entry, token);
    tokenMap.set(token, entry);
    used.push(entry);
    return token;
  }

  function mask(text) {
    var src = String(text == null ? '' : text);
    if (!idx.pattern) return { text: src, tokenMap: tokenMap };
    var re = new RegExp(idx.pattern, 'g');
    var masked = src.replace(re, function (match) {
      var entry = idx.normIndex.get(normalizeLookupKey(match));
      if (!entry) return match;
      return tokenForEntry(entry);
    });
    return { text: masked, tokenMap: tokenMap };
  }

  function restore(text) {
    var s = String(text == null ? '' : text);
    s = s.replace(/［［/g, '[[').replace(/］］/g, ']]');
    // tolerate brackets split by spaces: "[ [ G001 ] ]" -> "[[G001]]"
    s = s.replace(/\[\s*\[\s*G\s*0*(\d+)\s*\]\s*\]/gi, '[[G$1]]');
    s = s.replace(/\[\[\s*G\s*0*(\d+)\s*\]\]/gi, function (match, numStr) {
      var num = parseInt(numStr, 10);
      var token = '[[G' + String(num).padStart(3, '0') + ']]';
      var entry = tokenMap.get(token);
      return entry ? entry.ko : match;
    });
    return s;
  }

  function leftoverCount(text) {
    var m = String(text || '').match(/\[\[\s*G\s*0*\d+\s*\]\]/gi);
    return m ? m.length : 0;
  }

  return {
    mask: mask,
    restore: restore,
    leftoverCount: leftoverCount,
    getUsedEntries: function () { return used.slice(); },
    getTokenMap: function () { return tokenMap; }
  };
}

/* ---------- Pack CRUD ---------- */

function createPack(packsState, name) {
  var nm = String(name == null ? '' : name).trim();
  if (!nm) return { ok: false, error: '팩 이름을 입력하세요.' };
  if (packsState.packs.some(function (p) { return p.name === nm; })) {
    return { ok: false, error: '같은 이름의 용어집 팩이 이미 있습니다.' };
  }
  var pack = { id: uid('pack'), name: nm, enabled: true, builtin: false, terms: [] };
  packsState.packs.push(pack);
  packsState.activePackId = pack.id;
  return { ok: true, pack: pack };
}

function findPack(packsState, packId) {
  if (!packsState || !Array.isArray(packsState.packs)) return null;
  for (var i = 0; i < packsState.packs.length; i++) {
    if (packsState.packs[i].id === packId) return packsState.packs[i];
  }
  return null;
}

function renamePack(packsState, packId, newName) {
  var pack = findPack(packsState, packId);
  if (!pack) return { ok: false, error: '팩을 찾을 수 없습니다.' };
  var nm = String(newName == null ? '' : newName).trim();
  if (!nm) return { ok: false, error: '팩 이름을 입력하세요.' };
  if (packsState.packs.some(function (p) { return p.id !== packId && p.name === nm; })) {
    return { ok: false, error: '같은 이름의 용어집 팩이 이미 있습니다.' };
  }
  pack.name = nm;
  return { ok: true, pack: pack };
}

function deletePack(packsState, packId) {
  var pack = findPack(packsState, packId);
  if (!pack) return { ok: false, error: '팩을 찾을 수 없습니다.' };
  if (pack.builtin) return { ok: false, error: '기본 팩은 삭제할 수 없습니다. 초기화를 사용하세요.' };
  packsState.packs = packsState.packs.filter(function (p) { return p.id !== packId; });
  if (packsState.activePackId === packId) {
    packsState.activePackId = packsState.packs.length ? packsState.packs[0].id : null;
  }
  return { ok: true };
}

function togglePack(packsState, packId, enabled) {
  var pack = findPack(packsState, packId);
  if (!pack) return false;
  pack.enabled = !!enabled;
  return true;
}

function addTermToPack(packsState, packId, rawTerm) {
  var pack = findPack(packsState, packId);
  if (!pack) return { ok: false, error: '팩을 찾을 수 없습니다.' };
  var term = sanitizeTerm(rawTerm);
  if (!term) return { ok: false, error: '일본어 원문과 한국어 표기를 모두 입력하세요.' };
  pack.terms.push(term);
  return { ok: true, term: term, index: pack.terms.length - 1 };
}

function updateTermInPack(packsState, packId, index, rawTerm) {
  var pack = findPack(packsState, packId);
  if (!pack) return { ok: false, error: '팩을 찾을 수 없습니다.' };
  if (index < 0 || index >= pack.terms.length) return { ok: false, error: '용어를 찾을 수 없습니다.' };
  var term = sanitizeTerm(rawTerm);
  if (!term) return { ok: false, error: '일본어 원문과 한국어 표기를 모두 입력하세요.' };
  pack.terms[index] = term;
  return { ok: true, term: term };
}

function deleteTermFromPack(packsState, packId, index) {
  var pack = findPack(packsState, packId);
  if (!pack) return { ok: false, error: '팩을 찾을 수 없습니다.' };
  if (index < 0 || index >= pack.terms.length) return { ok: false, error: '용어를 찾을 수 없습니다.' };
  pack.terms.splice(index, 1);
  return { ok: true };
}

function filterTerms(terms, query, category) {
  var q = String(query || '').trim().toLowerCase();
  var cat = category || '전체';
  var out = [];
  for (var i = 0; i < terms.length; i++) {
    var t = terms[i];
    if (!t) continue;
    if (cat !== '전체' && t.category !== cat) continue;
    if (q) {
      var hay = [t.ja, t.ko, (t.alt || []).join(' '), t.note || '', t.category || ''].join(' ').toLowerCase();
      if (hay.indexOf(q) === -1) continue;
    }
    out.push({ term: t, index: i });
  }
  return out;
}

function exportPackJson(pack) {
  return JSON.stringify({
    format: 'novel-translator-glossary',
    version: 2,
    name: pack.name,
    terms: pack.terms.map(function (t) {
      return { ja: t.ja, ko: t.ko, alt: t.alt || [], category: t.category || '', note: t.note || '' };
    })
  }, null, 2);
}

function exportAllPacksJson(packsState) {
  return JSON.stringify({
    format: 'novel-translator-glossary-bundle',
    version: 2,
    packs: packsState.packs.map(function (p) {
      return {
        name: p.name,
        enabled: p.enabled !== false,
        terms: p.terms.map(function (t) {
          return { ja: t.ja, ko: t.ko, alt: t.alt || [], category: t.category || '', note: t.note || '' };
        })
      };
    })
  }, null, 2);
}

function parseGlossaryImport(text) {
  var data;
  try {
    data = JSON.parse(String(text == null ? '' : text));
  } catch (e) {
    throw new Error('JSON 형식이 아닙니다: ' + e.message);
  }
  var rawPacks = [];
  if (Array.isArray(data)) {
    rawPacks = data;
  } else if (data && Array.isArray(data.packs)) {
    rawPacks = data.packs;
  } else if (data && Array.isArray(data.terms)) {
    rawPacks = [{ name: data.name || '가져온 용어집', terms: data.terms, enabled: data.enabled }];
  } else if (data && typeof data === 'object' && (data.ja || data.jp) && (data.ko || data.kr)) {
    rawPacks = [{ name: '가져온 용어집', terms: [data] }];
  } else {
    throw new Error('용어집 JSON에는 terms 배열(또는 packs 배열)이 있어야 합니다.');
  }
  if (!rawPacks.length) throw new Error('가져올 용어집 팩이 없습니다.');
  var packs = [];
  var invalidCount = 0;
  var totalTerms = 0;
  for (var i = 0; i < rawPacks.length; i++) {
    var rp = rawPacks[i];
    if (!rp || typeof rp !== 'object') { invalidCount++; continue; }
    var termsRaw = Array.isArray(rp.terms) ? rp.terms : [];
    var terms = [];
    for (var j = 0; j < termsRaw.length; j++) {
      var s = sanitizeTerm(termsRaw[j]);
      if (s) terms.push(s);
      else invalidCount++;
    }
    totalTerms += terms.length;
    packs.push({
      id: uid('pack'),
      name: String(rp.name || '가져온 용어집').trim() || '가져온 용어집',
      enabled: rp.enabled !== false,
      builtin: false,
      terms: terms
    });
  }
  if (!packs.length) throw new Error('가져올 수 있는 용어집 팩이 없습니다.');
  if (totalTerms === 0) throw new Error('유효한 용어(ja·ko가 모두 있는 항목)가 없습니다.');
  return { packs: packs, invalidCount: invalidCount, totalTerms: totalTerms };
}

/* ===================== Chunking ===================== */

function splitSentences(line) {
  var out = [];
  var start = 0;
  var ends = '。！？!?…';
  var closers = '」』】）)]"\'＂’';
  for (var i = 0; i < line.length; i++) {
    if (ends.indexOf(line[i]) !== -1) {
      var j = i + 1;
      while (j < line.length && closers.indexOf(line[j]) !== -1) j++;
      while (j < line.length && ends.indexOf(line[j]) !== -1) j++;
      if (j > start) out.push(line.slice(start, j));
      start = j;
      i = j - 1;
    }
  }
  if (start < line.length) out.push(line.slice(start));
  return out.filter(function (s) { return s.length > 0; });
}

function safeHardSliceCut(line, cut) {
  var c = cut;
  var openIdx = line.lastIndexOf('[[', c - 1);
  var closeIdx = line.lastIndexOf(']]', c - 1);
  if (openIdx !== -1 && openIdx > closeIdx) {
    var endIdx = line.indexOf(']]', openIdx);
    if (endIdx === -1 || endIdx >= c) c = openIdx;
  }
  if (c <= 0) c = cut;
  if (c > 0) {
    var code = line.charCodeAt(c - 1);
    if (code >= 0xD800 && code <= 0xDBFF) c--;
  }
  return Math.max(1, c);
}

function splitLongLine(line, maxLen) {
  if (line.length <= maxLen) return [line];
  var sentences = splitSentences(line);
  var parts = [];
  var cur = '';
  function pushCur() { if (cur) { parts.push(cur); cur = ''; } }
  for (var i = 0; i < sentences.length; i++) {
    var sent = sentences[i];
    if (sent.length > maxLen) {
      pushCur();
      var rest = sent;
      while (rest.length > maxLen) {
        var cut = safeHardSliceCut(rest, maxLen);
        parts.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      if (rest) cur = rest;
      continue;
    }
    if (cur.length + sent.length > maxLen) pushCur();
    cur += sent;
  }
  pushCur();
  return parts.length ? parts : [line];
}

function chunkText(text, maxLen) {
  maxLen = Math.max(100, maxLen || 1500);
  var src = String(text == null ? '' : text);
  if (!src) return [];
  var lines = src.split('\n');
  var rawChunks = [];
  var cur = '';
  function flush() { if (cur.length > 0) { rawChunks.push(cur); cur = ''; } }
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    var suffix = (i < lines.length - 1) ? '\n' : '';
    var parts = line.length > maxLen ? splitLongLine(line, maxLen) : [line];
    for (var j = 0; j < parts.length; j++) {
      var add = parts[j] + ((j === parts.length - 1) ? suffix : '');
      if (add.length === 0) continue;
      if (cur.length > 0 && cur.length + add.length > maxLen) flush();
      cur += add;
    }
  }
  flush();
  var out = [];
  for (var k = 0; k < rawChunks.length; k++) {
    var c = rawChunks[k];
    var m = c.match(/[ \t\r\n]+$/);
    var tail = m ? m[0] : '';
    var body = tail ? c.slice(0, c.length - tail.length) : c;
    if (!body) {
      if (out.length) out[out.length - 1].tail += tail;
      else out.push({ text: '', tail: tail });
    } else {
      out.push({ text: body, tail: tail });
    }
  }
  return out.filter(function (item) { return item.text.length > 0; });
}

/* ===================== Google free translation ===================== */

function buildGoogleUrls(text) {
  var q = encodeURIComponent(String(text == null ? '' : text));
  return [
    GOOGLE_PRIMARY + '?client=gtx&sl=ja&tl=ko&dt=t&q=' + q,
    GOOGLE_FALLBACK + '?client=dict-chrome-ex&sl=ja&tl=ko&q=' + q
  ];
}

function parseGoogleSingle(body) {
  var data = JSON.parse(body);
  if (Array.isArray(data) && Array.isArray(data[0])) {
    var out = '';
    for (var i = 0; i < data[0].length; i++) {
      var seg = data[0][i];
      if (Array.isArray(seg) && typeof seg[0] === 'string') out += seg[0];
    }
    if (out.length) return out;
  }
  throw new Error('Google 응답 형식이 올바르지 않습니다');
}

function parseGoogleDict(body) {
  var data = JSON.parse(body);
  if (typeof data === 'string') return data;
  if (Array.isArray(data)) {
    if (typeof data[0] === 'string') return data.join('');
    if (Array.isArray(data[0])) {
      return data.map(function (row) {
        if (typeof row === 'string') return row;
        if (Array.isArray(row)) return typeof row[0] === 'string' ? row[0] : '';
        if (row && typeof row.trans === 'string') return row.trans;
        return '';
      }).join('');
    }
  }
  if (data && typeof data.trans === 'string') return data.trans;
  throw new Error('Google 응답 형식이 올바르지 않습니다');
}

async function translateViaGoogle(text, httpFn) {
  if (!text || !String(text).trim()) return String(text || '');
  var urls = buildGoogleUrls(text);
  var lastError = null;
  for (var i = 0; i < urls.length; i++) {
    try {
      var res = await httpFn({ url: urls[i], method: 'GET', headers: { Accept: 'application/json' } });
      if (!res) throw new Error('빈 응답');
      if (res.error) throw new Error('네트워크 오류: ' + res.error);
      if (res.status && res.status >= 400) throw new Error('HTTP ' + res.status);
      var body = String(res.body || '').trim();
      if (!body) throw new Error('빈 응답');
      if (body.charAt(0) === '<') throw new Error('Google 번역 서버가 차단 응답을 보냈습니다');
      var out = (i === 0) ? parseGoogleSingle(body) : parseGoogleDict(body);
      if (out && out.length) return out;
      throw new Error('빈 번역 응답');
    } catch (e) {
      lastError = e;
    }
  }
  throw new Error('무료 번역 실패: ' + (lastError ? lastError.message : '알 수 없는 오류'));
}

/* ===================== LLM translation ===================== */

function buildGlossaryPrompt(matched) {
  if (!matched || !matched.length) return '';
  var lines = matched.map(function (e) {
    var line = '- ' + e.ja + ' → ' + e.ko;
    var extra = (e.alt || []).filter(function (a) { return a && a !== e.ko && a !== e.ja; });
    if (extra.length) line += ' (다른 표기: ' + extra.join(', ') + ')';
    if (e.category) line += ' [' + e.category + ']';
    return line;
  });
  return '\n\n[용어집 — 아래 표기를 반드시 그대로 사용하세요]\n' + lines.join('\n');
}

function buildLlmSystemPrompt(matched, isTitle) {
  return (isTitle ? LLM_TITLE_SYSTEM : LLM_SYSTEM_BASE) + buildGlossaryPrompt(matched);
}

function extractApiError(body) {
  try {
    var data = JSON.parse(String(body || ''));
    if (data && data.error) {
      if (typeof data.error === 'string') return data.error;
      if (data.error.message) return data.error.message;
    }
  } catch (e) {}
  return String(body || '').slice(0, 200);
}

async function callGemini(text, systemPrompt, settings, httpFn) {
  var key = String(settings.geminiKey || '').trim();
  if (!key) throw new Error('설정에서 Gemini API 키를 먼저 입력하세요.');
  var model = String(settings.geminiModel || 'gemini-2.5-flash').trim() || 'gemini-2.5-flash';
  var url = GEMINI_BASE + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key);
  var payload = JSON.stringify({
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: [{ text: text }] }],
    generationConfig: { temperature: 0.35, maxOutputTokens: 8192 }
  });
  var res = await httpFn({
    url: url,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload
  });
  if (res.error) throw new Error('네트워크 오류: ' + res.error);
  if (res.status >= 400) throw new Error('Gemini 오류(' + res.status + '): ' + extractApiError(res.body));
  var data;
  try { data = JSON.parse(res.body); } catch (e) { throw new Error('Gemini 응답을 해석할 수 없습니다'); }
  var cand = data && data.candidates && data.candidates[0];
  var out = '';
  if (cand && cand.content && Array.isArray(cand.content.parts)) {
    out = cand.content.parts.filter(function (p) { return p && p.text && !p.thought; })
      .map(function (p) { return p.text; }).join('');
  }
  if (!out.trim()) {
    var reason = data && data.promptFeedback && data.promptFeedback.blockReason;
    throw new Error('Gemini 응답이 비어 있습니다' + (reason ? ' (' + reason + ')' : ''));
  }
  return out.trim();
}

async function callOpenai(text, systemPrompt, settings, httpFn) {
  var key = String(settings.openaiKey || '').trim();
  if (!key) throw new Error('설정에서 OpenAI API 키를 먼저 입력하세요.');
  var model = String(settings.openaiModel || 'gpt-4o-mini').trim() || 'gpt-4o-mini';
  var payload = JSON.stringify({
    model: model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: text }
    ],
    temperature: 0.35
  });
  var res = await httpFn({
    url: OPENAI_URL,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
    body: payload
  });
  if (res.error) throw new Error('네트워크 오류: ' + res.error);
  if (res.status >= 400) throw new Error('OpenAI 오류(' + res.status + '): ' + extractApiError(res.body));
  var data;
  try { data = JSON.parse(res.body); } catch (e) { throw new Error('OpenAI 응답을 해석할 수 없습니다'); }
  var choice = data && data.choices && data.choices[0];
  var out = (choice && choice.message && choice.message.content) ? choice.message.content : '';
  if (!String(out).trim()) throw new Error('OpenAI 응답이 비어 있습니다');
  return String(out).trim();
}

async function translateWithEngine(sourceText, settings, packsState, onProgress, httpFn) {
  var text = String(sourceText == null ? '' : sourceText);
  if (!text.trim()) throw new Error('번역할 원문이 비어 있습니다.');
  var opts = settings || DEFAULT_SETTINGS;
  var requestFn = httpFn || nativeHttpRequest;
  var progress = (typeof onProgress === 'function') ? onProgress : function () {};
  var engine = opts.engine || 'free';
  var entries = collectActiveEntries(packsState);
  var translated = '';
  var matchedTotal = [];

  if (engine === 'free') {
    var masker = buildMasker(entries);
    var masked = masker.mask(text);
    var chunks = chunkText(masked.text, 1500);
    if (!chunks.length) throw new Error('번역할 원문이 비어 있습니다.');
    for (var i = 0; i < chunks.length; i++) {
      progress(i + 1, chunks.length);
      var part = await translateViaGoogle(chunks[i].text, requestFn);
      part = masker.restore(part);
      translated += part + (chunks[i].tail || '');
      if (i < chunks.length - 1) await sleep(120);
    }
    matchedTotal = masker.getUsedEntries();
  } else if (engine === 'gemini' || engine === 'openai') {
    var limit = 2400;
    var llmChunks = chunkText(text, limit);
    if (!llmChunks.length) throw new Error('번역할 원문이 비어 있습니다.');
    var matchedSet = new Set();
    var ordered = [];
    for (var ci = 0; ci < llmChunks.length; ci++) {
      progress(ci + 1, llmChunks.length);
      var matched = findMatchedEntries(llmChunks[ci].text, entries);
      for (var mi = 0; mi < matched.length; mi++) {
        if (!matchedSet.has(matched[mi])) {
          matchedSet.add(matched[mi]);
          ordered.push(matched[mi]);
        }
      }
      var sys = buildLlmSystemPrompt(matched, false);
      var llmPart;
      if (engine === 'gemini') llmPart = await callGemini(llmChunks[ci].text, sys, opts, requestFn);
      else llmPart = await callOpenai(llmChunks[ci].text, sys, opts, requestFn);
      translated += llmPart + (llmChunks[ci].tail || '');
      if (ci < llmChunks.length - 1) await sleep(150);
    }
    matchedTotal = ordered;
  } else {
    throw new Error('지원하지 않는 번역 엔진입니다: ' + engine);
  }

  return {
    text: translated.trim(),
    engine: engine,
    matched: matchedTotal
  };
}

async function translateTitleWithEngine(title, settings, packsState, httpFn) {
  var t = String(title == null ? '' : title).trim();
  if (!t) return '';
  if (!hasJapanese(t) && /[가-힣]/.test(t)) return t;
  if (!hasJapanese(t)) return t;
  var opts = settings || DEFAULT_SETTINGS;
  var requestFn = httpFn || nativeHttpRequest;
  var engine = opts.engine || 'free';
  var entries = collectActiveEntries(packsState);
  if (engine === 'free') {
    var masker = buildMasker(entries);
    var masked = masker.mask(t);
    var out = await translateViaGoogle(masked.text, requestFn);
    return masker.restore(out).trim();
  }
  var matched = findMatchedEntries(t, entries);
  var sys = buildLlmSystemPrompt(matched, true);
  var llmOut;
  if (engine === 'gemini') llmOut = await callGemini(t, sys, opts, requestFn);
  else llmOut = await callOpenai(t, sys, opts, requestFn);
  return llmOut.replace(/^["'“”「」]+|["'“”「」]+$/g, '').trim();
}

/* ===================== Highlight & reader HTML ===================== */

function buildKoreanHighlightPairs(entries) {
  var pairs = [];
  for (var i = 0; i < entries.length; i++) {
    var e = entries[i];
    var forms = (e.koForms && e.koForms.length) ? e.koForms : [e.ko];
    for (var j = 0; j < forms.length; j++) {
      var form = String(forms[j] || '').trim();
      if (!form || form.length < 2) continue;
      pairs.push({ form: form, entry: e });
    }
  }
  pairs.sort(function (a, b) { return b.form.length - a.form.length; });
  var seen = {};
  var unique = [];
  for (var k = 0; k < pairs.length; k++) {
    if (seen[pairs[k].form]) continue;
    seen[pairs[k].form] = true;
    unique.push(pairs[k]);
  }
  return unique;
}

function highlightKorean(text, entries, enabled) {
  var src = String(text == null ? '' : text);
  var used = [];
  if (enabled === false) return { html: escHtml(src), entries: used };
  var pairs = buildKoreanHighlightPairs(entries || []);
  if (!pairs.length) return { html: escHtml(src), entries: used };
  var formToEntry = new Map();
  for (var i = 0; i < pairs.length; i++) formToEntry.set(pairs[i].form, pairs[i].entry);
  var pattern = pairs.map(function (p) { return escapeRegExp(p.form); }).join('|');
  var re = new RegExp(pattern, 'g');
  var html = '';
  var last = 0;
  var m;
  var entryIdxMap = new Map();
  while ((m = re.exec(src)) !== null) {
    if (!m[0] || m[0].length === 0) { re.lastIndex++; continue; }
    html += escHtml(src.slice(last, m.index));
    var entry = formToEntry.get(m[0]);
    var idx = entryIdxMap.get(entry);
    if (idx === undefined) {
      idx = used.length;
      used.push(entry);
      entryIdxMap.set(entry, idx);
    }
    html += '<span class="glossary-term" data-idx="' + idx + '">' + escHtml(m[0]) + '</span>';
    last = m.index + m[0].length;
  }
  html += escHtml(src.slice(last));
  return { html: html, entries: used };
}

function renderReaderHtml(text, entries, highlightEnabled) {
  var src = String(text == null ? '' : text);
  var paragraphs = src.split(/\n+/).map(function (line) { return line.trim(); }).filter(function (line) { return line.length > 0; });
  if (!paragraphs.length) return { html: '', entries: [] };
  if (highlightEnabled === false) {
    var plain = paragraphs.map(function (p) { return '<p class="para">' + escHtml(p) + '</p>'; }).join('');
    return { html: plain, entries: [] };
  }
  var allEntries = [];
  var entryRemap = new Map();
  var html = '';
  for (var i = 0; i < paragraphs.length; i++) {
    var res = highlightKorean(paragraphs[i], entries || [], true);
    var pHtml = res.html.replace(/data-idx="(\d+)"/g, function (whole, nStr) {
      var localEntry = res.entries[parseInt(nStr, 10)];
      var globalIdx = entryRemap.get(localEntry);
      if (globalIdx === undefined) {
        globalIdx = allEntries.length;
        allEntries.push(localEntry);
        entryRemap.set(localEntry, globalIdx);
      }
      return 'data-idx="' + globalIdx + '"';
    });
    html += '<p class="para">' + pHtml + '</p>';
  }
  return { html: html, entries: allEntries };
}

/* ===================== History pure ===================== */

function normalizeHistory(raw) {
  if (!Array.isArray(raw)) return [];
  var out = [];
  for (var i = 0; i < raw.length; i++) {
    var it = raw[i];
    if (!it || typeof it !== 'object') continue;
    if (!it.translatedText && !it.sourceText) continue;
    out.push({
      id: String(it.id || uid('h')),
      title: String(it.title || '제목 없음'),
      originalTitle: String(it.originalTitle || ''),
      url: String(it.url || ''),
      sourceText: String(it.sourceText || ''),
      translatedText: String(it.translatedText || ''),
      engine: String(it.engine || 'free'),
      engineLabel: String(it.engineLabel || ENGINE_LABELS[it.engine] || it.engine || ''),
      createdAt: Number(it.createdAt) || Date.now(),
      read: !!it.read
    });
  }
  return out;
}

function makeHistoryItem(data) {
  return {
    id: uid('h'),
    title: String(data.title || '제목 없음'),
    originalTitle: String(data.originalTitle || ''),
    url: String(data.url || ''),
    sourceText: String(data.sourceText || ''),
    translatedText: String(data.translatedText || ''),
    engine: String(data.engine || 'free'),
    engineLabel: String(data.engineLabel || ENGINE_LABELS[data.engine] || ''),
    createdAt: Number(data.createdAt) || Date.now(),
    read: !!data.read
  };
}

function addHistoryItem(history, item) {
  var arr = Array.isArray(history) ? history.slice() : [];
  arr.unshift(item);
  if (arr.length > 100) arr.length = 100;
  return arr;
}

function formatTimestamp(ts) {
  var d = new Date(Number(ts) || Date.now());
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function hostFromUrl(url) {
  var s = String(url || '');
  var m = s.match(/^https?:\/\/([^\/?#]+)/i);
  return m ? m[1] : s;
}

/* ===================== UI (only when DOM exists) ===================== */

var state = {
  tab: 'browser',
  settings: normalizeSettings(null),
  packsState: { packs: [], activePackId: null },
  history: [],
  browser: { url: '', title: '', loading: false, canGoBack: false, canGoForward: false, error: null },
  browserInitialized: false,
  sourceTitle: '',
  sourceText: '',
  sourceUrl: '',
  extractedSourceText: '',
  translatedTitle: '',
  translatedText: '',
  matchedTerms: [],
  engineUsedLabel: '',
  viewMode: 'translated',
  highlightEntries: [],
  glossaryFilter: { category: '전체', query: '' },
  busy: false,
  cancelRequested: false,
  currentHistoryId: null
};

var el = {};
var pendingHttp = {};
var reqSeq = 1;
var pendingExtract = {};
var extractSeq = 1;
var pendingFilePick = {};
var pendingFileSave = {};
var fileSeq = 1;
var editingTermIndex = null;
var confirmResolver = null;
var toastTimer = null;

function $(id) { return document.getElementById(id); }

function cacheEls() {
  el.content = $('content');
  el.engineBadge = $('engineBadge');
  el.browserUrlInput = $('browserUrlInput');
  el.browserGoBtn = $('browserGoBtn');
  el.quickRow = $('quickRow');
  el.browserHomeChip = $('browserHomeChip');
  el.browserBackBtn = $('browserBackBtn');
  el.browserFwdBtn = $('browserFwdBtn');
  el.browserReloadBtn = $('browserReloadBtn');
  el.browserPageTitle = $('browserPageTitle');
  el.browserTranslateBtn = $('browserTranslateBtn');
  el.browserLoadingBar = $('browserLoadingBar');
  el.browserSlot = $('browserSlot');
  el.toggleSourceCardBtn = $('toggleSourceCardBtn');
  el.sourceBody = $('sourceBody');
  el.titleInput = $('titleInput');
  el.sourceText = $('sourceText');
  el.sourceCount = $('sourceCount');
  el.clearSourceBtn = $('clearSourceBtn');
  el.translateBtn = $('translateBtn');
  el.openHistoryBtn = $('openHistoryBtn');
  el.historyCountBadge = $('historyCountBadge');
  el.translateStatus = $('translateStatus');
  el.translateStatusText = $('translateStatusText');
  el.cancelTranslateBtn = $('cancelTranslateBtn');
  el.translateError = $('translateError');
  el.translateNotice = $('translateNotice');
  el.readerCard = $('readerCard');
  el.readerTitle = $('readerTitle');
  el.readerMeta = $('readerMeta');
  el.viewToggleBtn = $('viewToggleBtn');
  el.copyBtn = $('copyBtn');
  el.readerView = $('readerView');
  el.readerFoot = $('readerFoot');
  el.newPackBtn = $('newPackBtn');
  el.importPackBtn = $('importPackBtn');
  el.packList = $('packList');
  el.exportAllPacksBtn = $('exportAllPacksBtn');
  el.activePackCount = $('activePackCount');
  el.activePackName = $('activePackName');
  el.activePackMeta = $('activePackMeta');
  el.addTermBtn = $('addTermBtn');
  el.exportPackBtn = $('exportPackBtn');
  el.termSearch = $('termSearch');
  el.categoryChips = $('categoryChips');
  el.termList = $('termList');
  el.engineOptions = $('engineOptions');
  el.geminiKey = $('geminiKey');
  el.geminiKeyToggle = $('geminiKeyToggle');
  el.geminiModel = $('geminiModel');
  el.openaiKey = $('openaiKey');
  el.openaiKeyToggle = $('openaiKeyToggle');
  el.openaiModel = $('openaiModel');
  el.testEngineBtn = $('testEngineBtn');
  el.testEngineResult = $('testEngineResult');
  el.themeSeg = $('themeSeg');
  el.fontSeg = $('fontSeg');
  el.fontMinus = $('fontMinus');
  el.fontPlus = $('fontPlus');
  el.fontSizeRange = $('fontSizeRange');
  el.fontSizeValue = $('fontSizeValue');
  el.highlightToggle = $('highlightToggle');
  el.historyCountText = $('historyCountText');
  el.clearHistoryBtn = $('clearHistoryBtn');
  el.historyList = $('historyList');
  el.tabbar = $('tabbar');
  el.modalOverlay = $('modalOverlay');
  el.modalSheet = $('modalSheet');
  el.toast = $('toast');
}

function hasNativeBridge() {
  return typeof AndroidBridge !== 'undefined' && AndroidBridge !== null;
}

function storageGet(key, fallback) {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    var raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    return JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

function storageSet(key, value) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {}
}

function b64DecodeUnicode(b64) {
  if (typeof atob !== 'function' || typeof TextDecoder === 'undefined') return '';
  var bin = atob(String(b64 || ''));
  var bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

function toast(message) {
  if (!el.toast) return;
  el.toast.textContent = String(message || '');
  el.toast.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function () {
    el.toast.classList.add('hidden');
  }, 2600);
}

/* ---------- Native bridge wrappers ---------- */

function nativeHttpRequest(opts) {
  return new Promise(function (resolve) {
    if (hasNativeBridge() && typeof AndroidBridge.httpRequest === 'function') {
      var id = 'r' + (reqSeq++);
      pendingHttp[id] = resolve;
      try {
        var headers = opts && opts.headers ? JSON.stringify(opts.headers) : '{}';
        var body = (opts && opts.body != null) ? String(opts.body) : null;
        AndroidBridge.httpRequest(id, opts.url, (opts && opts.method) || 'GET', headers, body);
      } catch (e) {
        delete pendingHttp[id];
        resolve({ status: 0, body: '', error: (e && e.message) || '요청 실패' });
      }
    } else if (typeof fetch === 'function') {
      fetch(opts.url, {
        method: (opts && opts.method) || 'GET',
        headers: (opts && opts.headers) || {},
        body: (opts && opts.body != null) ? String(opts.body) : undefined
      }).then(function (res) {
        return res.text().then(function (text) {
          resolve({ status: res.status, body: text, error: null });
        });
      }).catch(function (e) {
        resolve({ status: 0, body: '', error: (e && e.message) || 'fetch 실패' });
      });
    } else {
      resolve({ status: 0, body: '', error: 'HTTP 요청을 보낼 수 없습니다' });
    }
  });
}

function extractPageFromBrowser() {
  return new Promise(function (resolve) {
    if (hasNativeBridge() && typeof AndroidBridge.extractPage === 'function') {
      var id = 'e' + (extractSeq++);
      pendingExtract[id] = resolve;
      try {
        AndroidBridge.extractPage(id);
      } catch (e) {
        delete pendingExtract[id];
        resolve({ error: (e && e.message) || '본문 추출을 시작할 수 없습니다' });
      }
    } else {
      resolve({ error: '앱 내 브라우저에서만 사용할 수 있습니다.' });
    }
  });
}

function pickJsonFileNative() {
  return new Promise(function (resolve) {
    if (hasNativeBridge() && typeof AndroidBridge.pickJsonFile === 'function') {
      var id = 'f' + (fileSeq++);
      pendingFilePick[id] = resolve;
      try {
        AndroidBridge.pickJsonFile(id);
      } catch (e) {
        delete pendingFilePick[id];
        resolve({ error: (e && e.message) || '파일 선택기를 열 수 없습니다' });
      }
    } else {
      resolve({ error: '파일 선택은 앱에서만 지원됩니다. JSON을 직접 붙여넣으세요.' });
    }
  });
}

function saveJsonFileNative(filename, content) {
  return new Promise(function (resolve) {
    if (hasNativeBridge() && typeof AndroidBridge.saveJsonFile === 'function') {
      var id = 's' + (fileSeq++);
      pendingFileSave[id] = resolve;
      try {
        AndroidBridge.saveJsonFile(id, filename, content);
      } catch (e) {
        delete pendingFileSave[id];
        resolve({ ok: false, message: (e && e.message) || '저장 화면을 열 수 없습니다' });
      }
    } else {
      try {
        var blob = new Blob([content], { type: 'application/json' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
        resolve({ ok: true, message: '다운로드되었습니다' });
      } catch (e) {
        resolve({ ok: false, message: '저장할 수 없습니다' });
      }
    }
  });
}

function copyToClipboard(text, message) {
  var s = String(text == null ? '' : text);
  if (hasNativeBridge() && typeof AndroidBridge.copyText === 'function') {
    try {
      AndroidBridge.copyText(s);
      toast(message || '복사했습니다');
      return;
    } catch (e) {}
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(s).then(function () { toast(message || '복사했습니다'); }).catch(function () { toast('복사하지 못했습니다'); });
  } else {
    toast('복사할 수 없습니다');
  }
}

function readClipboardText() {
  if (hasNativeBridge() && typeof AndroidBridge.getClipboardText === 'function') {
    try { return String(AndroidBridge.getClipboardText() || ''); } catch (e) { return ''; }
  }
  return '';
}

/* ---------- Theme & settings ---------- */

var THEME_CHROME = {
  sepia: { bg: '#F4ECD8', dark: false },
  white: { bg: '#FFFFFF', dark: false },
  dark: { bg: '#101114', dark: true }
};

function saveSettings() {
  storageSet(STORAGE_KEYS.settings, state.settings);
}

function savePacks() {
  storageSet(STORAGE_KEYS.packs, state.packsState);
}

function applyTheme() {
  var s = state.settings;
  document.body.setAttribute('data-theme', s.theme);
  document.body.setAttribute('data-font', s.font);
  document.body.style.setProperty('--reader-size', s.fontSize + 'px');
  var chrome = THEME_CHROME[s.theme] || THEME_CHROME.sepia;
  if (hasNativeBridge() && typeof AndroidBridge.setChromeColor === 'function') {
    try { AndroidBridge.setChromeColor(chrome.bg, chrome.dark); } catch (e) {}
  }
  if (el.engineBadge) el.engineBadge.textContent = ENGINE_SHORT[s.engine] || '무료 기본';
}

function syncSettingsControls() {
  var s = state.settings;
  document.querySelectorAll('input[name="engine"]').forEach(function (r) {
    r.checked = (r.value === s.engine);
    var label = r.closest ? r.closest('.engine-opt') : null;
    if (label) label.classList.toggle('selected', r.checked);
  });
  if (el.geminiKey) el.geminiKey.value = s.geminiKey;
  if (el.geminiModel) el.geminiModel.value = s.geminiModel;
  if (el.openaiKey) el.openaiKey.value = s.openaiKey;
  if (el.openaiModel) el.openaiModel.value = s.openaiModel;
  document.querySelectorAll('#themeSeg button').forEach(function (b) {
    b.classList.toggle('active', b.getAttribute('data-theme') === s.theme);
  });
  document.querySelectorAll('#fontSeg button').forEach(function (b) {
    b.classList.toggle('active', b.getAttribute('data-font') === s.font);
  });
  if (el.fontSizeRange) el.fontSizeRange.value = String(s.fontSize);
  if (el.fontSizeValue) el.fontSizeValue.textContent = s.fontSize + 'px';
  if (el.highlightToggle) el.highlightToggle.checked = !!s.highlight;
  if (el.engineBadge) el.engineBadge.textContent = ENGINE_SHORT[s.engine] || '무료 기본';
}

function saveSettingsFromInputs() {
  var s = state.settings;
  if (el.geminiKey) s.geminiKey = el.geminiKey.value.trim();
  if (el.geminiModel) s.geminiModel = el.geminiModel.value.trim() || 'gemini-2.5-flash';
  if (el.openaiKey) s.openaiKey = el.openaiKey.value.trim();
  if (el.openaiModel) s.openaiModel = el.openaiModel.value.trim() || 'gpt-4o-mini';
  saveSettings();
}

/* ---------- Packs load/save ---------- */

async function initPacks() {
  var stored = storageGet(STORAGE_KEYS.packs, null);
  var normalized = normalizePacksState(stored);
  if (normalized) {
    state.packsState = normalized;
    return;
  }
  var data = null;
  try {
    if (typeof fetch === 'function') {
      var res = await fetch('glossary.json');
      if (res && res.ok) data = await res.json();
    }
  } catch (e) {}
  if (!data && typeof window !== 'undefined' && window.__DEFAULT_GLOSSARY__) {
    data = window.__DEFAULT_GLOSSARY__;
  }
  var packsState = { packs: [], activePackId: null };
  if (data) {
    var builtin = createBuiltinPack(data);
    if (builtin.terms.length) packsState.packs.push(builtin);
  }
  packsState.activePackId = packsState.packs.length ? packsState.packs[0].id : null;
  state.packsState = packsState;
  savePacks();
}

function getActivePack() {
  var ps = state.packsState;
  if (!ps || !Array.isArray(ps.packs)) return null;
  for (var i = 0; i < ps.packs.length; i++) {
    if (ps.packs[i].id === ps.activePackId) return ps.packs[i];
  }
  return ps.packs[0] || null;
}

/* ---------- Browser slot & state ---------- */

function syncBrowserSlot() {
  if (state.tab !== 'browser') return;
  if (!el.browserSlot) return;
  if (!hasNativeBridge() || typeof AndroidBridge.setBrowserSlot !== 'function') return;
  var r = el.browserSlot.getBoundingClientRect();
  try {
    AndroidBridge.setBrowserSlot(Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom));
  } catch (e) {}
  if (!state.browserInitialized && typeof AndroidBridge.browserHome === 'function') {
    state.browserInitialized = true;
    try { AndroidBridge.browserHome(); } catch (e) {}
  }
}

function hideBrowserNative() {
  if (hasNativeBridge() && typeof AndroidBridge.hideBrowser === 'function') {
    try { AndroidBridge.hideBrowser(); } catch (e) {}
  }
}

function isHomeUrl(url) {
  return String(url || '').indexOf(BROWSER_HOME_MARKER) !== -1 || String(url || '') === 'about:blank';
}

function renderBrowserState() {
  var b = state.browser;
  if (el.browserUrlInput && document.activeElement !== el.browserUrlInput) {
    if (!b.url || isHomeUrl(b.url)) el.browserUrlInput.value = '';
    else el.browserUrlInput.value = b.url;
  }
  if (el.browserPageTitle) {
    if (b.error) el.browserPageTitle.textContent = '⚠ ' + b.error;
    else if (b.loading) el.browserPageTitle.textContent = '불러오는 중…';
    else if (b.title) el.browserPageTitle.textContent = b.title;
    else el.browserPageTitle.textContent = '시작 페이지';
  }
  if (el.browserBackBtn) el.browserBackBtn.disabled = !b.canGoBack;
  if (el.browserFwdBtn) el.browserFwdBtn.disabled = !b.canGoForward;
  if (el.browserLoadingBar) el.browserLoadingBar.classList.toggle('loading', !!b.loading);
}

function browserGo() {
  var input = el.browserUrlInput;
  if (!input) return;
  var v = String(input.value || '').trim();
  if (!v) { toast('주소를 입력하세요'); return; }
  input.blur();
  if (!state.browserInitialized) {
    state.browserInitialized = true;
  }
  if (hasNativeBridge() && typeof AndroidBridge.loadUrl === 'function') {
    try { AndroidBridge.loadUrl(v); } catch (e) { toast('주소를 열 수 없습니다'); }
  } else {
    toast('주소 열기는 앱에서만 사용할 수 있습니다');
  }
}

async function handleTranslateCurrentPage() {
  if (state.busy) {
    toast('이미 번역 중입니다');
    switchTab('translate');
    return;
  }
  if (!hasNativeBridge() || typeof AndroidBridge.extractPage !== 'function') {
    toast('앱 내 브라우저에서만 사용할 수 있습니다');
    return;
  }
  if (isHomeUrl(state.browser.url) || !state.browser.url) {
    toast('먼저 주소창에서 웹소설 회차 페이지를 열어 주세요');
    return;
  }
  var btn = el.browserTranslateBtn;
  btn.disabled = true;
  btn.textContent = '본문 추출 중…';
  try {
    var result = await extractPageFromBrowser();
    if (!result || result.error) throw new Error((result && result.error) || '본문을 추출하지 못했습니다');
    var text = String(result.text || '').trim();
    if (text.length < 20) {
      throw new Error('이 페이지에서 본문을 찾지 못했습니다. 소설 회차 페이지를 연 뒤 다시 시도해 주세요.');
    }
    state.sourceUrl = result.url || state.browser.url || '';
    state.sourceTitle = result.title || '';
    state.sourceText = text;
    state.extractedSourceText = text;
    el.titleInput.value = state.sourceTitle;
    el.sourceText.value = state.sourceText;
    updateSourceCount();
    switchTab('translate');
    toast('본문 ' + state.sourceText.length.toLocaleString() + '자를 추출했습니다. 번역을 시작합니다.');
    await runTranslation();
  } catch (e) {
    toast((e && e.message) || '본문을 추출하지 못했습니다');
  } finally {
    btn.disabled = false;
    btn.textContent = '✦ 이 페이지 번역';
  }
}

/* ---------- Translate & reader ---------- */

function updateSourceCount() {
  if (!el.sourceCount) return;
  var txt = el.sourceText ? el.sourceText.value : '';
  el.sourceCount.textContent = txt.length.toLocaleString() + '자';
}

function suggestTitle(source) {
  var lines = String(source || '').split(/\n+/).map(function (l) { return l.trim(); }).filter(Boolean);
  if (!lines.length) return '제목 없음';
  var first = lines[0];
  if (first.length <= 60) return first;
  return first.slice(0, 60) + '…';
}

function showTranslateError(message) {
  if (!el.translateError) return;
  var msg = String(message || '번역 중 오류가 발생했습니다.');
  if (msg.indexOf('무료 번역 실패') !== -1) {
    msg += '\n\n💡 네트워크 연결을 확인하거나, 설정 탭에서 Gemini 또는 OpenAI API 키를 입력해 고품질 번역을 사용해 보세요.';
  } else if (msg.indexOf('API 키') !== -1) {
    msg += '\n\n💡 설정 탭에서 사용할 엔진의 API 키를 입력해 주세요.';
  } else if (msg.indexOf('네트워크 오류') !== -1) {
    msg += '\n\n💡 기기의 인터넷 연결을 확인한 뒤 다시 시도해 주세요.';
  }
  el.translateError.textContent = msg;
  el.translateError.classList.remove('hidden');
}

async function runTranslation() {
  if (state.busy) return;
  var source = String(el.sourceText.value || '').trim();
  if (!source) {
    toast('번역할 원문을 붙여넣거나 브라우저에서 페이지를 여세요');
    return;
  }
  state.sourceText = source;
  el.translateError.classList.add('hidden');
  el.translateNotice.classList.add('hidden');
  state.busy = true;
  state.cancelRequested = false;
  el.translateBtn.disabled = true;
  el.cancelTranslateBtn.classList.remove('hidden');
  el.translateStatus.classList.remove('hidden');
  el.translateStatusText.textContent = '번역 준비 중…';

  var settings = state.settings;
  var engine = settings.engine;
  var title = String(el.titleInput.value || '').trim();
  if (!title) {
    if (state.sourceTitle) title = state.sourceTitle;
    else title = suggestTitle(source);
  }

  try {
    var result = await translateWithEngine(source, settings, state.packsState, function (i, total) {
      if (state.cancelRequested) throw new Error('__CANCELLED__');
      el.translateStatusText.textContent = '번역 중… (' + i + '/' + total + ') · ' + (ENGINE_SHORT[engine] || '');
    }, nativeHttpRequest);

    if (state.cancelRequested) throw new Error('__CANCELLED__');
    el.translateStatusText.textContent = '제목 번역 중…';
    var translatedTitle = title;
    try {
      translatedTitle = await translateTitleWithEngine(title, settings, state.packsState, nativeHttpRequest) || title;
    } catch (e) {
      translatedTitle = title;
    }

    state.sourceTitle = title;
    state.translatedTitle = translatedTitle;
    state.translatedText = result.text;
    state.matchedTerms = result.matched || [];
    state.engineUsedLabel = ENGINE_LABELS[engine] || engine;
    state.viewMode = 'translated';

    renderReader();
    el.readerCard.classList.remove('hidden');

    var item = makeHistoryItem({
      title: translatedTitle || suggestTitle(source),
      originalTitle: title,
      url: state.sourceUrl || '',
      sourceText: source,
      translatedText: result.text,
      engine: engine,
      engineLabel: state.engineUsedLabel,
      createdAt: Date.now(),
      read: true
    });
    state.history = addHistoryItem(state.history, item);
    state.currentHistoryId = item.id;
    storageSet(STORAGE_KEYS.history, state.history);
    renderHistoryCounts();
    renderHistoryList();
    toast('번역 완료 · 보관함에 저장했습니다');
    try { el.readerCard.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {}
  } catch (e) {
    if (state.cancelRequested || (e && e.message === '__CANCELLED__')) {
      toast('번역을 중지했습니다');
    } else {
      showTranslateError((e && e.message) || '번역 중 오류가 발생했습니다');
    }
  } finally {
    state.busy = false;
    state.cancelRequested = false;
    el.translateBtn.disabled = false;
    el.cancelTranslateBtn.classList.add('hidden');
    el.translateStatus.classList.add('hidden');
    el.translateStatusText.textContent = '번역 중…';
  }
}

function renderReader() {
  if (!el.readerCard) return;
  var settings = state.settings;
  var showTranslated = state.viewMode !== 'source';
  el.viewToggleBtn.textContent = showTranslated ? '원문 보기' : '번역 보기';
  el.readerTitle.textContent = showTranslated
    ? (state.translatedTitle || '번역 결과')
    : (state.sourceTitle || (el.titleInput && el.titleInput.value) || '원문');

  var metaParts = [];
  if (showTranslated) {
    if (state.engineUsedLabel) metaParts.push(state.engineUsedLabel);
    if (state.matchedTerms && state.matchedTerms.length) metaParts.push('용어 ' + state.matchedTerms.length + '개 적용');
    var count = String(state.translatedText || '').replace(/\s/g, '').length;
    if (count) metaParts.push(count.toLocaleString() + '자');
  } else {
    metaParts.push('일본어 원문');
    if (state.sourceUrl) metaParts.push(hostFromUrl(state.sourceUrl));
  }
  el.readerMeta.textContent = metaParts.filter(Boolean).join(' · ');

  if (showTranslated) {
    var entries = collectActiveEntries(state.packsState);
    var res = renderReaderHtml(state.translatedText, entries, settings.highlight);
    el.readerView.innerHTML = res.html;
    state.highlightEntries = res.entries;
    el.readerView.classList.remove('source-view');
    if (state.matchedTerms && state.matchedTerms.length) {
      var names = state.matchedTerms.slice(0, 12).map(function (e) { return e.ko + '(' + e.ja + ')'; }).join(', ');
      if (state.matchedTerms.length > 12) names += ' 외 ' + (state.matchedTerms.length - 12) + '개';
      el.readerFoot.textContent = '적용된 용어: ' + names + (settings.highlight ? ' — 밑줄 친 용어를 누르면 설명이 열립니다.' : '');
    } else {
      el.readerFoot.textContent = '이 번역문에서 용어집에 등록된 용어는 발견되지 않았습니다.';
    }
  } else {
    state.highlightEntries = [];
    var plain = renderReaderHtml(state.sourceText, [], false);
    el.readerView.innerHTML = plain.html;
    el.readerView.classList.add('source-view');
    el.readerFoot.textContent = state.sourceUrl ? '원문 주소: ' + state.sourceUrl : '붙여넣은 원문입니다.';
  }
}

function openHistoryItem(id) {
  var item = null;
  for (var i = 0; i < state.history.length; i++) {
    if (state.history[i].id === id) { item = state.history[i]; break; }
  }
  if (!item) { toast('보관함에서 항목을 찾을 수 없습니다'); return; }
  item.read = true;
  storageSet(STORAGE_KEYS.history, state.history);
  state.sourceTitle = item.originalTitle || item.title;
  state.sourceText = item.sourceText;
  state.sourceUrl = item.url;
  state.extractedSourceText = item.sourceText;
  state.translatedTitle = item.title;
  state.translatedText = item.translatedText;
  state.engineUsedLabel = item.engineLabel || ENGINE_LABELS[item.engine] || '';
  state.currentHistoryId = item.id;
  if (el.titleInput) el.titleInput.value = state.sourceTitle;
  if (el.sourceText) el.sourceText.value = state.sourceText;
  updateSourceCount();
  state.viewMode = 'translated';
  var entries = collectActiveEntries(state.packsState);
  state.matchedTerms = findMatchedEntries(state.sourceText, entries);
  renderReader();
  el.readerCard.classList.remove('hidden');
  el.translateError.classList.add('hidden');
  el.translateNotice.classList.add('hidden');
  closeModal();
  switchTab('translate');
  renderHistoryCounts();
  renderHistoryList();
  if (el.content) el.content.scrollTop = 0;
  toast('보관함에서 불러왔습니다');
}

/* ---------- History rendering ---------- */

function renderHistoryCounts() {
  var n = state.history.length;
  if (el.historyCountBadge) el.historyCountBadge.textContent = String(n);
  if (el.historyCountText) el.historyCountText.textContent = '(' + n + '개)';
}

function buildHistoryRowsHtml() {
  if (!state.history.length) {
    return '<div class="empty-state">아직 번역한 기록이 없습니다.<br>번역을 마치면 자동으로 여기에 저장됩니다.</div>';
  }
  return state.history.map(function (item) {
    var meta = formatTimestamp(item.createdAt) + ' · ' + (ENGINE_SHORT[item.engine] || item.engineLabel || '');
    if (item.url) meta += ' · ' + hostFromUrl(item.url);
    return '<div class="history-row" data-action="history-open" data-id="' + escHtml(item.id) + '">' +
      '<div class="history-main">' +
        '<div class="history-title">' + escHtml(item.title) + '</div>' +
        '<div class="history-meta">' + (item.read ? '' : '<span class="unread">● 안 읽음 · </span>') + escHtml(meta) + '</div>' +
      '</div>' +
      '<button class="icon-btn" data-action="history-delete" data-id="' + escHtml(item.id) + '" title="삭제" type="button">✕</button>' +
    '</div>';
  }).join('');
}

function renderHistoryList() {
  if (el.historyList) el.historyList.innerHTML = buildHistoryRowsHtml();
  renderHistoryCounts();
}

/* ---------- Glossary rendering ---------- */

function renderPacks() {
  if (!el.packList) return;
  var ps = state.packsState;
  el.packList.innerHTML = ps.packs.map(function (pack) {
    var active = (pack.id === ps.activePackId);
    return '<div class="pack-row' + (active ? ' active' : '') + '">' +
      '<label class="switch" title="번역에 사용">' +
        '<input type="checkbox" data-action="pack-toggle" data-pack-id="' + escHtml(pack.id) + '"' + (pack.enabled ? ' checked' : '') + '>' +
        '<span class="switch-slider"></span>' +
      '</label>' +
      '<div class="pack-main" data-action="pack-select" data-pack-id="' + escHtml(pack.id) + '">' +
        '<div class="pack-name">' + escHtml(pack.name) + (pack.builtin ? ' <span class="term-cat">기본</span>' : '') + '</div>' +
        '<div class="pack-sub">' + pack.terms.length + '개 용어 · ' + (pack.enabled ? '번역에 사용 중' : '꺼짐') + '</div>' +
      '</div>' +
      '<button class="icon-btn" data-action="pack-rename" data-pack-id="' + escHtml(pack.id) + '" title="이름 변경" type="button">✎</button>' +
      (pack.builtin ? '' : '<button class="icon-btn" data-action="pack-delete" data-pack-id="' + escHtml(pack.id) + '" title="팩 삭제" type="button">✕</button>') +
    '</div>';
  }).join('');
  if (el.activePackCount) {
    el.activePackCount.textContent = '지금 번역에 적용되는 용어 ' + collectActiveEntries(ps).length + '개';
  }
}

function renderGlossary() {
  if (!el.packList) return;
  renderPacks();
  var pack = getActivePack();
  if (!pack) {
    el.activePackName.textContent = '용어집 없음';
    el.activePackMeta.textContent = '';
    el.termList.innerHTML = '<div class="empty-state">용어집 팩이 없습니다. [+ 새 팩]을 눌러 만드세요.</div>';
    return;
  }
  el.activePackName.textContent = pack.name;
  var query = state.glossaryFilter.query;
  var cat = state.glossaryFilter.category;
  var filtered = filterTerms(pack.terms, query, cat);
  el.activePackMeta.textContent = '· ' + filtered.length + ' / ' + pack.terms.length + '개';
  document.querySelectorAll('#categoryChips .chip').forEach(function (c) {
    c.classList.toggle('active', c.getAttribute('data-cat') === cat);
  });
  if (!filtered.length) {
    el.termList.innerHTML = '<div class="empty-state">' + (pack.terms.length ? '검색 결과가 없습니다.' : '아직 용어가 없습니다.<br>[+ 용어]로 추가하거나 JSON을 가져오세요.') + '</div>';
    return;
  }
  el.termList.innerHTML = filtered.map(function (item) {
    var t = item.term;
    var idx = item.index;
    return '<div class="term-row">' +
      '<div class="term-main">' +
        '<div class="term-line1">' +
          '<span class="term-ja">' + escHtml(t.ja) + '</span>' +
          '<span class="term-ko">→ ' + escHtml(t.ko) + '</span>' +
          '<span class="term-cat">' + escHtml(t.category || '') + '</span>' +
        '</div>' +
        (t.alt && t.alt.length ? '<div class="term-alt">다른 표기: ' + escHtml(t.alt.join(', ')) + '</div>' : '') +
        (t.note ? '<div class="term-note">' + escHtml(t.note) + '</div>' : '') +
      '</div>' +
      '<div class="term-actions">' +
        '<button class="icon-btn" data-action="term-edit" data-idx="' + idx + '" title="수정" type="button">✎</button>' +
        '<button class="icon-btn" data-action="term-delete" data-idx="' + idx + '" title="삭제" type="button">🗑</button>' +
      '</div>' +
    '</div>';
  }).join('');
}

/* ---------- Modal ---------- */

function openModal(html, opts) {
  el.modalSheet.innerHTML = '<div class="sheet-handle"></div>' + html;
  el.modalOverlay.classList.remove('hidden');
  el.modalOverlay.setAttribute('data-type', (opts && opts.type) || 'generic');
  if (opts && typeof opts.onOpen === 'function') opts.onOpen();
}

function closeModal() {
  if (!el.modalOverlay) return;
  el.modalOverlay.classList.add('hidden');
  el.modalOverlay.setAttribute('data-type', '');
  el.modalSheet.innerHTML = '';
  confirmResolver = null;
}

function openTermSheet(entry) {
  if (!entry) return;
  var altText = (entry.alt || []).filter(Boolean).join(', ');
  var html =
    '<div class="sheet-ja">' + escHtml(entry.ja) + '</div>' +
    '<div class="sheet-ko">' + escHtml(entry.ko) + '</div>' +
    '<div class="sheet-row">' +
      (entry.category ? '<span class="term-cat">' + escHtml(entry.category) + '</span>' : '') +
      (entry.packName ? '<span class="muted">출처: ' + escHtml(entry.packName) + '</span>' : '') +
    '</div>' +
    (altText ? '<div class="sheet-note-small"><b>다른 표기:</b> ' + escHtml(altText) + '</div>' : '') +
    '<div class="sheet-note">' + escHtml(entry.note || '등록된 설명이 없습니다.') + '</div>' +
    '<div class="sheet-actions">' +
      '<button class="btn btn-ghost btn-sm" data-action="close-modal" type="button">닫기</button>' +
    '</div>';
  openModal(html, { type: 'term' });
}

function openHistoryModal() {
  var html =
    '<div class="sheet-title">번역 보관함 <span class="muted">(' + state.history.length + '개)</span></div>' +
    '<div class="history-list">' + buildHistoryRowsHtml() + '</div>' +
    '<div class="sheet-actions">' +
      '<button class="btn btn-ghost btn-sm" data-action="close-modal" type="button">닫기</button>' +
    '</div>';
  openModal(html, { type: 'history' });
}

function openTermEditor(index) {
  var pack = getActivePack();
  if (!pack) { toast('용어집 팩이 없습니다'); return; }
  editingTermIndex = (index === undefined) ? null : index;
  var t = (editingTermIndex !== null && pack.terms[editingTermIndex]) ? pack.terms[editingTermIndex] : { ja: '', ko: '', alt: [], category: '인물', note: '' };
  var cats = TERM_CATEGORIES.slice();
  if (t.category && cats.indexOf(t.category) === -1) cats.push(t.category);
  var html =
    '<div class="sheet-title">' + (editingTermIndex === null ? '용어 추가' : '용어 수정') + ' <span class="muted">· ' + escHtml(pack.name) + '</span></div>' +
    '<div class="sheet-field"><label>일본어 원문 *</label><input id="termJa" type="text" value="' + escHtml(t.ja) + '" placeholder="예: ルーデウス・グレイラット"></div>' +
    '<div class="sheet-field"><label>한국어 표기 *</label><input id="termKo" type="text" value="' + escHtml(t.ko) + '" placeholder="예: 루데우스 그레이랫"></div>' +
    '<div class="sheet-field"><label>다른 표기 (쉼표로 구분)</label><input id="termAlt" type="text" value="' + escHtml((t.alt || []).join(', ')) + '" placeholder="예: 루디, ルディ, 루데우스"></div>' +
    '<div class="sheet-field"><label>분류</label><select id="termCategory">' +
      cats.map(function (c) { return '<option value="' + escHtml(c) + '"' + (c === t.category ? ' selected' : '') + '>' + escHtml(c) + '</option>'; }).join('') +
    '</select></div>' +
    '<div class="sheet-field"><label>설명 (나무위키 등)</label><textarea id="termNote" rows="4">' + escHtml(t.note || '') + '</textarea></div>' +
    '<div class="sheet-actions">' +
      '<button class="btn btn-ghost" data-action="close-modal" type="button">취소</button>' +
      '<button class="btn btn-primary" data-action="term-save" type="button">저장</button>' +
    '</div>';
  openModal(html, {
    type: 'term-editor',
    onOpen: function () { setTimeout(function () { var f = $('termJa'); if (f) f.focus(); }, 80); }
  });
}

function openNewPackModal() {
  var html =
    '<div class="sheet-title">새 용어집 팩</div>' +
    '<div class="sheet-field"><label>팩 이름</label><input id="newPackName" type="text" placeholder="예: 리제로 / 슬라임 / 내 작품 용어"></div>' +
    '<div class="sheet-note-small">빈 팩이 만들어지고 편집 팩으로 선택됩니다. 용어를 추가하거나 JSON을 가져올 수 있습니다.</div>' +
    '<div class="sheet-actions">' +
      '<button class="btn btn-ghost" data-action="close-modal" type="button">취소</button>' +
      '<button class="btn btn-primary" data-action="pack-create" type="button">만들기</button>' +
    '</div>';
  openModal(html, {
    type: 'pack-create',
    onOpen: function () { setTimeout(function () { var f = $('newPackName'); if (f) f.focus(); }, 80); }
  });
}

function openRenamePackModal(packId) {
  var pack = findPack(state.packsState, packId);
  if (!pack) return;
  var html =
    '<div class="sheet-title">팩 이름 변경</div>' +
    '<div class="sheet-field"><label>새 이름</label><input id="renamePackName" type="text" value="' + escHtml(pack.name) + '"></div>' +
    '<div class="sheet-actions">' +
      '<button class="btn btn-ghost" data-action="close-modal" type="button">취소</button>' +
      '<button class="btn btn-primary" data-action="pack-rename-save" data-pack-id="' + escHtml(packId) + '" type="button">저장</button>' +
    '</div>';
  openModal(html, {
    type: 'pack-rename',
    onOpen: function () { setTimeout(function () { var f = $('renamePackName'); if (f) { f.focus(); f.select(); } }, 80); }
  });
}

function openImportModal() {
  var html =
    '<div class="sheet-title">용어집 JSON 가져오기</div>' +
    '<div class="sheet-note-small">이 앱에서 내보낸 JSON, <code>{"terms":[...]}</code>, <code>{"packs":[...]}</code>, 배열 형태를 지원합니다. 각 용어에는 <b>ja</b>와 <b>ko</b>가 필요합니다.</div>' +
    '<div class="sheet-field"><textarea id="importText" class="code" placeholder=\'{"name":"새 용어집","terms":[{"ja":"…","ko":"…","alt":["…"],"category":"인물","note":"…"}]}\'></textarea></div>' +
    '<div class="sheet-actions" style="justify-content:space-between; flex-wrap:wrap;">' +
      '<div style="display:flex; gap:6px; flex-wrap:wrap;">' +
        '<button class="btn btn-ghost btn-sm" data-action="import-file" type="button">파일 열기</button>' +
        '<button class="btn btn-ghost btn-sm" data-action="import-clipboard" type="button">클립보드 붙여넣기</button>' +
      '</div>' +
      '<div style="display:flex; gap:6px;">' +
        '<button class="btn btn-ghost btn-sm" data-action="close-modal" type="button">취소</button>' +
        '<button class="btn btn-primary btn-sm" data-action="import-confirm" type="button">가져오기</button>' +
      '</div>' +
    '</div>';
  openModal(html, { type: 'import' });
}

function openExportModal(title, jsonText, filename) {
  var html =
    '<div class="sheet-title">' + escHtml(title) + '</div>' +
    '<div class="sheet-field"><textarea id="exportText" class="code" readonly>' + escHtml(jsonText) + '</textarea></div>' +
    '<div class="sheet-note-small">' + escHtml(filename) + ' · ' + jsonText.length.toLocaleString() + '자</div>' +
    '<div class="sheet-actions">' +
      '<button class="btn btn-ghost btn-sm" data-action="export-copy" type="button">복사</button>' +
      '<button class="btn btn-ghost btn-sm" data-action="export-save" data-filename="' + escHtml(filename) + '" type="button">파일로 저장</button>' +
      '<button class="btn btn-primary btn-sm" data-action="close-modal" type="button">닫기</button>' +
    '</div>';
  openModal(html, { type: 'export' });
}

function showConfirm(message, onYes) {
  confirmResolver = onYes;
  var html =
    '<div class="sheet-title">확인</div>' +
    '<div class="confirm-msg">' + escHtml(message) + '</div>' +
    '<div class="sheet-actions">' +
      '<button class="btn btn-ghost" data-action="close-modal" type="button">취소</button>' +
      '<button class="btn btn-danger" data-action="confirm-yes" type="button">확인</button>' +
    '</div>';
  openModal(html, { type: 'confirm' });
}

function makeUniquePackName(name) {
  var base = String(name || '가져온 용어집').trim() || '가져온 용어집';
  var exists = function (n) { return state.packsState.packs.some(function (p) { return p.name === n; }); };
  if (!exists(base)) return base;
  var stem = base.replace(/\s*\(\d+\)$/, '');
  for (var i = 2; i < 100; i++) {
    var cand = stem + ' (' + i + ')';
    if (!exists(cand)) return cand;
  }
  return base + ' (' + Date.now().toString(36) + ')';
}

/* ---------- Modal action handlers ---------- */

async function handleModalAction(action, target) {
  if (!action) return;

  if (action === 'close-modal') { closeModal(); return; }

  if (action === 'confirm-yes') {
    var cb = confirmResolver;
    closeModal();
    if (typeof cb === 'function') cb();
    return;
  }

  if (action === 'history-open') {
    openHistoryItem(target.getAttribute('data-id'));
    return;
  }

  if (action === 'history-delete') {
    var id = target.getAttribute('data-id');
    state.history = state.history.filter(function (h) { return h.id !== id; });
    storageSet(STORAGE_KEYS.history, state.history);
    renderHistoryList();
    renderHistoryCounts();
    if (!el.modalOverlay.classList.contains('hidden') && el.modalOverlay.getAttribute('data-type') === 'history') {
      openHistoryModal();
    }
    toast('삭제했습니다');
    return;
  }

  if (action === 'term-save') {
    var pack = getActivePack();
    if (!pack) return;
    var raw = {
      ja: ($('termJa') ? $('termJa').value : ''),
      ko: ($('termKo') ? $('termKo').value : ''),
      alt: ($('termAlt') ? $('termAlt').value : ''),
      category: ($('termCategory') ? $('termCategory').value : '인물'),
      note: ($('termNote') ? $('termNote').value : '')
    };
    var res = (editingTermIndex === null)
      ? addTermToPack(state.packsState, pack.id, raw)
      : updateTermInPack(state.packsState, pack.id, editingTermIndex, raw);
    if (!res.ok) { toast(res.error || '용어를 저장할 수 없습니다'); return; }
    savePacks();
    closeModal();
    renderGlossary();
    toast(editingTermIndex === null ? '용어를 추가했습니다' : '용어를 수정했습니다');
    return;
  }

  if (action === 'pack-create') {
    var nameInput = $('newPackName');
    var name = nameInput ? nameInput.value : '';
    var created = createPack(state.packsState, name);
    if (!created.ok) { toast(created.error); return; }
    savePacks();
    closeModal();
    renderGlossary();
    toast('새 팩을 만들었습니다: ' + created.pack.name);
    return;
  }

  if (action === 'pack-rename-save') {
    var pid = target.getAttribute('data-pack-id');
    var input = $('renamePackName');
    var renamed = renamePack(state.packsState, pid, input ? input.value : '');
    if (!renamed.ok) { toast(renamed.error); return; }
    savePacks();
    closeModal();
    renderGlossary();
    toast('이름을 변경했습니다');
    return;
  }

  if (action === 'import-file') {
    var picked = await pickJsonFileNative();
    if (picked.error) { toast(picked.error); return; }
    if (picked.text != null) {
      var ta = $('importText');
      if (ta) ta.value = picked.text;
      toast('파일을 불러왔습니다: ' + (picked.name || 'glossary.json'));
    }
    return;
  }

  if (action === 'import-clipboard') {
    var clip = readClipboardText();
    if (clip) {
      var ta2 = $('importText');
      if (ta2) ta2.value = clip;
      toast('클립보드 내용을 붙여넣었습니다');
    } else {
      toast('클립보드가 비어 있거나 읽을 수 없습니다');
    }
    return;
  }

  if (action === 'import-confirm') {
    var area = $('importText');
    var text = area ? area.value : '';
    try {
      var parsed = parseGlossaryImport(text);
      for (var i = 0; i < parsed.packs.length; i++) {
        parsed.packs[i].id = uid('pack');
        parsed.packs[i].name = makeUniquePackName(parsed.packs[i].name);
        state.packsState.packs.push(parsed.packs[i]);
      }
      state.packsState.activePackId = parsed.packs[0].id;
      savePacks();
      closeModal();
      renderGlossary();
      toast('용어집 ' + parsed.packs.length + '개 팩 · ' + parsed.totalTerms + '개 용어를 가져왔습니다' + (parsed.invalidCount ? ' (잘못된 항목 ' + parsed.invalidCount + '개 제외)' : ''));
    } catch (e) {
      toast((e && e.message) || '용어집을 가져올 수 없습니다');
    }
    return;
  }

  if (action === 'export-copy') {
    var tx = $('exportText');
    copyToClipboard(tx ? tx.value : '', 'JSON을 복사했습니다');
    return;
  }

  if (action === 'export-save') {
    var tx2 = $('exportText');
    var filename = target.getAttribute('data-filename') || 'glossary.json';
    var saved = await saveJsonFileNative(filename, tx2 ? tx2.value : '');
    toast(saved.message || (saved.ok ? '저장되었습니다' : '저장하지 못했습니다'));
    return;
  }
}

/* ---------- Test connection ---------- */

async function testEngineConnection() {
  saveSettingsFromInputs();
  var s = state.settings;
  el.testEngineBtn.disabled = true;
  el.testEngineResult.textContent = '테스트 중…';
  try {
    var sample = 'ルーデウスはパウロの息子だ。';
    var entries = collectActiveEntries(state.packsState);
    var out = '';
    if (s.engine === 'free') {
      out = await translateViaGoogle(sample, nativeHttpRequest);
    } else if (s.engine === 'gemini') {
      out = await callGemini(sample, buildLlmSystemPrompt(findMatchedEntries(sample, entries), false), s, nativeHttpRequest);
    } else {
      out = await callOpenai(sample, buildLlmSystemPrompt(findMatchedEntries(sample, entries), false), s, nativeHttpRequest);
    }
    el.testEngineResult.textContent = '✅ ' + String(out).replace(/\s+/g, ' ').slice(0, 90);
  } catch (e) {
    el.testEngineResult.textContent = '❌ ' + ((e && e.message) || '연결 실패');
  } finally {
    el.testEngineBtn.disabled = false;
  }
}

/* ---------- Tab switching & wiring ---------- */

function switchTab(tab, skipRender) {
  if (['browser', 'translate', 'glossary', 'settings'].indexOf(tab) === -1) return;
  state.tab = tab;
  document.querySelectorAll('.view').forEach(function (v) { v.classList.remove('active'); });
  var view = $('view-' + tab);
  if (view) view.classList.add('active');
  document.querySelectorAll('#tabbar .tab').forEach(function (b) {
    b.classList.toggle('active', b.getAttribute('data-tab') === tab);
  });
  if (tab === 'browser') {
    setTimeout(syncBrowserSlot, 30);
  } else {
    hideBrowserNative();
  }
  if (skipRender) return;
  if (tab === 'glossary') renderGlossary();
  if (tab === 'settings') syncSettingsControls();
  if (tab === 'translate') updateSourceCount();
}

function bindEvents() {
  // Tab bar
  el.tabbar.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('.tab') : null;
    if (!btn) return;
    var tab = btn.getAttribute('data-tab');
    switchTab(tab);
  });

  // Browser controls
  el.browserGoBtn.addEventListener('click', browserGo);
  el.browserUrlInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); browserGo(); }
  });
  el.browserUrlInput.addEventListener('focus', function () { setTimeout(syncBrowserSlot, 200); });
  el.browserUrlInput.addEventListener('blur', function () { setTimeout(syncBrowserSlot, 200); });
  el.quickRow.addEventListener('click', function (e) {
    var chip = e.target.closest ? e.target.closest('.chip[data-url]') : null;
    if (!chip) return;
    var url = chip.getAttribute('data-url');
    el.browserUrlInput.value = url;
    browserGo();
  });
  el.browserHomeChip.addEventListener('click', function () {
    if (el.browserUrlInput) el.browserUrlInput.value = '';
    if (hasNativeBridge() && typeof AndroidBridge.browserHome === 'function') {
      state.browserInitialized = true;
      AndroidBridge.browserHome();
    }
  });
  el.browserBackBtn.addEventListener('click', function () {
    if (hasNativeBridge() && typeof AndroidBridge.browserBack === 'function') AndroidBridge.browserBack();
  });
  el.browserFwdBtn.addEventListener('click', function () {
    if (hasNativeBridge() && typeof AndroidBridge.browserForward === 'function') AndroidBridge.browserForward();
  });
  el.browserReloadBtn.addEventListener('click', function () {
    if (hasNativeBridge() && typeof AndroidBridge.browserReload === 'function') AndroidBridge.browserReload();
  });
  el.browserTranslateBtn.addEventListener('click', handleTranslateCurrentPage);

  // Translate controls
  el.sourceText.addEventListener('input', function () {
    state.sourceText = el.sourceText.value;
    if (state.extractedSourceText && state.sourceText !== state.extractedSourceText) {
      state.sourceUrl = '';
    }
    updateSourceCount();
  });
  el.titleInput.addEventListener('input', function () {
    state.sourceTitle = el.titleInput.value;
  });
  el.clearSourceBtn.addEventListener('click', function () {
    el.sourceText.value = '';
    state.sourceText = '';
    state.sourceUrl = '';
    state.extractedSourceText = '';
    if (el.titleInput) el.titleInput.value = '';
    state.sourceTitle = '';
    updateSourceCount();
    el.sourceText.focus();
  });
  el.toggleSourceCardBtn.addEventListener('click', function () {
    var hidden = el.sourceBody.classList.toggle('hidden');
    el.toggleSourceCardBtn.textContent = hidden ? '펼치기' : '접기';
  });
  el.translateBtn.addEventListener('click', runTranslation);
  el.cancelTranslateBtn.addEventListener('click', function () {
    state.cancelRequested = true;
    el.translateStatusText.textContent = '중지하는 중…';
  });
  el.openHistoryBtn.addEventListener('click', openHistoryModal);
  el.viewToggleBtn.addEventListener('click', function () {
    state.viewMode = (state.viewMode === 'source') ? 'translated' : 'source';
    renderReader();
  });
  el.copyBtn.addEventListener('click', function () {
    if (state.viewMode === 'source') copyToClipboard(state.sourceText, '원문을 복사했습니다');
    else copyToClipboard(state.translatedText, '번역문을 복사했습니다');
  });
  el.readerView.addEventListener('click', function (e) {
    var termEl = e.target.closest ? e.target.closest('.glossary-term') : null;
    if (!termEl) return;
    var idx = parseInt(termEl.getAttribute('data-idx'), 10);
    if (!isNaN(idx) && state.highlightEntries[idx]) openTermSheet(state.highlightEntries[idx]);
  });

  // Glossary tab
  el.newPackBtn.addEventListener('click', openNewPackModal);
  el.importPackBtn.addEventListener('click', openImportModal);
  el.exportAllPacksBtn.addEventListener('click', function () {
    openExportModal('전체 용어집 팩 내보내기', exportAllPacksJson(state.packsState), 'novel-translator-all-glossaries.json');
  });
  el.addTermBtn.addEventListener('click', function () { openTermEditor(null); });
  el.exportPackBtn.addEventListener('click', function () {
    var pack = getActivePack();
    if (!pack) { toast('내보낼 용어집 팩이 없습니다'); return; }
    var safeName = pack.name.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_').slice(0, 40) || 'glossary';
    openExportModal('용어집 팩 내보내기 · ' + pack.name, exportPackJson(pack), safeName + '.json');
  });
  el.termSearch.addEventListener('input', function () {
    state.glossaryFilter.query = el.termSearch.value || '';
    renderGlossary();
  });
  el.categoryChips.addEventListener('click', function (e) {
    var chip = e.target.closest ? e.target.closest('.chip[data-cat]') : null;
    if (!chip) return;
    state.glossaryFilter.category = chip.getAttribute('data-cat');
    renderGlossary();
  });
  el.packList.addEventListener('click', function (e) {
    var sel = e.target.closest ? e.target.closest('[data-action="pack-select"]') : null;
    if (sel) {
      var pid = sel.getAttribute('data-pack-id');
      if (findPack(state.packsState, pid)) {
        state.packsState.activePackId = pid;
        savePacks();
        renderGlossary();
      }
      return;
    }
    var ren = e.target.closest ? e.target.closest('[data-action="pack-rename"]') : null;
    if (ren) { openRenamePackModal(ren.getAttribute('data-pack-id')); return; }
    var del = e.target.closest ? e.target.closest('[data-action="pack-delete"]') : null;
    if (del) {
      var dpid = del.getAttribute('data-pack-id');
      var dp = findPack(state.packsState, dpid);
      if (!dp) return;
      showConfirm('"' + dp.name + '" 팩(' + dp.terms.length + '개 용어)을 삭제할까요?\n삭제하면 되돌릴 수 없습니다.', function () {
        var r = deletePack(state.packsState, dpid);
        if (!r.ok) { toast(r.error || '삭제할 수 없습니다'); return; }
        savePacks();
        renderGlossary();
        toast('팩을 삭제했습니다');
      });
    }
  });
  el.packList.addEventListener('change', function (e) {
    var cb = e.target;
    if (!cb || cb.getAttribute('data-action') !== 'pack-toggle') return;
    var pid = cb.getAttribute('data-pack-id');
    togglePack(state.packsState, pid, cb.checked);
    savePacks();
    renderPacks();
    toast(cb.checked ? '팩을 번역에 사용합니다' : '팩을 껐습니다');
  });
  el.termList.addEventListener('click', function (e) {
    var edit = e.target.closest ? e.target.closest('[data-action="term-edit"]') : null;
    if (edit) { openTermEditor(parseInt(edit.getAttribute('data-idx'), 10)); return; }
    var del = e.target.closest ? e.target.closest('[data-action="term-delete"]') : null;
    if (del) {
      var pack = getActivePack();
      if (!pack) return;
      var idx = parseInt(del.getAttribute('data-idx'), 10);
      if (isNaN(idx) || !pack.terms[idx]) return;
      var t = pack.terms[idx];
      showConfirm('"' + t.ja + ' → ' + t.ko + '" 용어를 삭제할까요?', function () {
        var r = deleteTermFromPack(state.packsState, pack.id, idx);
        if (!r.ok) { toast(r.error || '삭제할 수 없습니다'); return; }
        savePacks();
        renderGlossary();
        toast('용어를 삭제했습니다');
      });
    }
  });

  // Settings tab
  el.engineOptions.addEventListener('change', function (e) {
    var r = e.target;
    if (r && r.name === 'engine') {
      state.settings.engine = r.value;
      saveSettings();
      syncSettingsControls();
      toast('번역 엔진: ' + (ENGINE_SHORT[r.value] || r.value));
    }
  });
  el.geminiKey.addEventListener('input', saveSettingsFromInputs);
  el.geminiModel.addEventListener('input', saveSettingsFromInputs);
  el.openaiKey.addEventListener('input', saveSettingsFromInputs);
  el.openaiModel.addEventListener('input', saveSettingsFromInputs);
  el.geminiKeyToggle.addEventListener('click', function () {
    var show = el.geminiKey.type === 'password';
    el.geminiKey.type = show ? 'text' : 'password';
    el.geminiKeyToggle.textContent = show ? '숨기기' : '보기';
  });
  el.openaiKeyToggle.addEventListener('click', function () {
    var show = el.openaiKey.type === 'password';
    el.openaiKey.type = show ? 'text' : 'password';
    el.openaiKeyToggle.textContent = show ? '숨기기' : '보기';
  });
  el.testEngineBtn.addEventListener('click', testEngineConnection);

  el.themeSeg.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('button[data-theme]') : null;
    if (!b) return;
    state.settings.theme = b.getAttribute('data-theme');
    saveSettings();
    applyTheme();
    syncSettingsControls();
  });
  el.fontSeg.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('button[data-font]') : null;
    if (!b) return;
    state.settings.font = b.getAttribute('data-font');
    saveSettings();
    applyTheme();
    syncSettingsControls();
  });
  el.fontSizeRange.addEventListener('input', function () {
    state.settings.fontSize = Math.min(30, Math.max(14, parseInt(el.fontSizeRange.value, 10) || 18));
    saveSettings();
    applyTheme();
    if (el.fontSizeValue) el.fontSizeValue.textContent = state.settings.fontSize + 'px';
  });
  el.fontMinus.addEventListener('click', function () {
    state.settings.fontSize = Math.max(14, state.settings.fontSize - 1);
    saveSettings();
    applyTheme();
    syncSettingsControls();
  });
  el.fontPlus.addEventListener('click', function () {
    state.settings.fontSize = Math.min(30, state.settings.fontSize + 1);
    saveSettings();
    applyTheme();
    syncSettingsControls();
  });
  el.highlightToggle.addEventListener('change', function () {
    state.settings.highlight = !!el.highlightToggle.checked;
    saveSettings();
    if (!el.readerCard.classList.contains('hidden')) renderReader();
  });

  el.clearHistoryBtn.addEventListener('click', function () {
    if (!state.history.length) { toast('보관함이 비어 있습니다'); return; }
    showConfirm('번역 보관함의 기록 ' + state.history.length + '개를 모두 삭제할까요?\n삭제하면 되돌릴 수 없습니다.', function () {
      state.history = [];
      storageSet(STORAGE_KEYS.history, state.history);
      renderHistoryList();
      renderHistoryCounts();
      toast('보관함을 비웠습니다');
    });
  });

  // History rows (settings tab)
  el.historyList.addEventListener('click', function (e) {
    var del = e.target.closest ? e.target.closest('[data-action="history-delete"]') : null;
    if (del) {
      var id = del.getAttribute('data-id');
      state.history = state.history.filter(function (h) { return h.id !== id; });
      storageSet(STORAGE_KEYS.history, state.history);
      renderHistoryList();
      renderHistoryCounts();
      toast('삭제했습니다');
      return;
    }
    var row = e.target.closest ? e.target.closest('[data-action="history-open"]') : null;
    if (row) openHistoryItem(row.getAttribute('data-id'));
  });

  // Modal
  el.modalOverlay.addEventListener('click', function (e) {
    if (e.target === el.modalOverlay) { closeModal(); return; }
    var actEl = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!actEl) return;
    var action = actEl.getAttribute('data-action');
    if (action === 'pack-toggle') return; // handled by change
    handleModalAction(action, actEl);
  });
}

function initResizeWatcher() {
  var timer = null;
  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(syncBrowserSlot, 80);
  }
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', schedule);
  if (typeof ResizeObserver !== 'undefined') {
    var obs = new ResizeObserver(schedule);
    if (el.browserSlot) obs.observe(el.browserSlot);
    var content = $('content');
    if (content) obs.observe(content);
  }
}

async function bootUi() {
  cacheEls();
  state.settings = normalizeSettings(storageGet(STORAGE_KEYS.settings, null));
  state.history = normalizeHistory(storageGet(STORAGE_KEYS.history, []));
  await initPacks();
  applyTheme();
  syncSettingsControls();
  bindEvents();
  renderHistoryList();
  renderHistoryCounts();
  renderBrowserState();
  updateSourceCount();
  switchTab('browser', true);
  setTimeout(syncBrowserSlot, 80);
  initResizeWatcher();
}

/* ---------- Android callbacks ---------- */

if (typeof window !== 'undefined') {
  window.__onHttpResponse = function (reqId, b64) {
    var resolve = pendingHttp[reqId];
    if (!resolve) return;
    delete pendingHttp[reqId];
    var payload;
    try {
      payload = JSON.parse(b64DecodeUnicode(b64));
    } catch (e) {
      payload = { status: 0, body: '', error: '응답 해석 오류' };
    }
    resolve(payload);
  };

  window.__onPageExtracted = function (callbackId, b64, err) {
    var resolve = pendingExtract[callbackId];
    if (!resolve) return;
    delete pendingExtract[callbackId];
    if (err || !b64) {
      resolve({ error: err || '본문 추출 실패' });
      return;
    }
    try {
      var data = JSON.parse(b64DecodeUnicode(b64));
      resolve(data);
    } catch (e) {
      resolve({ error: '본문 데이터 해석 오류' });
    }
  };

  window.__onBrowserState = function (b64) {
    var data;
    try { data = JSON.parse(b64DecodeUnicode(b64)); } catch (e) { return; }
    var b = state.browser;
    if (data.url != null) b.url = data.url;
    if (data.title) b.title = data.title;
    b.loading = !!data.loading;
    b.canGoBack = !!data.canGoBack;
    b.canGoForward = !!data.canGoForward;
    b.error = data.error || null;
    renderBrowserState();
  };

  window.__onFilePicked = function (callbackId, b64, nameOrError) {
    var resolve = pendingFilePick[callbackId];
    if (!resolve) return;
    delete pendingFilePick[callbackId];
    if (b64 == null) {
      if (nameOrError == null) resolve({ error: null, text: null, cancelled: true });
      else resolve({ error: String(nameOrError), text: null });
      return;
    }
    try {
      resolve({ error: null, text: b64DecodeUnicode(b64), name: nameOrError || 'glossary.json' });
    } catch (e) {
      resolve({ error: '파일을 해석할 수 없습니다', text: null });
    }
  };

  window.__onFileSaved = function (callbackId, ok, message) {
    var resolve = pendingFileSave[callbackId];
    if (!resolve) return;
    delete pendingFileSave[callbackId];
    resolve({ ok: !!ok, message: String(message || '') });
  };

  window.__handleAndroidBack = function () {
    if (el.modalOverlay && !el.modalOverlay.classList.contains('hidden')) {
      closeModal();
      return 'handled';
    }
    if (state.tab !== 'browser') {
      switchTab('browser');
      return 'handled';
    }
    return 'browserBack';
  };
}

if (typeof document !== 'undefined' && document.getElementById && document.getElementById('app')) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { bootUi().catch(function () {}); });
  } else {
    bootUi().catch(function () {});
  }
}

/* ---------- Test exports ---------- */

if (typeof globalThis !== 'undefined') {
  globalThis.__NT_CORE__ = {
    APP_VERSION: APP_VERSION,
    STORAGE_KEYS: STORAGE_KEYS,
    ENGINE_LABELS: ENGINE_LABELS,
    BUILTIN_PACK_ID: BUILTIN_PACK_ID,
    BUILTIN_PACK_NAME: BUILTIN_PACK_NAME,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    escHtml: escHtml,
    hasJapanese: hasJapanese,
    normalizeAlt: normalizeAlt,
    sanitizeTerm: sanitizeTerm,
    normalizeSettings: normalizeSettings,
    createBuiltinPack: createBuiltinPack,
    normalizePacksState: normalizePacksState,
    collectActiveEntries: collectActiveEntries,
    buildSourceIndex: buildSourceIndex,
    findMatchedEntries: findMatchedEntries,
    buildMasker: buildMasker,
    splitSentences: splitSentences,
    splitLongLine: splitLongLine,
    chunkText: chunkText,
    buildGoogleUrls: buildGoogleUrls,
    parseGoogleSingle: parseGoogleSingle,
    parseGoogleDict: parseGoogleDict,
    translateViaGoogle: translateViaGoogle,
    buildGlossaryPrompt: buildGlossaryPrompt,
    buildLlmSystemPrompt: buildLlmSystemPrompt,
    callGemini: callGemini,
    callOpenai: callOpenai,
    translateWithEngine: translateWithEngine,
    translateTitleWithEngine: translateTitleWithEngine,
    highlightKorean: highlightKorean,
    renderReaderHtml: renderReaderHtml,
    filterTerms: filterTerms,
    createPack: createPack,
    findPack: findPack,
    renamePack: renamePack,
    deletePack: deletePack,
    togglePack: togglePack,
    addTermToPack: addTermToPack,
    updateTermInPack: updateTermInPack,
    deleteTermFromPack: deleteTermFromPack,
    exportPackJson: exportPackJson,
    exportAllPacksJson: exportAllPacksJson,
    parseGlossaryImport: parseGlossaryImport,
    normalizeHistory: normalizeHistory,
    makeHistoryItem: makeHistoryItem,
    addHistoryItem: addHistoryItem,
    formatTimestamp: formatTimestamp
  };
}
