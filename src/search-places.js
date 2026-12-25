// The named places the search box finds without the network: this map's pins, then the
// data layers marked searchable (src/data-layers.js). Pure, shared by the app and tests.
import { SEARCH_LAYERS } from './data-layers.js';
import { POI_KINDS } from './place-names.js';
import { accessDisplayName } from './access-enrichment.js';
import { pinLocation } from './doc.js';

const lines = (service, p) => `${service} ${p.lines?.join(', ') ?? ''}`.trim();
// How each layer's features read in the list. An entrance without a name goes by its building's.
const TEXT = {
  cta: { detail: p => lines('CTA', p) },
  metra: { detail: p => lines('Metra', p) },
  access: { name: p => p.name || p.building ? accessDisplayName(p) : null,
    detail: p => ({ elevator: 'Pedway elevator', station: 'Station entrance' }[p.kind] ?? 'Pedway entrance') },
  poi: { detail: p => `${POI_KINDS[p.kind] ?? p.kind}${p.pedway ? ', on the Pedway' : ''}` },
};

/** Every place search can name, as { name, detail, lat, lon }. featuresOf(key) gives a data layer's features. */
export function searchPlaces(pins, featuresOf) {
  const places = pins.filter(pin => pin.label).map(pin => { const [lat, lon] = pinLocation(pin); return { name: pin.label, detail: 'Pin on this map', lat, lon }; });
  for (const key of SEARCH_LAYERS) {
    const { name = p => p.name, detail } = TEXT[key];
    for (const { properties, geometry } of featuresOf(key) ?? []) {
      const [lon, lat] = geometry.coordinates;
      if (name(properties)) places.push({ name: name(properties), detail: detail(properties), lat, lon });
    }
  }
  return places;
}
