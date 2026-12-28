# Safari DevTools MCP — Getting Started

Use this skill when onboarding to the Safari DevTools MCP server or when
unsure which tools to use.

## Available tool categories

- **Snapshots**: `take_snapshot` gives you a DOM/a11y tree with element UIDs
  you can pass to other tools. UIDs stay valid until the element is removed or
  the page navigates. Use `verbose: true` only when you need tags and attributes.
- **Navigation**: `navigate_page`, `new_page`, `list_pages`, `select_page`
  for page lifecycle control.
- **Input**: `click`, `fill`, `type_text`, `press_key`, `drag`, `hover`,
  `select_option`, `upload_file` for element interaction. Identify elements by
  their `uid` from the latest snapshot.
- **Debugging**: `list_console_messages`, `list_network_requests` for runtime
  diagnostics. Use `get_console_message` / `get_network_request` for details.
- **Screenshots**: `take_screenshot` for visual state. Prefer `take_snapshot`
  for programmatic inspection. Pass a `uid` to see one element at
  full resolution.
- **Page content**: `get_page_content` (title + text), `get_html_source`,
  `extract_links`, `extract_meta`.
- **CSS**: `get_computed_style` for styling information on any element.
- **Storage**: `get_cookies`, `set_cookie`, `delete_cookie`, `get_storage`,
  `set_storage`, `delete_storage` for cookie and Web Storage inspection.
- **Scroll**: `scroll`, `scroll_to_element` for viewport control.
- **iPhone and iPad**: `select_device` switches the other tools to real iOS
  Safari, on a simulator or a connected device. Call it without arguments to
  list them, and with `mac` to go back. Hover, right-click and resizing do not
  work there.

## Recommended workflow

1. **Navigate** with `navigate_page` and `includeSnapshot: true`. The result
   also says whether the page logged console errors.
2. **Interact** using UIDs from the snapshot. Use `fill_form` for several
   fields. Input tools report navigation, dialogs, new pages and new console
   errors on their own.
3. When you need to see the result, pass `includeSnapshot: true` to the input
   tool instead of calling `take_snapshot` afterwards.
4. **Wait** with `wait_for` when content loads later.
5. **Debug** with `list_console_messages` and `list_network_requests`.

## Safari-specific notes

- There is no headless mode. Safari opens a visible automation window.
- Pages are the tabs of that window, never the user's own tabs.
- Screenshots are **PNG only**. `fullPage` needs Safari 27.
- On Safari 27, `get_network_request` takes about 5 seconds. Pick the request
  you need from `list_network_requests` first.
- On Safari 26 and older, console messages from page load are not captured, and
  only one session can run at a time.
