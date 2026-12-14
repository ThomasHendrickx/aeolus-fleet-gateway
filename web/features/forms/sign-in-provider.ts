/**
 * The service a supplied OAuth client is created at, as the client step names
 * it (oauth-fixed-clients after-client): Google by its own words, any other by
 * its issuer's host.
 */

const GOOGLE_ISSUER = 'https://accounts.google.com';

export interface SignInProvider {
  name: string;
  host: string;
  /** The first step at the service: create the client, and register the callback URL shown below it. */
  createStep: string;
  /** Where the person finds the client they created. */
  clientPlace: string;
  clientIdPlaceholder: string;
  testingWarning: string | null;
}

export function signInProviderOf(issuer: string): SignInProvider {
  const host = URL.canParse(issuer) ? new URL(issuer).host : issuer;
  if (issuer === GOOGLE_ISSUER) {
    return {
      name: 'Google',
      host,
      createStep: 'In Google Cloud, create an OAuth client of type Web application and add this exact URL as an authorized redirect URI:',
      clientPlace: 'Google Cloud',
      clientIdPlaceholder: 'xxxxxxxxxx.apps.googleusercontent.com',
      testingWarning: 'A Google client in Testing ends each sign-in after 7 days, and only its test users can sign in. Publish it in Google Cloud for lasting sign-ins.',
    };
  }
  return { name: host, host, createStep: 'At the service, create an OAuth client and add this exact URL as its redirect URI:', clientPlace: 'the service', clientIdPlaceholder: '', testingWarning: null };
}
