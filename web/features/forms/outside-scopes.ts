/**
 * The outside scopes a sign-in server lists, as the person adding it reads
 * them (oauth-fixed-clients Q3, after-client): each named past the address
 * they all start with, said once, and with what it allows where the scope is
 * Google's. No metadata a server publishes describes its scopes, so the
 * words are Google's own consent screen's, for Calendar and Drive; any other
 * scope shows its name alone.
 */

const GOOGLE_AUTH = 'https://www.googleapis.com/auth/';

const GOOGLE_DESCRIPTIONS: ReadonlyMap<string, string> = new Map(Object.entries({
  'calendar.readonly': 'See your calendars and events',
  'calendar.events.readonly': 'See events on all your calendars',
  'calendar.freebusy': 'See when you are free or busy',
  'calendar.events': 'Change events on all your calendars',
  'calendar.events.owned': 'Change events you own',
  'calendar.calendarlist.readonly': 'See the list of your calendars',
  'calendar.calendarlist': 'Change the list of your calendars',
  'calendar.calendars.readonly': 'See the settings of your calendars',
  'calendar.calendars': 'Change the settings of your calendars',
  'calendar.settings.readonly': 'See your Calendar settings',
  'calendar.addons.execute': 'Run Calendar add-ons',
  calendar: 'See, change, share and delete all your calendars',
  'drive.readonly': 'See and download all your Google Drive files',
  'drive.file': 'See, change, create and delete only the Drive files you use with this app',
  'drive.metadata.readonly': 'See information about your Google Drive files',
  'drive.metadata': 'See and change information about your Google Drive files',
  'drive.appdata': 'See, create and delete its own data in your Google Drive',
  drive: 'See, change, create and delete all your Google Drive files',
}));

export interface ListedOutsideScope {
  scope: string;
  /** The scope past the shared start, or whole. */
  name: string;
  description: string | null;
}

export interface OutsideScopeList {
  /** The address every scope starts with, said once; none when they share none. */
  start: string | null;
  scopes: ListedOutsideScope[];
}

/** The address up to its last slash, when the scope is an address with a path. */
function folderOf(scope: string): string | null {
  if (!URL.canParse(scope)) {
    return null;
  }
  const folder = scope.slice(0, scope.lastIndexOf('/') + 1);
  return folder.length > new URL(scope).origin.length ? folder : null;
}

function sharedStartOf(scopes: readonly string[]): string | null {
  const [first] = scopes;
  const start = first === undefined ? null : folderOf(first);
  return start !== null && scopes.every((scope) => scope.startsWith(start) && scope.length > start.length) ? start : null;
}

function descriptionOf(scope: string): string | null {
  return scope.startsWith(GOOGLE_AUTH) ? (GOOGLE_DESCRIPTIONS.get(scope.slice(GOOGLE_AUTH.length)) ?? null) : null;
}

export function outsideScopeListOf(scopes: readonly string[]): OutsideScopeList {
  const start = sharedStartOf(scopes);
  return { start, scopes: scopes.map((scope) => ({ scope, name: start === null ? scope : scope.slice(start.length), description: descriptionOf(scope) })) };
}
