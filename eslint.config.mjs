// npm run lint. What each rule is for, and why these tools: docs/code-checks.md.
import globals from 'globals';

// Module sizes and complexity, held at what they were on 2026-12-24 where that is over the
// general limit. Lower a number when its module shrinks; never raise one: split the module.
const GENERAL = { lines: 400, complexity: 20 };
const HELD = {
  'src/about.js': { complexity: 26 },
  'src/access-enrichment.js': { complexity: 28 },
  'src/app.js': { lines: 945, complexity: 45 },
  'src/channel-view.js': { lines: 504, complexity: 21 },
  'src/channels.js': { complexity: 22 },
  'src/data-snapshot.js': { complexity: 56 },
  'src/diagram-view.js': { lines: 465 },
  'src/doc.js': { complexity: 47 },
  'src/file-actions.js': { complexity: 21 },
  'src/files.js': { complexity: 41 },
  'src/geo/chicago-grid.js': { complexity: 23 },
  'src/geo/latlon.js': { complexity: 24 },
  'src/media-editor.js': { complexity: 27 },
  'src/media-filter.js': { complexity: 30 },
  'src/media-layer.js': { complexity: 22 },
  'src/media-panel.js': { complexity: 34 },
  'src/routing.js': { complexity: 31 },
  'src/schematic.js': { lines: 569, complexity: 139 },
  'src/shares.js': { complexity: 33 },
  'src/subetha.js': { complexity: 29 },
  'src/unread.js': { complexity: 25 },
};

const copies = {
  selfContained: { selector: "Identifier[name='SELF_CONTAINED']", message: 'Ask CAPABILITIES or ifCan() in src/deployment.js what this copy can do.' },
  plural: { selector: "ConditionalExpression[consequent.value=''][alternate.value='s']", message: 'Use counted() in src/text.js.' },
  timeZone: { selector: "Literal[value='America/Chicago']", message: 'Import TIME_ZONE from src/chicago-time.js.' },
};
const restrict = (...rules) => ({ 'no-restricted-syntax': ['error', ...rules] });
const limits = ({ lines = GENERAL.lines, complexity = GENERAL.complexity }) => ({ 'max-lines': ['error', lines], complexity: ['error', complexity] });

export default [
  { ignores: ['vendor/', '_site/', '_build/', 'data/', 'test-results/'] },
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: { ecmaVersion: 2025, sourceType: 'module', globals: { ...globals.browser, ...globals.node } },
    // A name no longer imported: neither the unit tests nor node --check notice one in app.js.
    rules: { 'no-undef': 'error', 'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true, varsIgnorePattern: '^_' }] },
  },
  { files: ['src/**/*.js'], languageOptions: { globals: { ...Object.fromEntries(Object.keys(globals.node).map(name => [name, 'off'])), ...globals.browser } },
    rules: { ...limits(GENERAL), ...restrict(copies.selfContained, copies.plural, copies.timeZone) } },
  { files: ['scripts/**/*.mjs'], rules: restrict(copies.plural, copies.timeZone) },
  // The owners, and the one place that words its text by the kind of copy.
  { files: ['src/deployment.js', 'src/about.js'], rules: restrict(copies.plural, copies.timeZone) },
  { files: ['src/chicago-time.js'], rules: restrict(copies.selfContained, copies.plural) },
  { files: ['src/text.js'], rules: restrict(copies.selfContained, copies.timeZone) },
  // window.pedway, which src/app.js sets for the browser tests.
  { files: ['tests/browser/**/*.js', 'tests/compat/**/*.js'], languageOptions: { globals: { pedway: 'readonly' } } },
  { files: ['service-worker.js'], languageOptions: { sourceType: 'script', globals: globals.serviceworker } },
  ...Object.entries(HELD).map(([file, held]) => ({ files: [file], rules: limits(held) })),
];
