/**
 * Selenium WebDriver engine, for Safari versions without Apple's own MCP
 * server (Safari 26 and older), or with `--engine webdriver`.
 */

import {
  Builder,
  Capabilities,
  Key,
  error as webdriverError,
  type WebDriver,
  type WebElement,
} from 'selenium-webdriver';
import {stat} from 'node:fs/promises';
import {
  BrowserDriver,
  DialogOpenError,
  MAX_SCRIPT_UPLOAD,
  PageIds,
} from './BrowserDriver.js';
import {CONSOLE_CAPTURE_SCRIPT} from './injected/console.js';
import {DOM_SCRIPT} from './injected/dom.js';
import {NETWORK_CAPTURE_SCRIPT} from './injected/network.js';
import type {
  ConsoleLogEntry,
  CookieEntry,
  NetworkLogEntry,
  PageInfo,
} from './types.js';

export class SafariDriver extends BrowserDriver {
  readonly engine = 'webdriver';
  readonly cookieCaveat = null;
  protected override readonly consolePerPage = true;

  private driver: WebDriver | null = null;
  private starting: Promise<WebDriver> | null = null;
  private pageIds = new PageIds();
  private closed = false;

  /** @param capabilities extra WebDriver capabilities, such as a device */
  constructor(private readonly capabilities: Record<string, unknown> = {}) {
    super();
  }

  protected async ensureDriver(): Promise<WebDriver> {
    // A call still running must not open a session nobody will close.
    if (this.closed) throw new Error('This Safari session was closed.');
    if (this.driver) {
      try {
        await this.driver.getWindowHandle();
        return this.driver;
      } catch (error) {
        if (error instanceof webdriverError.NoSuchWindowError) {
          const [other] = await this.driver.getAllWindowHandles();
          if (other) {
            await this.driver.switchTo().window(other);
            return this.driver;
          }
        }
        // The session is gone: start a new one.
        await this.quit();
      }
    }
    this.starting ??= this.startSession().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async startSession(): Promise<WebDriver> {
    try {
      this.driver = await this.buildSession();
    } catch (error) {
      throw new Error(this.explainSession(error), {cause: error});
    }
    if (this.closed) {
      await this.quit();
      throw new Error('This Safari session was closed.');
    }
    return this.driver;
  }

  /** @param server a running safaridriver. By default one is started. */
  protected async buildSession(server?: string): Promise<WebDriver> {
    const builder = new Builder();
    if (server) builder.usingServer(server);
    return builder
      .withCapabilities(
        new Capabilities({
          browserName: 'safari',
          unhandledPromptBehavior: 'ignore',
          ...this.capabilities,
        }),
      )
      .build();
  }

  protected explainSession(error: unknown): string {
    return sessionHelp(error);
  }

  async execute<T>(script: string, ...args: unknown[]): Promise<T> {
    const driver = await this.ensureDriver();
    try {
      return await driver.executeScript<T>(script, ...args);
    } catch (error) {
      throw await this.asDialogError(error);
    }
  }

  /** Turns the driver's error about an open dialog into ours. */
  protected async asDialogError(error: unknown): Promise<unknown> {
    return error instanceof webdriverError.UnexpectedAlertOpenError
      ? new DialogOpenError((await this.openDialogMessage()) ?? '')
      : error;
  }

  /**
   * The element, or null when it is inside a component or an iframe. WebDriver
   * only finds those after switching to them, so use its position instead.
   */
  private async find(uid: string): Promise<WebElement | null> {
    const driver = await this.ensureDriver();
    try {
      return await driver.findElement({css: `[data-safari-uid="${uid}"]`});
    } catch (error) {
      if (!(error instanceof webdriverError.NoSuchElementError)) throw error;
      await this.execute(`${DOM_SCRIPT}__find(arguments[0]);`, uid);
      return null;
    }
  }

  /** Console and network capture lives in the page, so add it if missing. */
  private async injectCaptureScripts(): Promise<void> {
    const injected = await this.execute<boolean>(
      'return !!window.__safariDevToolsConsoleInitialized;',
    );
    if (injected) return;
    await this.execute(CONSOLE_CAPTURE_SCRIPT);
    await this.execute(NETWORK_CAPTURE_SCRIPT);
  }

  // ---- Navigation ----

  protected async loadUrl(url: string): Promise<void> {
    const driver = await this.ensureDriver();
    await driver.get(url);
    await this.injectCaptureScripts();
  }

  async goBack(): Promise<void> {
    await (await this.ensureDriver()).navigate().back();
    await this.waitForQuietDom();
    await this.injectCaptureScripts();
  }

  async goForward(): Promise<void> {
    await (await this.ensureDriver()).navigate().forward();
    await this.waitForQuietDom();
    await this.injectCaptureScripts();
  }

  async reload(): Promise<void> {
    await (await this.ensureDriver()).navigate().refresh();
    await this.waitForQuietDom();
    await this.injectCaptureScripts();
  }

  protected async setWindowSize(width: number, height: number): Promise<void> {
    const driver = await this.ensureDriver();
    await driver.manage().window().setRect({width, height});
  }

  // ---- Console and network ----

  async getConsoleLogs(): Promise<ConsoleLogEntry[]> {
    await this.injectCaptureScripts();
    return this.execute('return window.__safariDevToolsConsoleLogs || [];');
  }

  async clearConsoleLogs(): Promise<void> {
    await this.execute('window.__safariDevToolsConsoleLogs = [];');
  }

  async getNetworkLogs(): Promise<NetworkLogEntry[]> {
    await this.injectCaptureScripts();
    return this.execute('return window.__safariDevToolsNetworkLogs || [];');
  }

  async getNetworkRequest(reqid: number): Promise<NetworkLogEntry | null> {
    const logs = await this.getNetworkLogs();
    return logs.find(l => l.reqid === reqid) ?? null;
  }

  async clearNetworkLogs(): Promise<void> {
    await this.execute(
      `window.__safariDevToolsNetworkLogs = [];
      if (window.__safariDevToolsInterceptedUrls) window.__safariDevToolsInterceptedUrls.clear();`,
    );
  }

  // ---- Screenshots ----

  async takeScreenshot(options?: {fullPage?: boolean}): Promise<string> {
    if (options?.fullPage) {
      throw new Error(
        'Full-page screenshots need Safari 27 or later. Scroll and capture the viewport instead.',
      );
    }
    return (await this.ensureDriver()).takeScreenshot();
  }

  async takeElementScreenshot(uid: string): Promise<string> {
    const element = await this.find(uid);
    if (!element) {
      throw new Error(
        'This engine cannot capture one element inside a component or an iframe. Capture the iframe, the component or the page instead.',
      );
    }
    return element.takeScreenshot();
  }

  // ---- Element Interaction ----

  async clickElement(uid: string, dblClick?: boolean): Promise<void> {
    const driver = await this.ensureDriver();
    const element = await this.find(uid);
    if (!element) {
      const {x, y} = await this.pointOf(uid);
      await this.expectEvent(dblClick ? 'dblclick' : 'click');
      await this.clickAtCoordinates(x, y, dblClick);
      await this.eventLanded(500);
    } else if (dblClick) {
      const actions = driver.actions({async: true});
      await actions.doubleClick(element).perform();
    } else {
      await this.expectEvent('click');
      await element.click();
      // iOS delivers taps a moment after the command returns.
      await this.eventLanded(500);
    }
  }

  async clickAtCoordinates(
    x: number,
    y: number,
    dblClick?: boolean,
  ): Promise<void> {
    const driver = await this.ensureDriver();
    const actions = driver.actions({async: true});
    if (dblClick) {
      await actions.move(round({x, y})).doubleClick().perform();
    } else {
      await actions.move(round({x, y})).click().perform();
    }
  }

  async hoverElement(uid: string): Promise<void> {
    const driver = await this.ensureDriver();
    const element = await this.find(uid);
    const to = element ? {origin: element} : round(await this.pointOf(uid));
    await driver.actions({async: true}).move(to).perform();
  }

  async fillElement(uid: string, value: string): Promise<void> {
    const element = await this.find(uid);
    if (!element) {
      await this.fillByScript(uid, value);
      return;
    }

    // Check if it's a select element
    const tagName = await element.getTagName();
    if (tagName.toLowerCase() === 'select') {
      await this.selectOption(uid, value, value);
    } else {
      await element.clear();
      await element.sendKeys(value);
    }
  }

  async typeText(text: string, submitKey?: string): Promise<void> {
    const driver = await this.ensureDriver();
    const actions = driver.actions({async: true});
    await actions.sendKeys(text).perform();
    if (submitKey) {
      await this.pressKey(submitKey);
    }
  }

  async pressKey(key: string): Promise<void> {
    const driver = await this.ensureDriver();
    // Parse key combinations like "Control+A", "Meta+Shift+R"
    const parts = key.split('+');
    const modifiers: string[] = [];
    const mainKey = parts[parts.length - 1];

    for (let i = 0; i < parts.length - 1; i++) {
      const mod = parts[i].toLowerCase();
      switch (mod) {
        case 'control':
        case 'ctrl':
          modifiers.push(Key.CONTROL);
          break;
        case 'shift':
          modifiers.push(Key.SHIFT);
          break;
        case 'alt':
        case 'option':
          modifiers.push(Key.ALT);
          break;
        case 'meta':
        case 'command':
        case 'cmd':
          modifiers.push(Key.META);
          break;
      }
    }

    // Map special key names to Key constants
    const keyMap: Record<string, string> = {
      enter: Key.ENTER,
      return: Key.RETURN,
      tab: Key.TAB,
      escape: Key.ESCAPE,
      esc: Key.ESCAPE,
      backspace: Key.BACK_SPACE,
      delete: Key.DELETE,
      arrowup: Key.ARROW_UP,
      arrowdown: Key.ARROW_DOWN,
      arrowleft: Key.ARROW_LEFT,
      arrowright: Key.ARROW_RIGHT,
      home: Key.HOME,
      end: Key.END,
      pageup: Key.PAGE_UP,
      pagedown: Key.PAGE_DOWN,
      space: Key.SPACE,
      f1: Key.F1,
      f2: Key.F2,
      f3: Key.F3,
      f4: Key.F4,
      f5: Key.F5,
      f6: Key.F6,
      f7: Key.F7,
      f8: Key.F8,
      f9: Key.F9,
      f10: Key.F10,
      f11: Key.F11,
      f12: Key.F12,
    };

    const resolvedKey = keyMap[mainKey.toLowerCase()] ?? mainKey;

    const actions = driver.actions({async: true});
    for (const mod of modifiers) {
      await actions.keyDown(mod).perform();
    }
    await actions.sendKeys(resolvedKey).perform();
    for (const mod of modifiers.reverse()) {
      await actions.keyUp(mod).perform();
    }
  }

  async dragElement(fromUid: string, toUid: string): Promise<void> {
    const driver = await this.ensureDriver();
    const from = await this.find(fromUid);
    const to = await this.find(toUid);
    if (!from || !to) {
      await this.input(
        '__drag(__find(arguments[0]), __find(arguments[1]));',
        fromUid,
        toUid,
      );
      this.notes.push('The drag was sent by script. Check the result.');
      return;
    }
    const actions = driver.actions({async: true});
    await actions.dragAndDrop(from, to).perform();
  }

  async uploadFile(uid: string, filePath: string): Promise<void> {
    const element = await this.find(uid);
    if (!element || (await stat(filePath)).size <= MAX_SCRIPT_UPLOAD) {
      await super.uploadFile(uid, filePath);
      return;
    }
    await element.sendKeys(filePath);
    const readable = await this.execute<boolean>(
      `${DOM_SCRIPT}
      var file = __find(arguments[0]).files[0];
      if (!file) return false;
      return file.slice(0, 1).arrayBuffer().then(
        function () { return true; }, function () { return false; });`,
      uid,
    );
    if (!readable) {
      throw new Error('Safari attached the file, but the page cannot read it.');
    }
  }

  // ---- Right Click ----

  async rightClick(uid: string): Promise<void> {
    const driver = await this.ensureDriver();
    const element = await this.find(uid);
    const actions = driver.actions({async: true});
    if (!element) actions.move(round(await this.pointOf(uid)));
    await actions.contextClick(element ?? undefined).perform();
  }

  // ---- Dialogs ----

  protected async openDialogMessage(): Promise<string | null> {
    const driver = await this.ensureDriver();
    try {
      return await driver.switchTo().alert().getText();
    } catch (error) {
      if (error instanceof webdriverError.NoSuchAlertError) return null;
      throw error;
    }
  }

  async handleDialog(accept: boolean, promptText?: string): Promise<void> {
    const driver = await this.ensureDriver();
    const alert = driver.switchTo().alert();
    if (accept && promptText !== undefined) await alert.sendKeys(promptText);
    await (accept ? alert.accept() : alert.dismiss());
  }

  // ---- Tabs ----

  protected async tabHandles(): Promise<string[]> {
    return (await this.ensureDriver()).getAllWindowHandles();
  }

  async listPages(): Promise<PageInfo[]> {
    const driver = await this.ensureDriver();
    const current = await driver.getWindowHandle();
    const pages: PageInfo[] = [];
    for (const handle of await driver.getAllWindowHandles()) {
      await driver.switchTo().window(handle);
      pages.push({
        pageId: this.pageIds.idFor(handle),
        url: await driver.getCurrentUrl(),
        title: await driver.getTitle(),
        isSelected: handle === current,
      });
    }
    await driver.switchTo().window(current);
    return pages;
  }

  async selectPage(pageId: number): Promise<void> {
    const driver = await this.ensureDriver();
    const handle = this.pageIds.handleFor(pageId, await this.tabHandles());
    await driver.switchTo().window(handle);
  }

  async newPage(url: string): Promise<void> {
    const driver = await this.ensureDriver();
    await driver.switchTo().newWindow('tab');
    await this.navigate(url);
  }

  async closePage(pageId: number): Promise<void> {
    const driver = await this.ensureDriver();
    const current = await driver.getWindowHandle();
    const open = await driver.getAllWindowHandles();
    const handle = this.pageIds.handleFor(pageId, open);
    const [other] = open.filter(h => h !== handle);
    if (!other) throw new Error('The last open page cannot be closed.');
    await driver.switchTo().window(handle);
    await driver.close();
    await driver.switchTo().window(handle === current ? other : current);
  }

  // ---- Cookies ----

  async getCookies(): Promise<CookieEntry[]> {
    const driver = await this.ensureDriver();
    const cookies = await driver.manage().getCookies();
    return cookies.map(c => ({
      ...c,
      expiry:
        c.expiry instanceof Date
          ? Math.floor(c.expiry.getTime() / 1000)
          : c.expiry,
    }));
  }

  async setCookie(cookie: CookieEntry): Promise<void> {
    const driver = await this.ensureDriver();
    await driver.manage().addCookie(cookie);
  }

  async deleteCookie(name: string): Promise<void> {
    const driver = await this.ensureDriver();
    await driver.manage().deleteCookie(name);
  }

  async deleteAllCookies(): Promise<void> {
    const driver = await this.ensureDriver();
    await driver.manage().deleteAllCookies();
  }

  // ---- Cleanup ----

  async close(): Promise<void> {
    this.closed = true;
    await this.quit();
  }

  protected async quit(): Promise<void> {
    const {driver} = this;
    this.driver = null;
    // quit() also stops the safaridriver process Selenium started.
    await driver?.quit().catch(() => undefined);
  }
}

function round({x, y}: {x: number; y: number}): {x: number; y: number} {
  return {x: Math.round(x), y: Math.round(y)};
}

/** Explains the usual reasons Safari refuses a WebDriver session. */
export function sessionHelp(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/timed out while connecting|not launched for automation/i.test(message)) {
    return (
      'Safari refused the automation session. This happens when Safari was already open: quit Safari completely and try again. ' +
      'On Safari 27 or later, the native engine works with Safari open (remove --engine webdriver).'
    );
  }
  if (/allow remote automation|remote automation/i.test(message)) {
    return 'Remote automation is off. Turn it on in Safari > Settings > Developer, or run "safaridriver --enable".';
  }
  return `Could not start Safari: ${message}`;
}
