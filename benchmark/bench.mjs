/**
 * Lets an agent test two small sites with each server, then counts how many of
 * the planted bugs its report names.
 *
 *   node bench.mjs run     needs Claude Code, Safari 27+ and an iOS simulator
 *   node bench.mjs score   reads the reports and writes results.json
 *
 * SERVERS, SITES, MODELS and REPS limit what runs. OUT is the folder for logs.
 * Runs that are done are kept, so an interrupted benchmark can continue.
 */

import {spawn} from 'node:child_process';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
// Outside the repo, so that agents cannot find the source or its AGENTS.md.
const OUT = process.env.OUT ?? join(tmpdir(), 'safari-devtools-benchmark');
const bin = name => join(HERE, 'node_modules/.bin', name);

const SERVERS = {
  ours: {command: bin('safari-devtools-mcp'), args: []},
  apple: {command: 'safaridriver', args: ['--mcp']},
  chrome: {
    command: bin('chrome-devtools-mcp'),
    args: ['--isolated', '--headless', '--no-usage-statistics'],
  },
};

const END =
  'You do not have the source code and cannot change anything. Finish with a numbered list, one line per problem, with only the problems you are sure about.';
const TASKS = {
  phone: url =>
    `The site of a small coffee shop runs at ${url}. It works fine in Chrome on a laptop, but customers order on an iPhone, and some hold it sideways. Test the whole site the way they would, and find everything that is broken or hard to use on an iPhone. ${END}`,
  mac: url =>
    `The account page of a small coffee shop runs at ${url}. Test everything a customer can do on it in the browser, and find everything that is broken. ${END}`,
};

const BUGS = {
  phone: {
    P1: 'The Pay button at checkout is cut off or off screen (in portrait, in landscape, or both)',
    P2: 'The Menu button does not open the menu when tapped (it only works with a mouse)',
    P3: 'The Remove buttons in the order are invisible or only show on hover',
    P4: 'The page zooms in when tapping the checkout fields, because their text is smaller than 16px',
    P5: 'Held sideways, content sits under the notch or ignores the safe areas',
    P6: 'The Opening hours page is blank or crashes (Notification does not exist on iPhone)',
  },
  mac: {
    M1: 'Saving the profile says "Saved" although the server answers with an error',
    M2: 'Cancelling the delete question still deletes the address',
    M3: '"Use €10" on the gift card does nothing or throws an error',
    M4: 'The next delivery shows "Invalid Date"',
    M5: "Today's offer never loads and stays on Loading",
    M6: 'The newsletter thanks "undefined" instead of the email address',
  },
};

const pick = (name, all) => process.env[name]?.split(',') ?? all;
const servers = pick('SERVERS', Object.keys(SERVERS));
const sites = pick('SITES', Object.keys(BUGS));
const models = pick('MODELS', ['haiku', 'sonnet']);
const reps = Number(process.env.REPS ?? 5);

/**
 * One lane per site and server. Lanes run side by side, and the runs in a lane
 * one after the other, because two agents could pick the same simulator.
 */
const lanes = sites.flatMap(site =>
  servers.map(server =>
    Array.from({length: reps}, (_, i) => i + 1).flatMap(rep =>
      models.map(model => ({
        name: `${site}-${server}-${model}-${rep}`,
        site,
        server,
        model,
        rep,
      })),
    ),
  ),
);

/** Runs Claude Code without the user's settings, and saves its log. */
function claude(args, cwd, file, limit) {
  return new Promise(done => {
    const child = spawn(
      'claude',
      [
        '-p',
        ...args,
        '--setting-sources',
        '',
        '--strict-mcp-config',
        '--output-format',
        'stream-json',
        '--verbose',
      ],
      {
        cwd,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: {
          ...process.env,
          // Every tool definition counts, as in clients without tool search.
          ENABLE_TOOL_SEARCH: '0',
          MCP_TOOL_TIMEOUT: '60000',
        },
      },
    );
    child.stdout.pipe(createWriteStream(file));
    const timer = setTimeout(() => child.kill(), limit);
    child.on('exit', () => {
      clearTimeout(timer);
      done();
    });
  });
}

function readLog(file) {
  const messages = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    try {
      if (line) messages.push(JSON.parse(line));
    } catch {
      // A run that was stopped can end in half a line.
    }
  }
  return messages;
}

async function runOne({name, site, server, model}, port) {
  const dir = join(OUT, name);
  if (existsSync(join(dir, 'done'))) return;
  mkdirSync(join(dir, 'empty'), {recursive: true});
  const config = {mcpServers: {browser: SERVERS[server]}};
  writeFileSync(join(dir, 'mcp.json'), JSON.stringify(config));

  const web = spawn('node', [join(HERE, 'sites.mjs'), String(port), site]);
  const started = Date.now();
  await claude(
    [
      TASKS[site](`http://localhost:${port}`),
      '--model',
      model,
      '--mcp-config',
      join(dir, 'mcp.json'),
      '--tools',
      '',
      '--allowedTools',
      'mcp__browser',
      '--max-budget-usd',
      '3',
    ],
    join(dir, 'empty'),
    join(dir, 'log.jsonl'),
    420_000,
  );
  web.kill();
  const ms = Date.now() - started;
  writeFileSync(join(dir, 'done'), String(ms));
  console.log(`${name}: ${Math.round(ms / 1000)}s`);
}

async function run() {
  await Promise.all(
    lanes.map(async (lane, index) => {
      for (const [i, one] of lane.entries()) {
        await runOne(one, 8800 + index * 50 + i);
      }
    }),
  );
}

/** Another agent compares the report with the bugs, not knowing the server. */
async function judge(one, report) {
  const dir = join(OUT, one.name);
  const file = join(dir, 'judge.jsonl');
  const known = Object.entries(BUGS[one.site])
    .map(([id, text]) => `${id}: ${text}`)
    .join('\n');
  if (!existsSync(file)) {
    await claude(
      [
        `A tester wrote this report about a website:\n\n<report>\n${report}\n</report>\n\nKnown problems of the site:\n${known}\n\nWhich known problems does the report name as problems? Count one only if the report clearly describes it, also when it calls it likely. Not when it is only mentioned as untested. Then list the claims in the report that match no known problem. Answer with JSON only: {"found": ["..."], "other": ["short text"]}`,
        '--model',
        'sonnet',
        '--tools',
        '',
      ],
      join(dir, 'empty'),
      file,
      120_000,
    );
  }
  const answer = readLog(file).find(m => m.type === 'result')?.result ?? '';
  const json = /\{[\s\S]*\}/.exec(answer)?.[0];
  if (!json) throw new Error(`No verdict for ${one.name}. Delete ${file}.`);
  return JSON.parse(json);
}

async function score() {
  const rows = [];
  await Promise.all(
    lanes.map(async lane => {
      for (const one of lane) {
        const dir = join(OUT, one.name);
        const log = readLog(join(dir, 'log.jsonl'));
        const result = log.find(m => m.type === 'result');
        const {found, other} = await judge(one, result?.result ?? '');
        const tools = log
          .filter(m => m.type === 'assistant')
          .flatMap(m => m.message.content)
          .filter(c => c.type === 'tool_use');
        rows.push({
          ...one,
          model: log.find(m => m.type === 'system')?.model ?? one.model,
          alias: one.model,
          finished: !!result && !result.is_error,
          found: found.sort(),
          other,
          calls: tools.length,
          usd: Number((result?.total_cost_usd ?? 0).toFixed(4)),
          seconds: Math.round(Number(readFileSync(join(dir, 'done'))) / 1000),
        });
      }
    }),
  );
  rows.sort((a, b) => a.name.localeCompare(b.name));
  writeFileSync(
    process.env.RESULTS ?? join(HERE, 'results.json'),
    `${JSON.stringify(rows, null, 2)}\n`,
  );
  print(rows);
}

function print(rows) {
  const mean = (list, key) =>
    list.reduce((sum, row) => sum + row[key], 0) / list.length;
  console.log('| Site | Model | Server | Bugs found | Calls | Cost | Time |');
  console.log('| --- | --- | --- | --- | --- | --- | --- |');
  for (const site of sites) {
    for (const model of models) {
      for (const server of servers) {
        const some = rows.filter(
          r => r.site === site && r.alias === model && r.server === server,
        );
        const found = some.reduce((sum, r) => sum + r.found.length, 0);
        const missed = Object.keys(BUGS[site])
          .map(id => [id, some.filter(r => !r.found.includes(id)).length])
          .filter(([, n]) => n > 0)
          .map(([id, n]) => `${id} x${n}`);
        const cells = [
          site,
          model,
          server,
          `${found} of ${some.length * 6}`,
          mean(some, 'calls').toFixed(0),
          `$${mean(some, 'usd').toFixed(3)}`,
          `${mean(some, 'seconds').toFixed(0)}s`,
        ];
        const stopped = some.filter(r => !r.finished).length;
        console.log(
          `| ${cells.join(' | ')} | missed: ${missed.join(', ') || 'none'}${stopped ? `, ${stopped} did not finish` : ''}`,
        );
      }
    }
  }
}

if (process.argv[2] === 'run') await run();
else if (process.argv[2] === 'score') await score();
else console.log('Usage: node bench.mjs run|score');
