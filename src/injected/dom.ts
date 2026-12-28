/**
 * Page-side helpers that treat open shadow roots and the iframes a page may
 * read as part of the page.
 */

export const DOM_SCRIPT = `
// The document of an iframe, or null when the page may not read it.
function __frameDoc(el) {
  if (el.tagName !== 'IFRAME' && el.tagName !== 'FRAME') return null;
  try {
    // For other sites this throws. contentDocument would log an error instead.
    var doc = el.contentWindow && el.contentWindow.document;
    return doc && doc.defaultView ? doc : null;
  } catch (e) {
    return null;
  }
}

// Calls visit for a document or shadow root and all those inside it, until it
// returns something.
function __eachRoot(root, visit) {
  var result = visit(root);
  if (result) return result;
  var all = root.querySelectorAll('*');
  for (var i = 0; i < all.length; i++) {
    var inner = all[i].shadowRoot || __frameDoc(all[i]);
    if (inner && (result = __eachRoot(inner, visit))) return result;
  }
  return null;
}

function __queryAll(selector) {
  var found = [];
  __eachRoot(document, function (root) {
    found.push.apply(found, root.querySelectorAll(selector));
  });
  return found;
}

function __find(uid) {
  var selector = '[data-safari-uid="' + CSS.escape(uid) + '"]';
  var el = document.querySelector(selector) || __eachRoot(document, function (root) {
    return root.querySelector(selector);
  });
  if (!el) throw new Error('No element with uid "' + uid + '" on this page. Take a new snapshot.');
  return el;
}

// The text of each document and shadow root, without iframes that are hidden.
function __texts() {
  var texts = [];
  __eachRoot(document, function (root) {
    if (root.host) {
      Array.from(root.childNodes).forEach(function (n) {
        if (n.nodeType === 3) texts.push(n.data);
        else if (n.nodeType === 1 && !/^(STYLE|SCRIPT|TEMPLATE)$/.test(n.tagName)) texts.push(n.innerText || '');
      });
      return;
    }
    if (root !== document && !root.defaultView.frameElement.getClientRects().length) return;
    var top = root.body || root.documentElement;
    if (top) texts.push(top.innerText || '');
  });
  return texts.filter(function (t) { return t.trim(); });
}

// What typing would reach.
function __focused() {
  var el = document.activeElement;
  while (el) {
    var root = el.shadowRoot || __frameDoc(el);
    if (!root || !root.activeElement) break;
    el = root.activeElement;
  }
  return el;
}

function __isFrame(el) {
  return !!el && /^I?FRAME$/.test(el.tagName);
}

function __view(el) {
  return el.ownerDocument.defaultView;
}

// Where a frame shows its content: the scale and the position of its corner.
function __frameArea(frame) {
  var r = frame.getBoundingClientRect(), style = __view(frame).getComputedStyle(frame);
  var sx = r.width / frame.offsetWidth || 1, sy = r.height / frame.offsetHeight || 1;
  return {
    sx: sx, sy: sy,
    x: r.x + (frame.clientLeft + parseFloat(style.paddingLeft)) * sx,
    y: r.y + (frame.clientTop + parseFloat(style.paddingTop)) * sy
  };
}

// Turns a rectangle in the element's own document into one in the page. Cuts
// off what the iframes around it do not show.
function __inPage(el, r) {
  var left = r.x, top = r.y, right = r.x + r.width, bottom = r.y + r.height;
  for (var view = __view(el); view !== window; view = view.parent) {
    var area = __frameArea(view.frameElement);
    left = area.x + Math.max(left, 0) * area.sx;
    top = area.y + Math.max(top, 0) * area.sy;
    right = area.x + Math.min(right, view.innerWidth) * area.sx;
    bottom = area.y + Math.min(bottom, view.innerHeight) * area.sy;
  }
  return {x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top)};
}

// The innermost element at a point of the page, and the point in its document.
function __at(x, y) {
  var root = document, el = null;
  while (root) {
    var hit = root.elementFromPoint(x, y);
    if (!hit || hit === el) break;
    el = hit;
    root = el.shadowRoot;
    var doc = __frameDoc(el);
    if (doc) {
      var area = __frameArea(el);
      x = (x - area.x) / area.sx;
      y = (y - area.y) / area.sy;
      root = doc;
    }
  }
  return {el: el, x: x, y: y};
}

// Whether an element is shown inside another one, or is that element.
function __shownIn(el, outer) {
  while (el && el !== outer) {
    var root = el.getRootNode();
    el = el.assignedSlot || el.parentElement || root.host ||
      (root.defaultView && root.defaultView !== window ? root.defaultView.frameElement : null);
  }
  return !!el;
}
`;
