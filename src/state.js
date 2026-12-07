import { createUrlState } from './kit.js';
import { config } from './config.js';
import { type } from './doc.js';
export { config, type };
export const urlState = createUrlState({ config, type });
