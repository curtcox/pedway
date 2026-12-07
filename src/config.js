import { createConfig } from './kit.js';
import { SERVICES_CONFIG } from './services.js';

export const config = createConfig({
  slug: 'pedway',
  name: 'Pedway Tools',
  storagePrefix: 'pedway',
  canonicalOrigin: 'https://curtcox.github.io/pedway/',
  recoveryOrigin: 'https://curtcox.github.io/pedway/',
  repo: 'curtcox/pedway',
  docs: 'https://github.com/curtcox/pedway#readme',
  gallery: 'examples.html',
  hashbinClientId: '',
  documentType: 'pedway-map',
  // SubEtha and cronly through devicebasedauth.org (docs/services-plan.md, D).
  services: SERVICES_CONFIG,
});
