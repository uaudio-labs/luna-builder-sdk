/**
 * @internal A uuid (32 hex digits, or the 8-4-4-4-12 dashed form, either case) in the form LUNA
 * keeps it: lowercase, without dashes (fact 283). `''` for anything else and for the nil uuid,
 * which LUNA would replace with a uid of its own. `Session.newTrack` validates a `uid` with it,
 * and the mock reads `new_track`'s `track_uid` with it.
 */
export function lunaUid(value: unknown): string {
  if (typeof value !== 'string') return '';
  const ok = /^[0-9a-f]{32}$/i.test(value) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const plain = value.replaceAll('-', '').toLowerCase();
  return ok && !/^0+$/.test(plain) ? plain : '';
}
