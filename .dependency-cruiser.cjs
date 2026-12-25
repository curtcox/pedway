// Which module may import which: npm run lint. See docs/code-checks.md.
// Pure modules hold rules and formats, so scripts and unit tests can use them without a page.
const PURE = ['identifiers', 'text', 'chicago-time', 'map-defaults', 'map-layers', 'data-layers', 'place-names', 'search-places',
  'access-enrichment', 'deployment', 'doc', 'media', 'channels', 'shares', 'kit'];
const pure = `^src/((${PURE.join('|')})|geo/[a-z-]+)[.]js$`;
module.exports = {
  forbidden: [
    { name: 'no-cycles', severity: 'error', comment: 'Move what both need into a module of its own.', from: {}, to: { circular: true } },
    { name: 'app-is-the-top', severity: 'error', comment: 'app.js connects modules; pass what a module needs into it.', from: {}, to: { path: '^src/app[.]js$' } },
    { name: 'pure-stays-pure', severity: 'error', comment: 'A pure module imports only pure modules.', from: { path: pure }, to: { path: '^src/', pathNot: pure } },
    { name: 'site-ships-alone', severity: 'error', comment: 'The site has no build: src/ imports only src/ and vendor/.', from: { path: '^src/' }, to: { pathNot: '^(src|vendor)/' } },
    { name: 'no-missing', severity: 'error', from: {}, to: { couldNotResolve: true } },
  ],
  options: { doNotFollow: { path: '^(vendor|node_modules)/' } },
};
