// Small phrases the app builds in many places.
/** "1 post", "3 posts"; counted(2, 'person', 'people') → "2 people". */
export const counted = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** A service's price in dollars, to the hundredth of a cent: "$0.0012". */
export const usd = cost => `$${cost.toFixed(4)}`;
