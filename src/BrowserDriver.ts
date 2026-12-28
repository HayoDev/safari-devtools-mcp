/**
 * Engine-independent browser driver.
 *
 * Tools only talk to this class. Anything that can be done with page
 * JavaScript lives here, on top of `execute()`. Engines supply the rest:
 *  - NativeDriver: Apple's `safaridriver --mcp` server (Safari 27+)
 *  - SafariDriver: Selenium WebDriver (older Safari)
 */

import {readFile, stat} from 'node:fs/promises';
import {basename, extname} from 'node:path';
import {DOM_SCRIPT} from './injected/dom.js';
import {INPUT_SCRIPT} from './injected/input.js';
import {SNAPSHOT_SCRIPT} from './injected/snapshot.js';
import type {Orientation} from './devices.js';
import type {
  ConsoleLogEntry,
  CookieEntry,
  NetworkLogEntry,
  PageInfo,
  SnapshotNode,
} from './types.js';

/** How long a page may take to give way after Safari says it navigated. */
const LEAVE_LIMIT_MS = 2000;

/** Largest file handed to the page through a script. */
export const MAX_SCRIPT_UPLOAD = 20 * 1024 * 1024;

/** Pages often check a file's type, so set it like Safari would. */
const MIME_TYPES: Record<string, string> = {
  '.csv': 'text/csv',
  '.doc': 'application/msword',
  '.docx':
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.html': 'text/html',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.json': 'application/json',
  '.md': 'text/markdown',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.webp': 'image/webp',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xml': 'text/xml',
  '.zip': 'application/zip',
};

export type EngineName = 'native' | 'webdriver';

export interface LogQuery {
  pageSize?: number;
  pageIdx?: number;
}

export interface WaitConditions {
  text?: string[];
  selector?: string;
  visible?: boolean;
  predicate?: string;
  timeout?: number;
}

/** Thrown when a JavaScript dialog blocks the page. */
export class DialogOpenError extends Error {
  constructor(readonly dialogMessage: string) {
    super(
      `A dialog is open: "${dialogMessage}". Use handle_dialog to accept or dismiss it first.`,
    );
    this.name = 'DialogOpenError';
  }
}

export const sleep = (ms: number) =>
  new Promise<void>(resolve => {
    setTimeout(resolve, ms);
  });

export function paginate<T>(items: T[], query?: LogQuery): T[] {
  if (query?.pageSize === undefined) return items;
  const start = (query.pageIdx ?? 0) * query.pageSize;
  return items.slice(start, start + query.pageSize);
}

/** Adds a scheme when one is missing, so "localhost:3000" works. */
export function normalizeUrl(url: string): string {
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(url)) return url;
  if (/^(about|data|blob|javascript|file):/i.test(url)) return url;
  const isLocal = /^(localhost|127\.|0\.0\.0\.0|\[::1\]|[^/]+\.local\b)/i.test(
    url,
  );
  return `${isLocal ? 'http' : 'https'}://${url}`;
}

const SELECT_OPTION = `
function __selectOption(select, value, label) {
  var options = Array.from(select.options);
  var option = options.find(function (o) {
    return (value !== null && o.value === value) || (label !== null && o.text.trim() === label);
  });
  if (!option) {
    throw new Error('Option not found. Available: ' + options.slice(0, 30).map(function (o) {
      return JSON.stringify(o.text.trim());
    }).join(', '));
  }
  select.selectedIndex = option.index;
  select.dispatchEvent(new Event('input', {bubbles: true}));
  select.dispatchEvent(new Event('change', {bubbles: true}));
}
`;

/** Assigns small, stable numeric ids to opaque tab handles. */
export class PageIds {
  private ids = new Map<string, number>();
  private next = 0;

  idFor(handle: string): number {
    const known = this.ids.get(handle);
    if (known !== undefined) return known;
    const id = this.next++;
    this.ids.set(handle, id);
    return id;
  }

  handleFor(pageId: number, open: string[]): string {
    const handle = open.find(h => this.idFor(h) === pageId);
    if (!handle) {
      throw new Error(
        `No page with ID ${pageId}. Call list_pages to see open pages.`,
      );
    }
    return handle;
  }
}

export abstract class BrowserDriver {
  abstract readonly engine: EngineName;

  /** Things worth telling the agent about the current action. */
  protected notes: string[] = [];

  /** Whether getConsoleLogs() starts over when the page changes. */
  protected readonly consolePerPage: boolean = false;

  // ---- Engine primitives ----

  /** Run a function body in the page. `arguments` holds `args`. */
  abstract execute<T>(script: string, ...args: unknown[]): Promise<T>;

  protected abstract loadUrl(url: string): Promise<void>;
  protected abstract setWindowSize(
    width: number,
    height: number,
  ): Promise<void>;
  protected abstract tabHandles(): Promise<string[]>;
  /** The message of the open dialog, or null when there is none. */
  protected abstract openDialogMessage(): Promise<string | null>;

  abstract goBack(): Promise<void>;
  abstract goForward(): Promise<void>;
  abstract reload(): Promise<void>;

  abstract getConsoleLogs(): Promise<ConsoleLogEntry[]>;
  abstract clearConsoleLogs(): Promise<void>;
  abstract getNetworkLogs(): Promise<NetworkLogEntry[]>;
  abstract getNetworkRequest(reqid: number): Promise<NetworkLogEntry | null>;
  abstract clearNetworkLogs(): Promise<void>;

  /** Returns base64 encoded PNG data. */
  abstract takeScreenshot(options?: {fullPage?: boolean}): Promise<string>;
  abstract takeElementScreenshot(uid: string): Promise<string>;

  /**
   * Screenshot pixels per CSS pixel. iOS zooms out of pages that are wider
   * than the screen, which leaves fewer. Asks a media query, because emulation
   * replaces window.devicePixelRatio.
   */
  async pixelRatio(): Promise<number> {
    return this.execute<number>(
      `var ratio = [3, 2].find(function (n) {
        return matchMedia('(-webkit-min-device-pixel-ratio: ' + n + ')').matches;
      }) || 1;
      return ratio * Math.min(1, visualViewport.scale);`,
    );
  }

  abstract clickElement(uid: string, dblClick?: boolean): Promise<void>;
  abstract clickAtCoordinates(
    x: number,
    y: number,
    dblClick?: boolean,
  ): Promise<void>;
  abstract rightClick(uid: string): Promise<void>;
  abstract hoverElement(uid: string): Promise<void>;
  abstract fillElement(uid: string, value: string): Promise<void>;
  abstract typeText(text: string, submitKey?: string): Promise<void>;
  abstract pressKey(key: string): Promise<void>;
  abstract dragElement(fromUid: string, toUid: string): Promise<void>;
  abstract handleDialog(accept: boolean, promptText?: string): Promise<void>;

  abstract listPages(): Promise<PageInfo[]>;
  abstract selectPage(pageId: number): Promise<void>;
  abstract newPage(url: string): Promise<void>;
  abstract closePage(pageId: number): Promise<void>;

  /** Adds a caveat about cookies this engine cannot see, if any. */
  abstract readonly cookieCaveat: string | null;
  abstract getCookies(): Promise<CookieEntry[]>;
  abstract setCookie(cookie: CookieEntry): Promise<void>;
  abstract deleteCookie(name: string): Promise<void>;
  abstract deleteAllCookies(): Promise<void>;

  abstract close(): Promise<void>;

  // ---- Scripts ----

  /** Evaluate an expression and return its value. */
  async runScript<T = unknown>(expression: string): Promise<T> {
    return this.execute<T>(`return ${expression}`);
  }

  /** Turns the device and describes the result. */
  async turn(_orientation: Orientation): Promise<string> {
    throw new Error(
      'A Mac cannot be turned. Select an iPhone or iPad first, or use resize_page.',
    );
  }

  /** Runs a script that uses the page-side input helpers. */
  protected async input<T = void>(
    body: string,
    ...args: unknown[]
  ): Promise<T> {
    return this.execute<T>(`${DOM_SCRIPT}${INPUT_SCRIPT}\n${body}`, ...args);
  }

  /** Fills an element through page scripts. */
  protected async fillByScript(uid: string, value: string): Promise<void> {
    const isSelect = await this.execute<boolean>(
      `${DOM_SCRIPT}return __find(arguments[0]).tagName === 'SELECT';`,
      uid,
    );
    if (isSelect) {
      await this.selectOption(uid, value, value);
      return;
    }
    await this.input('__fill(__find(arguments[0]), arguments[1]);', uid, value);
  }

  /** Sends a key combination as page events. */
  protected async comboByScript(
    key: string,
    modifiers: string[],
  ): Promise<void> {
    await this.input('__combo(arguments[0], arguments[1]);', key, modifiers);
    this.notes.push(
      'Key combinations are sent as page events. Page handlers see them, but built-in browser shortcuts do not run.',
    );
  }

  /** Where to click an element. Fails when it is covered or has no size. */
  protected async pointOf(uid: string): Promise<{x: number; y: number}> {
    return this.input('return __point(__find(arguments[0]));', uid);
  }

  async evaluateScript(fn: string, uids: string[] = []): Promise<string> {
    const result = await this.execute<string | null>(
      `${DOM_SCRIPT}
      var els = Array.prototype.slice.call(arguments).map(__find);
      return JSON.stringify(await (${fn}\n).apply(null, els));`,
      ...uids,
    );
    return result ?? 'undefined';
  }

  // ---- Navigation ----

  async navigate(url: string): Promise<void> {
    const target = normalizeUrl(url);
    const mark = `l${Date.now()}${Math.random()}`;
    const from = await this.execute<string>(
      'window.__safariDevToolsLeaving = arguments[0]; return location.href;',
      mark,
    ).catch(() => '');
    await this.loadUrl(target);
    await this.checkLoaded(target, from, mark);
    await this.waitForQuietDom();
  }

  /** Safari does not say when a page could not load, so look at the result. */
  private async checkLoaded(
    target: string,
    from: string,
    mark: string,
  ): Promise<void> {
    const end = Date.now() + LEAVE_LIMIT_MS;
    for (;;) {
      const page = await this.execute<{
        same: boolean;
        back: boolean;
        url: string;
        title: string;
      }>(
        `var load = performance.getEntriesByType('navigation')[0];
        var same = window.__safariDevToolsLeaving === arguments[0];
        return {
          same: same,
          back: !same && !!load && load.type === 'back_forward',
          url: location.href,
          title: document.title
        };`,
        mark,
      ).catch(() => null);
      // A dialog is open, or the page is still changing.
      if (!page) return;
      const isErrorPage =
        page.url.startsWith('safari-resource:') ||
        (page.url.startsWith('data:') && !target.startsWith('data:'));
      if (isErrorPage) {
        throw new Error(
          `Safari could not open ${target}: ${page.title}. Check the address and that the server is running.`,
        );
      }
      // Going to another part of the same page does not load it again.
      const [address, part] = target.split('#');
      const moved = part !== undefined && page.url.split('#')[0] === address;
      if (moved) return;
      // When Safari refuses an address on iOS, it shows an empty page for a
      // moment and then goes back.
      const isBlank = page.url === 'about:blank' && target !== 'about:blank';
      const isBack = page.back && page.url === from;
      if (!page.same && !isBlank && !isBack) return;
      if (isBack || Date.now() > end) {
        throw new Error(
          `Safari could not open ${target}. The server may not be running, or it sent no page, for example a download. The page is still ${page.url}.`,
        );
      }
      await sleep(50);
    }
  }

  async getCurrentUrl(): Promise<string> {
    return this.execute<string>('return location.href;');
  }

  /**
   * Resolves once no nodes were added or removed for a moment, and iframes that
   * started to load have loaded.
   */
  protected async waitForQuietDom(quiet = 60, max = 600): Promise<void> {
    try {
      await this.execute(
        `${DOM_SCRIPT}
        var quiet = arguments[0], max = arguments[1];
        return new Promise(function (resolve) {
          var observer, start = performance.now();
          function done() {
            // A download looks like an iframe that never loads.
            var loading = performance.now() - start < 3000 &&
              Array.from(window.__safariDevToolsFrames || []).some(function (f) { return f.isConnected; });
            if (loading) return void setTimeout(done, quiet);
            observer.disconnect();
            resolve(true);
          }
          var timer = setTimeout(done, quiet);
          observer = new MutationObserver(function () {
            clearTimeout(timer);
            timer = setTimeout(done, quiet);
          });
          __eachRoot(document, function (root) {
            observer.observe(root, {childList: true, subtree: true});
          });
          setTimeout(done, max);
        });`,
        quiet,
        max,
      );
    } catch (error) {
      if (error instanceof DialogOpenError) throw error;
      // The page navigated away while we were watching it.
    }
  }

  /** Marks the current document so a navigation can be detected. */
  protected async markDocument(): Promise<string> {
    const mark = `m${Date.now()}${Math.random()}`;
    await this.execute(
      `${DOM_SCRIPT}
      window.__safariDevToolsMark = arguments[0];
      window.__safariDevToolsUnloading = false;
      window.addEventListener('beforeunload', function () {
        window.__safariDevToolsUnloading = true;
      }, {once: true});
      // Iframes that are loading another page.
      var loading = window.__safariDevToolsFrames = new Set();
      __queryAll('iframe,frame').filter(__frameDoc).forEach(function (frame) {
        frame.contentWindow.addEventListener('beforeunload', function () {
          loading.add(frame);
          frame.addEventListener('load', function () { loading.delete(frame); }, {once: true});
        }, {once: true});
      });`,
      mark,
    );
    return mark;
  }

  /**
   * Waits until the page is usable after an action. When the action started a
   * navigation, waits for the new document to load.
   * @param startWithin how long a navigation may take to start
   */
  protected async settle(
    mark: string,
    startWithin = 0,
    timeout = 10000,
  ): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try {
        const state = await this.execute<{
          same: boolean;
          unloading: boolean;
          ready: boolean;
        }>(
          `return {
            same: window.__safariDevToolsMark === arguments[0],
            unloading: !!window.__safariDevToolsUnloading,
            ready: document.readyState === 'complete'
          };`,
          mark,
        );
        const waitingToStart = Date.now() - start < startWithin;
        if (state.same && !state.unloading && !waitingToStart) break;
        if (!state.same && state.ready) break;
      } catch (error) {
        if (error instanceof DialogOpenError) throw error;
        // Between documents: try again.
      }
      await sleep(25);
    }
    await this.waitForQuietDom();
  }

  /** Starts watching for the event an input action should cause. */
  protected async expectEvent(type: string): Promise<void> {
    await this.execute(
      `${DOM_SCRIPT}
      window.__safariDevToolsLanded = false;
      // One function, so that waiting again does not add another listener.
      window.__safariDevToolsLand = window.__safariDevToolsLand || function () {
        window.__safariDevToolsLanded = true;
      };
      var type = arguments[0];
      __eachRoot(document, function (root) {
        if (root.host) return;
        root.defaultView.addEventListener(type, window.__safariDevToolsLand, {capture: true, once: true});
      });`,
      type,
    );
  }

  /** Resolves once the page has seen the event, or after `timeout`. */
  protected async eventLanded(
    timeout: number,
    signal?: AbortSignal,
  ): Promise<void> {
    const start = Date.now();
    while (!signal?.aborted && Date.now() - start < timeout) {
      await sleep(10);
      try {
        const landed = await this.execute<boolean | null>(
          'return window.__safariDevToolsLanded ?? null;',
        );
        // null: the event already took us to a new document.
        if (landed !== false) return;
      } catch (error) {
        if (error instanceof DialogOpenError) throw error;
        return;
      }
    }
  }

  /** Runs an action and describes what it changed besides the DOM. */
  async withEffects(action: () => Promise<void>): Promise<string[]> {
    this.notes = [];
    const url = await this.getCurrentUrl();
    const tabs = await this.tabHandles();
    const errors = await this.countConsoleErrors();
    const mark = await this.markDocument();

    try {
      await action();
      await this.settle(mark);
    } catch (error) {
      if (!(error instanceof DialogOpenError)) throw error;
    }

    const dialog = await this.openDialogMessage();
    if (dialog !== null) {
      this.notes.push(
        `A dialog opened: "${dialog}". Use handle_dialog to continue.`,
      );
      return this.notes;
    }

    const newUrl = await this.getCurrentUrl();
    if (newUrl !== url) this.notes.push(`Page is now ${newUrl}`);

    const opened = (await this.tabHandles()).length - tabs.length;
    if (opened > 0) {
      await this.keepPageVisible();
      this.notes.push(
        `${opened} new page${opened > 1 ? 's' : ''} opened. Use list_pages and select_page to switch.`,
      );
    }

    const startedOver =
      this.consolePerPage &&
      (await this.execute<boolean>(
        'return window.__safariDevToolsMark !== arguments[0];',
        mark,
      ));
    const newErrors =
      (await this.countConsoleErrors()) - (startedOver ? 0 : errors);
    if (newErrors > 0) {
      this.notes.push(
        `${newErrors} new console error${newErrors > 1 ? 's' : ''}. Use list_console_messages with types=["error"].`,
      );
    }
    return this.notes;
  }

  /** Called when the page opened another one, which may now cover it. */
  protected async keepPageVisible(): Promise<void> {}

  private async countConsoleErrors(): Promise<number> {
    const logs = await this.getConsoleLogs();
    return logs.filter(l => l.level === 'error').length;
  }

  async getConsoleMessage(msgid: number): Promise<ConsoleLogEntry | null> {
    const logs = await this.getConsoleLogs();
    return logs.find(l => l.msgid === msgid) ?? null;
  }

  // ---- DOM ----

  async takeSnapshot(verbose = false): Promise<SnapshotNode> {
    return this.execute<SnapshotNode>(
      `${DOM_SCRIPT}${SNAPSHOT_SCRIPT}\nreturn __safariDevToolsTakeSnapshot(arguments[0]);`,
      verbose,
    );
  }

  async selectOption(
    uid: string,
    value?: string,
    label?: string,
  ): Promise<void> {
    if (value === undefined && label === undefined) {
      throw new Error('Provide a value or a label.');
    }
    await this.execute(
      `${DOM_SCRIPT}${SELECT_OPTION}
      var select = __find(arguments[0]);
      if (select.tagName !== 'SELECT') throw new Error('Element is not a <select>');
      __selectOption(select, arguments[1], arguments[2]);`,
      uid,
      value ?? null,
      label ?? null,
    );
  }

  /**
   * Gives a file input the file's contents directly. Selecting it by path
   * can leave the page with a file that Safari may not read.
   */
  async uploadFile(uid: string, filePath: string): Promise<void> {
    const {size} = await stat(filePath);
    if (size > MAX_SCRIPT_UPLOAD) {
      throw new Error(
        `File is too large to upload: the limit is ${MAX_SCRIPT_UPLOAD / 1024 / 1024} MB.`,
      );
    }
    await this.execute(
      `${DOM_SCRIPT}
      var el = __find(arguments[0]);
      if (el.tagName !== 'INPUT' || el.type !== 'file') throw new Error('Element is not a file input.');
      if (el.disabled) throw new Error('Element is disabled.');
      var bytes = Uint8Array.from(atob(arguments[3]), function (c) { return c.charCodeAt(0); });
      var view = __view(el), data = new view.DataTransfer();
      data.items.add(new view.File([bytes], arguments[1], {type: arguments[2]}));
      el.files = data.files;
      el.dispatchEvent(new Event('input', {bubbles: true}));
      el.dispatchEvent(new Event('change', {bubbles: true}));`,
      uid,
      basename(filePath),
      MIME_TYPES[extname(filePath).toLowerCase()] ?? '',
      await readFile(filePath, 'base64'),
    );
  }

  async getComputedStyle(
    uid: string,
    properties: string[],
  ): Promise<Record<string, string>> {
    return this.execute<Record<string, string>>(
      `${DOM_SCRIPT}
      var el = __find(arguments[0]), cs = __view(el).getComputedStyle(el);
      var result = {};
      arguments[1].forEach(function (p) { result[p] = cs.getPropertyValue(p); });
      return result;`,
      uid,
      properties,
    );
  }

  // ---- Page content ----

  async getPageContent(): Promise<{title: string; url: string; text: string}> {
    return this.execute(
      `${DOM_SCRIPT}
      var t = __texts().join('\\n');
      return {
        title: document.title,
        url: location.href,
        text: t.length > 10000 ? t.substring(0, 10000) + '... [truncated]' : t
      };`,
    );
  }

  async getHtmlSource(): Promise<string> {
    return this.execute<string>('return document.documentElement.outerHTML;');
  }

  async extractLinks(): Promise<{href: string; text: string; rel: string}[]> {
    return this.execute(
      `${DOM_SCRIPT}
      return __queryAll('a[href]').map(function (a) {
        return {
          href: a.href,
          text: (a.textContent || '').trim().substring(0, 200),
          rel: a.getAttribute('rel') || ''
        };
      });`,
    );
  }

  async extractMeta(): Promise<{name: string; content: string}[]> {
    return this.execute(
      `return Array.from(document.querySelectorAll('meta[name], meta[property]')).map(function (m) {
        return {
          name: m.getAttribute('name') || m.getAttribute('property') || '',
          content: m.getAttribute('content') || ''
        };
      });`,
    );
  }

  // ---- Scroll ----

  async scroll(direction: string, amount: number): Promise<void> {
    const horizontal = direction === 'left' || direction === 'right';
    const delta = direction === 'up' || direction === 'left' ? -amount : amount;
    await this.execute(
      'window.scrollBy({left: arguments[0], top: arguments[1], behavior: "instant"});',
      horizontal ? delta : 0,
      horizontal ? 0 : delta,
    );
  }

  async scrollToElement(uid: string): Promise<void> {
    await this.execute(
      `${DOM_SCRIPT}
      __find(arguments[0]).scrollIntoView({behavior: 'instant', block: 'center'});`,
      uid,
    );
  }

  // ---- Window ----

  /** Resizes so the page itself gets the size, not the window around it. */
  async resizePage(
    width: number,
    height: number,
  ): Promise<{width: number; height: number}> {
    const inner = await this.measurePage();
    if (inner.width === width && inner.height === height) return inner;

    const first = await this.applyWindowSize(width, height, width, height);
    if (first.width === width && first.height === height) return first;
    return this.applyWindowSize(
      width + (width - first.width),
      height + (height - first.height),
      width,
      height,
    );
  }

  private async measurePage(): Promise<{
    width: number;
    height: number;
    outerWidth: number;
    outerHeight: number;
  }> {
    return this.execute(
      `return {
        width: innerWidth, height: innerHeight,
        outerWidth: outerWidth, outerHeight: outerHeight
      };`,
    );
  }

  /**
   * Sets the window size and measures the page once it has followed. Safari
   * reports the new window size a moment before the page is laid out again.
   */
  private async applyWindowSize(
    outerWidth: number,
    outerHeight: number,
    targetWidth: number,
    targetHeight: number,
  ): Promise<{width: number; height: number}> {
    await this.setWindowSize(outerWidth, outerHeight);
    const start = Date.now();
    let last = '';
    let stableSince = start;
    for (;;) {
      const now = Date.now();
      const {width, height, ...outer} = await this.measurePage();
      if (width === targetWidth && height === targetHeight) {
        return {width, height};
      }
      const size = `${width}x${height}`;
      if (size !== last) {
        last = size;
        stableSince = now;
      }
      const followed =
        outer.outerWidth === outerWidth &&
        outer.outerHeight === outerHeight &&
        width === outerWidth;
      // Safari may refuse the size, for example when the screen is smaller.
      if ((followed && now - stableSince > 100) || now - start > 1500) {
        return {width, height};
      }
      await sleep(25);
    }
  }

  // ---- Wait ----

  /** Waits for the first condition given and describes what matched. */
  async waitFor(conditions: WaitConditions): Promise<string> {
    const {text, selector, visible = false, predicate} = conditions;
    const timeout = conditions.timeout ?? 30000;
    const start = Date.now();

    for (;;) {
      let matched: string | null = null;
      try {
        matched = await this.execute<string | null>(
          `${DOM_SCRIPT}
          var texts = arguments[0], selector = arguments[1], visible = arguments[2];
          if (texts) {
            var body = __texts().join('\\n');
            var hit = texts.find(function (t) { return body.includes(t); });
            return hit === undefined ? null : 'Text "' + hit + '" found.';
          }
          if (selector) {
            var ok = __queryAll(selector).some(function (el) {
              if (!visible) return true;
              var s = __view(el).getComputedStyle(el), r = el.getBoundingClientRect();
              return s.visibility !== 'hidden' && s.opacity !== '0' && r.width > 0 && r.height > 0;
            });
            return ok ? 'Selector "' + selector + '" ' + (visible ? 'is visible.' : 'found.') : null;
          }
          ${predicate ? `try { return (${predicate}\n) ? 'Predicate condition met.' : null; } catch (e) { return null; }` : 'return null;'}`,
          text && text.length > 0 ? text : null,
          selector ?? null,
          visible,
        );
      } catch (error) {
        if (error instanceof DialogOpenError) throw error;
        const message = error instanceof Error ? error.message : String(error);
        if (/syntax|selector|pattern/i.test(message)) throw error;
        // Page is navigating: keep waiting.
      }
      if (matched) return matched;
      if (Date.now() - start >= timeout) {
        const what = text?.length
          ? `text ${JSON.stringify(text)}`
          : selector
            ? `selector "${selector}" to be ${visible ? 'visible' : 'present'}`
            : 'predicate to be truthy';
        throw new Error(`Timeout waiting for ${what} after ${timeout}ms`);
      }
      await sleep(100);
    }
  }

  // ---- Storage ----

  async getStorage(
    type: string,
    key?: string,
  ): Promise<string | Record<string, string> | null> {
    return this.execute(
      `var storage = window[arguments[0]], key = arguments[1];
      if (key !== null) return storage.getItem(key);
      var entries = {};
      for (var i = 0; i < storage.length; i++) {
        entries[storage.key(i)] = storage.getItem(storage.key(i));
      }
      return entries;`,
      type,
      key ?? null,
    );
  }

  async setStorage(type: string, key: string, value: string): Promise<void> {
    await this.execute(
      'window[arguments[0]].setItem(arguments[1], arguments[2]);',
      type,
      key,
      value,
    );
  }

  async deleteStorage(type: string, key: string): Promise<void> {
    await this.execute(
      'window[arguments[0]].removeItem(arguments[1]);',
      type,
      key,
    );
  }

  async clearStorage(type: string): Promise<void> {
    await this.execute('window[arguments[0]].clear();', type);
  }
}
