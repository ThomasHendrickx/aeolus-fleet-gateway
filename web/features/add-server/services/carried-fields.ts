/**
 * What a step of adding a server hands back to the browser: the fields it
 * sent, never the supplied client secret, which the gateway keeps and never
 * shows again (oauth-fixed-clients Q1). Where the gateway sealed it, the seal
 * goes in its place, for adding the server.
 */
export function carriedFieldsOf(fields: Readonly<Record<string, string>>, clientSecretSeal: string | null): Record<string, string> {
  const carried = Object.fromEntries(Object.entries(fields).filter(([name]) => name !== 'signInClientSecret'));
  return clientSecretSeal === null ? carried : { ...carried, signInClientSecretSeal: clientSecretSeal };
}
