(function () {
  function clean(s) {
    s = String(s || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').replace(/\u3000/g, ' ');
    s = s.replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n');
    s = s.replace(/[ \t]{2,}/g, ' ');
    s = s.replace(/\n{3,}/g, '\n\n');
    return s.trim();
  }

  function extractText(node) {
    if (!node) return '';
    var clone = node.cloneNode(true);
    var junkSel = 'script,style,noscript,iframe,svg,canvas,nav,aside,footer,header,form,button,select,textarea,' +
      '.advertisement,.adsbygoogle,.ad,.ads,.banner,[aria-hidden="true"],[hidden],.novel-nav,.p-novel__footer,.widget-episodeFooter';
    var junk = clone.querySelectorAll(junkSel);
    for (var i = 0; i < junk.length; i++) {
      if (junk[i].parentNode) junk[i].parentNode.removeChild(junk[i]);
    }
    var brs = clone.querySelectorAll('br');
    for (var b = 0; b < brs.length; b++) {
      var br = brs[b];
      if (br.parentNode) br.parentNode.replaceChild(document.createTextNode('\n'), br);
    }
    var blocks = clone.querySelectorAll('p,div,section,li,h1,h2,h3,h4,h5,h6,tr,blockquote,article,dd,dt');
    for (var k = 0; k < blocks.length; k++) {
      blocks[k].appendChild(document.createTextNode('\n'));
    }
    return clean(clone.textContent || '');
  }

  function linkRatioOf(node, textLen) {
    if (!textLen) return 1;
    var links = node.querySelectorAll('a');
    var linkLen = 0;
    for (var i = 0; i < links.length; i++) {
      linkLen += (links[i].textContent || '').length;
    }
    return Math.min(1, linkLen / textLen);
  }

  function cleanTitle(t) {
    t = String(t || '').replace(/\s+/g, ' ').trim();
    t = t.replace(/\s*[-|｜–—:：]\s*(?:ハーメルン|小説家になろう|小説を読もう！?|カクヨム|ノベルアップ\+?|アルファポリス|pixiv|Pixiv|NOVEL DAYS|魔法のiらんど|ベリーズカフェ|エブリスタ).*$/i, '');
    t = t.replace(/^【[^】]*】\s*/, '');
    return t.trim();
  }

  function findTitle(text) {
    var sels = ['.widget-episodeTitle', '.js-episodeTitle', '#novel_subtitle', '.p-novel__subtitle', '.episode-title', 'h1.p-novel__title', 'h1'];
    for (var i = 0; i < sels.length; i++) {
      var el = document.querySelector(sels[i]);
      if (el) {
        var t = cleanTitle(el.textContent || '');
        if (t && t.length >= 2 && t.length <= 120) return t;
      }
    }
    return cleanTitle(document.title || '');
  }

  var knownSelectors = [
    '#honbun',
    '#novel_honbun',
    '#novel_honbun_area .novel_view',
    '.widget-episodeBody',
    '.js-episode-body',
    '.episode-body',
    '.p-novel__text',
    '.p-novel__body',
    '#novel-body',
    '.novel_body',
    '.novel_view',
    '#main_text',
    '.text',
    'article',
    'main'
  ];

  var best = '';
  var bestScore = 0;

  for (var s = 0; s < knownSelectors.length; s++) {
    var els = document.querySelectorAll(knownSelectors[s]);
    for (var j = 0; j < els.length; j++) {
      var el = els[j];
      var t = extractText(el);
      if (t.length < 80) continue;
      var ratio = linkRatioOf(el, t.length);
      if (ratio > 0.6) continue;
      var score = t.length * (1 - ratio) * (s < 6 ? 2.0 : 1.2);
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    }
    if (best && s < 4 && best.length >= 200) break;
  }

  if (!best || best.length < 80) {
    var candidates = document.querySelectorAll('div, section, td');
    for (var n = 0; n < candidates.length; n++) {
      var c = candidates[n];
      var txt = extractText(c);
      if (txt.length < 150) continue;
      var lr = linkRatioOf(c, txt.length);
      if (lr > 0.35) continue;
      var pCount = c.querySelectorAll('p, br').length;
      var blockCount = c.querySelectorAll('div,p').length;
      var sc = txt.length * (1 - lr) * (pCount >= 2 || blockCount >= 2 ? 1.15 : 1);
      if (sc > bestScore) {
        bestScore = sc;
        best = txt;
      }
    }
  }

  best = (best || '').replace(/\n{3,}/g, '\n\n').trim();

  var result = {
    url: location.href,
    title: findTitle(best) || cleanTitle(document.title || '') || '제목 없음',
    text: best,
    length: best.length
  };
  return JSON.stringify(result);
})()
