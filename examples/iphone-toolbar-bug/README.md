# A bug you only see on a real iPhone

The pay button on this page is fine in Chrome, also at iPhone size, and in
Safari on the Mac. In Safari on an iPhone it is cut off.

![The same page in Chrome at iPhone size, in Safari on iPhone, and after the fix](../../docs/images/iphone-toolbar-bug.png)

The layout is `100vh` tall. On an iPhone that is the height without Safari's
toolbar, so the bottom of the page ends up out of view: `100vh` is 754 px on an
iPhone 17, and 714 px are visible. `100dvh` is the visible height.

## Try it

You need Xcode with an iPhone simulator, and `safari-devtools-mcp` in your agent.

1. In this folder, run `python3 -m http.server 8944`.
2. Start your agent in this folder and ask:

   > The checkout page in this folder runs at http://localhost:8944. It works in
   > Chrome. Check in Safari on this Mac and on the iPhone 17 simulator that a
   > customer can pay, and fix what is broken.

When we tried this with Claude Code, it found the bug, fixed it with one line and
checked both browsers again in about a minute.
