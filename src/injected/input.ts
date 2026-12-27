/**
 * Page-side input helpers for the native engine, which has no WebDriver
 * actions. Uses trusted editing commands where Safari offers them.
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

function __point(el) {
  if (el.disabled) throw new Error('Element is disabled.');
  el.scrollIntoView({behavior: 'instant', block: 'center', inline: 'center'});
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
`;
