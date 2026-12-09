# Deck pages (`public/deck.html`)

- One file serves three pages (James at `/`, `/son`, `/gf`) through `window.__WHO__`. Guest pages change only when James says so.
- Restyles go in a layer scoped to `body.v3` (added by the page script for James only; `&old=1` in the address shows the previous look). `test/deck_light.test.js` checks it.
- `test/deck_page.test.js` reads from the first `<script>` in the file, so never add a script tag before the main one.
- The file is CRLF. Say "not checked by eye" for any visual change you could not look at.

- James page layout B (2026-12-08): style layer `body.v3.b2` plus `layoutB()`, which MOVES existing blocks into tabs and columns. `&prev=1` shows the light layout. `test/deck_layout_b.test.js`.
