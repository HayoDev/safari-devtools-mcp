/**
 * Page-side input helpers for the native engine, which has no WebDriver
 * actions, and for iOS, where WebDriver keys enter no text. Uses trusted
 * editing commands where Safari offers them. Needs DOM_SCRIPT.
 */

export const INPUT_SCRIPT = `
function __setNativeValue(el, value) {
  var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', {bubbles: true}));
}

function __fill(el, value) {
  var type = (el.type || '').toLowerCase(), doc = el.ownerDocument;
  if (el.disabled) throw new Error('Element is disabled.');
  el.scrollIntoView({behavior: 'instant', block: 'center'});
  if (el.tagName === 'INPUT' && (type === 'checkbox' || type === 'radio')) {
    if (el.checked !== (value === 'true')) el.click();
    return;
  }
  var isText = el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' &&
    ['text', 'search', 'email', 'url', 'tel', 'password', 'number'].includes(type));
  if (!isText && el.tagName !== 'INPUT' && !el.isContentEditable) {
    throw new Error('Element is not an input, textarea, select or editable element.');
  }
  if (el.readOnly) throw new Error('Element is read-only.');
  el.focus();
  if (el.isContentEditable) {
    doc.getSelection().selectAllChildren(el);
    doc.execCommand(value ? 'insertText' : 'delete', false, value);
    return;
  }
  if (isText) {
    var before = el.value;
    el.select();
    doc.execCommand(value ? 'insertText' : 'delete', false, value);
    if (el.value === before && before !== value) __setNativeValue(el, value);
  } else {
    __setNativeValue(el, value);
  }
  el.dispatchEvent(new Event('change', {bubbles: true}));
}

function __type(text) {
  var el = __focused();
  if (!el || el.tagName === 'BODY') throw new Error('Nothing is focused. Click or fill an input first.');
  if (__isFrame(el)) {
    throw new Error('The focus is inside an iframe the page cannot read, where typing is not possible. Open the address of the iframe with navigate_page instead.');
  }
  Array.from(text).forEach(function (ch) {
    var init = {key: ch, bubbles: true, cancelable: true, composed: true};
    if (el.dispatchEvent(new KeyboardEvent('keydown', init))) {
      el.ownerDocument.execCommand(ch === '\\n' ? 'insertLineBreak' : 'insertText', false, ch);
    }
    el.dispatchEvent(new KeyboardEvent('keyup', init));
  });
}

function __combo(key, mods) {
  var el = __focused() || document.body;
  var init = {
    key: key,
    code: /^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : key,
    ctrlKey: mods.includes('ctrl'), shiftKey: mods.includes('shift'),
    altKey: mods.includes('alt'), metaKey: mods.includes('meta'),
    bubbles: true, cancelable: true, composed: true
  };
  var proceed = el.dispatchEvent(new KeyboardEvent('keydown', init));
  if (proceed && init.metaKey && key.toLowerCase() === 'a') el.ownerDocument.execCommand('selectAll');
  el.dispatchEvent(new KeyboardEvent('keyup', init));
}

function __mouse(el, type, extra) {
  var r = el.getBoundingClientRect();
  var init = Object.assign({
    bubbles: true, cancelable: true, composed: true, view: __view(el),
    clientX: r.x + r.width / 2, clientY: r.y + r.height / 2
  }, extra);
  var Ctor = type.indexOf('pointer') === 0 ? PointerEvent : type.indexOf('dr') === 0 ? DragEvent : MouseEvent;
  return el.dispatchEvent(new Ctor(type, init));
}

function __contextMenu(el) {
  el.scrollIntoView({behavior: 'instant', block: 'center'});
  ['pointerdown', 'mousedown', 'contextmenu', 'pointerup', 'mouseup'].forEach(function (t) {
    __mouse(el, t, {button: 2, buttons: 2});
  });
}

function __drag(from, to) {
  from.scrollIntoView({behavior: 'instant', block: 'center'});
  var data = new DataTransfer();
  var html5 = !!from.closest('[draggable="true"]');
  __mouse(from, 'pointerdown', {buttons: 1});
  __mouse(from, 'mousedown', {buttons: 1});
  if (html5) __mouse(from, 'dragstart', {dataTransfer: data});
  [from, to].forEach(function (el) {
    __mouse(el, 'pointermove', {buttons: 1});
    __mouse(el, 'mousemove', {buttons: 1});
  });
  if (html5) {
    __mouse(to, 'dragenter', {dataTransfer: data});
    __mouse(to, 'dragover', {dataTransfer: data});
    __mouse(to, 'drop', {dataTransfer: data});
    __mouse(from, 'dragend', {dataTransfer: data});
  }
  __mouse(to, 'pointerup');
  __mouse(to, 'mouseup');
}

function __point(el, block) {
  if (el.disabled) throw new Error('Element is disabled.');
  el.scrollIntoView({behavior: 'instant', block: block || 'center', inline: block || 'center'});
  var r = el.getClientRects()[0];
  if (r) r = __inPage(el, r);
  if (!r || !r.width || !r.height) throw new Error('Element has no visible area.');
  var x = Math.min(Math.max(r.x + r.width / 2, 0), innerWidth - 1);
  var y = Math.min(Math.max(r.y + r.height / 2, 0), innerHeight - 1);
  var hit = __at(x, y).el;
  var label = hit && hit.closest('label');
  if (hit && !__shownIn(hit, el) && !__shownIn(el, hit) && !(label && label.control === el)) {
    throw new Error('Element is covered by <' + hit.tagName.toLowerCase() +
      (hit.id ? ' id="' + hit.id + '"' : '') +
      (typeof hit.className === 'string' && hit.className ? ' class="' + hit.className + '"' : '') + '>.');
  }
  return {x: x, y: y};
}

// ---- iOS ----

// Not from the visual viewport: after a scroll, Safari can report its old
// position for a long time.
function __isScrolled() {
  return Math.round(scrollX) !== 0 || Math.round(scrollY) !== 0;
}

// Scrolls as little as possible, or to the top when that shows the element.
function __aim(el, preferTop) {
  __unshield();
  var view = __view(el);
  function scrolls() { return [scrollX, scrollY, view.scrollX, view.scrollY].join(); }
  var before = scrolls();
  if (preferTop && (scrollX || scrollY)) {
    var r = __inPage(el, el.getBoundingClientRect());
    if (r.y + r.height + scrollY < innerHeight && r.x + r.width + scrollX < innerWidth) {
      scrollTo({left: 0, top: 0, behavior: 'instant'});
    }
  }
  function point() {
    try {
      return __point(el, 'nearest');
    } catch (e) {
      // A fixed bar may cover the edge of the page.
      return __point(el);
    }
  }
  var p = point();
  var settled = scrolls() === before ? Promise.resolve() : __drawn().then(function () { p = point(); });
  return settled.then(function () {
    return {x: Math.round(p.x), y: Math.round(p.y), scrolled: __isScrolled()};
  });
}

var __TAP_EVENTS = ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel',
  'mousemove', 'mousedown', 'mouseup', 'click', 'dblclick'];

// Safari's touch handling learns about new listeners and scroll positions when
// the page is drawn, so wait for that.
function __drawn() {
  return new Promise(function (resolve) {
    setTimeout(resolve, 200);
    requestAnimationFrame(function () { requestAnimationFrame(resolve); });
  });
}

// A tap that takes longer than this is not watched to the end.
var __TAP_LIMIT = 15000;

// Records what reaches the page. A touch that lands in the wrong place is kept
// from the page. Returns whether the tap may go to an iframe, where the page
// sees nothing.
function __watchTap(x, y) {
  __unshield();
  window.__safariDevToolsTap = {touches: 0, missed: 0, click: false, dblclick: false, block: false,
    until: performance.timeOrigin + performance.now() + __TAP_LIMIT};
  var at = __at(x, y);
  __watchTapIn(window, x, y);
  if (at.el && __view(at.el) !== window) __watchTapIn(__view(at.el), at.x, at.y);
  // A closed shadow root may hide an iframe.
  var hidden = !!at.el && at.el.tagName.includes('-') && !at.el.shadowRoot;
  return __drawn().then(function () {
    return __isFrame(at.el) ? 'frame' : hidden ? 'hidden' : 'page';
  });
}

function __watchTapIn(view, x, y) {
  view.__safariDevToolsTapAt = {x: x, y: y};
  if (view.__safariDevToolsTapInitialized) return;
  view.__safariDevToolsTapInitialized = true;
  __TAP_EVENTS.forEach(function (type) {
    view.addEventListener(type, function (e) {
      var t = window.__safariDevToolsTap, at = view.__safariDevToolsTapAt;
      if (!t || !e.isTrusted) return;
      var off = Math.abs(e.clientX - at.x) > 5 || Math.abs(e.clientY - at.y) > 5;
      var isClick = /click$/.test(type);
      if (!off && isClick) t[type] = true;
      // Never get in the way of a person once the tap is over.
      if (view.performance.timeOrigin + e.timeStamp > t.until) return;
      if (type === 'pointerdown') {
        t.block = off;
        if (off) t.missed++;
        else t.touches++;
      }
      // Clicks without detail come from the keyboard.
      if (t.block || (isClick && e.detail && off)) {
        e.stopImmediatePropagation();
        if (e.cancelable) e.preventDefault();
      }
    }, {capture: true, passive: false});
  });
}

// Covers the page, so that a test touch cannot set anything off.
function __unshield() {
  if (window.__safariDevToolsShield) window.__safariDevToolsShield.remove();
}

function __shield() {
  __unshield();
  var root = document.documentElement;
  var cover = document.createElement('div');
  cover.style.cssText = 'position:absolute;left:0;top:0;opacity:0;z-index:2147483647;width:' +
    root.scrollWidth + 'px;height:' + root.scrollHeight + 'px';
  var state = {landed: null, remove: function () {
    cover.remove();
    __TAP_EVENTS.forEach(function (t) { window.removeEventListener(t, swallow, true); });
  }};
  function swallow(e) {
    if (e.type === 'pointerdown') state.landed = {x: e.clientX, y: e.clientY};
    e.stopImmediatePropagation();
    if (e.cancelable) e.preventDefault();
  }
  __TAP_EVENTS.forEach(function (t) { window.addEventListener(t, swallow, {capture: true, passive: false}); });
  root.appendChild(cover);
  // In case a dialog keeps us from doing it. Late, because a busy page gets
  // the touch late.
  setTimeout(state.remove, 15000);
  window.__safariDevToolsShield = state;
  var target = {x: Math.round(innerWidth / 2), y: Math.round(innerHeight / 2)};
  return __drawn().then(function () { return target; });
}

function __touch(el, type, x, y) {
  var t = new Touch({identifier: 1, target: el, clientX: x, clientY: y, pageX: x + __view(el).scrollX, pageY: y + __view(el).scrollY});
  var on = type === 'touchend' ? [] : [t];
  return el.dispatchEvent(new TouchEvent(type, {
    bubbles: true, cancelable: true, composed: true, view: __view(el),
    touches: on, targetTouches: on, changedTouches: [t]
  }));
}

// A finger moving from one element to another. Touch events stay on the first.
// Returns whether the page left the default action alone.
function __touchDrag(from, to) {
  from.scrollIntoView({behavior: 'instant', block: 'center'});
  function middle(el) {
    var r = el.getBoundingClientRect();
    return {x: r.x + r.width / 2, y: r.y + r.height / 2};
  }
  var a = middle(from), b = middle(to);
  var proceed = __touch(from, 'touchstart', a.x, a.y);
  for (var i = 1; i <= 5; i++) {
    proceed = __touch(from, 'touchmove', a.x + (b.x - a.x) * i / 5, a.y + (b.y - a.y) * i / 5) && proceed;
  }
  return __touch(from, 'touchend', b.x, b.y) && proceed;
}

function __isTextField(el) {
  if (!el || el.disabled || el.readOnly) return false;
  return el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' &&
    !/^(button|submit|reset|image|checkbox|radio|range|color|file)$/.test(el.type));
}

function __focusKind() {
  var el = __focused();
  if (__isFrame(el)) return 'frame';
  return __isTextField(el) ? 'text' : 'other';
}

// Safari opens no keyboard while it is automated, so it does not zoom in either.
// Says once per page when it would. The limits are those of WebKit's
// _zoomToFocusRect. iPads do not zoom.
function __zoomNote(el) {
  if (!__isTextField(el) || window.__safariDevToolsZoomNoted) return '';
  if (Math.min(screen.width, screen.height) >= 600) return '';
  var metas = document.querySelectorAll('meta[name="viewport"]');
  var viewport = metas.length ? metas[metas.length - 1].content : '';
  if (/user-scalable\\s*=\\s*(no|0)/i.test(viewport)) return '';
  var max = /maximum-scale\\s*=\\s*([\\d.]+)/i.exec(viewport);
  var size = parseFloat(__view(el).getComputedStyle(el).fontSize);
  var scale = Math.min(16 / size, max ? Number(max[1]) : 5);
  if (size >= 16 || scale / visualViewport.scale < 1.1) return '';
  window.__safariDevToolsZoomNoted = true;
  return 'The text of this field is ' + Math.round(size * 10) / 10 + 'px, so an iPhone zooms in when someone taps it. That does not show here. 16px prevents it.';
}

// The events of a tap, in the order Safari sends them.
function __scriptTap(x, y, twice) {
  __unshield();
  var target = __at(x, y), el = target.el;
  if (!el) throw new Error('There is nothing at these coordinates.');
  if (__isFrame(el)) {
    throw new Error('This iframe cannot be tapped on a scrolled page. Open the address of the iframe with navigate_page instead.');
  }
  x = target.x;
  y = target.y;
  var at = {clientX: x, clientY: y};
  var finger = Object.assign({pointerType: 'touch', pointerId: 1, isPrimary: true}, at);
  for (var n = 1; n <= (twice ? 2 : 1); n++) {
    __mouse(el, 'pointerdown', Object.assign({buttons: 1}, finger));
    var proceed = __touch(el, 'touchstart', x, y);
    __mouse(el, 'pointerup', finger);
    proceed = __touch(el, 'touchend', x, y) && proceed;
    if (!proceed) continue;
    __mouse(el, 'mousemove', at);
    if (__mouse(el, 'mousedown', Object.assign({detail: n, buttons: 1}, at))) {
      var focus = el.closest('input,textarea,select,button,a[href],[tabindex],[contenteditable]');
      if (focus) focus.focus({preventScroll: true});
      else if (__focused()) __focused().blur();
    }
    __mouse(el, 'mouseup', Object.assign({detail: n}, at));
    __mouse(el, 'click', Object.assign({detail: n}, at));
    if (n === 2) __mouse(el, 'dblclick', Object.assign({detail: 2}, at));
  }
}

// Presses a key that Safari's own server would type as a word.
function __moveKey(key) {
  if (__edit(key)) return;
  var el = __focused() || document.body, view = __view(el);
  var init = {key: key, code: key, bubbles: true, cancelable: true, composed: true};
  if (el.dispatchEvent(new KeyboardEvent('keydown', init))) {
    var page = view.innerHeight * 0.9, all = view.document.documentElement.scrollHeight;
    view.scrollBy({top: {Home: -all, End: all, PageUp: -page, PageDown: page}[key], behavior: 'instant'});
  }
  el.dispatchEvent(new KeyboardEvent('keyup', init));
}

// Presses a key that edits text. Returns false when there is nothing to edit.
function __edit(key) {
  var el = __focused();
  if (!__isTextField(el)) return false;
  var area = el.tagName === 'TEXTAREA', rich = el.isContentEditable;
  var field = !area && !rich;
  var command = {Backspace: 'delete', Delete: 'forwardDelete', Space: 'insertText',
    Enter: area ? 'insertLineBreak' : rich ? 'insertParagraph' : null}[key];
  var moves = {ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', Home: 'left', End: 'right'};
  if (!command && (!moves[key] || (field && /^Arrow(Up|Down)$/.test(key)))) return false;
  var init = {key: key === 'Space' ? ' ' : key, code: key, bubbles: true, cancelable: true, composed: true};
  if (el.dispatchEvent(new KeyboardEvent('keydown', init))) {
    if (command) el.ownerDocument.execCommand(command, false, key === 'Space' ? ' ' : undefined);
    else el.ownerDocument.getSelection().modify('move', moves[key], /^Arrow(Up|Down)$/.test(key) ? 'line' : key.indexOf('Arrow') ? 'lineboundary' : 'character');
  }
  el.dispatchEvent(new KeyboardEvent('keyup', init));
  return true;
}
`;
