/**
 * WebDriver engine for Safari on iPhones, iPads and simulators.
 *
 * Differs from the Mac in how it does input. See
 * docs/design/2026-12-27-ios-devices.md for the measured reasons.
 */

import {networkInterfaces} from 'node:os';
import {error as webdriverError, type WebDriver} from 'selenium-webdriver';
import {Command} from 'selenium-webdriver/lib/command.js';
import {ServiceBuilder} from 'selenium-webdriver/safari.js';
import {DialogOpenError, normalizeUrl, sleep} from './BrowserDriver.js';
import {turnDevice, type Device, type Orientation} from './devices.js';
import {parseKey} from './keys.js';
import {SafariDriver} from './SafariDriver.js';
import {mergeConsole, SimulatorConsole} from './simulatorConsole.js';
import type {ConsoleLogEntry} from './types.js';

const MAX_TAPS = 3;

/** How long a new tab needs before it can load a page. */
const NEW_TAB_MS = 300;

/** How long Safari may take to follow the device when it is turned. */
const TURN_LIMIT_MS = 4000;

/** How long to keep looking for a physical device. */
const CONNECT_LIMIT_MS = 12_000;

/** Slower taps may arrive unseen, so they are not repeated. */
const TAP_LIMIT_MS = 10_000;

const UNCONFIRMED =
  'The tap could not be confirmed: the page is slow, or the target is an iframe it cannot read or a closed component. Check the result.';

/** Keys that only do something inside a text field. */
const EDITING_KEYS = /^(Backspace|Delete|Space|Home|End|Arrow(Left|Right))$/;

/** Safari takes two taps closer together than this for a double tap. */
const DOUBLE_TAP_MS = 400;

interface Point {
  x: number;
  y: number;
}

export class IosDriver extends SafariDriver {
  /** Whether touches land where they should on a scrolled page. */
  private aimsWhenScrolled: boolean | null = null;
  private lastTouch = 0;
  /** How the device was held before the first turn. */
  private heldBefore: Orientation | null = null;
  private readonly systemLog: SimulatorConsole | null;
  private clearedAt = 0;
  /** The safaridriver process used for a physical device. */
  private service: ReturnType<ServiceBuilder['build']> | null = null;

  constructor(private readonly device: Device) {
    super({
      platformName: 'iOS',
      'safari:useSimulator': device.kind === 'simulator',
      ...(device.udid
        ? {'safari:deviceUDID': device.udid}
        : {'safari:deviceName': device.name}),
    });
    this.systemLog =
      device.kind === 'simulator' && device.udid
        ? new SimulatorConsole(device.udid)
        : null;
  }

  protected override async buildSession(): Promise<WebDriver> {
    return this.device.kind === 'physical'
      ? this.connectToPhysical()
      : this.connectToSimulator();
  }

  /**
   * safaridriver needs a few seconds after it starts to find physical devices,
   * so keep one running and ask it again.
   */
  private async connectToPhysical(): Promise<WebDriver> {
    this.service ??= new ServiceBuilder('/usr/bin/safaridriver').build();
    const server = await this.service.start();
    const start = Date.now();
    for (;;) {
      try {
        return await super.buildSession(server);
      } catch (error) {
        const notFoundYet = /device|host/i.test(messageOf(error));
        if (!notFoundYet || Date.now() - start > CONNECT_LIMIT_MS) {
          await this.stopService();
          throw error;
        }
        await sleep(1000);
      }
    }
  }

  protected override async quit(): Promise<void> {
    const {heldBefore} = this;
    this.heldBefore = null;
    if (heldBefore && this.device.udid) {
      await turnDevice(this.device.udid, heldBefore).catch(() => undefined);
    }
    await Promise.all([super.quit(), this.systemLog?.stop()]);
    await this.stopService();
  }

  private async stopService(): Promise<void> {
    const {service} = this;
    this.service = null;
    await service?.kill();
  }

  private async connectToSimulator(): Promise<WebDriver> {
    await this.systemLog?.start();
    try {
      return await super.buildSession();
    } catch (error) {
      if (!isPaired(error) && !/attempting to pair/i.test(messageOf(error))) {
        throw error;
      }
      // Both also happen for a moment on a busy Mac.
      await sleep(2000);
      return super.buildSession();
    }
  }

  protected override explainSession(error: unknown): string {
    return iosSessionHelp(error, this.device);
  }

  // ---- Navigation ----

  override async navigate(url: string): Promise<void> {
    this.checkReachable(url);
    await super.navigate(url);
  }

  override async newPage(url: string): Promise<void> {
    // Checked first, so that no empty tab is left behind.
    this.checkReachable(url);
    const driver = await this.ensureDriver();
    const before = await driver.getAllWindowHandles();
    // A new tab can take a moment before Safari accepts commands for it.
    let failure: unknown = null;
    try {
      await driver.switchTo().newWindow('tab');
    } catch (error) {
      if (!(error instanceof webdriverError.NoSuchWindowError)) throw error;
      failure = error;
    }
    for (let n = 0; n < 40; n++) {
      const handles = await driver.getAllWindowHandles();
      const tab = handles.filter(h => !before.includes(h)).pop();
      try {
        if (tab) {
          await driver.switchTo().window(tab);
          await driver.getCurrentUrl();
          // Sooner, Safari does not wait for the page and stays on about:blank.
          await sleep(NEW_TAB_MS);
          return await this.navigate(url);
        }
      } catch (error) {
        if (!(error instanceof webdriverError.NoSuchWindowError)) throw error;
        failure = error;
      }
      await sleep(50);
    }
    throw new Error('Safari did not open a new tab. Try again.', {
      cause: failure,
    });
  }

  private checkReachable(url: string): void {
    // Simulators share the Mac's network.
    if (this.device.kind === 'simulator') return;
    const help = localUrlHelp(url, networkAddress());
    if (help) throw new Error(help);
  }

  /** iOS does not fire `beforeunload`, which other platforms rely on here. */
  protected override async markDocument(): Promise<string> {
    const mark = await super.markDocument();
    await this.execute(
      `if (window.__safariDevToolsNavigateInitialized || !window.navigation) return;
      window.__safariDevToolsNavigateInitialized = true;
      navigation.addEventListener('navigate', function (e) {
        if (e.destination.sameDocument || e.downloadRequest !== null) return;
        window.__safariDevToolsUnloading = true;
      });
      // The page cancelled the navigation or handled it itself.
      ['navigatesuccess', 'navigateerror'].forEach(function (type) {
        navigation.addEventListener(type, function () {
          window.__safariDevToolsUnloading = false;
        });
      });`,
    );
    return mark;
  }

  // ---- Console ----

  override async getConsoleLogs(): Promise<ConsoleLogEntry[]> {
    const captured = await super.getConsoleLogs();
    if (!this.systemLog) return captured;
    const page = await this.execute<{
      origin: string;
      start: number;
      since: number;
    }>(
      `var load = performance.getEntriesByType('navigation')[0];
      return {
        origin: location.origin,
        start: performance.timeOrigin + (load ? load.responseStart : 0) - 2,
        since: window.__safariDevToolsConsoleSince
      };`,
    );
    return mergeConsole(captured, this.systemLog.messages, {
      ...page,
      clearedAt: this.clearedAt,
    });
  }

  override async clearConsoleLogs(): Promise<void> {
    await super.clearConsoleLogs();
    this.clearedAt = Date.now();
  }

  // ---- Orientation ----

  override async turn(orientation: Orientation): Promise<string> {
    let view = await this.view();
    if (view.orientation !== orientation) {
      this.heldBefore ??= view.orientation;
      const problem = await this.turnTo(orientation);
      const end = Date.now() + TURN_LIMIT_MS;
      let before = '';
      // The size changes in steps, so wait until it stays the same.
      while (view.orientation !== orientation || view.size !== before) {
        if (problem || Date.now() > end) {
          throw new Error(
            `Safari did not turn to ${orientation}. ${problem ?? 'The device may be locked to one orientation.'}`,
          );
        }
        before = view.size;
        await sleep(100);
        view = await this.view();
      }
      this.aimsWhenScrolled = null;
    }
    const name = orientation === 'landscape' ? 'Landscape' : 'Portrait';
    return `${name}, ${view.size}.`;
  }

  /** Returns what went wrong, if anything. */
  private async turnTo(orientation: Orientation): Promise<string | null> {
    const {udid} = this.device;
    try {
      if (!udid) throw new Error('Xcode is missing');
      await turnDevice(udid, orientation);
      return null;
    } catch {
      return this.device.kind === 'simulator'
        ? 'This needs a newer version of Xcode.'
        : 'Turn the device by hand, then carry on.';
    }
  }

  private async view(): Promise<{orientation: Orientation; size: string}> {
    return this.execute(
      `return {
        orientation: matchMedia('(orientation: landscape)').matches ? 'landscape' : 'portrait',
        size: innerWidth + 'x' + innerHeight
      };`,
    );
  }

  // ---- Taps ----

  override async clickElement(uid: string, dblClick = false): Promise<void> {
    let at = await this.aim(uid, this.aimsWhenScrolled === false);
    if (at.scrolled && !(await this.canAimWhenScrolled())) {
      at = await this.aim(uid, true);
      if (at.scrolled) return this.tapByScript(at, dblClick);
    }
    await this.tap(at, dblClick);
  }

  override async clickAtCoordinates(
    x: number,
    y: number,
    dblClick = false,
  ): Promise<void> {
    const at = {x: Math.round(x), y: Math.round(y)};
    const scrolled = await this.input<boolean>('return __isScrolled();');
    if (scrolled && !(await this.canAimWhenScrolled())) {
      return this.tapByScript(at, dblClick);
    }
    await this.tap(at, dblClick);
  }

  /** Brings an element into view and returns where to tap it. */
  private async aim(
    uid: string,
    preferTop: boolean,
  ): Promise<Point & {scrolled: boolean}> {
    return this.input(
      'return __aim(__find(arguments[0]), arguments[1]);',
      uid,
      preferTop,
    );
  }

  /** One real touch. */
  private async touch(at: Point): Promise<void> {
    try {
      await this.sendTouch(at);
    } catch (error) {
      throw await this.asDialogError(error);
    } finally {
      this.lastTouch = Date.now();
    }
  }

  private async sendTouch({x, y}: Point): Promise<void> {
    const driver = await this.ensureDriver();
    try {
      await driver.execute(
        new Command('actions').setParameter('actions', [
          {
            type: 'pointer',
            id: 'finger',
            parameters: {pointerType: 'touch'},
            actions: [
              {type: 'pointerMove', duration: 0, x, y},
              {type: 'pointerDown', button: 0},
              {type: 'pause', duration: 30},
              {type: 'pointerUp', button: 0},
            ],
          },
        ]),
      );
    } finally {
      // Safari holds the finger down until the next command.
      await driver.actions().clear();
    }
  }

  /**
   * Taps and checks that the page noticed. Safari drops or misplaces some taps
   * just after a page loads or scrolls. The page saw nothing of those, so only
   * they are repeated.
   */
  private async tap(at: Point, dblClick: boolean): Promise<void> {
    try {
      await this.tapUntilSeen(at, dblClick);
    } finally {
      // A late click may still belong to this tap. Fails when the page is gone
      // or shows a dialog, and then the watch ends by itself.
      const note = await this.input<string>(
        `var tap = window.__safariDevToolsTap;
        if (tap) tap.until = Math.min(tap.until, performance.timeOrigin + performance.now() + 500);
        return __zoomNote(__focused());`,
      ).catch(() => '');
      if (note) this.notes.push(note);
    }
  }

  private async tapUntilSeen(at: Point, dblClick: boolean): Promise<void> {
    for (let n = 0; n < MAX_TAPS; n++) {
      const target = await this.input<'page' | 'frame' | 'hidden'>(
        'return __watchTap(arguments[0], arguments[1]);',
        at.x,
        at.y,
      );
      await sleep(this.lastTouch + DOUBLE_TAP_MS - Date.now());
      const started = Date.now();
      await this.touch(at);
      // A double tap must be quick, so do not check in between.
      if (dblClick) await this.touch(at);
      if (target === 'frame') {
        this.notes.push(UNCONFIRMED);
        return;
      }
      const seen = await this.tapResult(dblClick);
      if (!seen) return;
      const tooSlow = Date.now() - started >= TAP_LIMIT_MS;
      if (seen.touches === 0 && (target === 'hidden' || tooSlow)) {
        this.notes.push(UNCONFIRMED);
        return;
      }
      if (seen.touches === 0) continue;
      if (!dblClick) {
        this.notes.push('The page got the touch, but no click followed.');
      } else if (seen.touches === 1) {
        throw new Error(
          'Only one of the two taps reached the page. Try again.',
        );
      } else {
        this.notes.push(
          'The page got both taps, but Safari did not treat them as a double tap.',
        );
      }
      return;
    }
    // The page saw none of them, for example because it is zoomed in.
    await this.tapByScript(at, dblClick);
  }

  /** Waits for the click. Returns the touches seen, or null if it came. */
  private async tapResult(
    dblClick: boolean,
    timeout = 450,
  ): Promise<{touches: number} | null> {
    const began = Date.now();
    let start = began;
    let touches = 0;
    let lost: unknown = null;
    for (let last = false; ; ) {
      const asked = Date.now();
      try {
        // The last look waits for the page, which may have been busy.
        const tap = await this.input<{
          touches: number;
          missed: number;
          click: boolean;
          dblclick: boolean;
        } | null>(
          `${last ? 'await __drawn();' : ''} return window.__safariDevToolsTap || null;`,
        );
        // null: the tap already took us to a new document.
        if (!tap || (dblClick ? tap.dblclick : tap.click)) return null;
        lost = null;
        touches = tap.touches;
        // Landed elsewhere, and the page was kept from seeing it.
        if (tap.missed > 0 && touches === 0) break;
      } catch (error) {
        if (error instanceof DialogOpenError) throw error;
        // Between documents. Anything else keeps failing.
        lost = error;
      }
      // A page that is slow to answer is also slow to notice the tap.
      if (last || Date.now() - began > (touches ? 3000 : TAP_LIMIT_MS)) break;
      if (Date.now() - asked > 150) start = Date.now();
      await sleep(15);
      last = Date.now() - start >= timeout;
    }
    if (lost) throw lost;
    return {touches};
  }

  /**
   * Some versions subtract the scroll position from a touch twice, so that it
   * lands elsewhere or nowhere. Finds out with a touch the page cannot see.
   */
  private async canAimWhenScrolled(): Promise<boolean> {
    if (this.aimsWhenScrolled !== null) return this.aimsWhenScrolled;
    // A small scroll makes too little difference to tell.
    const far = await this.execute<boolean>(
      'return Math.abs(scrollX) + Math.abs(scrollY) >= 20;',
    );
    if (!far) return false;
    for (let n = 0; this.aimsWhenScrolled === null; n++) {
      const target = await this.input<Point>('return __shield();');
      let landed: Point | null = null;
      try {
        await this.touch(target);
        for (let i = 0; i <= 20 && !landed; i++) {
          // The last look waits for the page, which may have been busy.
          landed = await this.input<Point | null>(
            `${i === 20 ? 'await __drawn();' : ''} return window.__safariDevToolsShield.landed;`,
          );
          if (!landed) await sleep(20);
        }
        await this.execute('window.__safariDevToolsShield.remove();');
      } catch (error) {
        if (!(error instanceof DialogOpenError)) throw error;
        throw new Error(
          `A dialog opened before the tap: "${error.dialogMessage}". Use handle_dialog, then click again.`,
          {cause: error},
        );
      }
      if (landed) {
        this.aimsWhenScrolled =
          Math.abs(landed.x - target.x) < 5 &&
          Math.abs(landed.y - target.y) < 5;
      } else if (n + 1 >= MAX_TAPS) {
        this.aimsWhenScrolled = false;
      }
    }
    return this.aimsWhenScrolled;
  }

  private async tapByScript(at: Point, dblClick: boolean): Promise<void> {
    await this.input(
      '__scriptTap(arguments[0], arguments[1], arguments[2]);',
      at.x,
      at.y,
      dblClick,
    );
    this.notes.push(
      'Real taps do not reach the right place here, so the tap was sent by script. Popups do not open this way.',
    );
  }

  // ---- Keyboard ----

  override async fillElement(uid: string, value: string): Promise<void> {
    await this.fillByScript(uid, value);
    const note = await this.input<string>(
      'return __zoomNote(__find(arguments[0]));',
      uid,
    ).catch(() => '');
    if (note) this.notes.push(note);
  }

  override async typeText(text: string, submitKey?: string): Promise<void> {
    const focus = await this.checkFocus();
    await this.input('__type(arguments[0]);', text);
    if (focus !== 'text') {
      this.notes.push(
        'The focused element is not a text field, so the page only got key events.',
      );
    }
    if (submitKey) await this.pressKey(submitKey);
  }

  private async checkFocus(): Promise<string> {
    const kind = await this.input<string>('return __focusKind();');
    if (kind === 'frame') {
      throw new Error(
        'The focus is inside an iframe the page cannot read, where typing is not possible. Open the address of the iframe with navigate_page instead.',
      );
    }
    return kind;
  }

  override async pressKey(input: string): Promise<void> {
    const {key, modifiers} = parseKey(input);
    if (modifiers.length > 0) {
      await this.comboByScript(key, modifiers);
    } else if (Array.from(key).length === 1) {
      await this.checkFocus();
      await this.input('__type(arguments[0]);', key);
    } else {
      // Keys sent by the driver reach the page, but do not edit text.
      if (EDITING_KEYS.test(key)) await this.checkFocus();
      const edited = await this.input<boolean>(
        'return __edit(arguments[0]);',
        key,
      );
      if (!edited) await super.pressKey(key);
    }
  }

  // ---- Drag ----

  override async dragElement(fromUid: string, toUid: string): Promise<void> {
    await this.input(
      `var from = __find(arguments[0]), to = __find(arguments[1]);
      // A page that handled the touches gets no mouse events.
      if (__touchDrag(from, to)) __drag(from, to);`,
      fromUid,
      toUid,
    );
    this.notes.push('The drag was sent by script. Check the result.');
  }

  // ---- Not available on iOS ----

  override async hoverElement(_uid: string): Promise<void> {
    throw new Error('iOS has no hover. Use click instead.');
  }

  override async rightClick(_uid: string): Promise<void> {
    throw new Error(
      'iOS has no right-click. Use select_device with "mac" to test it.',
    );
  }

  override async resizePage(): Promise<never> {
    throw new Error(
      'The size of an iPhone or iPad is fixed. Use select_device to choose another device.',
    );
  }

  override async takeScreenshot(options?: {
    fullPage?: boolean;
  }): Promise<string> {
    if (options?.fullPage) {
      throw new Error(
        'Full-page screenshots are not available on iOS. Scroll and capture the viewport instead.',
      );
    }
    return super.takeScreenshot();
  }
}

/** This Mac's address on the local network. */
function networkAddress(): string | undefined {
  return Object.values(networkInterfaces())
    .flatMap(list => list ?? [])
    .find(i => i.family === 'IPv4' && !i.internal)?.address;
}

/** On a physical device, "localhost" is the device and not this Mac. */
export function localUrlHelp(url: string, address?: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(normalizeUrl(url));
  } catch {
    return null;
  }
  if (!/^(localhost|127\..*|0\.0\.0\.0|\[::1\])$/.test(parsed.hostname)) {
    return null;
  }
  if (address) parsed.hostname = address;
  return (
    `On a physical device, ${new URL(normalizeUrl(url)).hostname} is the device itself, not this Mac. ` +
    (address
      ? `Use ${parsed.href} and make sure the dev server listens on all addresses, not only localhost.`
      : "Use this Mac's network address instead.")
  );
}

function isPaired(error: unknown): boolean {
  return /already paired/i.test(messageOf(error));
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Explains the usual reasons a device refuses a session. */
export function iosSessionHelp(error: unknown, device: Device): string {
  const message = messageOf(error);
  if (isPaired(error)) {
    return (
      `Safari on ${device.name} is held by another automation session, possibly one that crashed. Close the other session` +
      (device.kind === 'simulator' && device.udid
        ? `, or free it with "xcrun simctl terminate ${device.udid} com.apple.mobilesafari".`
        : ', or close Safari on the device.')
    );
  }
  if (device.kind === 'simulator') {
    return `Could not start Safari on ${device.name}: ${message}`;
  }
  return (
    `Could not start Safari on ${device.name}. ` +
    'Connect it to this Mac with a USB cable and unlock it. On the device, open Settings > Apps > Safari > Advanced and turn on Web Inspector and Remote Automation.' +
    ` Safari said: ${message.trim()}`
  );
}
