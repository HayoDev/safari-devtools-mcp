/**
 * Page-side input helpers for the native engine, which has no WebDriver
 * actions, and for iOS, where WebDriver keys enter no text. Uses trusted editing commands where Safari offers them.
 */

export const INPUT_SCRIPT = `
function __setNativeValue(el, value) {
  var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', {bubbles: true}));
}

function __fill(el, value) {
  var type = (el.type || '').toLowerCase();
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
    getSelection().selectAllChildren(el);
    document.execCommand(value ? 'insertText' : 'delete', false, value);
    return;
  }
  if (isText) {
    var before = el.value;
    el.select();
    document.execCommand(value ? 'insertText' : 'delete', false, value);
    if (el.value === before && before !== value) __setNativeValue(el, value);
  } else {
    __setNativeValue(el, value);
  }
  el.dispatchEvent(new Event('change', {bubbles: true}));
}

function __type(text) {
  var el = document.activeElement;
  if (!el || el === document.body) throw new Error('Nothing is focused. Click or fill an input first.');
  Array.from(text).forEach(function (ch) {
    var init = {key: ch, bubbles: true, cancelable: true, composed: true};
    if (el.dispatchEvent(new KeyboardEvent('keydown', init))) {
      document.execCommand(ch === '\\n' ? 'insertLineBreak' : 'insertText', false, ch);
    }
    el.dispatchEvent(new KeyboardEvent('keyup', init));
  });
}

function __combo(key, mods) {
  var el = document.activeElement || document.body;
  var init = {
    key: key,
    code: /^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : key,
    ctrlKey: mods.includes('ctrl'), shiftKey: mods.includes('shift'),
    altKey: mods.includes('alt'), metaKey: mods.includes('meta'),
    bubbles: true, cancelable: true, composed: true
  };
  var proceed = el.dispatchEvent(new KeyboardEvent('keydown', init));
  if (proceed && init.metaKey && key.toLowerCase() === 'a') document.execCommand('selectAll');
  el.dispatchEvent(new KeyboardEvent('keyup', init));
}

function __mouse(el, type, extra) {
  var r = el.getBoundingClientRect();
  var init = Object.assign({
    bubbles: true, cancelable: true, composed: true, view: window,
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
  if (!r || !r.width || !r.height) throw new Error('Element has no visible area.');
  var x = Math.min(Math.max(r.x + r.width / 2, 0), innerWidth - 1);
  var y = Math.min(Math.max(r.y + r.height / 2, 0), innerHeight - 1);
  var hit = document.elementFromPoint(x, y);
  var label = hit && hit.closest('label');
  var root = hit && hit.shadowRoot ? el.getRootNode() : null;
  if (hit && !el.contains(hit) && !hit.contains(el) && !(label && label.control === el) && !root) {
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
  var before = scrollX + ',' + scrollY;
  if (preferTop && (scrollX || scrollY)) {
    var r = el.getBoundingClientRect();
    if (r.bottom + scrollY < innerHeight && r.right + scrollX < innerWidth) {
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
  var settled = scrollX + ',' + scrollY === before ? Promise.resolve() : __drawn().then(function () { p = point(); });
  return settled.then(function () {
    return {x: Math.round(p.x), y: Math.round(p.y), scrolled: __isScrolled()};
  });
}

// The element at a point, looking into shadow roots.
function __hit(x, y) {
  var el = document.elementFromPoint(x, y), inner;
  while (el && el.shadowRoot && (inner = el.shadowRoot.elementFromPoint(x, y)) && inner !== el) el = inner;
  return el;
}

function __isFrame(el) {
  return !!el && /^I?FRAME$/.test(el.tagName);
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
  window.__safariDevToolsTap = {x: x, y: y, touches: 0, missed: 0, click: false, dblclick: false, block: false,
    until: performance.now() + __TAP_LIMIT};
  if (!window.__safariDevToolsTapInitialized) {
    window.__safariDevToolsTapInitialized = true;
    __TAP_EVENTS.forEach(function (type) {
      window.addEventListener(type, function (e) {
        var t = window.__safariDevToolsTap;
        if (!t || !e.isTrusted) return;
        var off = Math.abs(e.clientX - t.x) > 5 || Math.abs(e.clientY - t.y) > 5;
        var isClick = /click$/.test(type);
        if (!off && isClick) t[type] = true;
        // Never get in the way of a person once the tap is over.
        if (e.timeStamp > t.until) return;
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
  var el = __hit(x, y);
  // A closed shadow root may hide an iframe.
  var hidden = !!el && el.tagName.includes('-') && !el.shadowRoot;
  return __drawn().then(function () {
    return __isFrame(el) ? 'frame' : hidden ? 'hidden' : 'page';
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
  var t = new Touch({identifier: 1, target: el, clientX: x, clientY: y, pageX: x + scrollX, pageY: y + scrollY});
  var on = type === 'touchend' ? [] : [t];
  return el.dispatchEvent(new TouchEvent(type, {
    bubbles: true, cancelable: true, composed: true, view: window,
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

// What typing would reach.
function __focused() {
  var el = document.activeElement;
  while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  return el;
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

// The events of a tap, in the order Safari sends them.
function __scriptTap(x, y, twice) {
  __unshield();
  var el = __hit(x, y);
  if (!el) throw new Error('There is nothing at these coordinates.');
  if (__isFrame(el)) {
    throw new Error('An iframe cannot be tapped on a scrolled page. Open the address of the iframe with navigate_page instead.');
  }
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
      else if (document.activeElement) document.activeElement.blur();
    }
    __mouse(el, 'mouseup', Object.assign({detail: n}, at));
    __mouse(el, 'click', Object.assign({detail: n}, at));
    if (n === 2) __mouse(el, 'dblclick', Object.assign({detail: 2}, at));
  }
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
    if (command) document.execCommand(command, false, key === 'Space' ? ' ' : undefined);
    else getSelection().modify('move', moves[key], /^Arrow(Up|Down)$/.test(key) ? 'line' : key.indexOf('Arrow') ? 'lineboundary' : 'character');
  }
  el.dispatchEvent(new KeyboardEvent('keyup', init));
  return true;
}
`;
