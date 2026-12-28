# Safari DevTools MCP

An MCP server that lets coding agents debug pages in Safari on macOS. It is the
Safari counterpart to chrome-devtools-mcp, so tool names and parameters follow
that project wherever Safari allows.

## Commands

- `npm run build`: compile
- `npm test`: build and run unit tests. No browser needed
- `SAFARI_E2E=native npm run test:e2e`: test against real Safari 27+. Opens a window
- `SAFARI_E2E=webdriver npm run test:e2e`: same for the WebDriver engine. Quit Safari first
- `SAFARI_E2E=native SAFARI_E2E_DEVICE="iPhone 17" npm run test:e2e`: same on an
  iOS simulator. A physical device also needs `SAFARI_E2E_HOST`, this Mac's
  network address
- `npm run format`: fix lint and formatting
- `npm run check-format` and `npm run typecheck`: check only

Run `npm run format` and `npm test` before finishing. Changes to a driver or an
injected script also need an end-to-end run.

## Architecture

- `src/index.ts`: server factory. New tool modules are registered here
- `src/tools/`: one file per category. Tools only talk to `BrowserDriver`
- `src/BrowserDriver.ts`: abstract driver. Anything plain page JavaScript can do
  belongs here, on top of `execute()`
- `src/native/`: engine for Safari 27+, a client of `safaridriver --mcp`
- `src/SafariDriver.ts`: Selenium engine for older Safari
- `src/devices.ts`: lists iOS devices and holds the current session
- `src/IosDriver.ts`: Selenium engine for iOS. Read
  `docs/design/2026-12-27-ios-devices.md` before changing how it taps
- `src/injected/`: scripts that run in the page. Find elements with the helpers in
  `dom.ts`, which also look inside components and iframes
- `src/formatters/`: tool output
- `skills/`: guides served as MCP prompts
- `benchmark/`: compares this server with Apple's and Chrome's. `results.json` is
  measured, never edited by hand
- `docs/design/`: why things are the way they are. Read
  `2026-12-27-native-engine.md` before changing `src/native/`

A new tool must work on both engines, or fail with a message that says which
Safari version or engine it needs.

## Designing tools for agents

- Keep output short. Every character is paid for on each call.
- Report what changed, so the agent does not need a second call to find out.
- Errors say what to do next.
- Throw errors from handlers. The server turns them into MCP errors.
- Never report success for something that was not checked or did not happen.

## Rules for TypeScript

- Do not use `any` type.
- Do not use `as` keyword for type casting.
- Do not use `!` operator for type assertion.
- Do not use `// @ts-ignore` comments.
- Do not use `// @ts-nocheck` comments.
- Do not use `// @ts-expect-error` comments.
- Prefer `for..of` instead of `forEach`.
- Use consistent type imports (`import type {Foo}`).
- No floating promises — always `await` or explicitly handle.
- Prefix unused variables/args with `_` (e.g. `_params`).
- Use `curly` braces for multi-line blocks (single-line `if` without braces is OK).

## Formatting (oxfmt)

- No bracket spacing: `{foo}` not `{ foo }`.
- Single quotes, not double quotes.
- Trailing commas everywhere (ES5+).
- Arrow parens: avoid when possible (`x => x`, not `(x) => x`).
- One attribute per line in JSX/HTML-like contexts.
- Print width: 80 characters.
- Line endings: LF only.

## Rules for Injected Scripts

- Scripts in `src/injected/` are vanilla JavaScript (no TypeScript features).
- They run in the browser context, not Node.js — no `require`, `import`, or Node APIs.
- Always guard against re-injection with `window.__safariDevTools*Initialized` checks.
- Truncate serialized objects to prevent memory issues (max 1-2KB per entry).
- Use `var` instead of `let`/`const` for broadest browser compatibility.

## Releasing

Releases are automated with release-please:

1. Merge a pull request to `main` with a conventional title. `feat:` gives a
   minor version, `fix:` a patch, `feat!:` a major one.
2. release-please opens or updates a `chore(main): release` pull request with
   the version bump and changelog.
3. Merging that pull request tags the release and publishes to npm and the MCP
   registry.

Do not edit versions or `CHANGELOG.md` by hand.
