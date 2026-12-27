# 1.9: run on Apple's Safari MCP server

## Why

The project is the Safari counterpart to chrome-devtools-mcp for people
debugging on a Mac. Safari 27 ships its own MCP server (`safaridriver --mcp`).
It attaches while Safari is already open, records console output from page load,
and allows several sessions. Our WebDriver session does none of those on
Safari 27. What Apple's server does not offer is Chrome-compatible tool names,
cookies, storage, computed styles, `wait_for`, file upload or drag and drop.

## Goals

- Same tools and parameters as today, close to chrome-devtools-mcp.
- Works while the user is using Safari normally.
- Fewer agent round trips and fewer tokens per step.
- Fast failures that say what to do next.

Not in 1.9: iPhone/iPad sessions, performance traces, removing tools.

## Approaches

1. **Our tools on Apple's server, WebDriver engine for older Safari (chosen).**
   Two engines to maintain, but nobody loses support.
2. WebDriver only. No known fix for the refused session or missing load logs.
3. Apple's server only. Simplest, but drops Safari 26 and older: a 2.0.

## Design

`BrowserDriver` is the abstract driver the tools talk to. Everything that is
plain page JavaScript (snapshot, waits, storage, styles, scrolling) lives there
on top of one primitive, `execute()`. Two subclasses supply the rest:

- `NativeDriver` spawns `safaridriver --mcp` and speaks MCP to it.
- `SafariDriver` is the existing Selenium engine.

`--engine auto|native|webdriver` selects one. `auto` uses native when
`safaridriver --help` lists `--mcp`.

### Facts about Apple's server that shaped the code (Safari 27.2)

| Observation                                                                                                             | Consequence                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Network recording starts at the first `list_network_requests` call                                                      | Call it once on every tab before loading a page                                                |
| `page_interactions` returns after ~1.25 s, but the event lands in ~20 ms                                                | Return once the event is seen. Overlapping calls still run in order                            |
| `get_network_request` always takes ~5 s                                                                                 | Longer timeout, documented                                                                     |
| `keyPress` has no modifier syntax; it types the string instead                                                          | Send combinations as script events and say so                                                  |
| `type` needs Apple's own node ids                                                                                       | Fill and type through `execCommand('insertText')`                                              |
| New tabs open in the background. Hidden tabs are not laid out, and after a few seconds log calls on them stall for 10 s | Keep the current page in front, and run a tiny script before reading logs, which wakes the tab |
| The window reports its new size before the page is laid out again                                                       | Wait until the page has followed before measuring                                              |
| Element screenshots are a no-op                                                                                         | Crop with `sips`                                                                               |
| Scripts hang while a dialog is open                                                                                     | Poll `browser_dialogs` and report the dialog                                                   |

### Changes to tools

- `take_snapshot` is compact by default, like Chrome (`verbose: true` for the
  old output). Element ids now stay the same between snapshots.
- Input tools take `includeSnapshot`, and always report navigation, dialogs,
  new tabs and new console errors.
- Tabs use the automation session's own handles, not AppleScript, which listed
  the user's private tabs and never switched the page the tools act on.
- `take_screenshot` gains `fullPage` on the native engine.

## Verification

Unit tests for parsing and formatting, plus one end-to-end suite that runs
against either engine in real Safari.
