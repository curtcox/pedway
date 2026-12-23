// How Fragment Kit's browser contracts reach Pedway (docs/problem-reports.md): the map's title
// stands for the text of the kit's example documents. It has no tabs, so mobile-layout does not apply.
export default {
  editor: '#map-title', status: '#app-status', draftKey: 'pedway:document',
  tabs: [], cachePrefix: 'pedway-', example: 'stations',
  getDocument: page => page.evaluate(() => globalThis.pedway.snapshot()),
  edit: (page, value) => page.locator('#map-title').fill(typeof value === 'string' ? value : value.src),
  build: (page, doc, canonical = false) => page.evaluate(({ doc, canonical }) => {
    const { urlState } = globalThis.pedway;
    return urlState.build(doc, canonical ? { url: 'https://curtcox.github.io/pedway/' } : {}).href;
  }, { doc, canonical }),
};
