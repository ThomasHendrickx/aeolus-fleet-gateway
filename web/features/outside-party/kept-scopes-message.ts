/** The field a sign-in server's page sends the scopes kept in, apart by spaces (oauth-fixed-clients Q3). */
export const KEPT_SCOPES_FIELD = 'keptScopes';

/** What changing a sign-in server's scopes says once kept (oauth-fixed-clients Q3): how many of its list each next sign-in asks for, and offline access where Google is asked for it. */
export function keptScopesMessageOf(scopes: { offered: readonly string[]; kept: readonly string[]; isOfflineAccessAsked: boolean }): string {
  const listed = scopes.offered.length;
  return `Saved: each next sign-in asks for ${String(scopes.kept.length)} of ${String(listed)} ${listed === 1 ? 'scope' : 'scopes'}${scopes.isOfflineAccessAsked ? ' and offline access' : ''}.`;
}
