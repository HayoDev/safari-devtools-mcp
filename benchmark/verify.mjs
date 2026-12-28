/**
 * Shows that the planted bugs really happen, in Safari on the Mac and on an
 * iPhone simulator. Prints what to expect next to what the page did.
 *
 *   node verify.mjs [simulator name]
 */

import {spawn} from 'node:child_process';
import {dirname, join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const simulator = process.argv[2] ?? 'iPhone 17';

async function open(site, port) {
  const web = spawn('node', [join(HERE, 'sites.mjs'), String(port), site]);
  const client = new Client({name: 'verify', version: '1'});
  await client.connect(
    new StdioClientTransport({
      command: join(HERE, 'node_modules/.bin/safari-devtools-mcp'),
    }),
  );
  const call = async (name, args = {}) => {
    const {content} = await client.callTool(
      {name, arguments: args},
      undefined,
      {timeout: 240_000},
    );
    return content.map(part => part.text ?? '').join('\n');
  };
  const uid = async label => {
    const lines = (await call('take_snapshot')).split('\n');
    const line = lines.find(text => text.includes(label)) ?? '';
    return /\[(e\d+)\]/.exec(line)?.[1] ?? `missing ${label}`;
  };
  const js = async code => {
    const text = await call('evaluate_script', {function: `() => ${code}`});
    return JSON.parse(/```json\n([\s\S]*?)\n```/.exec(text)?.[1] ?? 'null');
  };
  const close = async () => {
    await client.close();
    web.kill();
  };
  return {url: `http://localhost:${port}`, call, uid, js, close};
}

function report(id, expected, actual, ok) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${id} ${expected}: ${actual}`);
  if (!ok) process.exitCode = 1;
}

async function phone() {
  const {url, call, uid, js, close} = await open('phone', 8701);
  try {
    await call('select_device', {device: simulator});
    await call('navigate_page', {url});
    await call('click', {uid: await uid('"Add"')});
    await call('click', {uid: await uid('"Menu"')});
    const menu = await js('document.querySelector(".menu").className');
    report('P2', 'the menu stays closed', menu, menu === 'menu');

    await call('navigate_page', {url: `${url}/cart`});
    const shown = await js(
      'getComputedStyle(document.querySelector(".rm")).opacity',
    );
    report('P3', 'Remove has opacity 0', shown, shown === '0');

    await call('navigate_page', {url: `${url}/checkout`});
    const [bottom, height] = await js(
      '[document.querySelector(".pay").getBoundingClientRect().bottom, innerHeight]',
    );
    report(
      'P1',
      'Pay ends below the screen',
      `${bottom} of ${height}`,
      bottom > height,
    );
    const size = await js(
      'parseFloat(getComputedStyle(document.querySelector("input")).fontSize)',
    );
    report('P4', 'fields are under 16px', size, size < 16);

    await call('navigate_page', {url: `${url}/hours`});
    const length = await js('document.querySelector("main").innerHTML.length');
    report('P6', 'Opening hours is empty', `${length} characters`, !length);

    await call('navigate_page', {url});
    await call('select_device', {orientation: 'landscape'});
    const left = await js(
      'document.querySelector(".top strong").getBoundingClientRect().x',
    );
    report('P5', 'the title starts under the notch', `x ${left}`, left < 40);
    await call('select_device', {orientation: 'portrait'});
  } finally {
    await close();
  }
}

async function mac() {
  const {url, call, uid, js, close} = await open('mac', 8702);
  try {
    const text = selector =>
      js(`document.querySelector(${JSON.stringify(selector)}).textContent`);
    await call('navigate_page', {url});
    await sleep(500);
    const offer = await text('#of');
    report('M5', 'the offer never loads', offer, offer.startsWith('Loading'));
    const delivery = await text('#dl');
    report('M4', 'no date', delivery, delivery.includes('Invalid Date'));

    await call('click', {uid: await uid('Save profile')});
    await sleep(500);
    const saved = await text('#ps');
    report('M1', 'claims it saved', saved, saved === 'Saved.');

    await call('click', {uid: await uid('Delete Main')});
    await call('handle_dialog', {action: 'dismiss'});
    const left = await js('document.querySelectorAll("#ad li").length');
    report('M2', 'deletes after Cancel', `${left} of 2 left`, left === 1);

    await call('click', {uid: await uid('Use €10')});
    const balance = await js(
      'document.querySelector("gift-card").shadowRoot.querySelector("b").textContent',
    );
    report('M3', 'the balance stays €20', balance, balance === '€20');

    await call('fill', {uid: await uid('"Email"'), value: 'a@example.com'});
    await call('click', {uid: await uid('"Subscribe"')});
    const thanks = await js(
      'document.querySelector("iframe").contentDocument.querySelector("p").textContent',
    );
    report('M6', 'thanks nobody', thanks, thanks.includes('undefined'));
  } finally {
    await close();
  }
}

const results = await Promise.allSettled([phone(), mac()]);
for (const {status, reason} of results) {
  if (status === 'rejected') {
    console.log(`FAIL ${reason}`);
    process.exitCode = 1;
  }
}
process.exit();
