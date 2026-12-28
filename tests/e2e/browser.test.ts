/**
 * End-to-end tests against real Safari. Opt in with
 *   SAFARI_E2E=native    npm run test:e2e
 *   SAFARI_E2E=webdriver npm run test:e2e
 * SAFARI_E2E_DEVICE="iPhone 17" runs them on an iOS device or simulator.
 * SAFARI_E2E_HOST is this Mac's network address, which physical devices need.
 */

import {after, before, describe, it} from 'node:test';
import assert from 'node:assert';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer, type Server} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {CallToolResultSchema} from '@modelcontextprotocol/sdk/types.js';
import type {Devices} from '../../src/devices.js';
import type {BrowserDriver} from '../../src/BrowserDriver.js';
import {parseEngine} from '../../src/engine.js';
import {createSafariMcpServer} from '../../src/index.js';

const engine = process.env.SAFARI_E2E;
const device = process.env.SAFARI_E2E_DEVICE;
const mobile = !!device;
const host = process.env.SAFARI_E2E_HOST ?? '127.0.0.1';
/** Physical devices need an address, so without one this is a simulator. */
const simulator = mobile && !process.env.SAFARI_E2E_HOST;
const native = engine === 'native' && !mobile;

const PAGE = `<!doctype html><html><head><title>Fixture</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>::-webkit-scrollbar{width:17px} body{margin:0;font:16px sans-serif} .contents{display:contents} #box{width:120px;height:60px;background:red}</style>
<script>
console.log('early log', {a: 1}, [1, 2]);
console.error('early error');
fetch('/data.json', {method: 'POST', headers: {'x-test': 'yes'}, body: '{"q":1}'});
</script></head><body>
<h1>Fixture page</h1>
<p>Mixed <b>bold</b> text</p>
<div class="contents"><span>Inside contents</span></div>
<form onsubmit="event.preventDefault(); out.textContent = 'submitted ' + n.value">
<label for="n">Name</label><input id="n" oninput="window.inputs=(window.inputs||0)+1">
<label><input type="checkbox" id="c"> Agree</label>
<input id="p" type="password" aria-label="Secret">
<select id="s" aria-label="Pick"><option value="1">One</option><option value="2">Two</option></select>
<input id="d" type="date" aria-label="Day">
<input id="f" type="file" aria-label="Upload" onchange="this.files[0].text().then(t => out.textContent = [this.files[0].name, this.files[0].type, t].join(':'))">
<button>Send</button></form>
<p id="out">nothing yet</p>
<button onclick="out.textContent = 'clicked ' + event.isTrusted">Click me</button>
<button ondblclick="out.textContent = 'double'">Double me</button>
<button oncontextmenu="out.textContent = 'context'; return false">Context me</button>
<button onmouseover="out.textContent = 'hovered'">Hover me</button>
<button onclick="out.textContent = 'answer ' + prompt('Your name?')">Ask me</button>
<button onclick="console.error('click failed')">Break me</button>
<button disabled>Disabled one</button>
<div style="position:relative"><button>Covered</button><div id="cover" style="position:absolute;inset:0"></div></div>
<a href="/second">Second page</a>
<a href="/second" target="_blank">New tab</a>
<div id="box" role="img" aria-label="Red box"></div>
<div draggable="true" role="button" aria-label="Drag me" ondragstart="event.dataTransfer.setData('text/plain','payload')">drag</div>
<div role="region" aria-label="Drop here" ondragover="event.preventDefault()" ondrop="out.textContent='dropped ' + event.dataTransfer.getData('text/plain')">drop</div>
<div style="height:3000px"></div><p>The end</p>
</body></html>`;

/** Counts taps, and is as wide as a desktop page when zoomed out. */
const TAPS = (
  viewport: string,
) => `<!doctype html><title>Taps</title>${viewport}
<body style="margin:0"><button id="b" style="margin:60px;width:200px;height:60px" onclick="window.n=(window.n||0)+1">Tap me</button><br>
<div id="t" role="button" aria-label="Touch only" style="margin:60px;width:200px;height:60px;background:#ccc">touch</div>
<iframe id="fr" title="Frame" style="width:300px;height:100px" srcdoc="<button style='width:200px;height:60px' onclick='parent.framed=(parent.framed||0)+1'>In</button>"></iframe>
<x-frame id="xf" role="group" aria-label="Wrapped" style="display:block;width:300px;height:100px"></x-frame>
<textarea id="ta" aria-label="Notes"></textarea><input id="nx" aria-label="Next">
<script>xf.attachShadow({mode: 'open'}).innerHTML = '<iframe style="width:300px;height:100px;border:0" srcdoc="<button style=width:300px;height:90px onclick=top.wrapped=(top.wrapped||0)+1>In</button>"></iframe>';
t.addEventListener('touchstart', e => { e.preventDefault(); window.k=(window.k||0)+1 }, {passive: false});</script>`;

/** Reaches under the notch, and has small and normal text fields. */
const EDGES = (
  viewport: string,
) => `<!doctype html><title>Edges</title><meta name="viewport" content="width=device-width,viewport-fit=cover${viewport}">
<body style="margin:0"><button style="margin:20px 80px;width:200px;height:50px" onclick="window.top1=(window.top1||0)+1">Top</button>
<input aria-label="Big" style="font-size:16px"><input aria-label="Nearly" style="font-size:15px">
<input aria-label="Small" style="font-size:13px"><input aria-label="Tiny" style="font-size:12px">
<div style="height:1500px"></div><button style="margin:0 80px;width:200px;height:50px" onclick="window.low=(window.low||0)+1">Low</button></body>`;

/** A component, iframes that can be read, and one from another origin. */
const NESTED = (
  other: string,
) => `<!doctype html><title>Nested</title><meta name="viewport" content="width=device-width, initial-scale=1">
<body style="margin:0"><p id="log">none</p>
<x-card id="card">Save <b>all</b></x-card>
<iframe title="Preview" src="/frame" style="display:block;width:300px;height:120px;border:4px solid;padding:6px"></iframe>
<iframe title="Scaled" src="/frame?scaled" style="display:block;width:300px;height:120px;transform:scale(.8);transform-origin:0 0"></iframe>
<iframe title="Payment" src="${other}/frame?other" style="display:block;width:300px;height:80px"></iframe>
<iframe title="Tracker" src="/frame?hidden" style="width:0;height:0;border:0"></iframe>
<script>
card.attachShadow({mode: 'open'}).innerHTML = '<style>:host{display:block} p{color:rgb(1, 2, 3)}</style><p>Inside card</p><i>(6<!-- -->9)</i>' +
  '<button><slot></slot></button><label for="q">Quantity</label><input id="q">' +
  '<select aria-label="Size"><option>Small</option><option>Large</option></select><a href="/second">Card link</a>';
card.shadowRoot.querySelector('button').onclick = e => { log.textContent = 'card ' + e.isTrusted; };
</script></body>`;

const FRAME = (name: string) => `<!doctype html><title>Frame</title>
<body style="margin:0"><p id="out">Text in frame${name}</p><div style="height:400px"></div>
<button style="width:150px;height:40px;background:rgb(200, 0, 0);border:0" onclick="out.textContent='${name} pressed'; parent.log.textContent='frame${name} '+event.isTrusted">Press${name}</button>
<div style="position:relative;width:150px"><button>Under${name}</button><div id="lid" style="position:absolute;inset:0"></div></div>
<input aria-label="Note${name}"><input type="file" aria-label="File${name}" onchange="this.files[0].text().then(t => { parent.log.textContent = (this.files[0] instanceof File) + t; })">
<x-in></x-in><a href="/frame-slow">Next${name}</a>
<script>document.querySelector('x-in').attachShadow({mode: 'open'}).innerHTML = '<input aria-label="Deep${name}">';</script></body>`;

/** Controls that take clicks but cannot be seen, and some that do neither. */
const INVISIBLE = `<!doctype html><title>Invisible</title><meta name="viewport" content="width=device-width">
<style>.faded{opacity:0}</style>
<ul><li>Cinnamon bun <button class="faded" onclick="document.title='removed'">Remove</button></li></ul>
<div class="faded"><p>Faded text</p><a href="/second">Faded <b>link</b></a></div>
<div class="faded" style="pointer-events:none"><button>Closed menu</button></div>
<button style="visibility:hidden">Hidden</button>
<label><input type="checkbox" class="faded"> Agree</label>`;

describe(`Safari (${device ?? engine ?? 'skipped'})`, {skip: !engine}, () => {
  let http: Server;
  let otherHttp: Server;
  let base: string;
  let devices: Devices<BrowserDriver>;
  let client: Client;
  let dir: string;

  async function raw(name: string, args: Record<string, unknown> = {}) {
    return CallToolResultSchema.parse(
      await client.callTool({name, arguments: args}, undefined, {
        timeout: 60000,
      }),
    );
  }
  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = await raw(name, args);
    const text = result.content
      .map(c => (c.type === 'text' ? c.text : ''))
      .join('');
    assert.ok(!result.isError, `${name} failed: ${text}`);
    return text;
  }
  async function fails(name: string, args: Record<string, unknown> = {}) {
    const result = await raw(name, args);
    assert.ok(result.isError, `${name} should fail`);
    return result.content.map(c => (c.type === 'text' ? c.text : '')).join('');
  }
  async function uid(label: string) {
    const snapshot = await call('take_snapshot');
    const line = snapshot.split('\n').find(l => l.includes(`"${label}"`));
    const match = /\[(e\d+)\]/.exec(line ?? '');
    assert.ok(match, `"${label}" not in snapshot:\n${snapshot}`);
    return match[1];
  }
  const js = (fn: string) => call('evaluate_script', {function: fn});
  const out = () => js('() => document.getElementById("out").textContent');
  const open = () => call('navigate_page', {url: `${base}/`});

  before(async () => {
    let otherBase = '';
    http = createServer((req, res) => {
      if (req.url?.startsWith('/data.json')) {
        res.setHeader('content-type', 'application/json');
        res.end('{"ok":true}');
      } else if (req.url === '/' || req.url === '/second') {
        res.setHeader('content-type', 'text/html');
        res.end(
          req.url === '/' ? PAGE : '<title>Second</title><h1>Second page</h1>',
        );
      } else if (req.url === '/nested') {
        res.setHeader('content-type', 'text/html');
        res.end(NESTED(otherBase));
      } else if (req.url === '/invisible') {
        res.setHeader('content-type', 'text/html');
        res.end(INVISIBLE);
      } else if (req.url?.startsWith('/frame')) {
        res.setHeader('content-type', 'text/html');
        const slow = req.url === '/frame-slow';
        const name = req.url.split('?')[1] ?? '';
        setTimeout(
          () => res.end(slow ? '<h1>Next in frame</h1>' : FRAME(name)),
          slow ? 300 : 0,
        );
      } else if (req.url === '/slow') {
        res.setHeader('content-type', 'text/html');
        setTimeout(() => res.end('<title>Slow</title>'), 700);
      } else if (req.url === '/taps' || req.url === '/wide') {
        res.setHeader('content-type', 'text/html');
        res.end(
          TAPS(
            req.url === '/wide'
              ? ''
              : '<meta name="viewport" content="width=device-width">',
          ),
        );
      } else if (req.url === '/crash') {
        res.setHeader('content-type', 'text/html');
        res.end(
          `<!doctype html><title>Crash</title><script>console.log('starting');
startApp();</script><script>fetch('${otherBase}/').catch(() => {});</script><a href="/crash">Again</a>`,
        );
      } else if (req.url?.startsWith('/edges')) {
        res.setHeader('content-type', 'text/html');
        res.end(EDGES(req.url.split('?')[1] ?? ''));
      } else if (req.url === '/redirect') {
        res.statusCode = 302;
        res.setHeader('location', '/');
        res.end();
      } else if (req.url === '/favicon.ico' || req.url === '/no-page') {
        res.statusCode = 204;
        res.end();
      } else {
        res.statusCode = 404;
        res.end('missing');
      }
    });
    await new Promise<void>(resolve => {
      http.listen(0, host, resolve);
    });
    const address = http.address();
    assert.ok(address && typeof address === 'object');
    base = `http://${host}:${address.port}`;
    otherHttp = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end('<button>Pay now</button><input aria-label="Card">');
    });
    await new Promise<void>(resolve => {
      otherHttp.listen(0, host, resolve);
    });
    const other = otherHttp.address();
    assert.ok(other && typeof other === 'object');
    otherBase = `http://${host}:${other.port}`;
    dir = await mkdtemp(join(tmpdir(), 'safari-e2e-'));

    const created = createSafariMcpServer({engine: parseEngine(engine)});
    const {server} = created;
    devices = created.devices;
    const [a, b] = InMemoryTransport.createLinkedPair();
    client = new Client({name: 'e2e', version: '1'});
    await Promise.all([server.connect(a), client.connect(b)]);
    if (device) await call('select_device', {device});
    await open();
  });

  after(async () => {
    await devices?.close();
    http?.close();
    http?.closeAllConnections();
    otherHttp?.close();
    otherHttp?.closeAllConnections();
    if (dir) await rm(dir, {recursive: true, force: true});
  });

  it('takes a compact snapshot with stable ids', async () => {
    const first = await call('take_snapshot');
    assert.match(first, /heading "Fixture page" level=1/);
    assert.match(first, /"Mixed bold text"/);
    assert.match(first, /"Inside contents"/);
    assert.match(first, /textbox "Name"/);
    assert.match(first, /button "Disabled one" \(disabled\)/);
    assert.strictEqual(await call('take_snapshot'), first);
    const verbose = await call('take_snapshot', {verbose: true});
    assert.ok(verbose.length > first.length);
    assert.match(verbose, /<h1>/);
  });

  it('marks controls that take clicks but cannot be seen', async () => {
    await call('navigate_page', {url: `${base}/invisible`});
    const page = await call('take_snapshot');
    assert.match(page, /button "Remove" \(invisible\)/);
    assert.match(page, /link "Faded link" \(invisible\)/);
    // Styled labels stand in for these, so nothing is wrong with them.
    assert.match(page, /checkbox "Agree"$/m);
    assert.ok(!/Faded text|Closed menu|Hidden/.test(page), page);
    await call('click', {uid: await uid('Remove')});
    assert.match(await js('() => document.title'), /removed/);
    await open();
  });

  it('captures console output', async () => {
    const page = await open();
    if (native) {
      assert.match(page, /1 console error/);
      const logs = await call('list_console_messages');
      assert.match(logs, /\[LOG\] early log \{a: 1\} \[1, 2\]/);
      assert.match(logs, /\[ERROR\] early error/);
    }
    await js('() => { console.warn("late warning"); }');
    const warnings = await call('list_console_messages', {types: ['warn']});
    assert.match(warnings, /late warning/);
    const id = Number(/msgid=(\d+)/.exec(warnings)?.[1]);
    assert.match(await call('get_console_message', {msgid: id}), /late warn/);
    await call('clear_console');
    assert.match(await call('list_console_messages'), /No console messages/);
  });

  it('captures network requests with bodies', async () => {
    await open();
    if (native) {
      assert.match(
        await call('list_network_requests'),
        /POST 200 .*data\.json/,
      );
    }
    await js(
      `() => fetch(new Request('/data.json?later', {method: 'POST', headers: {'x-test': 'yes'}, body: '{"q":1}'})).then(r => r.text())`,
    );
    const list = await call('list_network_requests');
    const line = list.split('\n').find(l => /POST 200 .*\?later/.test(l));
    assert.ok(line, list);
    const detail = await call('get_network_request', {
      reqid: Number(/reqid=(\d+)/.exec(line)?.[1]),
    });
    assert.match(detail, /x-test: yes/i);
    assert.match(detail, /\{"q":1\}/);
    assert.match(detail, /\{"ok":true\}/);
  });

  it('fills forms', async () => {
    await open();
    const result = await call('fill_form', {
      elements: [
        {uid: await uid('Name'), value: 'Zoë 東京'},
        {uid: await uid('Secret'), value: 'hunter2'},
        {uid: await uid('Pick'), value: 'Two'},
      ],
      includeSnapshot: true,
    });
    assert.match(result, /value="Zoë 東京"/);
    assert.match(result, /value="Two"/);
    assert.ok(!result.includes('hunter2'), 'passwords are masked');
    assert.match(await js('() => inputs > 0 && s.value'), /"2"/);
    assert.match(
      await fails('select_option', {uid: await uid('Pick'), label: 'Nine'}),
      /Available: "One", "Two"/,
    );
  });

  it('fills checkboxes and dates', {skip: !native && !mobile}, async () => {
    await call('fill', {uid: await uid('Agree'), value: 'true'});
    await call('fill', {uid: await uid('Day'), value: '2026-12-27'});
    assert.match(await js('() => [c.checked, d.value]'), /true,"2026-12-27"/);
  });

  it('types and submits with the keyboard', async () => {
    await open();
    await call('click', {uid: await uid('Name')});
    await call('type_text', {text: 'Enter it', submitKey: 'Enter'});
    assert.match(await out(), /submitted Enter it/);
    await call('press_key', {key: 'Meta+A'});
    await call('press_key', {key: 'Backspace'});
    assert.match(await js('() => n.value'), /""/);
  });

  it('presses keys that move', {skip: mobile}, async () => {
    await open();
    await call('fill', {uid: await uid('Name'), value: 'abc'});
    if (native) {
      await call('press_key', {key: 'Home'});
      await call('press_key', {key: 'Space'});
      await call('press_key', {key: 'End'});
      await call('type_text', {text: 'd'});
      assert.match(await js('() => n.value'), /" abcd"/);
    }
    await js('() => document.activeElement.blur()');
    await call('press_key', {key: 'End'});
    await call('wait_for', {predicate: 'scrollY > 1000', timeout: 2000});
    await call('press_key', {key: 'PageUp'});
    await call('press_key', {key: 'Home'});
    await call('wait_for', {predicate: 'scrollY === 0', timeout: 2000});
  });

  it('clicks with trusted events and reports errors', async () => {
    await open();
    await call('click', {uid: await uid('Click me')});
    assert.match(await out(), /clicked true/);
    assert.match(
      await call('click', {uid: await uid('Break me')}),
      /1 new console error/,
    );
    await call('click', {uid: await uid('Double me'), dblClick: true});
    assert.match(await out(), /double/);
    assert.match(await fails('click', {uid: 'e99999'}), /Take a new snapshot/);
  });

  it(
    'reports errors of the page a click leads to',
    {skip: !native && !simulator},
    async () => {
      await call('navigate_page', {url: `${base}/crash`});
      await js('() => { for (let n = 0; n < 9; n++) console.error("more"); }');
      const clicked = await call('click', {uid: await uid('Again')});
      assert.match(clicked, /^[1-4] new console error/m);
      await open();
    },
  );

  it('refuses covered elements', {skip: !native && !mobile}, async () => {
    const started = Date.now();
    const message = await fails('click', {uid: await uid('Covered')});
    assert.match(message, /covered by <div id="cover">/);
    assert.ok(Date.now() - started < 1000);
  });

  it('hovers, right-clicks and drags', {skip: mobile}, async () => {
    await open();
    await call('hover', {uid: await uid('Hover me')});
    assert.match(await out(), /hovered/);
    await call('right_click', {uid: await uid('Context me')});
    assert.match(await out(), /context/);
    if (native) {
      await call('drag', {
        from_uid: await uid('Drag me'),
        to_uid: await uid('Drop here'),
      });
      assert.match(await out(), /dropped payload/);
    }
  });

  it('uploads a file', async () => {
    const path = join(dir, 'note.txt');
    await writeFile(path, 'hej då');
    await call('upload_file', {uid: await uid('Upload'), filePath: path});
    await call('wait_for', {
      text: ['note.txt:text/plain:hej då'],
      timeout: 3000,
    });
  });

  it('reports and handles dialogs', async () => {
    await open();
    const clicked = await call('click', {
      uid: await uid('Ask me'),
      includeSnapshot: true,
    });
    assert.match(clicked, /A dialog opened: "Your name\?"/);
    assert.match(await fails('take_snapshot'), /Use handle_dialog/);
    await call('handle_dialog', {action: 'accept', promptText: 'Ada'});
    assert.match(await out(), /answer Ada/);
    await fails('handle_dialog', {action: 'accept'});
  });

  it('follows links, history and reloads', async () => {
    await open();
    const clicked = await call('click', {uid: await uid('Second page')});
    assert.match(clicked, /Page is now .*\/second/);
    assert.match(await call('take_snapshot'), /heading "Second page"/);
    assert.match(await call('navigate_page', {type: 'back'}), /"Fixture"/);
    assert.match(await call('navigate_page', {type: 'forward'}), /"Second"/);
    assert.match(await call('navigate_page', {type: 'reload'}), /Reloaded/);
  });

  it('waits for slow links, but not for ones the page handles', async () => {
    await open();
    await js(`() => { document.querySelector('a').href = '/slow'; }`);
    const link = {uid: await uid('Second page')};
    assert.match(await call('click', link), /Page is now .*\/slow/);

    await open();
    await js(`() => { document.querySelector('a').onclick = e => {
      e.preventDefault(); history.pushState({}, '', '/app'); }; }`);
    const started = Date.now();
    const app = {uid: await uid('Second page')};
    assert.match(await call('click', app), /Page is now .*\/app/);
    assert.ok(Date.now() - started < 3000);
  });

  it('manages pages', async () => {
    await open();
    const clicked = await call('click', {uid: await uid('New tab')});
    if (!mobile) assert.match(clicked, /1 new page opened/);
    // Safari suspends hidden pages, so the selected one must be in front.
    const visible = async () => {
      if (!native) return;
      assert.match(await js('() => document.visibilityState'), /"visible"/);
    };
    await visible();
    const list = await call('new_page', {url: `${base}/second`});
    assert.match(list, /\* Second/);
    await visible();
    const ids = [...list.matchAll(/pageId=(\d+) (.)/g)];
    const selected = Number(ids.find(m => m[2] === '*')?.[1]);
    const other = Number(ids.find(m => m[2] !== '*')?.[1]);
    await call('select_page', {pageId: other});
    await visible();
    await open();
    assert.match(await js('() => document.title'), /Fixture/);
    await call('close_page', {pageId: selected});
    await visible();
    assert.match(await js('() => document.title'), /Fixture/);
    await fails('select_page', {pageId: selected});
  });

  it('takes screenshots', async () => {
    await open();
    const size = async (args: Record<string, unknown>) => {
      const filePath = join(dir, 'shot.png');
      await call('take_screenshot', {...args, filePath});
      const png = await readFile(filePath);
      return [png.readUInt32BE(16), png.readUInt32BE(20)];
    };
    const [, height] = await size({});
    const box = await size({uid: await uid('Red box')});
    assert.ok(Math.abs(box[0] / box[1] - 2) < 0.05, `box is ${box.join('x')}`);
    if (native) {
      const full = await size({fullPage: true});
      // Scrollbars take up window width, but are not part of the page.
      const page = await js(
        '() => document.documentElement.clientWidth * devicePixelRatio',
      );
      assert.match(page, new RegExp(`\\n${full[0]}\\n`));
      assert.ok(full[1] > height * 2);
    } else {
      assert.match(
        await fails('take_screenshot', {fullPage: true}),
        mobile ? /not available on iOS/ : /Safari 27/,
      );
    }
  });

  it('sends screenshots at the size of the page', async () => {
    const shoot = async (args: Record<string, unknown> = {}) => {
      const result = await client.callTool(
        {name: 'take_screenshot', arguments: args},
        CallToolResultSchema,
      );
      const {content} = CallToolResultSchema.parse(result);
      const image = content.find(part => part.type === 'image');
      assert.ok(image?.type === 'image');
      return Buffer.from(image.data, 'base64').readUInt32BE(16);
    };
    const number = async (code: string) =>
      Number(/\n([\d.]+)\n/.exec(await js(`() => ${code}`))?.[1]);

    await open();
    const width = await number('innerWidth');
    const ratio = await number('devicePixelRatio');
    assert.strictEqual(await shoot(), width);
    const box = await shoot({uid: await uid('Red box')});
    assert.ok(Math.abs(box - 120 * ratio) <= ratio, `box is ${box} wide`);
    // Emulation replaces devicePixelRatio, but not the real screen.
    await js(
      `() => { Object.defineProperty(window, 'devicePixelRatio', {get: () => 9, configurable: true}); }`,
    );
    assert.strictEqual(await shoot(), width);

    // Without a viewport tag, iOS lays the page out wider and zooms out.
    await call('navigate_page', {url: `${base}/wide`});
    const wide = await number('innerWidth');
    assert.ok(mobile ? wide > width : wide === width, `${wide} wide`);
    const shot = await shoot();
    assert.ok(Math.abs(shot - wide) <= 1, `${shot} for ${wide}`);
    await open();
  });

  it('cannot be turned on the Mac', {skip: mobile}, async () => {
    assert.match(
      await fails('select_device', {orientation: 'landscape'}),
      /resize_page/,
    );
  });

  it('resizes the page itself', {skip: mobile}, async () => {
    // Small enough for the 1024x768 screens of CI machines.
    assert.match(
      await call('resize_page', {width: 800, height: 400}),
      /Resized page to 800x400\.$/,
    );
    assert.match(await js('() => [innerWidth, innerHeight]'), /\[800,400\]/);
    if (native) {
      assert.match(
        await call('resize_page', {width: 800, height: 9000}),
        /Safari could not give it the requested 800x9000/,
      );
    }
  });

  it('manages cookies and storage', async () => {
    await open();
    await call('set_cookie', {name: 'k', value: 'v=1'});
    assert.match(await call('get_cookies'), /k=v=1/);
    await call('delete_cookie', {name: 'k'});
    assert.match(await call('get_cookies'), /No cookies found/);
    await js('() => localStorage.setItem("x", "$uid(1)")');
    assert.match(await call('get_storage', {type: 'localStorage'}), /\$uid\(1/);
  });

  describe('components and iframes', () => {
    const nested = () => call('navigate_page', {url: `${base}/nested`});
    const log = () => js('() => document.getElementById("log").textContent');

    it('shows what is inside, once, and what it cannot read', async () => {
      await nested();
      await call('clear_console');
      const page = await call('take_snapshot');
      assert.match(page, /button "Save all"/);
      assert.strictEqual(page.match(/Save/g)?.length, 1, page);
      assert.match(page, /"Inside card"/);
      assert.match(page, /"\(69\)"/);
      assert.match(page, /textbox "Quantity"/);
      assert.match(page, /\n( *)\[e\d+\] iframe "Preview"\n\1 {2}\[e\d+\] /);
      assert.match(page, /button "Press"/);
      assert.match(page, /textbox "Deep"/);
      assert.match(page, /iframe "Payment" \([\d.:]+, not readable\)/);
      assert.ok(!/Presshidden/.test(page), page);
      assert.strictEqual(await call('take_snapshot'), page);
      assert.match(
        await call('list_console_messages'),
        /No console messages/,
        'looking at other sites must not log errors',
      );
    });

    it('clicks inside them', async () => {
      await nested();
      await call('click', {uid: await uid('Save all')});
      assert.match(await log(), /card true/);
      for (const name of ['', 'scaled']) {
        const target = {uid: await uid(`Press${name}`)};
        const started = Date.now();
        const result = await call('click', target);
        const took = Date.now() - started;
        // On iOS, a tap on a scrolled page may have to be sent by script.
        const real = !/sent by script/.test(result);
        assert.match(await log(), new RegExp(`frame${name} ${real}`));
        assert.ok(took < 1200 || mobile, `took ${took} ms`);
      }
      await fails('click', {uid: 'e99999'});
    });

    it(
      'refuses covered elements in iframes',
      {skip: !native && !mobile},
      async () => {
        await nested();
        const target = {uid: await uid('Under')};
        assert.match(await fails('click', target), /covered by <div id="lid">/);
      },
    );

    it('fills and types inside them', async () => {
      await nested();
      for (const name of ['Quantity', 'Note', 'Deep']) {
        const target = {uid: await uid(name)};
        await call('fill', {...target, value: 'one'});
        await call('click', target);
        await call('press_key', {key: 'End'});
        const typed = await call('type_text', {text: ' two'});
        assert.ok(!/not a text field/.test(typed), typed);
        const page = await call('take_snapshot');
        assert.match(
          page,
          new RegExp(`"${name}" value="one two" \\(focused\\)`),
        );
        assert.strictEqual(page.match(/focused/g)?.length, 1, page);
      }
      await call('select_option', {uid: await uid('Size'), label: 'Large'});
      assert.match(await call('take_snapshot'), /"Size" value="Large"/);
      const path = join(dir, 'inner.txt');
      await writeFile(path, 'inner');
      await call('upload_file', {uid: await uid('File'), filePath: path});
      await call('wait_for', {text: ['trueinner'], timeout: 3000});
    });

    it('does not type into an iframe it cannot read', async () => {
      await nested();
      await js(
        '() => { document.querySelector("iframe[title=Payment]").focus(); }',
      );
      if (engine === 'webdriver' && !mobile) return;
      assert.match(await fails('type_text', {text: 'x'}), /inside an iframe/);
    });

    it('waits for and reads their content', async () => {
      await nested();
      await call('wait_for', {text: ['Inside card'], timeout: 1000});
      await call('wait_for', {text: ['Text in frame'], timeout: 1000});
      await call('wait_for', {selector: '#lid', timeout: 1000});
      const content = await call('get_page_content');
      assert.match(content, /Inside card/);
      assert.match(content, /Text in frame/);
      assert.ok(!/rgb\(1/.test(content), content);
      assert.match(await call('extract_links'), /Card link/);
      const style = {uid: await uid('Inside card'), properties: ['color']};
      assert.match(await call('get_computed_style', style), /rgb\(1, 2, 3\)/);
      assert.match(
        await call('evaluate_script', {
          function: 'el => el.tagName',
          args: [await uid('Press')],
        }),
        /"BUTTON"/,
      );
    });

    it('waits for a page that loads in an iframe', async () => {
      await nested();
      const result = await call('click', {
        uid: await uid('Next'),
        includeSnapshot: true,
      });
      // iOS does not say when a page starts to load.
      if (mobile) await call('wait_for', {text: ['Next in frame']});
      else assert.match(result, /heading "Next in frame"/);
    });

    it('captures an element in an iframe', async () => {
      await nested();
      const target = {uid: await uid('Press')};
      const filePath = join(dir, 'inner.png');
      if (!native) {
        const message = await fails('take_screenshot', target);
        assert.match(message, /Capture the iframe/);
        return;
      }
      await call('take_screenshot', {...target, filePath});
      const png = await readFile(filePath);
      const ratio = png.readUInt32BE(16) / png.readUInt32BE(20);
      assert.ok(Math.abs(ratio - 150 / 40) < 0.1, `ratio is ${ratio}`);
    });
  });

  it('waits and times out quickly', async () => {
    await open();
    await js(
      '() => { setTimeout(() => { out.textContent = "ready now"; }, 300); }',
    );
    assert.match(await call('wait_for', {text: ['ready now']}), /found/);
    await call('wait_for', {selector: '#box', visible: true});
    await call('wait_for', {predicate: 'document.title === "Fixture"'});
    assert.match(
      await fails('wait_for', {selector: '#nope', timeout: 300}),
      /Timeout waiting for selector "#nope"/,
    );
  });

  it('emulates and resets a color scheme', async () => {
    await call('set_color_scheme', {colorScheme: 'dark'});
    assert.match(await call('get_color_scheme'), /dark \(MCP override/);
    await call('set_color_scheme', {colorScheme: 'reset'});
    await call('check_webkit_compatibility');
    await call('inspect_viewport_meta');
  });

  it('reports script errors plainly', async () => {
    const message = await fails('evaluate_script', {
      function: '() => { throw new Error("boom"); }',
    });
    assert.match(message, /boom/);
    assert.ok(!message.includes('Command failed'), message);
  });

  it('reports pages that cannot load', async () => {
    const started = Date.now();
    // A port nobody listens on, and one that Safari refuses to open.
    const closed = createServer();
    await new Promise<void>(resolve => closed.listen(0, host, resolve));
    const address = closed.address();
    assert.ok(address && typeof address === 'object');
    await new Promise(resolve => closed.close(resolve));
    for (const url of [
      `http://${host}:${address.port}/`,
      'http://127.0.0.1:9/',
    ]) {
      const error = await fails('navigate_page', {url});
      assert.ok(error.includes(`could not open ${url}`), error);
      await open();
    }
    assert.ok(Date.now() - started < 10000);
    assert.match(await js('() => document.title'), /Fixture/);
    // Being sent back to the same page by the server is fine.
    await call('navigate_page', {url: `${base}/redirect`});
    assert.match(
      await fails('navigate_page', {url: `${base}/no-page`}),
      /could not open/,
    );
    await call('navigate_page', {url: `${base}/#part`});
    await call('navigate_page', {url: `${base}/#part`});
    await open();
  });

  describe('on iOS', {skip: !mobile}, () => {
    it('runs on the device', async () => {
      assert.match(await js('() => navigator.maxTouchPoints'), /[1-9]/);
      assert.match(await call('select_device'), /\* (?!Mac Safari)/);
    });

    it('taps exactly once, even right after loading', async () => {
      const counts: string[] = [];
      for (let i = 0; i < 20; i++) {
        await call('navigate_page', {url: `${base}/taps`});
        await call('click', {uid: await uid('Tap me')});
        counts.push(/\n(.*)\n```/.exec(await js('() => window.n'))?.[1] ?? '');
      }
      assert.deepStrictEqual(counts, Array(20).fill('1'));
    });

    it('hits elements on zoomed out and scrolled pages', async () => {
      await call('navigate_page', {url: `${base}/wide`});
      await call('click', {uid: await uid('Tap me')});
      await call('click_at', {x: 160, y: 90});
      assert.match(await js('() => window.n'), /\n2\n/);
      await js('() => { document.body.style.paddingTop = "3000px"; }');
      await call('click', {uid: await uid('Tap me')});
      assert.match(await js('() => [window.n, scrollY > 500]'), /3,true/);
    });

    it('taps, double taps and focuses on scrolled pages', async () => {
      await open();
      await js(`() => { document.body.style.paddingTop = '2500px';
        window.stray = 0; addEventListener('click', e => { if (!e.target.closest('button,input')) stray++; }, true); }`);
      const clicked = await call('click', {uid: await uid('Click me')});
      assert.match(await out(), /clicked (true|false)/);
      if (/clicked false/.test(await out())) assert.match(clicked, /by script/);
      await call('click', {uid: await uid('Double me'), dblClick: true});
      assert.match(await out(), /double/);
      await call('click', {uid: await uid('Name')});
      await call('type_text', {text: 'far', submitKey: 'Enter'});
      assert.match(await out(), /submitted far/);
      assert.match(await js('() => stray'), /\n0\n/);
      assert.match(
        await call('click', {uid: await uid('Second page')}),
        /Page is now .*\/second/,
      );
    });

    it('notices scrolling when the visual viewport lags behind', async () => {
      await open();
      await js(`() => { document.body.style.paddingTop = '2500px';
        Object.defineProperty(visualViewport, 'pageTop', {get: () => 0}); }`);
      await call('click', {uid: await uid('Click me')});
      assert.match(await out(), /clicked/);
    });

    it('ignores an impossible viewport offset', async () => {
      await open();
      await js(`() => { for (const name of ['pageTop', 'offsetTop']) {
        Object.defineProperty(visualViewport, name, {get: () => 100}); } }`);
      await call('click', {uid: await uid('Click me')});
      assert.match(await out(), /clicked true/);
    });

    it('taps for real when the element fits on the first screen', async () => {
      await open();
      await js('() => { scrollTo(0, 200); }');
      await call('click', {uid: await uid('Name')});
      await js('() => { scrollTo(0, 100); }');
      await call('click', {uid: await uid('Click me')});
      assert.match(await out(), /clicked true/);
    });

    it('keeps quick taps on different elements apart', async () => {
      await open();
      const first = await uid('Click me');
      const second = await uid('Break me');
      await call('click', {uid: first});
      assert.match(await call('click', {uid: second}), /1 new console error/);
      await js('() => { out.textContent = "reset"; }');
      await call('click', {uid: first});
      assert.match(await out(), /clicked true/);
    });

    it('does not repeat a tap the page handled itself', async () => {
      await call('navigate_page', {url: `${base}/taps`});
      await call('click', {uid: await uid('Touch only')});
      assert.match(await js('() => window.k'), /\n1\n/);
    });

    it('taps inside an iframe once', async () => {
      await call('navigate_page', {url: `${base}/taps`});
      await call('wait_for', {
        predicate:
          'document.getElementById("fr").contentDocument.body.children.length',
      });
      const result = await call('click', {uid: await uid('Frame')});
      assert.ok(!/could not be confirmed/.test(result), result);
      assert.match(await js('() => window.framed'), /\n1\n/);
    });

    it('says when it cannot confirm a tap in an iframe', async () => {
      await call('navigate_page', {url: `${base}/nested`});
      await js(
        '() => { document.body.prepend(document.querySelector("iframe[title=Payment]")); }',
      );
      const target = {uid: await uid('Payment')};
      assert.match(await call('click', target), /could not be confirmed/);
    });

    it('taps an iframe inside a component once', async () => {
      await call('navigate_page', {url: `${base}/taps`});
      await call('wait_for', {
        predicate:
          'xf.shadowRoot.querySelector("iframe").contentDocument.querySelector("button")',
      });
      await js(
        '() => { scrollTo(0, 0); xf.style.cssText += ";position:absolute;top:0;left:0;z-index:9"; }',
      );
      const result = await call('click_at', {x: 100, y: 50});
      assert.ok(!/could not be confirmed/.test(result), result);
      assert.match(await js('() => window.wrapped'), /\n1\n/);
      await js(
        '() => { xf.shadowRoot.querySelector("iframe").contentDocument.querySelector("button").focus(); }',
      );
      assert.match(await call('type_text', {text: 'x'}), /not a text field/);
    });

    it('taps a busy page once', async () => {
      await call('navigate_page', {url: `${base}/taps`});
      const target = {uid: await uid('Tap me')};
      // Blocks the page while the tap arrives.
      await js(`() => { addEventListener('pointerdown', () => {
        const end = performance.now() + 2500; while (performance.now() < end); }, {capture: true, once: true});
        setTimeout(() => { const end = performance.now() + 2000; while (performance.now() < end); }, 120); }`);
      await call('click', target);
      await call('wait_for', {predicate: 'window.n > 0', timeout: 3000});
      await js('() => new Promise(r => setTimeout(r, 1000))');
      assert.match(await js('() => window.n'), /\n1\n/);
    });

    it('does not hang on a page that draws slowly', async () => {
      await call('navigate_page', {url: `${base}/taps`});
      const target = {uid: await uid('Touch only')};
      await js(`() => { (function slow() { const end = performance.now() + 170;
        while (performance.now() < end); requestAnimationFrame(slow); })(); }`);
      const started = Date.now();
      await call('click', target);
      assert.ok(Date.now() - started < 12000);
      assert.match(await js('() => window.k'), /\n1\n/);
    });

    it('edits fields inside components and leaves read-only ones', async () => {
      await call('navigate_page', {url: `${base}/taps`});
      await js(`() => { const root = xf.shadowRoot; root.innerHTML = '<input value="abc">';
        root.querySelector('input').focus(); root.querySelector('input').setSelectionRange(3, 3); }`);
      await call('press_key', {key: 'Backspace'});
      assert.match(
        await js('() => xf.shadowRoot.querySelector("input").value'),
        /"ab"/,
      );
      await js('() => { nx.readOnly = true; nx.focus(); }');
      assert.match(await call('type_text', {text: 'x'}), /not a text field/);
    });

    it('double taps something that opens a dialog', async () => {
      await open();
      const ask = {uid: await uid('Ask me'), dblClick: true};
      assert.match(await call('click', ask), /A dialog opened/);
      await call('handle_dialog', {action: 'dismiss'});
    });

    it('keeps parallel calls apart', async () => {
      await call('navigate_page', {url: `${base}/taps`});
      const button = {uid: await uid('Tap me')};
      const touch = {uid: await uid('Touch only')};
      await Promise.all([
        call('click', button),
        call('click', touch),
        call('click', button),
      ]);
      assert.match(await js('() => [window.n, window.k]'), /\[2,1\]/);
    });

    it('keeps a dialog open while switching away and back', async () => {
      await open();
      await call('click', {uid: await uid('Ask me')});
      await call('select_device', {device: 'mac'});
      assert.match(
        await call('select_device', {device: device ?? ''}),
        /is selected\. A dialog is open: "Your name\?"/,
      );
      await call('handle_dialog', {action: 'accept', promptText: 'Bo'});
      assert.match(await out(), /answer Bo/);
    });

    it('drags', async () => {
      await open();
      await js(
        `() => { window.moves = 0; addEventListener('touchmove', () => moves++); }`,
      );
      await call('drag', {
        from_uid: await uid('Drag me'),
        to_uid: await uid('Drop here'),
      });
      assert.match(await out(), /dropped payload/);
      assert.match(await js('() => moves'), /\n5\n/);
    });

    it('presses keys', async () => {
      await call('navigate_page', {url: `${base}/taps`});
      await call('click', {uid: await uid('Notes')});
      await call('type_text', {text: 'ab', submitKey: 'Enter'});
      for (const key of ['c', 'x', 'Backspace', 'ArrowLeft', 'd']) {
        await call('press_key', {key});
      }
      assert.match(await js('() => ta.value'), /"ab\\ndc"/);
      await call('press_key', {key: 'Tab'});
      assert.match(await js('() => document.activeElement.id'), /"nx"/);
    });

    it('waits for a slow page in a new tab', async () => {
      for (let n = 0; n < 3; n++) {
        const pages = await call('new_page', {url: `${base}/slow`});
        assert.match(pages, /\* .*\/slow/);
        assert.match(await js('() => document.title'), /Slow/);
        const id = Number(/pageId=(\d+) \*/.exec(pages)?.[1]);
        await call('close_page', {pageId: id});
      }
    });

    it('says what iOS cannot do', async () => {
      const target = {uid: await uid('Tap me')};
      assert.match(await fails('hover', target), /no hover/);
      assert.match(await fails('right_click', target), /no right-click/);
      for (const tool of ['resize_page', 'set_device_emulation']) {
        assert.match(await fails(tool, {width: 400, height: 700}), /is fixed/);
      }
    });

    it('sees errors from page load', {skip: !simulator}, async () => {
      const count = (text: string, part: RegExp) =>
        text.match(new RegExp(part, 'g'))?.length ?? 0;
      const opened = await call('navigate_page', {url: `${base}/crash`});
      assert.match(opened, /console error/);
      const logs = await call('list_console_messages');
      assert.strictEqual(count(logs, /\[LOG\] starting/), 1, logs);
      assert.strictEqual(count(logs, /find variable: startApp/), 1, logs);
      assert.match(logs, /startApp\n +at http.*\/crash:2:9/);
      assert.match(logs, /not allowed by Access-Control-Allow-Origin/);
      const id = Number(/msgid=(\d+) \S+ \[ERROR\] Ref/.exec(logs)?.[1]);
      assert.match(await call('get_console_message', {msgid: id}), /startApp/);

      await js('() => { console.error("late error"); }');
      const later = await call('list_console_messages');
      assert.strictEqual(count(later, /late error/), 1, later);

      // Also on pages that a tap leads to, without the messages before it.
      await call('click', {uid: await uid('Again')});
      const fresh = await call('list_console_messages');
      assert.strictEqual(count(fresh, /find variable: startApp/), 1, fresh);
      assert.ok(!/late error/.test(fresh), fresh);
      await call('clear_console');
      assert.match(await call('list_console_messages'), /No console messages/);
    });

    it('turns to landscape and back', async () => {
      await call('navigate_page', {url: `${base}/edges`});
      const size = () => js('() => innerWidth > innerHeight');
      assert.match(await size(), /false/);
      if (/iPhone/.test(await js('() => navigator.userAgent'))) {
        assert.match(
          await call('get_safe_area_insets'),
          /left: 0px[\s\S]*upright[\s\S]*orientation: "landscape"/,
        );
      }
      const turned = await call('select_device', {orientation: 'landscape'});
      const [, width, height] = /Landscape, (\d+)x(\d+)/.exec(turned) ?? [];
      assert.ok(Number(width) > Number(height), turned);
      assert.match(await size(), /true/);
      const sideways = await call('get_safe_area_insets');
      assert.match(sideways, /left: [1-9]\d*px/);
      assert.doesNotMatch(sideways, /upright/);
      await call('click', {uid: await uid('Top')});
      await call('click', {uid: await uid('Low')});
      await call('click', {uid: await uid('Top')});
      assert.match(await js('() => [window.top1, window.low].join()'), /"2,1"/);
      await call('take_screenshot');
      assert.match(
        await call('select_device', {orientation: 'landscape'}),
        /Landscape/,
      );
      assert.match(
        await call('select_device', {orientation: 'portrait'}),
        /Portrait, \d+x\d+/,
      );
      assert.match(await size(), /false/);
    });

    it(
      'warns once about fields that make an iPhone zoom in',
      {skip: /ipad/i.test(device ?? '')},
      async () => {
        const fill = async (label: string) =>
          call('fill', {uid: await uid(label), value: 'x'});
        await call('navigate_page', {url: `${base}/edges`});
        assert.ok(!/zoom/.test(await fill('Big')));
        assert.ok(!/zoom/.test(await fill('Nearly')));
        assert.match(await fill('Small'), /13px[\s\S]*zooms/);
        assert.ok(!/zoom/.test(await fill('Tiny')));

        await call('navigate_page', {url: `${base}/edges?`});
        assert.match(
          await call('click', {uid: await uid('Tiny')}),
          /12px[\s\S]*zooms/,
        );

        await call('navigate_page', {url: `${base}/edges?,maximum-scale=1`});
        assert.ok(!/zoom/.test(await fill('Tiny')));
      },
    );

    it('switches to the Mac and back', async () => {
      await call('navigate_page', {url: `${base}/taps`});
      await call('select_device', {device: 'mac'});
      await open();
      assert.match(await js('() => navigator.maxTouchPoints'), /\n0\n/);
      await call('select_device', {device: device ?? ''});
      assert.match(await js('() => document.title'), /Taps/);
    });
  });
});
