# 1.11: components and iframes

## Why

Snapshots walked `children` and tools found elements with `querySelector`, so
everything inside shadow DOM and iframes was missing, and nothing said so. An
agent then reports that a button does not exist.

## Approaches

1. **Extend our own scripts (chosen).** One format and one kind of uid on every
   engine. Cannot see closed shadow DOM or iframes from another origin.
2. Apple's `get_page_content` on Safari 27. Sees all of it, but has its own ids
   and format, and does not exist on iOS or older Safari.
3. Both combined. Covers the most, for a second source of snapshots and uids.
   Can still be added if people need payment forms and the like.

## Design

`src/injected/dom.ts` treats open shadow roots and the iframes a page may read
as part of the page. Everything that looks up elements goes through it, so a uid
works the same wherever the element is.

- **Snapshot:** shows what is rendered: a component's shadow root with its slots
  filled in, not its children as well. An iframe has its content below it. One
  that cannot be read says so and names its host. Iframes without a size are
  left out, as they mostly hold trackers.
- **Clicks** are still real. The position is worked out through each iframe,
  including borders, padding, scrolling and scaling.
- **Older Safari and iOS:** WebDriver only finds these elements after switching
  to their frame. Other calls may run at the same time, so use the position
  instead.
- **Settling:** an iframe that starts to load another page is waited for, up to
  3 seconds. iOS does not say when that happens.

## Measured on Safari 27.2

- A page of 3,000 rows takes as long as before: 0.26 s for a snapshot, 0.38 s
  for a click.
- Reading `contentDocument` of an iframe from another origin gives `null` and
  logs nothing.
- `beforeunload` of an iframe comes after the click has returned, so look for it
  once the page is quiet.
- `safaridriver --mcp` types the names of `Home`, `End`, `PageUp`, `PageDown` and
  `Space` as text. The first four are sent by script, and `Space` as `" "`.

## Verification

End-to-end tests on both Mac engines and an iPhone simulator, with a component,
a scrolling iframe, a scaled one and one from another origin.
