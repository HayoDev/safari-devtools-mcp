/**
 * Driver for Safari 27+, built on Apple's own MCP server
 * (`safaridriver --mcp`). See docs/design/2026-12-27-native-engine.md for the
 * observed behaviour this code depends on.
 */

import {execFile} from 'node:child_process';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {CallToolResultSchema} from '@modelcontextprotocol/sdk/types.js';
import {
  BrowserDriver,
  DialogOpenError,
  FIND_ELEMENT,
  PageIds,
  sleep,
} from '../BrowserDriver.js';
import {INPUT_SCRIPT} from '../injected/input.js';
import {NETWORK_CAPTURE_SCRIPT} from '../injected/network.js';
import type {
  ConsoleLogEntry,
  CookieEntry,
  NetworkLogEntry,
  PageInfo,
} from '../types.js';
import {VERSION} from '../version.js';
import {
  cleanError,
  consoleSchema,
  dialogsSchema,
  interactionSchema,
  requestDetailSchema,
  requestListSchema,
  tabListSchema,
  toConsoleEntry,
  toNetworkEntry,
  type NativeRequest,
  type PageTiming,
} from './protocol.js';

const run = promisify(execFile);

const SETUP_HELP =
  'Check that Safari > Settings > Developer > "Allow remote automation and external agents" is on, or run "safaridriver --enable". ' +
  'To use the older engine instead, start this server with --engine webdriver.';

const MAX_CONSOLE_ENTRIES = 1000;

/** Named keys Safari's server presses as keys rather than typing. */
const KEY_NAMES: Record<string, string> = {
  enter: 'Enter',
  return: 'Enter',
  tab: 'Tab',
  escape: 'Escape',
  esc: 'Escape',
  backspace: 'Backspace',
  delete: 'Delete',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  space: 'Space',
};

const MODIFIERS: Record<string, string> = {
  control: 'ctrl',
  ctrl: 'ctrl',
  shift: 'shift',
  alt: 'alt',
  option: 'alt',
  meta: 'meta',
  command: 'meta',
  cmd: 'meta',
};

interface Interaction {
  type: 'click' | 'hover' | 'keyPress';
  point?: {x: number; y: number};
  value?: string;
}

const LANDING_EVENT: Record<Interaction['type'], string> = {
  click: 'click',
  hover: 'mousemove',
  keyPress: 'keyup',
};

export class NativeDriver extends BrowserDriver {
  readonly engine = 'native';
  readonly cookieCaveat =
    'HttpOnly cookies are not visible to this engine, and cookie attributes are not reported.';

  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;
  private currentTab: string | null = null;
  private primedTabs = new Set<string>();
  private pageIds = new PageIds();
  private consoleLogs: ConsoleLogEntry[] = [];
  private nextMsgId = 0;
  private requestIds: string[] = [];

  // ---- Connection ----

  private async connect(): Promise<Client> {
    if (this.client) return this.client;
    this.connecting ??= this.openClient().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async openClient(): Promise<Client> {
    const client = new Client({name: 'safari-devtools-mcp', version: VERSION});
    const transport = new StdioClientTransport({
      command: 'safaridriver',
      args: ['--mcp'],
      stderr: 'ignore',
    });
    client.onclose = () => {
      if (this.client === client) this.reset();
    };
    try {
      await client.connect(transport, {timeout: 10000});
    } catch (error) {
      await client.close().catch(() => undefined);
      throw new Error(
        `Could not start Safari's automation server: ${messageOf(error)}. ${SETUP_HELP}`,
        {cause: error},
      );
    }
    this.client = client;
    return client;
  }

  private reset(): void {
    this.client = null;
    this.currentTab = null;
    this.primedTabs.clear();
    this.consoleLogs = [];
    this.requestIds = [];
  }

  /** Call one of Safari's own tools and return its text. */
  private async call(
    name: string,
    args: Record<string, unknown> = {},
    timeout = 30000,
  ): Promise<string> {
    const client = await this.connect();
    const result = CallToolResultSchema.parse(
      await client.callTool({name, arguments: args}, undefined, {timeout}),
    );
    const text = result.content
      .map(c => (c.type === 'text' ? c.text : ''))
      .join('');
    if (result.isError) throw new Error(cleanError(text));
    return text;
  }

  /**
   * Reads console or network data. Safari suspends a tab after a few idle
   * seconds, and these calls then stall for 10 s each. Any script wakes it.
   */
  private async inspect(
    name: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    await this.unlessDialog(
      this.call('evaluate_javascript', {expression: 'return 1'}),
    ).catch(error => {
      // A dialog blocks scripts, but the logs can still be read.
      if (!(error instanceof DialogOpenError)) throw error;
    });
    return this.call(name, args);
  }

  // ---- Tabs ----

  private async tabs(): Promise<{handle: string; url: string}[]> {
    return tabListSchema.parse(JSON.parse(await this.call('list_tabs')));
  }

  protected async tabHandles(): Promise<string[]> {
    return (await this.tabs()).map(t => t.handle);
  }

  private async openTab(): Promise<string> {
    let text: string;
    try {
      text = await this.call('create_tab', {}, 45000);
    } catch (error) {
      throw new Error(
        `Could not open an automation window in Safari: ${messageOf(error)}. ${SETUP_HELP}`,
        {cause: error},
      );
    }
    const handle = /page-[0-9A-Fa-f-]{36}/.exec(text)?.[0];
    if (!handle) throw new Error(`Unexpected reply from Safari: ${text}`);
    await this.showTab(handle);
    return handle;
  }

  /**
   * Brings a tab to the front and makes it current. Safari opens tabs in the
   * background, where it suspends them, slows timers and skips layout.
   */
  private async showTab(handle: string): Promise<void> {
    await this.call('switch_tab', {handle});
    await this.useTab(handle);
  }

  protected async keepPageVisible(): Promise<void> {
    if (this.currentTab) await this.showTab(this.currentTab);
  }

  /** Makes a tab current. Recording only starts once logs are requested. */
  private async useTab(handle: string): Promise<void> {
    if (this.currentTab !== handle) {
      this.currentTab = handle;
      this.consoleLogs = [];
      this.requestIds = [];
    }
    if (this.primedTabs.has(handle)) return;
    await this.inspect('list_network_requests', {clear: false});
    this.primedTabs.add(handle);
  }

  private async ensureTab(): Promise<string> {
    await this.connect();
    if (this.currentTab) {
      const open = await this.tabHandles();
      if (open.includes(this.currentTab)) {
        // Retries recording if it could not start earlier.
        await this.useTab(this.currentTab);
        return this.currentTab;
      }
      const [other] = open;
      if (other) {
        await this.showTab(other);
        return other;
      }
      this.currentTab = null;
    }
    return this.openTab();
  }

  async listPages(): Promise<PageInfo[]> {
    const current = await this.ensureTab();
    const title = await this.execute<string>('return document.title;').catch(
      () => '',
    );
    return (await this.tabs()).map(t => ({
      pageId: this.pageIds.idFor(t.handle),
      url: t.url,
      title: t.handle === current ? title : '',
      isSelected: t.handle === current,
    }));
  }

  async selectPage(pageId: number): Promise<void> {
    await this.ensureTab();
    const handle = this.pageIds.handleFor(pageId, await this.tabHandles());
    await this.showTab(handle);
  }

  async newPage(url: string): Promise<void> {
    await this.connect();
    await this.openTab();
    await this.navigate(url);
  }

  async closePage(pageId: number): Promise<void> {
    await this.ensureTab();
    const open = await this.tabHandles();
    const handle = this.pageIds.handleFor(pageId, open);
    if (open.length === 1) {
      throw new Error('The last open page cannot be closed.');
    }
    await this.call('close_tab', {handle});
    this.primedTabs.delete(handle);
    await this.showTab(await this.ensureTab());
  }

  // ---- Dialogs ----

  protected async openDialogMessage(): Promise<string | null> {
    const text = await this.call('browser_dialogs', {action: 'list'});
    return dialogsSchema.parse(JSON.parse(text)).dialogs[0]?.message ?? null;
  }

  /** Rejects instead of hanging when a dialog blocks the call. */
  private async unlessDialog<T>(pending: Promise<T>): Promise<T> {
    let finished = false;
    const watch = async (): Promise<never> => {
      for (;;) {
        await sleep(200);
        if (finished) return new Promise<never>(() => undefined);
        const message = await this.openDialogMessage();
        if (message !== null) throw new DialogOpenError(message);
      }
    };
    pending.catch(() => undefined);
    try {
      return await Promise.race([pending, watch()]);
    } finally {
      finished = true;
    }
  }

  async handleDialog(accept: boolean, promptText?: string): Promise<void> {
    if ((await this.openDialogMessage()) === null) {
      throw new Error('No open dialog found.');
    }
    await this.call('browser_dialogs', {
      action: accept ? 'respond' : 'dismiss',
      ...(accept && promptText !== undefined ? {inputText: promptText} : {}),
    });
  }

  // ---- Scripts ----

  async execute<T>(script: string, ...args: unknown[]): Promise<T> {
    await this.ensureTab();
    // Safari expands $uid(N) macros, so keep them out of argument data.
    const data = JSON.stringify(args).replaceAll('$uid(', '\\u0024uid(');
    const text = await this.unlessDialog(
      this.call(
        'evaluate_javascript',
        {
          expression: `return await (async function () {\n${script}\n}).apply(window, ${data});`,
        },
        60000,
      ),
    );
    return JSON.parse(text);
  }

  private async input(body: string, ...args: unknown[]): Promise<void> {
    await this.execute(`${FIND_ELEMENT}${INPUT_SCRIPT}\n${body}`, ...args);
  }

  // ---- Navigation ----

  protected async loadUrl(url: string): Promise<void> {
    await this.ensureTab();
    await this.clearConsoleLogs();
    await this.clearNetworkLogs();
    await this.unlessDialog(this.call('navigate_to_url', {url}, 60000));
    await this.captureRequestBodies();
  }

  protected async settle(
    mark: string,
    startWithin?: number,
    timeout?: number,
  ): Promise<void> {
    await super.settle(mark, startWithin, timeout);
    await this.captureRequestBodies();
  }

  /** Safari records everything about a request except the body it sent. */
  private async captureRequestBodies(): Promise<void> {
    await this.execute(NETWORK_CAPTURE_SCRIPT);
  }

  private async sentBodies(url: string, method: string): Promise<string[]> {
    return this.execute<string[]>(
      `var url = arguments[0], method = arguments[1];
      return (window.__safariDevToolsNetworkLogs || [])
        .filter(function (l) {
          return l.url === url && l.method.toUpperCase() === method && l.status !== 0;
        })
        .map(function (l) { return l.requestBody || ''; });`,
      url,
      method,
    );
  }

  private async navigateByScript(script: string): Promise<void> {
    const url = await this.getCurrentUrl();
    const mark = await this.markDocument();
    await this.execute(`setTimeout(function () { ${script} }, 0);`);
    const start = Date.now();
    while (Date.now() - start < 1500) {
      await sleep(25);
      const state = await this.execute<{
        mark?: string;
        url: string;
        un: boolean;
      }>(
        'return {mark: window.__safariDevToolsMark, url: location.href, un: !!window.__safariDevToolsUnloading};',
      ).catch(() => null);
      if (!state || state.un || state.mark !== mark || state.url !== url) {
        await this.settle(mark, 0, 30000);
        return;
      }
    }
    throw new Error('Nothing to navigate to: the page did not change.');
  }

  async goBack(): Promise<void> {
    await this.navigateByScript('history.back();');
  }

  async goForward(): Promise<void> {
    await this.navigateByScript('history.forward();');
  }

  async reload(): Promise<void> {
    await this.clearConsoleLogs();
    await this.clearNetworkLogs();
    await this.navigateByScript('location.reload();');
  }

  protected async setWindowSize(width: number, height: number): Promise<void> {
    await this.ensureTab();
    await this.call('set_viewport_size', {
      width: Math.round(width),
      height: Math.round(height),
    });
  }

  // ---- Console ----

  async getConsoleLogs(): Promise<ConsoleLogEntry[]> {
    await this.ensureTab();
    const text = await this.inspect('browser_console_messages', {
      clear: true,
      limit: 500,
    });
    for (const entry of consoleSchema.parse(JSON.parse(text))) {
      this.consoleLogs.push(toConsoleEntry(entry, this.nextMsgId++));
    }
    this.consoleLogs = this.consoleLogs.slice(-MAX_CONSOLE_ENTRIES);
    return this.consoleLogs;
  }

  async clearConsoleLogs(): Promise<void> {
    await this.getConsoleLogs();
    this.consoleLogs = [];
  }

  // ---- Network ----

  private async requests(): Promise<NativeRequest[]> {
    await this.ensureTab();
    const text = await this.inspect('list_network_requests', {clear: false});
    return requestListSchema.parse(JSON.parse(text)).requests;
  }

  private reqidFor(requestId: string): number {
    const known = this.requestIds.indexOf(requestId);
    return known >= 0 ? known : this.requestIds.push(requestId) - 1;
  }

  private async pageTimings(): Promise<Map<string, PageTiming>> {
    const timings = await this.execute<PageTiming[]>(
      `return performance.getEntriesByType('navigation')
        .concat(performance.getEntriesByType('resource'))
        .map(function (e) {
          return {url: e.name, duration: e.duration, initiator: e.initiatorType};
        });`,
    ).catch(() => []);
    return new Map(timings.map(t => [t.url, t]));
  }

  async getNetworkLogs(): Promise<NetworkLogEntry[]> {
    const requests = await this.requests();
    const timings = await this.pageTimings();
    return requests.map(r =>
      toNetworkEntry(r, this.reqidFor(r.request_id), timings.get(r.url)),
    );
  }

  async getNetworkRequest(reqid: number): Promise<NetworkLogEntry | null> {
    const logs = await this.getNetworkLogs();
    const summary = logs.find(r => r.reqid === reqid);
    const requestId = this.requestIds[reqid];
    if (!summary || requestId === undefined) return null;

    // Both lists end with the latest request, so match them from the end.
    const {url, method} = summary;
    const later = logs
      .slice(logs.indexOf(summary) + 1)
      .filter(l => l.url === url && l.method === method).length;
    const bodies = await this.sentBodies(url, method);
    const sent = bodies[bodies.length - 1 - later];
    const unknownBody =
      sent === undefined && !['GET', 'HEAD', 'OPTIONS'].includes(method)
        ? '[not available: sent while the page was loading]'
        : undefined;

    const text = await this.inspect('get_network_request', {
      request_id: requestId,
    });
    const {request} = requestDetailSchema.parse(JSON.parse(text));
    return {
      ...summary,
      requestHeaders: request.request_headers,
      responseHeaders: request.response_headers,
      requestBody: request.request_body ?? (sent || unknownBody),
      responseBody: request.response_body,
    };
  }

  async clearNetworkLogs(): Promise<void> {
    await this.ensureTab();
    await this.inspect('list_network_requests', {clear: true});
    this.requestIds = [];
  }

  // ---- Screenshots ----

  private async capture<T>(
    fullPage: boolean,
    use: (path: string, dir: string) => Promise<T>,
  ): Promise<T> {
    await this.ensureTab();
    const dir = await mkdtemp(join(tmpdir(), 'safari-devtools-'));
    try {
      const path = join(dir, 'page.png');
      await this.call(
        'screenshot',
        {full_page: fullPage, savePath: path},
        30000,
      );
      return await use(path, dir);
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  }

  async takeScreenshot(options?: {fullPage?: boolean}): Promise<string> {
    return this.capture(options?.fullPage ?? false, path =>
      readFile(path, 'base64'),
    );
  }

  /** Safari ignores the element option, so crop the page instead. */
  async takeElementScreenshot(uid: string): Promise<string> {
    const box = await this.execute<{
      x: number;
      y: number;
      width: number;
      height: number;
      fits: boolean;
      pageWidth: number;
    }>(
      `${FIND_ELEMENT}
      var el = __find(arguments[0]);
      el.scrollIntoView({behavior: 'instant', block: 'center', inline: 'center'});
      var r = el.getBoundingClientRect();
      var fits = r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
      return {
        x: Math.max(0, r.x + (fits ? 0 : scrollX)), y: Math.max(0, r.y + (fits ? 0 : scrollY)),
        width: r.width, height: r.height, fits: fits,
        pageWidth: fits ? innerWidth : document.documentElement.scrollWidth
      };`,
      uid,
    );
    if (box.width < 1 || box.height < 1) {
      throw new Error('Element has no visible area.');
    }
    return this.capture(!box.fits, async (path, dir) => {
      const png = await readFile(path);
      const imageWidth = png.readUInt32BE(16);
      const imageHeight = png.readUInt32BE(20);
      const scale = imageWidth / box.pageWidth;
      const left = Math.min(Math.floor(box.x * scale), imageWidth - 1);
      const top = Math.min(Math.floor(box.y * scale), imageHeight - 1);
      const width = Math.min(Math.ceil(box.width * scale), imageWidth - left);
      const height = Math.min(Math.ceil(box.height * scale), imageHeight - top);
      const out = join(dir, 'element.png');
      await run('sips', [
        '--cropToHeightWidth',
        String(height),
        String(width),
        '--cropOffset',
        String(top),
        String(left),
        path,
        '--out',
        out,
      ]);
      return readFile(out, 'base64');
    });
  }

  // ---- Input ----

  /**
   * Performs a trusted interaction. Safari keeps waiting for about a second
   * after the event has fired, so return as soon as the page has seen it.
   * Safari runs overlapping interactions in the order they were sent.
   */
  private async interact(interaction: Interaction): Promise<void> {
    await this.expectEvent(LANDING_EVENT[interaction.type]);

    const done = this.call(
      'page_interactions',
      {interactions: [{purpose: 'user request', ...interaction}]},
      60000,
    ).then(text => {
      const result = interactionSchema.parse(JSON.parse(text));
      if (result.successful < 1) {
        throw new Error(result.failureReason ?? 'Safari rejected the input.');
      }
    });
    const watch = new AbortController();
    try {
      await this.unlessDialog(
        Promise.race([done, this.eventLanded(60000, watch.signal)]),
      );
    } finally {
      watch.abort();
    }
  }

  private async pointOf(uid: string): Promise<{x: number; y: number}> {
    return this.execute<{x: number; y: number}>(
      `${FIND_ELEMENT}${INPUT_SCRIPT}\nreturn __point(__find(arguments[0]));`,
      uid,
    );
  }

  async clickElement(uid: string, dblClick?: boolean): Promise<void> {
    const {x, y} = await this.pointOf(uid);
    await this.clickAtCoordinates(x, y, dblClick);
  }

  async clickAtCoordinates(
    x: number,
    y: number,
    dblClick?: boolean,
  ): Promise<void> {
    await this.interact({type: 'click', point: {x, y}});
    if (!dblClick) return;
    await this.input(
      `var el = document.elementFromPoint(arguments[0], arguments[1]);
      if (!el) return;
      ['mousedown', 'mouseup', 'click', 'dblclick'].forEach(function (t) {
        __mouse(el, t, {detail: 2, clientX: arguments[0], clientY: arguments[1]});
      });`,
      x,
      y,
    );
  }

  async hoverElement(uid: string): Promise<void> {
    await this.interact({type: 'hover', point: await this.pointOf(uid)});
  }

  async rightClick(uid: string): Promise<void> {
    await this.input('__contextMenu(__find(arguments[0]));', uid);
  }

  async fillElement(uid: string, value: string): Promise<void> {
    const isSelect = await this.execute<boolean>(
      `${FIND_ELEMENT}return __find(arguments[0]).tagName === 'SELECT';`,
      uid,
    );
    if (isSelect) {
      await this.selectOption(uid, value, value);
      return;
    }
    await this.input('__fill(__find(arguments[0]), arguments[1]);', uid, value);
  }

  async typeText(text: string, submitKey?: string): Promise<void> {
    await this.input('__type(arguments[0]);', text);
    if (submitKey) await this.pressKey(submitKey);
  }

  async pressKey(key: string): Promise<void> {
    const parts = key === '+' ? ['+'] : key.split('+');
    const main = parts.pop() ?? '';
    const modifiers = parts.map(p => {
      const modifier = MODIFIERS[p.toLowerCase()];
      if (!modifier) throw new Error(`Unknown modifier "${p}".`);
      return modifier;
    });
    const name = KEY_NAMES[main.toLowerCase()];
    if (!name && Array.from(main).length !== 1) {
      throw new Error(
        `Unsupported key "${main}". Use a single character or one of: ${Object.values(KEY_NAMES).join(', ')}.`,
      );
    }
    const resolved = name ?? main;

    if (modifiers.length > 0) {
      await this.input(
        '__combo(arguments[0], arguments[1]);',
        resolved,
        modifiers,
      );
      this.notes.push(
        'Key combinations are sent as page events. Page handlers see them, but built-in browser shortcuts do not run.',
      );
      return;
    }
    await this.interact({type: 'keyPress', value: resolved});
  }

  async dragElement(fromUid: string, toUid: string): Promise<void> {
    await this.input(
      '__drag(__find(arguments[0]), __find(arguments[1]));',
      fromUid,
      toUid,
    );
  }

  // ---- Cookies ----

  async getCookies(): Promise<CookieEntry[]> {
    const cookies = await this.execute<string>('return document.cookie;');
    if (!cookies) return [];
    return cookies.split('; ').map(pair => {
      const at = pair.indexOf('=');
      return {name: pair.slice(0, at), value: pair.slice(at + 1)};
    });
  }

  async setCookie(cookie: CookieEntry): Promise<void> {
    if (cookie.httpOnly) {
      throw new Error(
        'This engine cannot set HttpOnly cookies. Start the server with --engine webdriver for that.',
      );
    }
    const parts = [
      `${cookie.name}=${cookie.value}`,
      `path=${cookie.path ?? '/'}`,
    ];
    if (cookie.domain) parts.push(`domain=${cookie.domain}`);
    if (cookie.secure) parts.push('secure');
    if (cookie.expiry !== undefined) {
      parts.push(`expires=${new Date(cookie.expiry * 1000).toUTCString()}`);
    }
    const stored = await this.execute<boolean>(
      `document.cookie = arguments[0];
      return document.cookie.split('; ').includes(arguments[1]);`,
      parts.join('; '),
      `${cookie.name}=${cookie.value}`,
    );
    const expired =
      cookie.expiry !== undefined && cookie.expiry * 1000 <= Date.now();
    if (!stored && !expired) {
      throw new Error(
        'Safari rejected the cookie. Check its domain, path and secure flag against the current page.',
      );
    }
  }

  async deleteCookie(name: string): Promise<void> {
    await this.execute(
      `var name = arguments[0], expired = '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=';
      var paths = ['/'], path = '';
      location.pathname.split('/').filter(Boolean).forEach(function (p) {
        path += '/' + p;
        paths.push(path, path + '/');
      });
      var labels = location.hostname.split('.');
      var domains = labels.map(function (_, i) { return labels.slice(i).join('.'); });
      paths.forEach(function (p) {
        document.cookie = name + expired + p;
        domains.forEach(function (d) { document.cookie = name + expired + p + '; domain=' + d; });
      });`,
      name,
    );
    if ((await this.getCookies()).some(c => c.name === name)) {
      throw new Error(`Safari did not delete the cookie "${name}".`);
    }
  }

  async deleteAllCookies(): Promise<void> {
    for (const cookie of await this.getCookies()) {
      await this.deleteCookie(cookie.name);
    }
  }

  // ---- Cleanup ----

  async close(): Promise<void> {
    const {client} = this;
    if (!client) return;
    try {
      for (const handle of await this.tabHandles()) {
        await this.call('close_tab', {handle}, 2000);
      }
    } catch {
      // Closing the server ends the session anyway.
    }
    this.reset();
    await client.close().catch(() => undefined);
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
