import type { Client } from '../client/client';
import { GlobalStorageContext } from './global-storage';

/**
 * The older name for one context of global storage, reached as
 * `luna.preferences.context(name)`. It reads and writes the same values as
 * `luna.storage.context(name)`, under `/preferences/<name>` (fact 232).
 *
 * @deprecated Use `luna.storage.context(name)` ({@link GlobalStorageContext}), which also has
 * `remove(key)`. Values written either way are the same values.
 *
 * @example
 * // Before
 * const prefs = luna.preferences.context('com.example.my-add-on');
 * // Now
 * const store = luna.storage.context('com.example.my-add-on');
 */
export class PreferenceContext extends GlobalStorageContext {
  /** @internal */
  constructor(client: Client, name: string) {
    super(client, name, 'preferences.context()');
  }
}
