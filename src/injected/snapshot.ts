/**
 * Injectable script for taking DOM snapshots with UIDs.
 *
 * Walks the DOM tree and builds an accessibility-like representation.
 * Each element gets a stable data-safari-uid attribute for targeting
 * by other tools (click, fill, screenshot, etc). Needs DOM_SCRIPT.
 */

export const SNAPSHOT_SCRIPT = `
function __safariDevToolsTakeSnapshot(verbose) {
  // Uids persist on elements, so they stay valid between snapshots.
  var seen = new Set();
  var INTERACTIVE = 'a,button,input,select,textarea,summary,img,video,audio,iframe,[role],[tabindex],[onclick],[contenteditable]';
  var CONTROL = 'a[href],button,input,select,textarea,summary,[onclick],[contenteditable],[tabindex="0"],[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="checkbox"],[role="switch"]';
  var focused = __focused();
  var INLINE = ['slot','b','i','em','strong','span','code','small','br','sub','sup','mark','u','s','time','abbr','kbd','q','cite','wbr','font','del','ins'];

  function getUid(el) {
    var uid = el.getAttribute('data-safari-uid');
    if (!uid || seen.has(uid)) {
      window.__safariDevToolsUid = (window.__safariDevToolsUid || 0) + 1;
      uid = 'e' + window.__safariDevToolsUid;
      el.setAttribute('data-safari-uid', uid);
    }
    seen.add(uid);
    return uid;
  }

  function clip(text) {
    text = text.replace(/\\s+/g, ' ').trim();
    return text.length > 150 ? text.substring(0, 147) + '...' : text;
  }

  // What the element shows: its shadow root, the content of its slot or its
  // iframe instead of its own children.
  function shownNodes(el) {
    if (el.shadowRoot) return Array.from(el.shadowRoot.childNodes);
    if (el.tagName === 'SLOT' && el.getRootNode().host) return el.assignedNodes({flatten: true});
    var doc = __frameDoc(el);
    if (doc) {
      // Hidden iframes hold trackers and the like.
      var r = el.getBoundingClientRect();
      var shown = r.width > 1 && r.height > 1 && styleOf(el).visibility !== 'hidden';
      return shown && doc.documentElement ? [doc.body || doc.documentElement] : [];
    }
    return Array.from(el.childNodes);
  }

  function shownElements(el) {
    return shownNodes(el).filter(function(n) { return n.nodeType === 1; });
  }

  function styleOf(el) {
    return __view(el).getComputedStyle(el);
  }

  function isInline(el) {
    return INLINE.includes(el.tagName.toLowerCase()) && !el.shadowRoot && !el.matches(INTERACTIVE) &&
      shownElements(el).every(isInline);
  }

  // Text made only of inline formatting reads as one node.
  function isTextBlock(el) {
    var elements = shownElements(el);
    return elements.length > 0 && elements.every(isInline);
  }

  function shownText(el) {
    return shownNodes(el).map(function(n) {
      if (n.nodeType === 3) return n.data;
      return n.nodeType === 1 && !shouldSkip(n) && isVisible(n) ? shownText(n) : '';
    }).join('');
  }

  // innerText leaves out what is slotted in.
  function blockText(el) {
    return el.shadowRoot || el.tagName === 'SLOT' || el.querySelector('slot') ? shownText(el) : el.innerText || '';
  }

  function ownText(el) {
    var nodes = shownNodes(el);
    var alone = !nodes.some(function(n) { return n.nodeType === 1; });
    return nodes.filter(function(n) {
      return n.nodeType === 3;
    }).map(function(n) { return n.data; }).join(alone ? '' : ' ');
  }

  function getStates(el) {
    var states = [];
    if (el.disabled) states.push('disabled');
    if (el.checked) states.push('checked');
    if (el.required) states.push('required');
    if (el === focused && el.tagName !== 'BODY') states.push('focused');
    if (el.tagName === 'DETAILS' && el.open) states.push('expanded');
    ['expanded', 'selected', 'pressed', 'checked', 'disabled', 'invalid'].forEach(function(n) {
      var v = el.getAttribute('aria-' + n);
      if (v === 'true' && !states.includes(n)) states.push(n);
      if (v === 'false' && n === 'expanded') states.push('collapsed');
    });
    if (__isFrame(el) && !__frameDoc(el)) states.push(siteOf(el) + ', not readable');
    return states;
  }

  function siteOf(frame) {
    try {
      return new URL(frame.src).host || 'sandboxed';
    } catch (e) {
      return 'sandboxed';
    }
  }

  function getRole(el) {
    // Explicit ARIA role
    var role = el.getAttribute && el.getAttribute('role');
    if (role) return role;

    // Implicit role mapping
    var tag = el.tagName.toLowerCase();
    var roleMap = {
      'a': 'link',
      'button': 'button',
      'input': getInputRole(el),
      'select': 'combobox',
      'textarea': 'textbox',
      'img': 'img',
      'h1': 'heading',
      'h2': 'heading',
      'h3': 'heading',
      'h4': 'heading',
      'h5': 'heading',
      'h6': 'heading',
      'nav': 'navigation',
      'main': 'main',
      'header': 'banner',
      'footer': 'contentinfo',
      'aside': 'complementary',
      'form': 'form',
      'table': 'table',
      'thead': 'rowgroup',
      'tbody': 'rowgroup',
      'tr': 'row',
      'th': 'columnheader',
      'td': 'cell',
      'ul': 'list',
      'ol': 'list',
      'li': 'listitem',
      'dialog': 'dialog',
      'details': 'group',
      'summary': 'button',
      'progress': 'progressbar',
      'meter': 'meter',
      'option': 'option',
      'section': 'region',
      'article': 'article',
      'video': 'video',
      'audio': 'audio',
      'iframe': 'iframe',
      'frame': 'iframe',
      'label': 'label',
      'fieldset': 'group',
      'legend': 'legend'
    };
    return roleMap[tag] || 'generic';
  }

  function getInputRole(el) {
    var type = (el.getAttribute('type') || 'text').toLowerCase();
    var map = {
      'text': 'textbox',
      'email': 'textbox',
      'password': 'textbox',
      'search': 'searchbox',
      'tel': 'textbox',
      'url': 'textbox',
      'number': 'spinbutton',
      'range': 'slider',
      'checkbox': 'checkbox',
      'radio': 'radio',
      'submit': 'button',
      'button': 'button',
      'reset': 'button',
      'file': 'button',
      'image': 'button',
      'hidden': 'none'
    };
    return map[type] || 'textbox';
  }

  function getName(el) {
    // aria-label
    var label = el.getAttribute && el.getAttribute('aria-label');
    if (label) return label;

    // aria-labelledby
    var labelledBy = el.getAttribute && el.getAttribute('aria-labelledby');
    if (labelledBy) {
      var labelEl = el.getRootNode().getElementById(labelledBy);
      if (labelEl) return labelEl.textContent.trim();
    }

    // <label> for inputs
    if (el.id) {
      var labelFor = el.getRootNode().querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (labelFor) return labelFor.textContent.trim();
    }

    if (el.tagName !== 'LABEL' && el.labels && el.labels.length) {
      return clip(el.labels[0].innerText || '');
    }

    // alt text for images
    if (el.tagName === 'IMG') return el.getAttribute('alt') || '';

    // placeholder for inputs
    if (el.tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(el.type)) {
      return el.value || el.type;
    }
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      return el.getAttribute('placeholder') || '';
    }

    // title attribute
    var title = el.getAttribute && el.getAttribute('title');
    if (title) return title;

    if (isTextBlock(el)) return clip(blockText(el));
    return clip(ownText(el));
  }

  function getValue(el) {
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      if (el.type === 'password') return el.value ? '••••' : '';
      if (el.type === 'checkbox' || el.type === 'radio') return undefined;
      if (el.type === 'submit' || el.type === 'button' || el.type === 'reset') return undefined;
      if (el.tagName === 'SELECT') {
        return Array.from(el.selectedOptions).map(function(o) { return o.text.trim(); }).join(', ');
      }
      return el.value || '';
    }
    if (el.getAttribute && el.getAttribute('aria-valuenow')) {
      return el.getAttribute('aria-valuenow');
    }
    return undefined;
  }

  function isField(el) {
    return el.tagName === 'INPUT' || el.tagName === 'SELECT';
  }

  // Custom controls often hide the real input behind a styled label.
  function isFaded(el) {
    var style = styleOf(el);
    return !isField(el) && style.display !== 'contents' && parseFloat(style.opacity) === 0;
  }

  function isVisible(el) {
    return !isFaded(el) && isRendered(el);
  }

  // Takes up space, though it may be fully transparent.
  function isRendered(el) {
    var style = styleOf(el);
    if (style.display === 'none') return false;
    if (style.display === 'contents') return true;
    if (shownElements(el).length > 0) return true;
    if (style.visibility === 'hidden') return false;
    var rect = el.getBoundingClientRect();
    return isField(el) || rect.width > 0 || rect.height > 0;
  }

  function shouldSkip(el) {
    var tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'br' || tag === 'wbr') return true;
    if (tag === 'input' && el.type === 'hidden') return true;
    if (tag === 'svg' && !el.getAttribute('aria-label') && !el.getAttribute('role')) return true;
    if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return true;
    return false;
  }

  function takesClicks(el) {
    return el.matches(CONTROL) && styleOf(el).pointerEvents !== 'none';
  }

  // Returns the nodes for an element: itself, or its children when the
  // element carries no information of its own. Of what is fully transparent,
  // only controls that still take clicks are listed.
  function walk(el, faded) {
    if (!el || !el.tagName || shouldSkip(el) || !isRendered(el)) return [];
    faded = faded || isFaded(el);
    if (faded && !takesClicks(el)) {
      return [].concat.apply([], shownElements(el).map(function(child) { return walk(child, true); }));
    }

    var role = getRole(el);
    var name = getName(el);
    var value = getValue(el);
    var states = getStates(el);
    if (faded) states.push('invisible');
    var textBlock = !verbose && !!name && isTextBlock(el);

    var children = [];
    if (!textBlock && (verbose || el.tagName !== 'SELECT')) {
      shownElements(el).forEach(function(child) {
        children = children.concat(walk(child, faded));
      });
    }

    // The field already carries its label's text as its name.
    if (!verbose && el.tagName === 'LABEL' && el.control && isVisible(el.control)) {
      return children;
    }
    if (!verbose && role === 'generic' && !name && !value && states.length === 0) {
      return children;
    }

    var node = {uid: getUid(el), role: !verbose && role === 'generic' && name ? 'text' : role, name: name, children: children};
    if (value !== undefined && value !== '') node.value = value;
    if (states.length > 0) node.states = states;
    if (/^H[1-6]$/.test(el.tagName)) node.level = Number(el.tagName[1]);

    if (verbose) {
      node.tagName = el.tagName.toLowerCase();
      var attrs = {};
      if (el.id) attrs.id = el.id;
      if (el.className && typeof el.className === 'string') attrs.class = el.className;
      if (el.getAttribute('href')) attrs.href = el.getAttribute('href');
      if (el.getAttribute('src')) attrs.src = el.getAttribute('src');
      if (el.getAttribute('type')) attrs.type = el.getAttribute('type');
      if (el.getAttribute('name')) attrs.name = el.getAttribute('name');
      if (el.getAttribute('disabled') !== null) attrs.disabled = 'true';
      if (el.getAttribute('checked') !== null) attrs.checked = 'true';
      if (el.getAttribute('aria-expanded')) attrs['aria-expanded'] = el.getAttribute('aria-expanded');
      if (el.getAttribute('aria-selected')) attrs['aria-selected'] = el.getAttribute('aria-selected');
      if (el.getAttribute('aria-pressed')) attrs['aria-pressed'] = el.getAttribute('aria-pressed');
      if (Object.keys(attrs).length > 0) node.attributes = attrs;
    }

    return [node];
  }

  var root = document.body || document.documentElement;
  return {
    uid: getUid(root),
    role: 'document',
    name: document.title || '',
    children: verbose ? walk(root, false) : [].concat.apply([], Array.from(root.children).map(function(el) { return walk(el, false); }))
  };
}
`;
