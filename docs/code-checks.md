# Choosing checks for duplication and module boundaries

The architecture review of 2026-12-20 found problems no check caught. On 2026-12-24 four tools
were run on the code as reviewed (`4a4ca13`) and on the code after most of the fixes, to see
which would have found them. All run offline once installed, on plain ES modules, with no build.

| Review finding | ESLint 10.17 | jscpd 5.4 | dependency-cruiser 18.9 | knip 6.58 |
|----------------|--------------|-----------|-------------------------|-----------|
| Copied grammar regexes | – | – | – | – |
| `openRoom` and `openChannel` repeat each other | – | Yes, at 25 tokens and 3 lines; at 40 and 4 only their last lines | – | – |
| Map centre written inline three times | – | – (one line) | – | – |
| `SELF_CONTAINED ? null : …` | 31 of 40 branches (`no-restricted-syntax`) | – | – | – |
| Plural `=== 1 ? '' : 's'` | All 19 | – | – | – |
| `'America/Chicago'` literals | All 8 | – | – | – |
| `app.js` (1065 lines) and `channel-view.js` (945) too large | Yes (`max-lines`) | – | – | – |
| Data layer keys repeated as literals | – | – | – | – |
| Modules importing what they should not | Partly | – | Yes, with cycles | – |

The copied regexes are caught by the literal guard in `tests/identifiers.test.js`.

## In use

`npm run lint` runs all three, and CI runs it before the site is deployed.

| File | Holds |
|------|-------|
| `eslint.config.mjs` | The rules, and the size and complexity each large module is held at |
| `.dependency-cruiser.cjs` | Which module may import which |
| `.jscpd.json` | The share of copied lines allowed in `src/`: 3%, and 2.96% on 2026-12-24 |

The numbers only go down. When a module shrinks or a copy goes, lower the number with it. If a
change needs a higher one, split the module or share the code instead.

## Chosen

- **ESLint** catches the most. Use only rules that find mistakes or hold a decision: `no-undef`,
  `no-unused-vars`, `no-restricted-syntax` for the idioms above, and `max-lines` and `complexity`
  held at today's level. `no-undef` matters here because there is no build: neither the unit tests
  nor `node --check` notice when `app.js` uses a name it no longer imports.
- **dependency-cruiser** for import rules. There are no cycles today and nothing imports `app.js`.
- **jscpd** at 25 tokens and 3 lines, with a limit that only goes down. Its default size misses
  the copies that mattered.

## Not chosen

- **knip**: of 38 unused exports it reports, those checked are used inside their own module, and
  it takes `src/examples-page.js`, which a page loads, for an unused file. Worth running by hand
  now and then, not in CI.
