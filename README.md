# KwentaKwarta

Invoices, bills, bank, stock and reports for every company you run.

**Open it:** https://shilrickmonsuller.github.io/kwentakwarta/

- `index.html` is the app. It is built from `src/` with `python3 build.py`, so change `src/`, not `index.html`.
- `src/engine.js` holds all the accounting. Run `node tests/engine.test.js` after changing it.
- `config.js` holds the public Firebase details. Never put passwords or secret keys there.
- `firestore.rules` decides who can see and record what. Paste it into the Firebase console, and type the owner's Gmail there only, never in this repo. `node tests/rules.test.js` checks it with a stand-in for Firebase's own engine.
- `sw.js` makes the app open offline. Raise `VERSION` when a file in `vendor/` or `icons/` changes.
