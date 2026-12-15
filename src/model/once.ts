/**
 * Once-only loads that can be tried again.
 *
 * `ready()` and `load()` are idempotent: later calls return the promise of the first. That
 * promise must not be kept once it rejects, or one timeout while LUNA is busy (opening a large
 * session, say) answers every later call with the same error until the page is reloaded
 * (SUB-487). `Store.watch` already drops a watch whose first load failed; this does the same for
 * the model's cached promises.
 */

/**
 * Run `clear(promise)` if `promise` rejects, and return `promise` unchanged. `clear` should
 * empty the slot the promise was cached in, if the slot still holds it.
 *
 * @example
 * this.loading = forgetOnFailure(store.load(path), (failed) => {
 *   if (this.loading === failed) this.loading = undefined;
 * });
 */
export function forgetOnFailure<T>(promise: Promise<T>, clear: (failed: Promise<T>) => void): Promise<T> {
  promise.catch(() => clear(promise));
  return promise;
}
