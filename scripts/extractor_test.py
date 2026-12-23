#!/usr/bin/env python3
"""Tests extractor.js against a minimal DOM mock in quickjs.

Simulates:
  1. A Hameln-style episode page (#honbun, h1 subtitle, ads/scripts/nav links, title suffix).
  2. A page without known selectors (fallback: largest text-density container).
"""
import json
import sys
from pathlib import Path

import quickjs

ROOT = Path(__file__).resolve().parent.parent
EXTRACTOR = (ROOT / "app" / "src" / "main" / "assets" / "extractor.js").read_text(encoding="utf-8")

DOM_MOCK = r"""
function Node(text){ this.nodeType = 3; this._text = String(text); this.parentNode = null; }
function Elem(tag, attrs){ this.nodeType = 1; this.tagName = String(tag).toUpperCase(); this.attrs = attrs || {}; this.childNodes = []; this.parentNode = null; }
Object.defineProperty(Elem.prototype, 'textContent', {
  get: function(){ return this.childNodes.map(function(c){ return c.nodeType === 3 ? c._text : c.textContent; }).join(''); },
  set: function(v){ this.childNodes = [new Node(String(v))]; }
});
Elem.prototype.appendChild = function(c){ c.parentNode = this; this.childNodes.push(c); return c; };
Elem.prototype.removeChild = function(c){ var i = this.childNodes.indexOf(c); if (i >= 0){ this.childNodes.splice(i, 1); c.parentNode = null; } return c; };
Elem.prototype.replaceChild = function(n, o){ var i = this.childNodes.indexOf(o); if (i >= 0){ this.childNodes[i] = n; n.parentNode = this; o.parentNode = null; } return o; };
Elem.prototype.cloneNode = function(deep){
  var c = new Elem(this.tagName, Object.assign({}, this.attrs));
  if (deep) {
    for (var i = 0; i < this.childNodes.length; i++) {
      var ch = this.childNodes[i];
      c.appendChild(ch.nodeType === 3 ? new Node(ch._text) : ch.cloneNode(true));
    }
  }
  return c;
};
function matchesSimple(el, sel){
  sel = sel.trim();
  if (sel === '*') return true;
  var attrM = sel.match(/^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/);
  if (attrM) {
    var k = attrM[1];
    if (!(k in el.attrs)) return false;
    if (attrM[2] !== undefined) return String(el.attrs[k]) === attrM[2];
    return true;
  }
  if (sel.charAt(0) === '#') return el.attrs.id === sel.slice(1);
  if (sel.charAt(0) === '.') return String(el.attrs.class || '').split(/\s+/).indexOf(sel.slice(1)) !== -1;
  return el.tagName === sel.toUpperCase();
}
Elem.prototype._all = function(acc){
  for (var i = 0; i < this.childNodes.length; i++) {
    var ch = this.childNodes[i];
    if (ch.nodeType === 1) { acc.push(ch); ch._all(acc); }
  }
};
Elem.prototype.querySelectorAll = function(selList){
  var sels = String(selList).split(',').map(function(s){ return s.trim(); }).filter(Boolean);
  var all = [];
  this._all(all);
  return all.filter(function(el){ return sels.some(function(s){ return matchesSimple(el, s); }); });
};
Elem.prototype.querySelector = function(sel){ var r = this.querySelectorAll(sel); return r.length ? r[0] : null; };

function textNode(t){ return new Node(t); }
function el(tag, attrs){ return new Elem(tag, attrs); }
function setText(e, t){ e.textContent = t; return e; }

globalThis.document = {
  title: '',
  _root: null,
  querySelector: function(sel){ return document._root.querySelector(sel); },
  querySelectorAll: function(sel){ return document._root.querySelectorAll(sel); },
  createTextNode: function(t){ return new Node(t); }
};
globalThis.location = { href: 'https://h.syosetu.org/novel/427149/1.html' };
"""

PAGE_HAMELN = r"""
(function(){
  var root = el('html');
  var body = el('body');
  root.appendChild(body);

  var header = el('header');
  header.appendChild(setText(el('a'), 'ハーメルン ホーム ランキング マイページ'));
  body.appendChild(header);

  var nav = el('nav');
  for (var i = 0; i < 30; i++) nav.appendChild(setText(el('a'), '小説を読む ランキング 第' + i + '位 おすすめ作品リンク'));
  body.appendChild(nav);

  var main = el('main');
  var h1 = el('h1', { class: 'novel-title' });
  h1.textContent = '第1話 赤い玉と空中城塞';
  main.appendChild(h1);

  var honbun = el('div', { id: 'honbun' });
  var p1 = el('p');
  p1.appendChild(setText(textNode(''), ''));
  p1.appendChild(textNode('　　'));
  p1.appendChild(textNode('赤い玉が空に浮かんでいた。'));
  p1.appendChild(el('br'));
  p1.appendChild(textNode('　　「これは何だ？」と少年は言った。'));
  honbun.appendChild(p1);

  var ad = el('div', { class: 'advertisement' });
  ad.textContent = '広告 スポンサーリンク ここをクリック';
  honbun.appendChild(ad);

  var p2 = el('p');
  p2.appendChild(textNode('　　その時、空から巨大な城塞が現れた。人々は驚きの声を上げた。'));
  p2.appendChild(el('br'));
  p2.appendChild(textNode('　　少年は剣を握りしめ、城塞へと向かった。'));
  honbun.appendChild(p2);

  var sc = el('script');
  sc.textContent = 'var tracking = 1234567890; console.log("ad");';
  honbun.appendChild(sc);

  main.appendChild(honbun);
  body.appendChild(main);

  var sidebar = el('aside');
  for (var j = 0; j < 20; j++) {
    var a = setText(el('a'), '人気小説ランキング第' + j + '位 タイトル 長いリンクテキスト 続きを読む');
    sidebar.appendChild(a);
  }
  body.appendChild(sidebar);

  globalThis.document._root = root;
  globalThis.document.title = '第1話 赤い玉と空中城塞 - ハーメルン';
  return JSON.stringify(root.textContent.length);
})()
"""

PAGE_FALLBACK = r"""
(function(){
  var root = el('html');
  var body = el('body');
  root.appendChild(body);

  var header = el('header');
  header.textContent = 'サイト名 ロゴ 検索';
  body.appendChild(header);

  var links = el('div');
  for (var i = 0; i < 40; i++) links.appendChild(setText(el('a'), 'リンク' + i + ' メニュー 項目 ランキング 一覧'));
  body.appendChild(links);

  var story = el('section');
  story.appendChild(setText(el('p'), '　　STORY_MARKER これはフォールバック抽選のテスト用の本文です。長い文章が続きます。'));
  story.appendChild(el('br'));
  story.appendChild(setText(el('p'), '　　STORY_MARKER 二段落目の文章です。さらに文章を追加して密度を高くします。'));
  story.appendChild(el('br'));
  story.appendChild(setText(el('p'), '　　STORY_MARKER 三段落目の文章です。物語はまだまだ続いていきます。'));
  story.appendChild(el('br'));
  story.appendChild(setText(el('p'), '　　STORY_MARKER 四段落目の結びの文章です。'));
  body.appendChild(story);

  var essay = el('div');
  essay.appendChild(setText(el('p'), 'SIDEBAR_MARKER サイドバーの短い説明。'));
  body.appendChild(essay);

  globalThis.document._root = root;
  globalThis.document.title = 'フォールバックテストページ';
  return 'ok';
})()
"""


def run_page(ctx, setup_js):
    ctx.eval(DOM_MOCK)
    ctx.eval(setup_js)
    ctx.eval("globalThis.__result = undefined; (function(){ globalThis.__result = " + EXTRACTOR.strip() + "; })();")
    raw = ctx.eval("JSON.stringify(globalThis.__result)")
    # __result is a JSON string produced inside extractor; JSON.stringify double-encodes it
    return json.loads(json.loads(raw))


def main():
    passed = 0
    failed = 0

    def check(name, cond, detail=""):
        nonlocal passed, failed
        if cond:
            passed += 1
            print(f"  PASS  {name}" + (f"  [{detail}]" if detail else ""))
        else:
            failed += 1
            print(f"  FAIL  {name}  {detail}")

    ctx = quickjs.Context()
    res = run_page(ctx, PAGE_HAMELN)
    print("\n[Hameln page]\n", json.dumps(res, ensure_ascii=False)[:600])
    check("extracts #honbun body", "赤い玉が空に浮かんでいた。" in res["text"] and "城塞へと向かった。" in res["text"])
    check("excludes ads", "広告" not in res["text"] and "スポンサーリンク" not in res["text"])
    check("excludes script text", "tracking" not in res["text"])
    check("excludes nav link spam", "おすすめ作品リンク" not in res["text"])
    check("keeps line breaks from <br>", "\n" in res["text"] and res["text"].count("赤い玉が") == 1, repr(res["text"][:120]))
    check("title from h1 (no site suffix)", res["title"] == "第1話 赤い玉と空中城塞", res["title"])
    check("url captured", res["url"] == "https://h.syosetu.org/novel/427149/1.html", res["url"])
    check("length matches text", res["length"] == len(res["text"]), str(res["length"]))

    ctx2 = quickjs.Context()
    res2 = run_page(ctx2, PAGE_FALLBACK)
    print("\n[Fallback page]\n", json.dumps(res2, ensure_ascii=False)[:600])
    check("fallback finds story container", "STORY_MARKER" in res2["text"] and "SIDEBAR_MARKER" not in res2["text"])
    check("fallback excludes link menu", "ランキング" not in res2["text"])
    check("fallback title kept", res2["title"] == "フォールバックテストページ", res2["title"])

    print(f"\n==== EXTRACTOR RESULT: {passed} passed, {failed} failed ====")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
