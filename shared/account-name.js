/**
 * The name shown for the Runner account.
 *
 * A linked Sytronic Account (Hub) is the player-facing identity, so its
 * nickname wins; its username is the next fallback. Microsoft's display name
 * is used only when the account is not linked to Hub (or the Hub profile has
 * no usable name).
 */
export function accountDisplayName(user, hub) {
  const profile = hub?.linked && hub.hub ? hub.hub : null;
  const nickname = String(profile?.nickname || '').trim();
  if (nickname) return nickname;
  const username = String(profile?.username || '').trim();
  if (username) return username;
  return String(user?.displayName || '').trim();
}
