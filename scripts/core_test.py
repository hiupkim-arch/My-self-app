#!/usr/bin/env python3
"""Headless tests for app.js pure core using quickjs.

Covers:
  - 114-term Namuwiki glossary default pack
  - longest-first glossary masking & restoration (multi-pack, alt forms, separators, spaced tokens)
  - chunking for long chapters (reassembly, max length, sentence boundaries, placeholders)
  - smart LLM prompt builder (only matched terms)
  - Google free translation orchestration (primary + fallback + error)
  - Gemini / OpenAI orchestration + error handling
  - glossary CRUD, JSON export/import validation
  - Korean highlight rendering (HTML escaping, longest first)
  - history storage helpers, settings normalization
"""
import json
import sys
from pathlib import Path

import quickjs

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "app" / "src" / "main" / "assets"
GLOSSARY_PATH = ASSETS / "glossary.json"

passed = 0
failed = 0


def check(name, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print(f"  PASS  {name}" + (f"  [{detail}]" if detail else ""))
    else:
        failed += 1
        print(f"  FAIL  {name}  {detail}")


def setup_ctx():
    ctx = quickjs.Context()
    # minimal globals
    ctx.eval("""
      globalThis.window = undefined;
      globalThis.localStorage = undefined;
    """)
    ctx.eval((ASSETS / "app.js").read_text(encoding="utf-8"))
    glossary = json.loads(GLOSSARY_PATH.read_text(encoding="utf-8"))
    ctx.eval("globalThis.__GLOSSARY = " + json.dumps(glossary, ensure_ascii=False) + ";")
    ctx.eval("globalThis.C = globalThis.__NT_CORE__;")
    return ctx


def jget(ctx, expr):
    """Evaluate expr and return JSON-decoded Python value."""
    raw = ctx.eval("JSON.stringify((" + expr + "))")
    return json.loads(raw)


def run_async(ctx, expr):
    """Run an async expression and return its resolved value (or raise with error message)."""
    ctx.eval(
        "globalThis.__ar = undefined; globalThis.__ae = undefined;"
        "(function(){ var p = (" + expr + "); Promise.resolve(p).then("
        "function(v){ globalThis.__ar = v; }, function(e){ globalThis.__ae = String((e && e.message) || e); }); })();"
    )
    guard = 0
    while ctx.eval("globalThis.__ar === undefined && globalThis.__ae === undefined") and guard < 10000:
        did = ctx.execute_pending_job()
        guard += 1
        if not did:
            break
    err = ctx.eval("globalThis.__ae")
    if err is not None:
        raise RuntimeError(str(err))
    raw = ctx.eval("JSON.stringify(globalThis.__ar)")
    return json.loads(raw) if raw is not None else None


def main():
    ctx = setup_ctx()
    glossary = json.loads(GLOSSARY_PATH.read_text(encoding="utf-8"))

    print("\n[1] Default glossary pack (114 Namuwiki terms)")
    pack = jget(ctx, "C.createBuiltinPack(__GLOSSARY)")
    check("builtin term count == 114", len(pack["terms"]) == 114, f"got {len(pack['terms'])}")
    check("builtin name", pack["name"] == "무직전생 (나무위키 114)", pack["name"])
    cats = {}
    for t in pack["terms"]:
        cats[t["category"]] = cats.get(t["category"], 0) + 1
    check("category counts 39/16/37/22", cats == {"인물": 39, "지명": 16, "마술·검술": 37, "세력·설정": 22}, str(cats))
    check("builtin pack enabled & builtin flags", pack["enabled"] is True and pack["builtin"] is True)
    check("first term preserved", pack["terms"][0]["ja"] == "ルーデウス・グレイラット" and pack["terms"][0]["ko"] == "루데우스 그레이랫")

    # Build packs state
    ctx.eval(f"""
      globalThis.ps = {{ packs: [ {json.dumps(pack, ensure_ascii=False)} ], activePackId: 'mushoku-namuwiki' }};
    """)

    print("\n[2] Glossary masking & restoration")
    mask_res = jget(ctx, """(function(){
      var entries = C.collectActiveEntries(ps);
      var m = C.buildMasker(entries);
      var src = 'ルーデウス・グレイラットはパウロの息子で、ルディと呼ばれ、ブエナ村で育った。';
      var masked = m.mask(src).text;
      var restored = m.restore(masked);
      return { src: src, masked: masked, restored: restored, used: m.getUsedEntries().map(function(e){return e.ja;}) };
    })()""")
    masked = mask_res["masked"]
    check("longest term masked first (1 token for full name)", masked.count("[[G001]]") == 2, masked)
    check("パウロ masked separately", "[[G002]]" in masked, masked)
    check("ブエナ村 masked", "[[G003]]" in masked, masked)
    check("no Japanese names left in masked text", "ルーデウス" not in masked and "パウロ" not in masked and "ブエナ村" not in masked, masked)
    check("restore keeps same token for alt 루디", mask_res["restored"].count("루데우스 그레이랫") == 2, mask_res["restored"])
    check("restore inserts exact Namuwiki Korean names", mask_res["restored"] == "루데우스 그레이랫は파울로 그레이랫の息子で、루데우스 그레이랫と呼ばれ、부에나 마을で育った。", mask_res["restored"])
    check("used entries count == 3", len(mask_res["used"]) == 3, str(mask_res["used"]))

    sep_res = jget(ctx, """(function(){
      var entries = C.collectActiveEntries(ps);
      var out = [];
      ['ルーデウス・グレイラット','ルーデウス グレイラット','ルーデウス=グレイラット','ルーデウス･グレイラット'].forEach(function(s){
        var m = C.buildMasker(entries);
        var masked = m.mask(s + '는').text;
        out.push({ s: s, masked: masked, restored: m.restore(masked) });
      });
      return out;
    })()""")
    for r in sep_res:
        check("separator tolerance: " + r["s"], r["masked"] == "[[G001]]는" and r["restored"] == "루데우스 그레이랫는", str(r["masked"]) + " / " + r["restored"])

    restore_tol = jget(ctx, """(function(){
      var entries = C.collectActiveEntries(ps);
      var m = C.buildMasker(entries);
      m.mask('ルーデウス・グレイラットとパウロとブエナ村');
      return m.restore('[[ g001 ]]과 [[G 002]]과 ［［G003］］ 그리고 [ [ G001 ] ]');
    })()""")
    check("restore tolerates spaces/case/fullwidth brackets", restore_tol == "루데우스 그레이랫과 파울로 그레이랫과 부에나 마을 그리고 루데우스 그레이랫", restore_tol)

    multi_res = jget(ctx, """(function(){
      var st = JSON.parse(JSON.stringify(ps));
      C.createPack(st, '테스트 팩');
      var pid = st.activePackId;
      C.addTermToPack(st, pid, { ja: 'オリオン', ko: '오리온', alt: ['オリオンさん'], category: '인물', note: '테스트' });
      C.addTermToPack(st, pid, { ja: '魔術師', ko: '마술사', category: '마술·검술' });
      C.addTermToPack(st, pid, { ja: '魔術師', ko: '마술사', category: '마술·검술' }); // duplicate query term no issue
      var m1 = C.buildMasker(C.collectActiveEntries(st));
      var masked1 = m1.mask('オリオンは魔術師で、魔術を使う。').text;
      var restored1 = m1.restore(masked1);
      C.togglePack(st, pid, false);
      var m2 = C.buildMasker(C.collectActiveEntries(st));
      var masked2 = m2.mask('オリオンは魔術師で、魔術を使う。').text;
      var names2 = C.collectActiveEntries(st).length;
      return { masked1: masked1, restored1: restored1, masked2: masked2, names2: names2 };
    })()""")
    check("multi-pack custom term masked", "オリオン" not in multi_res["masked1"] and "오리온" in multi_res["restored1"], multi_res["restored1"])
    check("longest-first across packs (魔術師 vs 魔術)", multi_res["restored1"] == "오리온は마술사で、마술を使う。", multi_res["restored1"])
    check("disabled pack excluded", "オリオン" in multi_res["masked2"] and multi_res["names2"] == 114, str(multi_res["names2"]))

    print("\n[3] findMatchedEntries & LLM prompts")
    fp = jget(ctx, """(function(){
      var entries = C.collectActiveEntries(ps);
      var text = 'ルーデウスとブエナ村へ行った。';
      var matched = C.findMatchedEntries(text, entries);
      var prompt = C.buildGlossaryPrompt(matched);
      var sys = C.buildLlmSystemPrompt(matched, false);
      var nonePrompt = C.buildGlossaryPrompt([]);
      var titleSys = C.buildLlmSystemPrompt(matched, true);
      return {
        kos: matched.map(function(e){return e.ko;}),
        prompt: prompt, sys: sys, nonePrompt: nonePrompt, titleSys: titleSys
      };
    })()""")
    check("matched includes 루데우스 그레이랫", "루데우스 그레이랫" in fp["kos"], str(fp["kos"]))
    check("matched includes 부에나 마을", "부에나 마을" in fp["kos"], str(fp["kos"]))
    check("matched excludes 파울로", "파울로" not in " ".join(fp["kos"]), str(fp["kos"]))
    check("prompt contains matched glossary line", "ルーデウス・グレイラット → 루데우스 그레이랫" in fp["prompt"], fp["prompt"])
    check("prompt does not contain unmatched 파울로", "パウロ" not in fp["prompt"])
    check("empty matched => empty glossary prompt", fp["nonePrompt"] == "", repr(fp["nonePrompt"]))
    check("system prompt includes base + glossary", "전문 번역가" in fp["sys"] and "용어집" in fp["sys"])
    check("title prompt separate", "제목" in fp["titleSys"])

    print("\n[4] Chunking long chapters")
    long_para = "ルーデウスはパウロの息子だ。" * 8  # 120 chars per paragraph
    long_line = "これはとても長い一文です。" * 40  # 520 chars single sentence
    chapter = "\n".join([long_para] * 20 + ["", long_line, "", "最後の段落です。"])
    ctx.eval("globalThis.__chapter = " + json.dumps(chapter, ensure_ascii=False) + ";")
    ch = jget(ctx, """(function(){
      var c = C.chunkText(__chapter, 150);
      var joined = c.map(function(x){ return x.text + x.tail; }).join('');
      return {
        chunks: c,
        joined: joined,
        count: c.length,
        original: __chapter,
        maxLen: Math.max.apply(null, c.map(function(x){ return x.text.length; })),
        balanced: c.every(function(x){ return (x.text.match(/\\[\\[/g) || []).length === (x.text.match(/\\]\\]/g) || []).length; })
      };
    })()""")
    check("chapter split into multiple chunks", ch["count"] > 3, str(ch["count"]))
    check("reassembled chunks equal original text", ch["joined"] == ch["original"], "len " + str(len(ch["joined"])) + " vs " + str(len(ch["original"])))
    check("chunk max length <= 150", ch["maxLen"] <= 150, str(ch["maxLen"]))
    check("chunks preserve newline tails", any(x["tail"].startswith("\n") for x in ch["chunks"]))
    # sentence boundary: long line parts should end with 。
    long_parts = jget(ctx, "C.splitLongLine(" + json.dumps(long_line, ensure_ascii=False) + ", 150)")
    check("long line splits at sentence boundary", all(p.endswith("。") for p in long_parts[:-1]), str(long_parts)[:120])
    check("long line parts <= 150", max(len(p) for p in long_parts) <= 150, str(max(len(p) for p in long_parts)))

    # placeholder safety
    token_text = "[[G001]]は" * 40
    tok_parts = jget(ctx, "C.splitLongLine(" + json.dumps(token_text, ensure_ascii=False) + ", 100)")
    check("placeholders not split across parts", all(p.count("[[") == p.count("]]") for p in tok_parts), str([p.count("[[") for p in tok_parts]))

    big_ch = jget(ctx, "C.chunkText(__chapter, 1500)")
    check("maxLen 1500 gives >=2 chunks for ~3.6k chars", len(big_ch) >= 2, str(len(big_ch)))
    check("maxLen 1500 reassembles", "".join(x["text"] + x["tail"] for x in big_ch) == chapter)

    print("\n[5] Google free translation orchestration (fake HTTP)")
    free_res = run_async(ctx, """(async function(){
      var calls = [];
      var fakeHttp = async function(opts){
        calls.push(opts.url);
        var q = decodeURIComponent(opts.url.split('q=')[1]);
        return { status: 200, body: JSON.stringify([[[ '번역:' + q, q, null, null, 10 ]], null, 'ja']) };
      };
      var settings = C.normalizeSettings({ engine: 'free' });
      var res = await C.translateWithEngine('ルーデウスとパウロ、ブエナ村。', settings, ps, null, fakeHttp);
      return { text: res.text, calls: calls.length, matched: res.matched.map(function(e){return e.ko;}) };
    })()""")
    check("free translation uses Google endpoint", free_res["calls"] == 1, str(free_res["calls"]))
    check("free translation restores Korean glossary names", "루데우스 그레이랫" in free_res["text"] and "파울로 그레이랫" in free_res["text"] and "부에나 마을" in free_res["text"], free_res["text"])
    check("no leftover placeholders", "[[G" not in free_res["text"], free_res["text"])
    check("matched reported", len(free_res["matched"]) == 3, str(free_res["matched"]))

    fb_res = run_async(ctx, """(async function(){
      var calls = [];
      var fakeHttp = async function(opts){
        calls.push(opts.url);
        if (opts.url.indexOf('translate.googleapis.com') !== -1) {
          return { status: 200, body: '<html><head><title>Sorry...</title></head></html>' };
        }
        var q = decodeURIComponent(opts.url.split('q=')[1]);
        return { status: 200, body: JSON.stringify(['대체번역 ' + q]) };
      };
      var settings = C.normalizeSettings({ engine: 'free' });
      var res = await C.translateWithEngine('ルーデウスは強い。', settings, ps, null, fakeHttp);
      return { text: res.text, calls: calls };
    })()""")
    check("fallback to clients5 when primary blocked", len(fb_res["calls"]) == 2 and "clients5.google.com" in fb_res["calls"][1], str(fb_res["calls"]))
    check("fallback parse & restore", fb_res["text"] == "대체번역 루데우스 그레이랫は強い。", fb_res["text"])

    err_res = run_async(ctx, """(async function(){
      var fakeHttp = async function(){ return { status: 0, body: '', error: 'timeout' }; };
      try {
        await C.translateWithEngine('テスト。', C.normalizeSettings({ engine: 'free' }), ps, null, fakeHttp);
        return 'NO_ERROR';
      } catch (e) { return String(e.message); }
    })()""")
    check("free translation failure message", err_res.startswith("무료 번역 실패"), err_res)

    long_src = "ルーデウスはパウロの息子だ。\n\n" + ("ブエナ村で魔術を学んだ。\n" * 200)
    ctx.eval("globalThis.__longsrc = " + json.dumps(long_src, ensure_ascii=False) + ";")
    chunked = run_async(ctx, """(async function(){
      var calls = [];
      var maxQ = 0;
      var fakeHttp = async function(opts){
        var q = decodeURIComponent(opts.url.split('q=')[1]);
        calls.push(q.length);
        if (q.length > maxQ) maxQ = q.length;
        return { status: 200, body: JSON.stringify([[[ q, q, null, null, 10 ]]]) };
      };
      var res = await C.translateWithEngine(__longsrc, C.normalizeSettings({ engine: 'free' }), ps, null, fakeHttp);
      return { calls: calls.length, maxQ: maxQ, len: res.text.length };
    })()""")
    check("long chapter chunked into multiple Google requests", chunked["calls"] > 1, str(chunked["calls"]))
    check("each chunk <= 1500 chars", chunked["maxQ"] <= 1500, str(chunked["maxQ"]))

    print("\n[6] Gemini / OpenAI orchestration (fake HTTP)")
    gem = run_async(ctx, """(async function(){
      var reqs = [];
      var fakeHttp = async function(opts){
        reqs.push({ url: opts.url, headers: opts.headers, body: JSON.parse(opts.body) });
        return { status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: '루데우스 그레이랫은 강하다.' }] } }] }) };
      };
      var settings = C.normalizeSettings({ engine: 'gemini', geminiKey: 'TESTKEY', geminiModel: 'gemini-2.5-flash' });
      var res = await C.translateWithEngine('ルーデウスは強い。', settings, ps, null, fakeHttp);
      var sys = reqs[0].body.system_instruction.parts[0].text;
      return {
        text: res.text, url: reqs[0].url, sys: sys, user: reqs[0].body.contents[0].parts[0].text,
        matched: res.matched.map(function(e){return e.ko;})
      };
    })()""")
    check("Gemini endpoint & model & key", gem["url"] == "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=TESTKEY", gem["url"])
    check("Gemini system prompt has matched glossary only", "ルーデウス・グレイラット → 루데우스 그레이랫" in gem["sys"] and "パウロ" not in gem["sys"], gem["sys"])
    check("Gemini user text passed", gem["user"] == "ルーデウスは強い。", gem["user"])
    check("Gemini result & matched", gem["text"] == "루데우스 그레이랫은 강하다." and "루데우스 그레이랫" in gem["matched"], str(gem))

    oai = run_async(ctx, """(async function(){
      var reqs = [];
      var fakeHttp = async function(opts){
        reqs.push({ url: opts.url, headers: opts.headers, body: JSON.parse(opts.body) });
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '파울로 그레이랫은 아버지다.' } }] }) };
      };
      var settings = C.normalizeSettings({ engine: 'openai', openaiKey: 'sk-test', openaiModel: 'gpt-4o-mini' });
      var res = await C.translateWithEngine('パウロは父親だ。', settings, ps, null, fakeHttp);
      return { text: res.text, url: reqs[0].url, auth: reqs[0].headers.Authorization, model: reqs[0].body.model, sys: reqs[0].body.messages[0].content, user: reqs[0].body.messages[1].content };
    })()""")
    check("OpenAI endpoint", oai["url"] == "https://api.openai.com/v1/chat/completions", oai["url"])
    check("OpenAI auth header", oai["auth"] == "Bearer sk-test", oai["auth"])
    check("OpenAI model", oai["model"] == "gpt-4o-mini", oai["model"])
    check("OpenAI prompt has matched glossary", "パウロ・グレイラット → 파울로 그레이랫" in oai["sys"] and "ルーデウス" not in oai["sys"], oai["sys"][-200:])
    check("OpenAI result", oai["text"] == "파울로 그레이랫은 아버지다.", oai["text"])

    miss = run_async(ctx, """(async function(){
      try { await C.callGemini('テスト', 'sys', C.normalizeSettings({ engine: 'gemini', geminiKey: '' }), async function(){ return { status: 200, body: '{}' }; }); return 'NO'; }
      catch (e) { return e.message; }
    })()""")
    check("Gemini missing key error", "Gemini API 키" in miss, miss)
    miss2 = run_async(ctx, """(async function(){
      try { await C.callOpenai('テスト', 'sys', C.normalizeSettings({ engine: 'openai', openaiKey: '' }), async function(){ return { status: 200, body: '{}' }; }); return 'NO'; }
      catch (e) { return e.message; }
    })()""")
    check("OpenAI missing key error", "OpenAI API 키" in miss2, miss2)
    err400 = run_async(ctx, """(async function(){
      var s = C.normalizeSettings({ engine: 'gemini', geminiKey: 'K' });
      try { await C.callGemini('テスト', 'sys', s, async function(){ return { status: 400, body: JSON.stringify({ error: { message: 'API key not valid' } }) }; }); return 'NO'; }
      catch (e) { return e.message; }
    })()""")
    check("Gemini 400 error surfaced", "Gemini 오류(400): API key not valid" in err400, err400)

    title_tr = run_async(ctx, """(async function(){
      var fakeHttp = async function(opts){
        var q = decodeURIComponent(opts.url.split('q=')[1]);
        return { status: 200, body: JSON.stringify([[[ q, q, null, null, 10 ]]]) };
      };
      var out = await C.translateTitleWithEngine('ルーデウスとブエナ村', C.normalizeSettings({ engine: 'free' }), ps, fakeHttp);
      var kept = await C.translateTitleWithEngine('이미 한국어 제목', C.normalizeSettings({ engine: 'free' }), ps, fakeHttp);
      return { out: out, kept: kept };
    })()""")
    check("title masked & restored via glossary", title_tr["out"] == "루데우스 그레이랫と부에나 마을", title_tr["out"])
    check("Korean title kept as-is", title_tr["kept"] == "이미 한국어 제목", title_tr["kept"])

    print("\n[7] Glossary CRUD, filter, JSON export/import")
    crud = jget(ctx, """(function(){
      var st = JSON.parse(JSON.stringify(ps));
      var out = {};
      out.dupCreate = C.createPack(st, '무직전생 (나무위키 114)').ok; // duplicate name
      var created = C.createPack(st, '내 소설');
      out.created = created.ok;
      var pid = created.pack.id;
      out.activeIsNew = st.activePackId === pid;
      out.badTerm = C.addTermToPack(st, pid, { ja: '', ko: '없음' }).ok;
      out.add1 = C.addTermToPack(st, pid, { ja: 'オリオン', ko: '오리온', alt: 'オリー, オリオンさん', category: '인물', note: '설명' });
      out.add2 = C.addTermToPack(st, pid, { ja: '銀河', ko: '은하', category: '지명' });
      out.rename = C.renamePack(st, pid, '내 소설 v2').ok;
      out.dupRename = C.renamePack(st, pid, '무직전생 (나무위키 114)').ok;
      out.update = C.updateTermInPack(st, pid, 0, { ja: 'オリオン', ko: '오리온(수정)', alt: 'オリー', category: '인물', note: '수정됨' }).ok;
      out.afterUpdate = C.findPack(st, pid).terms[0];
      out.filterAll = C.filterTerms(C.findPack(st, pid).terms, '', '전체').length;
      out.filterCat = C.filterTerms(C.findPack(st, pid).terms, '', '지명').map(function(x){return x.term.ko;});
      out.filterQ = C.filterTerms(C.findPack(st, pid).terms, '수정', '전체').length;
      out.builtinDel = C.deletePack(st, 'mushoku-namuwiki').ok;
      out.del2 = C.deleteTermFromPack(st, pid, 1).ok;
      out.termsLeft = C.findPack(st, pid).terms.length;
      out.exported = C.exportPackJson(C.findPack(st, pid));
      out.exportedAll = C.exportAllPacksJson(st);
      out.delPack = C.deletePack(st, pid).ok;
      out.packsLeft = st.packs.map(function(p){return p.name;});
      return out;
    })()""")
    check("duplicate pack name rejected", crud["dupCreate"] is False)
    check("create pack ok & becomes active", crud["created"] is True and crud["activeIsNew"] is True)
    check("term without ja rejected", crud["badTerm"] is False)
    check("add term parses comma alt", crud["add1"]["ok"] is True and crud["add1"]["term"]["alt"] == ["オリー", "オリオンさん"], str(crud["add1"].get("term")))
    check("rename ok / duplicate rename rejected", crud["rename"] is True and crud["dupRename"] is False)
    check("update term ok", crud["update"] is True and crud["afterUpdate"]["ko"] == "오리온(수정)" and crud["afterUpdate"]["note"] == "수정됨")
    check("filter category & query", crud["filterAll"] == 2 and crud["filterCat"] == ["은하"] and crud["filterQ"] == 1, str([crud["filterAll"], crud["filterCat"], crud["filterQ"]]))
    check("builtin pack cannot be deleted", crud["builtinDel"] is False)
    check("delete term & delete pack", crud["del2"] is True and crud["termsLeft"] == 1 and crud["delPack"] is True and crud["packsLeft"] == ["무직전생 (나무위키 114)"], str(crud["packsLeft"]))

    imp = jget(ctx, """(function(){
      var out = {};
      var exp1 = JSON.parse(JSON.stringify((function(){
        var st = JSON.parse(JSON.stringify(ps));
        var c = C.createPack(st, '가져오기 원본');
        C.addTermToPack(st, c.pack.id, { ja: 'オリオン', ko: '오리온', alt: ['オリー'], category: '인물', note: 'n' });
        C.addTermToPack(st, c.pack.id, { ja: '銀河', ko: '은하', category: '지명' });
        return JSON.parse(C.exportPackJson(C.findPack(st, c.pack.id)));
      })()));
      out.exp1 = exp1;
      var r1 = C.parseGlossaryImport(JSON.stringify(exp1));
      out.roundTripTerms = r1.packs[0].terms.length;
      out.roundTripName = r1.packs[0].name;
      out.roundTripKo = r1.packs[0].terms[0].ko;
      var r2 = C.parseGlossaryImport(JSON.stringify({ terms: [{ ja: 'a', ko: '가' }, { ja: 'b' }, { ko: '다' }] }));
      out.partial = { terms: r2.totalTerms, invalid: r2.invalidCount, packs: r2.packs.length };
      var r3 = C.parseGlossaryImport(JSON.stringify([{ name: 'P1', terms: [{ ja: 'x', ko: '엑스' }] }, { name: 'P2', terms: [{ ja: 'y', ko: '와이' }] }]));
      out.arrayPacks = r3.packs.map(function(p){return p.name;});
      var r4 = C.parseGlossaryImport(JSON.stringify({ ja: '単語', ko: '단어' }));
      out.singleTerm = r4.totalTerms;
      var errs = [];
      ['not json', '{}', '[]', '{"terms":[{"ja":"only"}]}'].forEach(function(txt){
        try { C.parseGlossaryImport(txt); errs.push('NO_ERROR'); } catch (e) { errs.push(e.message.slice(0, 20)); }
      });
      out.errs = errs;
      var bundle = JSON.parse(C.exportAllPacksJson(ps));
      var r5 = C.parseGlossaryImport(JSON.stringify(bundle));
      out.bundlePacks = r5.packs.length;
      out.bundleTerms = r5.totalTerms;
      return out;
    })()""")
    check("export pack round-trip", imp["roundTripTerms"] == 2 and imp["roundTripName"] == "가져오기 원본" and imp["roundTripKo"] == "오리온", str(imp))
    check("import skips invalid terms, reports count", imp["partial"] == {"terms": 1, "invalid": 2, "packs": 1}, str(imp["partial"]))
    check("import accepts array of packs", imp["arrayPacks"] == ["P1", "P2"], str(imp["arrayPacks"]))
    check("import accepts single term object", imp["singleTerm"] == 1)
    check("import rejects bad JSON/shapes", all(x != "NO_ERROR" for x in imp["errs"]), str(imp["errs"]))
    check("bundle export/import 114 terms", imp["bundlePacks"] == 1 and imp["bundleTerms"] == 114, str([imp["bundlePacks"], imp["bundleTerms"]]))

    print("\n[8] Reader highlight rendering & escaping")
    ctx.eval("""
      globalThis.hEntries = C.collectActiveEntries({
        packs: [
          { id: 'p1', name: '무직', enabled: true, terms: [
            { ja: 'ルーデウス・グレイラット', ko: '루데우스 그레이랫', alt: ['루디', 'ルディ'], category: '인물', note: '주인공' },
            { ja: 'ブエナ村', ko: '부에나 마을', alt: [], category: '지명', note: '마을' }
          ]},
          { id: 'p2', name: '커스텀', enabled: true, terms: [
            { ja: 'オリオン', ko: '오리온', alt: [], category: '인물', note: '' }
          ]}
        ]
      });
    """)
    hl = jget(ctx, """(function(){
      var text = '<b>루데우스 그레이랫</b>과 루디, 오리온은 부에나 마을에 갔다. <script>alert(1)</script>';
      var on = C.renderReaderHtml(text, hEntries, true);
      var off = C.renderReaderHtml(text, hEntries, false);
      var multi = C.renderReaderHtml('첫 문단 루디.\\n\\n둘째 문단 부에나 마을.', hEntries, true);
      return { on: on, off: off, multi: multi };
    })()""")
    on_html = hl["on"]["html"]
    check("escapes raw HTML", "<b>" not in on_html and "<script>" not in on_html and "&lt;b&gt;" in on_html, on_html[:160])
    check("highlights full name without partial double highlight", '<span class="glossary-term" data-idx="0">루데우스 그레이랫</span>' in on_html, on_html[:200])
    check("highlights alt 루디", '>루디</span>' in on_html, on_html)
    check("highlights custom pack 오리온", '>오리온</span>' in on_html, on_html)
    check("highlights 부에나 마을", '>부에나 마을</span>' in on_html, on_html)
    check("no nested spans", on_html.count("<span") == on_html.count("</span>") and "<span class=\"glossary-term\" data-idx=\"0\"><span" not in on_html)
    check("highlight entries array maps idx", [e["ko"] for e in hl["on"]["entries"]] == ["루데우스 그레이랫", "오리온", "부에나 마을"], str([e["ko"] for e in hl["on"]["entries"]]))
    check("highlight OFF: no spans & escaped", "<span" not in hl["off"]["html"] and "&lt;script&gt;" in hl["off"]["html"], hl["off"]["html"][:120])
    check("paragraphs rendered <p>", hl["multi"]["html"].count("<p class=\"para\">") == 2, hl["multi"]["html"])
    check("multi-paragraph idx remap consistent", 'data-idx="1"' in hl["multi"]["html"], hl["multi"]["html"])

    print("\n[9] History & settings helpers")
    hist = jget(ctx, """(function(){
      var h = [];
      for (var i = 0; i < 105; i++) {
        h = C.addHistoryItem(h, C.makeHistoryItem({ title: '제목 ' + i, translatedText: '본문 ' + i, sourceText: '원문', engine: 'free', createdAt: 1700000000000 + i * 1000, read: i === 0 }));
      }
      var norm = C.normalizeHistory([null, { translatedText: '' }, { title: 'ok', translatedText: 't', sourceText: 's', engine: 'gemini' }, { foo: 1 }]);
      var item = C.makeHistoryItem({ title: 'T', translatedText: '번역', sourceText: '원문', engine: 'gemini' });
      return {
        len: h.length, firstTitle: h[0].title, lastTitle: h[h.length - 1].title,
        normLen: norm.length, normEngineLabel: norm[0].engineLabel,
        ts: C.formatTimestamp(1700000000000),
        itemHasId: !!item.id, itemEngineLabel: item.engineLabel, itemRead: item.read
      };
    })()""")
    check("history capped at 100 newest first", hist["len"] == 100 and hist["firstTitle"] == "제목 104" and hist["lastTitle"] == "제목 5", str(hist)[:200])
    check("normalizeHistory filters invalid", hist["normLen"] == 1 and "Gemini" in hist["normEngineLabel"], str(hist))
    check("makeHistoryItem defaults", hist["itemHasId"] and "Gemini" in hist["itemEngineLabel"] and hist["itemRead"] is False)
    check("formatTimestamp pattern", len(hist["ts"]) == 16 and hist["ts"][4] == ".", hist["ts"])

    st = jget(ctx, """(function(){
      var d = C.normalizeSettings(null);
      var e = C.normalizeSettings({ engine: 'bogus', theme: 'neon', font: 'x', fontSize: 999, highlight: false, geminiKey: 123 });
      var f = C.normalizeSettings({ engine: 'openai', theme: 'dark', font: 'sans', fontSize: '4', highlight: true });
      return { d: d, e: e, f: f };
    })()""")
    check("default settings", st["d"]["engine"] == "free" and st["d"]["theme"] == "sepia" and st["d"]["fontSize"] == 18 and st["d"]["highlight"] is True and st["d"]["geminiModel"] == "gemini-2.5-flash" and st["d"]["openaiModel"] == "gpt-4o-mini")
    check("settings clamping & fallback", st["e"]["engine"] == "free" and st["e"]["theme"] == "sepia" and st["e"]["font"] == "serif" and st["e"]["fontSize"] == 30 and st["e"]["highlight"] is False, str(st["e"]))
    check("settings clamp low & valid theme/font", st["f"]["fontSize"] == 14 and st["f"]["theme"] == "dark" and st["f"]["font"] == "sans" and st["f"]["engine"] == "openai")

    print(f"\n==== RESULT: {passed} passed, {failed} failed ====")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
