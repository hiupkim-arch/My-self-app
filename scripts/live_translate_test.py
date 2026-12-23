#!/usr/bin/env python3
"""Live smoke test of the free Google Translate path with the app's own JS logic.

1. Masks glossary terms with app.js buildMasker (quickjs).
2. Calls the real Google endpoints from the shell (primary translate.googleapis.com,
   fallback clients5.google.com — the same pair the Android app tries in order).
3. Parses the response with app.js parseGoogleSingle / parseGoogleDict.
4. Restores glossary Korean spellings with app.js masker.restore and verifies.
"""
import json
import sys
import urllib.parse
import urllib.request
from pathlib import Path

import quickjs

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "app" / "src" / "main" / "assets"
UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"

SAMPLE = (
    "ルーデウス・グレイラットは、パウロとゼニスの息子としてブエナ村で生まれた。"
    "魔術の才能に恵まれた彼は、幼いころから魔術を学び、やがて水聖級魔術師となった。"
    "彼の師であるロキシー・ミグルディアは、ラノア魔法大学の卒業生だった。"
)


def http_get(url):
    req = urllib.request.Request(url, headers={
        "User-Agent": UA,
        "Accept": "application/json, text/plain, */*",
    })
    try:
        with urllib.request.urlopen(req, timeout=25) as res:
            return res.status, res.read().decode("utf-8", errors="replace")
    except Exception as e:  # HTTPError etc.
        body = ""
        if hasattr(e, "read"):
            try:
                body = e.read().decode("utf-8", errors="replace")
            except Exception:
                pass
        return getattr(e, "code", 0), body or str(e)


def main():
    ctx = quickjs.Context()
    ctx.eval((ASSETS / "app.js").read_text(encoding="utf-8"))
    glossary = json.loads((ASSETS / "glossary.json").read_text(encoding="utf-8"))
    ctx.eval("globalThis.__GLOSSARY = " + json.dumps(glossary, ensure_ascii=False) + ";")
    ctx.eval("globalThis.C = globalThis.__NT_CORE__;")
    ctx.eval("globalThis.pack = C.createBuiltinPack(__GLOSSARY);")
    ctx.eval("globalThis.ps = { packs: [pack], activePackId: pack.id };")
    ctx.eval("globalThis.entries = C.collectActiveEntries(ps);")
    ctx.eval("globalThis.masker = C.buildMasker(entries);")
    ctx.eval("globalThis.sample = " + json.dumps(SAMPLE, ensure_ascii=False) + ";")
    masked = ctx.eval("masker.mask(sample).text")
    print("masked source:\n", masked, "\n")

    ctx.eval("globalThis.__masked = " + json.dumps(masked, ensure_ascii=False) + ";")
    urls = json.loads(ctx.eval("JSON.stringify(C.buildGoogleUrls(__masked))"))
    parser_names = ["parseGoogleSingle", "parseGoogleDict"]
    translated_raw = None
    used_endpoint = None
    for i, url in enumerate(urls):
        status, body = http_get(url)
        print(f"request {i+1}: {url.split('?')[0]} -> HTTP {status}, {len(body)} bytes")
        if status != 200:
            print("  body head:", body[:120].replace("\n", " "))
            continue
        if body.lstrip().startswith("<"):
            print("  blocked HTML page (Google 'Sorry...' interstitials are typical for datacenter IPs)")
            continue
        try:
            ctx.eval("globalThis.__body = " + json.dumps(body) + ";")
            translated_raw = ctx.eval(f"C.{parser_names[i]}(__body)")
            used_endpoint = url.split("?")[0]
            print("  parsed with", parser_names[i])
            break
        except Exception as e:
            print("  parse failed:", e)
    if translated_raw is None:
        print("LIVE TEST FAILED: no endpoint returned a usable translation from this sandbox")
        return 1

    ctx.eval("globalThis.__raw = " + json.dumps(translated_raw, ensure_ascii=False) + ";")
    restored = ctx.eval("masker.restore(__raw)")
    ctx.eval("globalThis.__restored = " + json.dumps(restored, ensure_ascii=False) + ";")
    leftover = ctx.eval("masker.leftoverCount(__restored)")
    used = json.loads(ctx.eval("JSON.stringify(masker.getUsedEntries().map(function(e){return e.ja + '→' + e.ko;}))"))
    print("\nraw translation:\n", translated_raw)
    print("\nrestored translation:\n", restored)
    print("\nglossary terms masked & restored:", used)
    print("leftover placeholders:", leftover)

    ok = True
    if leftover != 0:
        print("FAIL: leftover placeholders")
        ok = False
    if "[[G" in restored:
        print("FAIL: placeholder token visible in restored text")
        ok = False
    names_restored = [u.split("→")[1] for u in used]
    for name in names_restored:
        if name not in restored:
            print("FAIL: missing restored name:", name)
            ok = False
    # must not leak the raw masked source key names (allowing natural Korean translation of others)
    for u in used:
        if u.split("→")[1] == "루데우스 그레이랫" and "루데우스 그레이랫" not in restored:
            ok = False

    # Chunked live test (~1700 chars)
    long_sample = "\n\n".join([SAMPLE] * 14)
    ctx.eval("globalThis.longSample = " + json.dumps(long_sample, ensure_ascii=False) + ";")
    masked_long = ctx.eval("masker.mask(longSample).text")
    ctx.eval("globalThis.__maskedLong = " + json.dumps(masked_long, ensure_ascii=False) + ";")
    chunks = json.loads(ctx.eval("JSON.stringify(C.chunkText(__maskedLong, 1500))"))
    print(f"\nchunked live test: {len(chunks)} chunks")
    joined = ""
    for idx, ch in enumerate(chunks):
        ctx.eval("globalThis.__chunkText = " + json.dumps(ch["text"], ensure_ascii=False) + ";")
        chunk_url = ctx.eval("C.buildGoogleUrls(__chunkText)[1]")
        status, body = http_get(chunk_url)
        if status != 200 or body.lstrip().startswith("<"):
            print(f"  chunk {idx+1}: HTTP {status} failed")
            ok = False
            break
        ctx.eval("globalThis.__body = " + json.dumps(body) + ";")
        raw = ctx.eval("C.parseGoogleDict(__body)")
        ctx.eval("globalThis.__raw = " + json.dumps(raw, ensure_ascii=False) + ";")
        restored_ch = ctx.eval("masker.restore(__raw)")
        joined += restored_ch + ch["tail"]
        ctx.eval("globalThis.__restoredCh = " + json.dumps(restored_ch, ensure_ascii=False) + ";")
        print(f"  chunk {idx+1}: {len(ch['text'])} chars -> {len(restored_ch)} chars, leftover={ctx.eval('masker.leftoverCount(__restoredCh)')}")
    if "[[G" in joined:
        print("FAIL: chunked restore left placeholders")
        ok = False
    else:
        print("chunked restored sample head:\n", joined[:420])
    # Explicit fallback endpoint check (used by the app when the primary endpoint is blocked)
    fb_url = ctx.eval("C.buildGoogleUrls(" + json.dumps(masked, ensure_ascii=False) + ")[1]")
    status, body = http_get(fb_url)
    if status == 200 and not body.lstrip().startswith("<"):
        ctx.eval("globalThis.__body = " + json.dumps(body) + ";")
        fb_raw = ctx.eval("C.parseGoogleDict(__body)")
        ctx.eval("globalThis.__raw = " + json.dumps(fb_raw, ensure_ascii=False) + ";")
        fb_restored = ctx.eval("masker.restore(__raw)")
        fb_ok = ("루데우스 그레이랫" in fb_restored) and ("[[G" not in fb_restored)
        print("fallback endpoint (clients5 dict-chrome-ex):", "HTTP 200, restored OK" if fb_ok else "FAILED", "|", fb_restored[:90])
        if not fb_ok:
            ok = False
    else:
        print("fallback endpoint (clients5 dict-chrome-ex): HTTP", status, "failed")
        ok = False
    print("\nLIVE TEST:", "PASS" if ok else "FAIL", "| endpoint used:", used_endpoint)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
