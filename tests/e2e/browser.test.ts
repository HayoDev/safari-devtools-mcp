/**
 * End-to-end tests against real Safari. Opt in with
 *   SAFARI_E2E=native    npm run test:e2e
 *   SAFARI_E2E=webdriver npm run test:e2e
 * SAFARI_E2E_CAPS adds WebDriver capabilities as JSON, e.g. a simulator.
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
import type {BrowserDriver} from '../../src/BrowserDriver.js';
import {createDriver, parseEngine} from '../../src/engine.js';
import {createSafariMcpServer} from '../../src/index.js';
import {SafariDriver} from '../../src/SafariDriver.js';

const engine = process.env.SAFARI_E2E;
const native = engine === 'native';
const caps = process.env.SAFARI_E2E_CAPS;
const mobile = !!caps;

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

describe(`Safari (${engine ?? 'skipped'})`, {skip: !engine}, () => {
  let http: Server;
  let base: string;
  let driver: BrowserDriver;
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
    http = createServer((req, res) => {
      if (req.url?.startsWith('/data.json')) {
        res.setHeader('content-type', 'application/json');
        res.end('{"ok":true}');
      } else if (req.url === '/' || req.url === '/second') {
        res.setHeader('content-type', 'text/html');
        res.end(
          req.url === '/' ? PAGE : '<title>Second</title><h1>Second page</h1>',
        );
      } else if (req.url === '/favicon.ico') {
        res.statusCode = 204;
        res.end();
      } else {
        res.statusCode = 404;
        res.end('missing');
      }
    });
    await new Promise<void>(resolve => {
      http.listen(0, '127.0.0.1', resolve);
    });
    const address = http.address();
    assert.ok(address && typeof address === 'object');
    base = `http://127.0.0.1:${address.port}`;
    dir = await mkdtemp(join(tmpdir(), 'safari-e2e-'));

    driver = caps
      ? new SafariDriver(JSON.parse(caps))
      : createDriver(parseEngine(engine));
    const {server} = createSafariMcpServer({driver});
    const [a, b] = InMemoryTransport.createLinkedPair();
    client = new Client({name: 'e2e', version: '1'});
    await Promise.all([server.connect(a), client.connect(b)]);
    await open();
  });

  after(async () => {
    await driver?.close();
    http?.close();
    http?.closeAllConnections();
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

  it('fills checkboxes and dates', {skip: !native}, async () => {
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
    if (!mobile) assert.match(await js('() => n.value'), /""/);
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
    if (!mobile) assert.match(await out(), /double/);
    assert.match(await fails('click', {uid: 'e99999'}), /Take a new snapshot/);
  });

  it('refuses covered elements', {skip: !native}, async () => {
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

  it('uploads a file', {skip: mobile}, async () => {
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
        /Safari 27/,
      );
    }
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
    await raw('navigate_page', {url: 'http://127.0.0.1:9/'});
    assert.ok(Date.now() - started < 10000);
    await open();
    assert.match(await js('() => document.title'), /Fixture/);
  });
});
