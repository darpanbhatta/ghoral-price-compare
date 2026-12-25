// Deadline helper for a comparison that must answer within a fixed budget.
//
// This replaced lib/http.ts when the direct retailer sweep was removed in
// 3.5.0: the fetch/parse helpers there existed only for the retailer adapters,
// and the Google Shopping reader talks to the page over the DevTools protocol
// rather than over `fetch`.

/**
 * Resolves to `fallback` instead of rejecting when `p` exceeds `ms`, so one
 * slow step never holds up the whole comparison.
 */
export function withDeadline<T>(p: Promise<T> | T, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    Promise.resolve(p).catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}
