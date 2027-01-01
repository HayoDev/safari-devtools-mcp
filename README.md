# Safari DevTools MCP

[![npm version](https://img.shields.io/npm/v/safari-devtools-mcp.svg)](https://npmjs.org/package/safari-devtools-mcp)
[![npm downloads](https://img.shields.io/npm/dm/safari-devtools-mcp.svg)](https://npmjs.org/package/safari-devtools-mcp)
[![license](https://img.shields.io/npm/l/safari-devtools-mcp.svg)](https://github.com/HayoDev/safari-devtools-mcp/blob/main/LICENSE)
[![node](https://img.shields.io/node/v/safari-devtools-mcp.svg)](https://npmjs.org/package/safari-devtools-mcp)

**Find and fix the bugs that only show up in Safari, on your Mac and your iPhone.**

With this MCP server, your coding agent no longer has to guess what your site does on an iPhone. It opens the page in Safari there, sees the bug, fixes it and sees that the fix worked.

[![A checkout page works in Chrome, but in Safari on iPhone the pay button is cut off. An agent sees it, changes 100vh to 100dvh, taps the button and sees that the payment works.](https://raw.githubusercontent.com/HayoDev/safari-devtools-mcp/main/docs/images/promo.webp)](https://github.com/HayoDev/safari-devtools-mcp/blob/main/docs/images/promo.mp4)

> It works in Chrome. Check in Safari on this Mac and on the iPhone 17 simulator that a customer can pay, and fix what is broken.

That prompt was enough for an agent to find this bug, fix it with one line and check both again in about a minute. [Try it yourself](examples/iphone-toolbar-bug).

It works in Safari on your Mac, in the iOS Simulator, and on an iPhone or iPad connected with a USB cable. Use it from Claude, Cursor, Copilot, Gemini and other MCP clients. It is the Safari counterpart to [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp).

```bash
claude mcp add safari-devtools -- npx -y safari-devtools-mcp@latest
```

First [turn on remote automation in Safari](#safari-setup). For other clients, see [Getting started](#getting-started).

## Why safari-devtools-mcp?

![The same checkout page three times. In Chrome at iPhone size it looks fine. In Safari on iPhone the pay button is cut off. After a one-line fix it is visible.](docs/images/iphone-toolbar-bug.png)

- **Real iPhone and iPad Safari**: resizing a desktop browser does not show Safari's toolbar, safe areas or touch behavior. Your agent switches between the Mac, simulators and a connected device in one session
- **Sees inside web components and iframes**: snapshots, clicks and typing work in open shadow DOM and same-origin iframes
- **Fewer steps for the agent**: input tools report navigation, dialogs, new pages and new console errors, and can return a fresh snapshot in the same call
- **iOS and WebKit checks**: viewport, safe areas, home screen readiness and CSS support
- **Works on older Safari too**: Safari 26 and earlier use a built-in WebDriver engine
- **Familiar tools**: `take_snapshot`, `click`, `fill_form`, `list_network_requests` and the rest work like their namesakes in chrome-devtools-mcp

### Which one do I need?

| You want to                                           | Use                                                                                                                        |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Debug in Chrome, record performance traces            | [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp)                                               |
| Read and click through pages in Safari 27 on the Mac  | [Apple's Safari MCP server](https://webkit.org/blog/18136/introducing-the-safari-mcp-server-for-web-developers/), built in |
| Check your site on an iPhone, iPad or simulator       | This one                                                                                                                   |
| Read cookies and storage, upload files, wait for text | This one                                                                                                                   |

On Safari 27 and later this project runs on top of Apple's server and adds what it does not have.

> **Note:** This server exposes browser content (page data, console logs, network traffic) to MCP clients. Avoid browsing sensitive websites or entering credentials while a session is active.

[Changelog](./CHANGELOG.md) | [Contributing](./CONTRIBUTING.md)

## Requirements

- **macOS** (Safari and SafariDriver are Apple-exclusive)
- **Node.js 18+** (22+ recommended)
- **Safari** with remote automation enabled

### Safari setup

1. Safari > Settings > Advanced > check **"Show features for web developers"**
2. Safari > Settings > Developer > check **"Allow remote automation and external agents"** (on older versions: **"Allow Remote Automation"**)

Or run `safaridriver --enable`, which asks for your password.

## Getting started

First [turn on remote automation in Safari](#safari-setup), or the server cannot open a page. Then add the server to your client.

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

Add the standard config to `~/.cursor/mcp.json`, or to `.cursor/mcp.json` in your project.

</details>

<details>
<summary>VS Code</summary>

Add the standard config to `.mcp.json` in your project, or to `~/.copilot/mcp-config.json` for all projects.

Older versions read `.vscode/mcp.json` instead, where `mcpServers` has to be called `servers`.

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
gemini mcp add --scope user safari-devtools npx -- -y safari-devtools-mcp@latest
```

Or add the standard config to your `~/.gemini/settings.json`.

</details>

<details>
<summary>Gemini Code Assist</summary>

In VS Code, add the standard config to `~/.gemini/settings.json`. In IntelliJ, add it to `mcp.json` in the configuration directory of the IDE.

</details>

<details>
<summary>JetBrains AI Assistant & Junie</summary>

For AI Assistant, add the standard config under Settings > Tools > AI Assistant > Model Context Protocol (MCP).

For Junie, add the standard config to `.junie/mcp/mcp.json` in your project, or to `~/.junie/mcp/mcp.json` for all projects.

</details>

<details>
<summary>Raycast</summary>

Open "Install MCP Server" in Raycast and fill in:

- **Command**: `npx`
- **Arguments**: `-y safari-devtools-mcp@latest`

Or copy the standard config JSON above before opening the command — Raycast will auto-fill the form.

</details>

<details>
<summary>Warp</summary>

Add the standard config to your Warp MCP settings file at `~/.warp/.mcp.json`.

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

> Open localhost:3000 in Safari and on the iPhone 17 simulator. Does anything look or behave differently?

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

The agent uses `select_device` to list devices and switch between them. Mac Safari keeps its tabs in the meantime. It can also turn the device to landscape, where the notch covers the sides of the page.

- **Simulators** need [Xcode](https://developer.apple.com/xcode/) with an iOS simulator installed. They are started when needed.
- **Physical devices** must be paired with this Mac, connected with a USB cable and unlocked. Wi-Fi is not enough. On the device, open Settings > Apps > Safari > Advanced and turn on **Web Inspector** and **Remote Automation**. `localhost` is the device itself there, so use your Mac's network address.

What is different on iOS:

- There is no hover, right-click, resizing or full-page screenshot.
- On simulators, errors and other console messages from page load are recorded, and so are blocked requests. On physical devices, messages from before the page finished loading are not.
- The details of requests from before the page finished loading are not recorded.
- On a scrolled page, some iOS versions put real taps in the wrong place. The server detects this and sends the tap by script instead, and says so. Popups do not open that way.
- Drags are sent by script.
- Safari does not open the keyboard while it is automated, so you do not see it cover the page or an iPhone zoom in on a small text field. The server says when a field is small enough for that.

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

| Tool            | Description                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------- |
| `select_device` | List iPhones, iPads and simulators, switch to one or back to `mac`, or turn one to landscape |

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
- **PNG only** for screenshots. Pages are sent at their CSS size to save tokens. Elements, and files saved with `filePath`, keep every pixel.
- **Iframes from another origin**, such as payment forms, cannot be read. The snapshot marks them as `not readable`. To test one, open its address with `navigate_page`.
- **Closed shadow DOM** is not visible, and the snapshot cannot tell that it is there.

Safari 27+ (`native`):

- `get_network_request` takes about 5 seconds, because Safari's own server does.
- Bodies of requests sent while the page is still loading are not available. Response bodies are.
- HttpOnly cookies are not visible.
- Key combinations such as `Meta+A` reach the page, but do not trigger browser shortcuts. Right-click, double-click and drag are sent as page events.

Older Safari (`webdriver`):

- Only one session at a time.
- Console messages logged while the page loads are missed. Requests from that time are listed without headers or status.
- No full-page screenshots, and no screenshots of single elements inside a component or an iframe.

## Credits

- [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) by Google/ChromeDevTools — the inspiration and interface standard this project mirrors. Tool names and schemas are intentionally compatible so you can switch between Chrome and Safari seamlessly.
- [safari-mcp-server](https://github.com/lxman/safari-mcp-server) — prior art for Safari MCP integration that we studied during development.

## License

[MIT](LICENSE)
