/**
 * The page a TV's web browser opens (product.md S-11; mockups design/canvas/TV-*.dc.html). One file, nothing from the
 * internet, sent as it is by FileServer.openPage. Messages: protocol.ts. The phone decides everything; the page only does
 * what it is told and says what it sees.
 *
 * Written for old TVs: ES5, no framework, no fetch / Promise / object-fit / flexbox / CSS variables needed. Lowest
 * targets: Samsung Tizen 2.4 (2016, WebKit 538), LG webOS 3 (2016, Chromium 38), Android TV browsers from Chromium 38.
 * The test in __tests__/page.test.ts parses it as ES5. No backticks inside the code, and one dollar-brace: GIVE_UP_MS.
 *
 * File names are other people's text: they only ever reach the page through textContent / createTextNode.
 */

import { LOST_MS } from '../lost';

/** "Casting ended" on the TV only after the phone gave up as well; it notices the silence up to 12 s before it counts. */
const GIVE_UP_MS = LOST_MS + 15_000;

const LOGO =
  '<svg class="logo" viewBox="0 0 108 108" aria-hidden="true"><rect width="108" height="108" rx="26" fill="#006A6B"/>' +
  '<rect x="30" y="22" width="60" height="42" fill="#FFFFFF" rx="6"/><circle cx="74" cy="36" r="6.5" fill="#FFC857"/>' +
  '<path d="M35 59L50 41L60 52L67 45L85 59z" fill="#006A6B"/><rect x="48" y="69" width="26" height="5" fill="#FFFFFF" rx="2.5"/>' +
  '<rect x="16" y="46" width="26" height="44" fill="#003F40" rx="6"/><rect x="19.5" y="50" width="19" height="33" fill="#FFC857" rx="3"/></svg>';

/** 1rem = 10 px of the 960 x 540 mockup, whatever size the browser says the screen has (fit() below). */
const CSS = String.raw`
html{font-size:10px;height:100%}
body{margin:0;height:100%;overflow:hidden;background:#0B1010;color:#FFFFFF;font-family:Figtree,system-ui,"Segoe UI",Roboto,Arial,sans-serif;line-height:1.3;cursor:default}
.full{position:absolute;left:0;top:0;width:100%;height:100%}
.card{display:table}
.middle{display:table-cell;vertical-align:middle;text-align:center;padding:0 4rem}
.off{display:none}
.logo{display:block;width:8.8rem;height:8.8rem;margin:0 auto 1.6rem}
h1{margin:0;font-size:3.4rem;font-weight:700}
.note{font-size:2.2rem;font-weight:500;color:#B9C6C6;margin-top:1.6rem}
button{display:inline-block;height:7.2rem;line-height:7.2rem;padding:0 5.6rem;margin:2.2rem 0 .6rem;border:0;border-radius:3.6rem;background:#62D6D1;color:#002F2E;font-family:inherit;font-size:2.6rem;font-weight:700;cursor:pointer}
button:focus{outline:.4rem solid #FFFFFF;outline-offset:.4rem}
#ready .logo{width:10.4rem;height:10.4rem;margin-bottom:2.2rem}
#ready h1{font-size:3.6rem}
#ready .note{font-size:2rem;margin-top:1.6rem}
#stage{background:#000000;overflow:hidden}
#media{position:absolute;background:#000000}
.photo{position:absolute}
#art{display:block;margin:0 auto 2.4rem;border-radius:1.8rem}
#bar{height:.6rem;width:48rem;margin:2.4rem auto 0;border-radius:.3rem;background:#344040;overflow:hidden}
#fill{height:100%;width:0;background:#62D6D1}
#chip{position:absolute;left:3.2rem;bottom:2.8rem;max-width:80%;padding:1.4rem 2.2rem;border-radius:1.8rem;background:#0B1010;background:rgba(11,16,16,.86);opacity:0;-webkit-transition:opacity .6s;transition:opacity .6s;white-space:nowrap}
#chip.on{opacity:1}
#chip .logo{display:inline-block;width:4.4rem;height:4.4rem;margin:0 1.6rem 0 0;vertical-align:middle}
#chip .text{display:inline-block;vertical-align:middle;text-align:left;max-width:66rem}
.name{font-size:2.6rem;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.time{font-size:1.8rem;font-weight:500;color:#D5DEDE}
.time:empty{display:none}
#ask{position:absolute;left:0;right:0;bottom:3rem;text-align:center}
#ask .note{margin-top:.6rem}
#music{background:#0B1010}
#stage.asks{background:#0B1010}
.asks #music{height:74%}
.asks #bar,.asks #musicTime{display:none}
#sound{position:absolute;right:3.2rem;top:2.8rem;padding:1.2rem 2rem;border-radius:1.8rem;background:#62D6D1;color:#002F2E;font-size:2rem;font-weight:700}
#subs{position:absolute;left:5%;right:5%;bottom:5%;text-align:center;font-weight:600;line-height:1.35}
#chip.on+#subs{bottom:12.4rem}
#subs.small{font-size:2.4rem}#subs.medium{font-size:3.2rem}#subs.large{font-size:4.4rem}
#subs span{padding:.1em .4em;text-shadow:0 0 .12em #000,0 0 .12em #000,.05em .05em .1em #000}
#subs.dim span{background:rgba(0,0,0,.6);text-shadow:none}
#subs.black span{background:#000000;text-shadow:none}
`;

const SCRIPT = String.raw`
(function () {
  'use strict';
  var d = document;
  var $ = function (id) { return d.getElementById(id); };
  var media = $('media');
  var base = location.pathname.replace(/\/+$/, '');
  var pageId = String(Math.random()).slice(2, 12) + new Date().getTime();

  var cur = null;        // the item, as the phone sent it, plus what happened to it
  var want = { volume: 1, muted: false, style: { size: 'medium', background: 'dim' } };
  var handled = 0;       // number of the last message acted on
  var unlocked = false;  // somebody pressed OK: the browser lets us play sound
  var silenced = false;  // playing without sound because nobody did yet
  var needStart = false; // not even that was allowed: waiting for OK
  var canVolume = true;
  var over = false;      // ended, or another screen has taken over: no way back but a reload

  // ------------------------------------------------------------------ views

  function show(el, on) { el.className = el.className.replace(/ ?\boff\b/g, '') + (on ? '' : ' off'); }
  function view(name) {
    show($('ready'), name === 'ready');
    show($('stage'), name === 'stage');
    show($('ended'), name === 'ended');
    show($('busy'), name === 'busy');
    if (name === 'ready' && !unlocked) focusStart();
  }
  function focusStart() { try { $('start').focus(); } catch (e) { /* not shown */ } }
  function text(el, value) { if (el.textContent !== value) el.textContent = value; }
  function askForOk() {
    show($('sound'), silenced);
    show($('ask'), needStart);
    $('stage').className = $('stage').className.replace(/ ?\basks\b/g, '') + (needStart ? ' asks' : '');
    if (needStart) try { $('start2').focus(); } catch (e) { /* not shown */ }
  }
  function clock(ms) {
    var s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    s %= 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  var chipTimer = 0;
  function showChip() {
    if (!cur || cur.kind === 'audio') return;
    $('chip').className = 'on';
    clearTimeout(chipTimer);
    chipTimer = setTimeout(hideChip, 3000);
  }
  function hideChip() { $('chip').className = ''; }
  function paintTime() {
    if (!cur) return;
    var dur = duration(), ms = position();
    var line = cur.kind === 'photo' || !dur ? '' : clock(ms) + ' of ' + clock(dur);
    text($('time'), line);
    if (cur.kind === 'audio') {
      text($('musicTime'), line);
      $('fill').style.width = (dur ? Math.min(100, ms * 100 / dur) : 0) + '%';
      $('bar').style.visibility = dur ? 'visible' : 'hidden';
    }
  }

  // ------------------------------------------------------------------ sizes

  function place(el, w, h, turn) {
    var W = window.innerWidth, H = window.innerHeight, side = turn % 180 !== 0;
    var boxW = side ? H : W, boxH = side ? W : H;
    if (w && h) {
      var k = Math.min(boxW / w, boxH / h);
      w = Math.round(w * k); h = Math.round(h * k);
    } else { w = boxW; h = boxH; }
    var s = el.style;
    s.width = w + 'px'; s.height = h + 'px';
    s.left = Math.round((W - w) / 2) + 'px'; s.top = Math.round((H - h) / 2) + 'px';
    s.webkitTransform = s.transform = turn ? 'rotate(' + turn + 'deg)' : 'none';
  }
  function fit() {
    d.documentElement.style.fontSize = Math.min(window.innerHeight, window.innerWidth * 9 / 16) / 54 + 'px';
    place(media, 0, 0, cur && cur.kind === 'video' ? cur.rotation || 0 : 0);
    var photos = $('photos').childNodes;
    for (var i = 0; i < photos.length; i++) place(photos[i], photos[i].naturalWidth, photos[i].naturalHeight, 0);
  }
  window.addEventListener('resize', fit);

  // ------------------------------------------------------------------ what is playing

  function duration() {
    var s = cur && cur.kind !== 'photo' && cur.ready ? media.duration : NaN;
    return s > 0 && isFinite(s) ? Math.round(s * 1000) : (cur && cur.durationMs) || 0;
  }
  function position() {
    if (!cur || cur.kind === 'photo') return 0;
    // Until the start position has been reached, the element says 0 or anything.
    return cur.seekTo !== null ? cur.seekTo : Math.round((media.currentTime || 0) * 1000);
  }
  /** Read from the element every time: TVs leave out events, or send them late. */
  function player() {
    if (!cur) return 'idle';
    if (cur.error) return 'failed';
    if (cur.finished) return 'finished';
    if (cur.kind === 'photo') return cur.ready ? 'playing' : 'loading';
    if (needStart) return 'paused';
    if (media.paused) return cur.started || (cur.paused && media.readyState >= 2) ? 'paused' : 'loading';
    if (cur.started && media.readyState >= 3) return 'playing';
    return cur.started ? 'buffering' : 'loading';
  }

  function load(item) {
    var last = cur;
    cur = item;
    cur.seekTo = cur.kind !== 'photo' && cur.startMs > 0 ? cur.startMs : null;
    cur.seekTries = 0;
    cur.ready = cur.started = cur.finished = false;
    cur.error = '';
    needStart = silenced = false;
    askForOk();
    subtitles.clear();
    view('stage');
    text($('name'), item.title);
    show($('music'), item.kind === 'audio');
    if (item.kind === 'photo') {
      media.pause(); // its last picture stays until the photo is there
      loadPhoto(item, !last || last.kind !== 'photo');
      return;
    }
    if (item.kind === 'audio') {
      hideChip();
      dropPhotos(null);
      show(media, false);
      loadCover(item);
      text($('musicName'), item.title);
      text($('musicBy'), item.subtitle || '');
    } else show(media, true);
    if (item.caption) subtitles.load(item);
    media.src = item.url;
    fit();
    media.load();
    if (!item.paused) play();
    showChip();
    paintTime();
  }

  function loadPhoto(item, withName) {
    var img = new Image();
    img.className = 'photo';
    img.onload = function () {
      // Decoded first, then shown: no black in between, even for 12 megapixels on a slow TV.
      if (img.decode) img.decode().then(ready, ready); else ready();
    };
    img.onerror = function () { if (cur === item) whyFailed(item); };
    function ready() {
      if (cur !== item || item.ready) return;
      item.ready = true;
      place(img, img.naturalWidth, img.naturalHeight, 0);
      $('photos').appendChild(img);
      dropPhotos(img);
      show(media, false);
      unload();
      paintTime();
      if (withName) showChip(); else hideChip(); // a slideshow with a name on every photo is no pleasure
      report();
    }
    img.src = item.url;
  }
  function dropPhotos(but) {
    var box = $('photos');
    for (var i = box.childNodes.length - 1; i >= 0; i--) if (box.childNodes[i] !== but) box.removeChild(box.childNodes[i]);
  }
  function loadCover(item) {
    var art = $('art');
    show(art, false);
    if (!item.poster) return;
    art.onload = function () {
      var rem = parseFloat(d.documentElement.style.fontSize) || 10, k = 24 * rem / Math.max(art.naturalWidth, art.naturalHeight, 1);
      art.style.width = Math.round(art.naturalWidth * k) + 'px';
      art.style.height = Math.round(art.naturalHeight * k) + 'px';
      show(art, cur === item);
    };
    art.src = item.poster;
  }
  function unload() {
    media.pause();
    if (media.getAttribute('src')) { media.removeAttribute('src'); media.load(); }
  }
  function stop() {
    cur = null;
    needStart = silenced = false;
    askForOk();
    subtitles.clear();
    hideChip();
    unload();
    dropPhotos(null);
    view('ready');
  }

  // ------------------------------------------------------------------ sound: browsers want one press first

  function play() {
    var item = cur;
    if (!item || item.kind === 'photo') return;
    item.paused = false;
    needStart = false;
    media.muted = want.muted || silenced;
    var answer;
    try { answer = media.play(); } catch (e) { answer = null; }
    if (answer && answer.then) {
      answer.then(function () {
        if (cur === item && !media.muted) heard();
        report();
      }, function (e) {
        // AbortError: replaced by another command. NotSupportedError: the error event says more.
        if (cur === item && e && e.name === 'NotAllowedError') refused(item);
      });
    } else {
      setTimeout(function () {
        if (cur === item && !item.paused && !item.started && !item.error && media.paused && media.readyState >= 2) refused(item);
      }, 1500);
    }
  }
  function refused(item) {
    unlocked = false;
    if (item.kind === 'video' && !media.muted) {
      silenced = true; // better a film without sound than no film
      play();
    } else {
      silenced = false;
      needStart = true;
    }
    askForOk();
    report();
  }
  function heard() {
    unlocked = true;
    silenced = needStart = false;
    askForOk();
    show($('start'), false);
    show($('hint'), false);
  }
  /** OK on the remote, a click, the Start button: inside the press itself, or the browser does not count it. */
  function pressed() {
    if (over) return;
    if (!unlocked) wholeScreen();
    var waiting = silenced || needStart;
    heard();
    if (cur && cur.kind !== 'photo') {
      media.muted = want.muted;
      if (waiting && !cur.paused) play();
    } else {
      // Nothing to play yet. WebKit remembers the press for this element only if it plays in it.
      var answer;
      try { answer = media.play(); } catch (e) { answer = null; }
      if (answer && answer.then) answer.then(null, function () {});
    }
    report();
  }
  function wholeScreen() {
    var el = d.documentElement, go = el.requestFullscreen || el.webkitRequestFullscreen || el.webkitRequestFullScreen;
    if (!go) return;
    try {
      var answer = go.call(el);
      if (answer && answer.then) answer.then(null, function () {});
    } catch (e) { /* only nicer, not needed */ }
  }
  d.addEventListener('click', pressed);
  d.addEventListener('keydown', function (e) {
    // Enter on a focused button also clicks it; pressing twice does no harm.
    if ((e.keyCode === 13 || e.keyCode === 32) && (!unlocked || silenced || needStart)) { e.preventDefault(); pressed(); }
  });

  // ------------------------------------------------------------------ the media element

  function on(names, fn) {
    names = names.split(' ');
    for (var i = 0; i < names.length; i++) media.addEventListener(names[i], function () { if (cur && cur.kind !== 'photo') fn(cur); });
  }
  on('loadedmetadata', function (item) {
    item.ready = true;
    if (item.seekTo !== null) media.currentTime = item.seekTo / 1000;
  });
  on('loadeddata playing', function () { dropPhotos(null); });
  on('playing', function (item) { item.started = true; });
  on('timeupdate', function (item) {
    var t = media.currentTime * 1000;
    if (item.seekTo !== null && !media.seeking && media.readyState >= 2) {
      // Some TVs forget a start position set this early: ask again, then give in.
      if (Math.abs(t - item.seekTo) < 3000 || ++item.seekTries > 3) item.seekTo = null;
      else media.currentTime = item.seekTo / 1000;
    }
    if (!media.paused && t > 0) item.started = true;
    if (!item.at || Math.abs(t - item.at) >= 1000) { item.at = t; report(); }
    paintTime();
  });
  on('seeked', function (item) { if (item.seekTo !== null && Math.abs(media.currentTime * 1000 - item.seekTo) < 3000) item.seekTo = null; });
  on('ended', function (item) { if (media.ended) item.finished = true; });
  on('error', function (item) { if (media.error && media.getAttribute('src')) whyFailed(item, media.error.code); });
  on('loadedmetadata loadeddata playing pause waiting seeked ended volumechange durationchange', function () { paintTime(); report(); });

  /** A browser says "not supported" for a missing file too: ask the phone whether it is there. */
  function whyFailed(item, code) {
    if (item.error || item.asking) return;
    item.asking = true;
    var x = new XMLHttpRequest();
    x.open('HEAD', item.url);
    x.timeout = 5000;
    x.onloadend = function () {
      item.asking = false;
      if (cur !== item) return;
      item.error = x.status >= 200 && x.status < 300 ? (code === 2 ? 'fetchFailed' : 'unsupported') : 'fetchFailed';
      hideChip();
      view('ready');
      report();
    };
    x.send();
  }

  // ------------------------------------------------------------------ subtitles, drawn here: ::cue differs on every TV

  var subtitles = (function () {
    var cues = [], shown = '', box = $('subs'), timer = 0;
    function seconds(s) {
      var p = s.split(':'), n = 0;
      for (var i = 0; i < p.length; i++) n = n * 60 + parseFloat(p[i].replace(',', '.'));
      return n;
    }
    function parse(vtt) {
      var out = [], blocks = vtt.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n\n+/);
      for (var i = 0; i < blocks.length; i++) {
        var lines = blocks[i].split('\n');
        for (var j = 0; j < lines.length; j++) {
          var m = /^\s*([\d:.,]+)\s+-->\s+([\d:.,]+)/.exec(lines[j]);
          if (!m) continue;
          var body = lines.slice(j + 1).join('\n').replace(/\s+$/, '');
          if (body) out.push({ from: seconds(m[1]), to: seconds(m[2]), body: body });
          break;
        }
      }
      return out.sort(function (a, b) { return a.from - b.from; });
    }
    function plain(s) {
      return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
        .replace(/&(lrm|rlm);/g, '').replace(/&amp;/g, '&');
    }
    /** Only i, b and u become elements; every other tag is dropped, all text stays text. */
    function draw(line, parent) {
      var parts = line.split(/(<[^<>]*>)/), at = parent;
      for (var i = 0; i < parts.length; i++) {
        var tag = /^<(\/?)([a-z]+)[^<>]*>$/i.exec(parts[i]);
        if (!tag) {
          if (parts[i] && !/^<[^<>]*>$/.test(parts[i])) at.appendChild(d.createTextNode(plain(parts[i])));
          continue;
        }
        if (!/^[ibu]$/i.test(tag[2])) continue;
        if (tag[1]) { if (at !== parent) at = at.parentNode; } else at = at.appendChild(d.createElement(tag[2]));
      }
    }
    function tick() {
      var t = media.currentTime, now = [];
      if (cur && cur.seekTo === null) for (var i = 0; i < cues.length && cues[i].from <= t; i++) if (t < cues[i].to) now.push(cues[i].body);
      var key = now.join('\n');
      if (key === shown) return;
      shown = key;
      while (box.firstChild) box.removeChild(box.firstChild);
      if (!key) return;
      var lines = key.split('\n');
      for (var k = 0; k < lines.length; k++) {
        if (k) box.appendChild(d.createElement('br'));
        draw(lines[k], box.appendChild(d.createElement('span')));
      }
    }
    return {
      style: function () { box.className = want.style.size + ' ' + want.style.background; },
      clear: function () { cues = []; clearInterval(timer); timer = 0; tick(); },
      load: function (item) {
        var x = new XMLHttpRequest();
        x.open('GET', item.caption.url);
        x.onload = function () {
          if (cur !== item || x.status !== 200) return;
          cues = parse(x.responseText);
          clearInterval(timer);
          timer = setInterval(tick, 150);
        };
        x.send();
      }
    };
  })();

  // ------------------------------------------------------------------ orders from the phone

  var orders = {
    /** Everything at once, after (re)connecting. The same item goes on as it is, unless it broke. */
    state: function (m) {
      want.volume = m.volume;
      want.muted = m.muted;
      applySound();
      var item = m.item;
      if (!item) return stop();
      if (item.caption) setStyle(item.caption.style);
      if (!cur || cur.id !== item.id || cur.error) return load(item);
      view('stage');
      if (item.rotation !== cur.rotation) { cur.rotation = item.rotation; fit(); }
      if (cur.kind !== 'photo' && !cur.finished && item.paused !== media.paused && !needStart) { if (item.paused) orders.pause(); else play(); }
    },
    load: function (m) { if (m.item.caption) setStyle(m.item.caption.style); load(m.item); },
    play: function () { if (cur && !cur.finished) { play(); showChip(); } },
    pause: function () { if (cur) { cur.paused = true; needStart = false; media.pause(); showChip(); } },
    seek: function (m) {
      if (!cur || cur.kind === 'photo') return;
      cur.finished = false;
      cur.seekTo = m.ms;
      cur.seekTries = 0;
      if (cur.ready) media.currentTime = m.ms / 1000;
      if (!cur.paused && media.paused && !needStart) play(); // it had ended
      showChip();
      paintTime();
    },
    stop: stop,
    volume: function (m) { want.volume = m.volume; applySound(); },
    muted: function (m) { want.muted = m.muted; applySound(); },
    style: function (m) { setStyle(m.style); },
    rotate: function (m) { if (cur) { cur.rotation = m.degrees; fit(); } },
    ping: function () {},
    end: function () { quit('ended'); },
    /** Another window of this very TV or computer has the newer page. */
    replaced: function (m) { if (m.page === pageId) quit('busy'); }
  };
  function setStyle(style) { want.style = style; subtitles.style(); }
  function applySound() {
    if (canVolume) media.volume = want.volume;
    media.muted = want.muted || silenced;
  }
  function quit(name) {
    over = true;
    stop();
    view(name);
    link.close();
  }

  // ------------------------------------------------------------------ the line to the phone

  var link = (function () {
    var stream = null, wasOpen = false, downSince = 0, retry = 0;
    var sending = false, again = false, count = 0, misses = 0, refusals = 0, fresh = true, greeted = false;
    var RETRY_MS = 1000, GIVE_UP_MS = ${GIVE_UP_MS};

    function open() {
      clearTimeout(retry);
      if (over) return;
      drop();
      greeted = false;
      var s = stream = new EventSource(base + '/events');
      s.onopen = function () {
        if (stream !== s) return;
        wasOpen = true;
        downSince = 0;
        misses = 0;
        post();
      };
      s.onmessage = function (e) {
        if (stream !== s) return;
        var m = JSON.parse(e.data), act = orders[m.t];
        downSince = 0;
        if (act) act(m);
        if (m.n > handled) handled = m.n;
        report();
      };
      s.onerror = function () { if (stream === s) down(); };
    }
    function drop() {
      if (stream) stream.close();
      stream = null;
    }
    function down() {
      drop();
      if (!downSince) downSince = new Date().getTime();
      // Never let in, yet the phone answers: another screen is there, or the address is old.
      if (!wasOpen) ask();
      clearTimeout(retry);
      retry = setTimeout(open, RETRY_MS);
    }
    function ask() {
      var x = new XMLHttpRequest();
      x.open('POST', base + '/send');
      x.onload = function () {
        if (wasOpen || over) return;
        if (x.status === 404) quit('ended');
        if (x.status === 409 && ++refusals >= 2) quit('busy');
      };
      x.send('{"t":"knock"}');
    }
    /** One at a time and always the latest: answers can not overtake each other. */
    function post() {
      if (over || !stream) return;
      if (sending) { again = true; return; }
      sending = true;
      again = false;
      var hello = !greeted;
      var m = {
        t: hello ? 'hello' : 'now', page: pageId, fresh: fresh, k: ++count, n: handled, id: cur ? cur.id : 0, player: player(), ms: position(),
        volume: media.volume, canVolume: canVolume, muted: media.muted, blocked: silenced || needStart
      };
      if (duration()) m.dur = duration();
      if (cur && cur.error) m.error = cur.error;
      var x = new XMLHttpRequest();
      x.open('POST', base + '/send');
      x.timeout = 8000;
      x.onloadend = function () {
        sending = false;
        if (over) return;
        if (x.status === 204 || x.status === 200) {
          misses = 0;
          if (hello) { greeted = true; fresh = false; }
          if (again || hello) post();
        } else if (x.status === 404) quit('ended');
        else if (x.status === 409 || ++misses >= 2) { if (stream) down(); }
        else setTimeout(post, 500);
      };
      x.send(JSON.stringify(m));
    }
    setInterval(function () {
      if (downSince && !over && new Date().getTime() - downSince > GIVE_UP_MS) {
        // The phone is gone. Keep trying quietly: an iPhone that was asleep comes back.
        media.pause();
        view('ended');
      }
    }, 5000);
    return { open: open, post: post, close: function () { clearTimeout(retry); drop(); } };
  })();

  function report() { link.post(); }

  // Playing: every second. Otherwise every 5 (the phone gives a silent page up, product.md 3.7).
  var ticks = 0, stuckAt = -1, stuck = 0;
  setInterval(function () {
    ticks++;
    var p = player();
    if (p === 'playing' && cur.kind !== 'photo') {
      // Some TVs never say "ended": standing still at the very end is the end.
      var at = media.currentTime, dur = duration();
      stuck = at === stuckAt && dur && at * 1000 >= dur - 700 ? stuck + 1 : 0;
      stuckAt = at;
      if (stuck >= 2) cur.finished = true;
    }
    paintTime();
    if (p === 'playing' || p === 'loading' || p === 'buffering' || ticks % 5 === 0) report();
  }, 1000);

  media.volume = 0.5;
  canVolume = media.volume === 0.5; // iPhone and some TVs keep the volume to themselves
  media.volume = 1;
  subtitles.style();
  fit();
  view('ready');
  link.open();
})();
`;

const page = (body: string) =>
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>TVBeam</title>' +
  `<meta name="viewport" content="width=device-width,initial-scale=1"><style>${CSS}</style></head><body>${body}</body></html>`;

export interface PageTexts {
  ready: string;
  start: string;
  pressOk: string;
  ended: string;
  busy: string;
  busyNote: string;
}
const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const asText = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITIES[c]);
const busyBody = (x: PageTexts) => `${LOGO}<h1>${asText(x.busy)}</h1><div class="note">${asText(x.busyNote)}</div>`;

/** The page for `FileServer.openPage`. */
export function tvPage(x: PageTexts): string {
  return page(
  // The photos lie over the video: a photo stays until the film behind it has its first picture.
    '<div id="stage" class="full off"><video id="media" class="off" playsinline webkit-playsinline preload="auto"></video><div id="photos"></div>' +
    '<div id="music" class="full card off"><div class="middle"><img id="art" class="off" alt=""><h1 id="musicName"></h1>' +
    '<div id="musicBy" class="note"></div><div id="bar"><div id="fill"></div></div><div id="musicTime" class="note"></div></div></div>' +
    `<div id="chip">${LOGO}<div class="text"><div id="name" class="name"></div><div id="time" class="time"></div></div></div><div id="subs"></div>` +
    `<div id="sound" class="off">${asText(x.pressOk)}</div>` +
    `<div id="ask" class="off"><button id="start2" type="button">${asText(x.start)}</button>` +
    `<div class="note">${asText(x.pressOk)}</div></div></div>` +
    `<div id="ready" class="full card"><div class="middle">${LOGO}<h1>${asText(x.ready)}</h1>` +
    `<div><button id="start" type="button">${asText(x.start)}</button></div>` +
    `<div id="hint" class="note">${asText(x.pressOk)}</div></div></div>` +
    `<div id="ended" class="full card off"><div class="middle">${LOGO}<h1>${asText(x.ended)}</h1></div></div>` +
    `<div id="busy" class="full card off"><div class="middle">${busyBody(x)}</div></div><script>${SCRIPT}</script>`,
);
}

/** What a second screen gets while the first is connected. */
export const busyPage = (x: PageTexts): string => page(`<div class="full card"><div class="middle">${busyBody(x)}</div></div>`);
