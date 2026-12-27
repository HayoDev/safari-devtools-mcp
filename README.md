# Safari DevTools MCP

[![npm version](https://img.shields.io/npm/v/safari-devtools-mcp.svg)](https://npmjs.org/package/safari-devtools-mcp)
[![npm downloads](https://img.shields.io/npm/dm/safari-devtools-mcp.svg)](https://npmjs.org/package/safari-devtools-mcp)
[![license](https://img.shields.io/npm/l/safari-devtools-mcp.svg)](https://github.com/HayoDev/safari-devtools-mcp/blob/main/LICENSE)
[![node](https://img.shields.io/node/v/safari-devtools-mcp.svg)](https://npmjs.org/package/safari-devtools-mcp)

`safari-devtools-mcp` lets your coding agent (such as Claude, Cursor, Copilot or Gemini) control and inspect a live Safari browser on macOS. It acts as a Model-Context-Protocol (MCP) server, giving your AI coding assistant access to Safari DevTools for debugging, automation, and testing.

It is the Safari counterpart to [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp): same tool names and closely matching parameters, so an agent that can debug your site in Chrome can check it in Safari the same way.

## [Changelog](./CHANGELOG.md) | [Contributing](./CONTRIBUTING.md)

> **Note:** This server exposes browser content (page data, console logs, network traffic) to MCP clients. Avoid browsing sensitive websites or entering credentials while a session is active.

## Why safari-devtools-mcp?

Safari 27 includes [its own MCP server](https://webkit.org/blog/18136/introducing-the-safari-mcp-server-for-web-developers/). On Safari 27 and later this project runs on top of it, and adds:

- **Chrome-compatible tools**: `take_snapshot`, `click`, `fill_form`, `list_network_requests` and the rest work like their Chrome namesakes
- **Tools Apple's server does not have**: cookies, localStorage and sessionStorage, computed styles, `wait_for`, file upload, drag and drop, element screenshots, light/dark emulation
- **Fewer steps for the agent**: input tools report navigation, dialogs, new pages and new console errors, and can return a fresh snapshot in the same call
- **Real iPhone and iPad Safari**: the same tools on a simulator or a physical device, and back to the Mac, in one session
- **iOS and WebKit checks**: viewport, safe areas, home screen readiness and CSS support
- **Support for older Safari**: Safari 26 and earlier use a built-in WebDriver engine

## Requirements

- **macOS** (Safari and SafariDriver are Apple-exclusive)
- **Node.js 18+** (22+ recommended)
- **Safari** with remote automation enabled

### Safari setup

1. Safari > Settings > Advanced > check **"Show features for web developers"**
2. Safari > Settings > Developer > check **"Allow remote automation and external agents"** (on older versions: **"Allow Remote Automation"**)

Or run `safaridriver --enable`, which asks for your password.

## Getting started

Standard MCP config:

```json
{
  "mcpServers": {
    "safari-devtools": {
      "command": "npx",
      "args": ["-y", "safari-devtools-mcp@latest"]
    }
  }
}
```

<details>
<summary>Claude Code</summary>

```bash
claude mcp add safari-devtools -- npx -y safari-devtools-mcp@latest
```

Or add to your project's `.mcp.json` using the standard config above.

</details>

<details>
<summary>Claude Desktop</summary>

Add the standard config to `~/Library/Application Support/Claude/claude_desktop_config.json`.

</details>

<details>
<summary>Cursor</summary>

Add the standard config to your Cursor MCP settings.

</details>

<details>
<summary>VS Code</summary>

Add the standard config to `.vscode/mcp.json`.

</details>

<details>
<summary>Copilot CLI</summary>

```bash
copilot mcp add safari-devtools -- npx -y safari-devtools-mcp@latest
```

</details>

<details>
<summary>Gemini CLI</summary>

```bash
gemini mcp add safari-devtools -- npx -y safari-devtools-mcp@latest
```

Or add the standard config to your `~/.gemini/settings.json`.

</details>

<details>
<summary>Gemini Code Assist</summary>

Add the standard config to your `.gemini/settings.json` in the project root.

</details>

<details>
<summary>JetBrains AI Assistant & Junie</summary>

Add the standard config to your `.junie/mcp.json` in the project root.

</details>

<details>
<summary>Raycast</summary>

Open "Install MCP Server" in Raycast and fill in:

- **Command**: `npx`
- **Arguments**: `-y safari-devtools-mcp@latest`

Or copy the standard config JSON above before opening the command — Raycast will auto-fill the form.

</details>

<details>
<summary>Visual Studio</summary>

Add the standard config to your `.vs/mcp.json` in the solution root.

</details>

<details>
<summary>Warp</summary>

Add the standard config to your Warp MCP settings file at `~/.warp/mcp.json`.

</details>

<details>
<summary>From source</summary>

```bash
git clone https://github.com/HayoDev/safari-devtools-mcp.git
cd safari-devtools-mcp
npm install && npm run build
```

Then point your MCP client to the built entry point:

```json
{
  "mcpServers": {
    "safari-devtools": {
      "command": "node",
      "args": [
        "/path/to/safari-devtools-mcp/build/src/bin/safari-devtools-mcp.js"
      ]
    }
  }
}
```

</details>

### Your first prompt

> Navigate to https://example.com, take a snapshot, and list any console errors.

### Slim mode

Use `--slim` to reduce token usage with shorter tool descriptions. Useful when working with context-limited models or long conversations:

```json
{
  "mcpServers": {
    "safari-devtools": {
      "command": "npx",
      "args": ["-y", "safari-devtools-mcp@latest", "--slim"]
    }
  }
}
```

### Engines

| Engine      | Used for            | Notes                                                                                     |
| ----------- | ------------------- | ----------------------------------------------------------------------------------------- |
| `native`    | Safari 27+          | Works while Safari is open, records from page load, allows several sessions               |
| `webdriver` | Safari 26 and older | One session at a time. Can read and set HttpOnly cookies. On Safari 27, quit Safari first |

The right one is picked automatically. To choose yourself, add `--engine native` or `--engine webdriver` to `args`.

## iPhone and iPad

Ask your agent to check the page on an iPhone, or name a device:

> Open localhost:3000 on the iPhone 17 simulator and check that the menu opens.

The agent uses `select_device` to list devices and switch between them. Mac Safari keeps its tabs in the meantime.

- **Simulators** need [Xcode](https://developer.apple.com/xcode/) with an iOS simulator installed. They are started when needed.
- **Physical devices** must be paired with this Mac, connected and unlocked. On the device, open Settings > Apps > Safari > Advanced and turn on **Web Inspector** and **Remote Automation**. `localhost` is the device itself there, so use your Mac's network address. Support for physical devices is new and has only been tested on simulators so far.

What is different on iOS:

- There is no hover, right-click, resizing or full-page screenshot.
- Console messages and requests from before the page finished loading are not recorded.
- On a scrolled page, some iOS versions put real taps in the wrong place. The server detects this and sends the tap by script instead, and says so. Popups do not open that way.
- Drags are sent by script, and typing inside an iframe is not possible.

## Prompts (skills)

The server exposes guided debugging workflows as MCP prompts. Clients that support prompts (e.g. Claude Desktop, Claude Code) can invoke them by name:

| Prompt                      | Description                                                                      |
| --------------------------- | -------------------------------------------------------------------------------- |
| `safari-devtools`           | Getting started — tool overview, recommended workflow, and Safari-specific notes |
| `a11y-debugging`            | Accessibility audit — a11y tree inspection, axe-core injection, WCAG checks      |
| `safari-specific-debugging` | Debug WebKit quirks — CSS prefixes, JS feature gaps, ITP/CORS issues             |
| `performance-debugging`     | Performance analysis — Navigation Timing, Core Web Vitals, resource waterfall    |

## Tools (50)

### Debugging

| Tool                    | Description                                                             |
| ----------------------- | ----------------------------------------------------------------------- |
| `list_console_messages` | List console messages with filtering by level (log, warn, error)        |
| `get_console_message`   | Get a detailed message including stack trace and arguments              |
| `clear_console`         | Clear all captured console messages                                     |
| `list_network_requests` | Monitor network requests — Fetch, XHR, and resource loads               |
| `get_network_request`   | Get full request/response details with headers and body                 |
| `clear_network`         | Clear all captured network requests                                     |
| `evaluate_script`       | Execute JavaScript in the browser context and return results            |
| `take_screenshot`       | Capture a PNG of the viewport, the full page (Safari 27+) or an element |
| `take_snapshot`         | Compact page snapshot with stable UIDs for element targeting            |

### Page content

| Tool               | Description                                                 |
| ------------------ | ----------------------------------------------------------- |
| `get_page_content` | Get the page title, URL, and visible text content           |
| `get_html_source`  | Get the full HTML source of the page                        |
| `extract_links`    | Extract all links with their text, href, and rel attributes |
| `extract_meta`     | Extract meta tags (og:, twitter:, description, etc.)        |

### Navigation

| Tool            | Description                                                |
| --------------- | ---------------------------------------------------------- |
| `list_pages`    | List the pages open in the automation window               |
| `select_page`   | Switch to a specific tab                                   |
| `new_page`      | Open a new tab and navigate to a URL                       |
| `close_page`    | Close a tab                                                |
| `navigate_page` | Navigate to a URL, go back, forward, or reload             |
| `wait_for`      | Wait for text, a CSS selector or a JavaScript condition    |
| `resize_page`   | Resize the page to exact dimensions                        |
| `handle_dialog` | Accept or dismiss browser dialogs (alert, confirm, prompt) |

### Scroll

| Tool                | Description                                        |
| ------------------- | -------------------------------------------------- |
| `scroll`            | Scroll the page in any direction by a given amount |
| `scroll_to_element` | Scroll an element into view by its UID             |

### CSS inspection

| Tool                 | Description                                    |
| -------------------- | ---------------------------------------------- |
| `get_computed_style` | Get computed CSS styles for any element by UID |

### Cookies & storage

| Tool             | Description                                                        |
| ---------------- | ------------------------------------------------------------------ |
| `get_cookies`    | Get browser cookies, optionally filtered by name or domain         |
| `set_cookie`     | Set a cookie with name, value, and optional attributes             |
| `delete_cookie`  | Delete a cookie by name, or delete all cookies                     |
| `get_storage`    | Read from localStorage or sessionStorage                           |
| `set_storage`    | Write a key-value pair to localStorage or sessionStorage           |
| `delete_storage` | Delete a key or clear all entries from localStorage/sessionStorage |

### Input automation

| Tool            | Description                                          |
| --------------- | ---------------------------------------------------- |
| `click`         | Click an element by UID from a snapshot              |
| `click_at`      | Click at specific x/y coordinates                    |
| `right_click`   | Right-click (context menu) on an element             |
| `select_option` | Select an option from a dropdown by value or label   |
| `hover`         | Hover over an element                                |
| `fill`          | Type into an input field or select from a dropdown   |
| `fill_form`     | Fill multiple form fields at once                    |
| `type_text`     | Type text into the currently focused element         |
| `drag`          | Drag and drop between elements                       |
| `press_key`     | Press a key or combination (e.g., `Meta+A`, `Enter`) |
| `upload_file`   | Upload a file through a file input                   |

Input tools accept `includeSnapshot: true` to return the updated page in the same call.

### Devices

| Tool            | Description                                                           |
| --------------- | --------------------------------------------------------------------- |
| `select_device` | List iPhones, iPads and simulators, or switch to one or back to `mac` |

### Emulation

| Tool                     | Description                                                             |
| ------------------------ | ----------------------------------------------------------------------- |
| `set_color_scheme`       | Emulate light or dark mode                                              |
| `get_color_scheme`       | Check the active color scheme                                           |
| `set_device_emulation`   | Give the page an iPhone or iPad size, pixel ratio, touch and user agent |
| `reset_device_emulation` | Undo device emulation                                                   |

Device emulation resizes Safari on the Mac. For real iOS Safari, use `select_device`.

### iOS Safari validation

| Tool                          | Description                                                                                                    |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `inspect_viewport_meta`       | Parse the viewport meta tag and validate against iOS best practices (width, zoom, viewport-fit)                |
| `get_safe_area_insets`        | Read CSS safe-area-inset values and check whether the page handles notched devices correctly                   |
| `check_ios_web_app_readiness` | Audit the page for Add to Home Screen / PWA readiness (apple-touch-icon, manifest, splash screens, status bar) |
| `check_webkit_compatibility`  | Check page CSS against the live Safari session via CSS.supports()                                              |

## Architecture

```
MCP client (Claude, Cursor, etc.)
    | stdio
    v
Safari DevTools MCP server
    |
    v
BrowserDriver: snapshots, waits, storage, styles (page JavaScript)
    |
    +-- NativeDriver --> safaridriver --mcp --> Safari 27+
    +-- SafariDriver --> Selenium WebDriver --> older Safari
```

## Known limitations

- **macOS only**, and Safari needs a visible window. There is no headless mode.
- **PNG only** for screenshots.

Safari 27+ (`native`):

- `get_network_request` takes about 5 seconds, because Safari's own server does.
- Bodies of requests sent while the page is still loading are not available. Response bodies are.
- HttpOnly cookies are not visible.
- Key combinations such as `Meta+A` reach the page, but do not trigger browser shortcuts. Right-click, double-click and drag are sent as page events.

Older Safari (`webdriver`):

- Only one session at a time.
- Console messages logged while the page loads are missed. Requests from that time are listed without headers or status.
- No full-page screenshots.

## Credits

- [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) by Google/ChromeDevTools — the inspiration and interface standard this project mirrors. Tool names and schemas are intentionally compatible so you can switch between Chrome and Safari seamlessly.
- [safari-mcp-server](https://github.com/lxman/safari-mcp-server) — prior art for Safari MCP integration that we studied during development.

## License

[MIT](LICENSE)
