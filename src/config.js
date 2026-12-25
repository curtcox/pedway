import { createConfig } from './kit.js';
import { SERVICES_CONFIG } from './services.js';
import { CAPABILITIES } from './deployment.js';

/**
 * Where "Report a problem" sends to: { topic, key, deployments } of a SubEtha topic that the owner of
 * this copy made (docs/problem-reports.md). null: there is no such button.
 */
const PROBLEM_REPORTS = null;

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
  // Addresses requested stay out of every report: they name places people looked up.
  feedback: { captureNetwork: false, ...(PROBLEM_REPORTS && CAPABILITIES.problemReports ? { problemReports: PROBLEM_REPORTS } : {}) },
});
