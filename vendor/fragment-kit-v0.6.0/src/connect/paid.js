import { ServiceError } from './errors.js';

const QUOTE_TTL = 10 * 60 * 1000;
/**
 * Quote-then-confirm guard. A paid call needs a quote for the same operation and
 * arguments, a `confirmedCost` of at least the quoted amount, and a budget
 * reservation of that amount before anything is sent. The ledger is a guard;
 * the DBA grant's spend limit and each service's own caps enforce.
 */
export function createPaid({ budget, now = () => Date.now() }) {
  const quotes = new Map();
  const key = (operation, args) => operation + '\n' + JSON.stringify(args);
  function reserve(cost) {
    try { return budget.reserve(cost); }
    catch (error) { throw new ServiceError('budget', 'Services budget reached. Increase the cap or wait for it to reset.', { cause: error }); }
  }
  return Object.freeze({
    /** `extra` may carry the site's J8 `sufficient` flag and `balance` (USD), shown before confirmation. */
    remember(operation, args, cost, { sufficient = null, balance = null, ...extra } = {}) {
      if (!Number.isFinite(cost) || cost < 0) throw new ServiceError('invalid_response', 'The service did not return a price.');
      if (quotes.size > 256) quotes.delete(quotes.keys().next().value);
      quotes.set(key(operation, args), { cost, at: now() });
      return Object.freeze({ operation, cost, currency: 'USD', ...(typeof sufficient === 'boolean' ? { sufficient } : {}), ...(Number.isFinite(balance) ? { balance } : {}), ...extra });
    },
    /** Must be called before any await in the paid method, so the reservation precedes the request. */
    reserve(operation, args, confirmedCost) {
      const quote = quotes.get(key(operation, args));
      if (!quote || now() - quote.at > QUOTE_TTL) throw new ServiceError('quote_required', 'Get a price quote first, then confirm it.');
      if (typeof confirmedCost !== 'number' || !Number.isFinite(confirmedCost) || confirmedCost < quote.cost - 1e-12) throw new ServiceError('quote_required', 'Confirm at least the quoted price before sending.');
      const reservation = reserve(confirmedCost);
      quotes.delete(key(operation, args));
      let settled = false;
      return { settle(actual) { if (!settled && actual !== null && actual !== undefined) { settled = true; reservation.settle(actual); } } };
    },
    /** Reads are not quoted; a cost they report is still recorded. */
    record(cost) { if (cost > 0) { try { budget.reserve(0).settle(cost); } catch {} } },
  });
}
