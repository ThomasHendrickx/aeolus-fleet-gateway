import { describe, expect, it } from 'vitest';

import { signInProviderOf } from './sign-in-provider';

// How the client step names the service a client is created at (oauth-fixed-clients after-client).

describe('the service a supplied client is created at', () => {
  it('names Google, where its client is created in Google Cloud as a Web application, with the client id it shows', () => {
    expect(signInProviderOf('https://accounts.google.com')).toEqual({
      name: 'Google',
      host: 'accounts.google.com',
      createStep: 'In Google Cloud, create an OAuth client of type Web application and add this exact URL as an authorized redirect URI:',
      clientPlace: 'Google Cloud',
      clientIdPlaceholder: 'xxxxxxxxxx.apps.googleusercontent.com',
    });
  });

  it('names any other service by its host', () => {
    expect(signInProviderOf('https://home.example.org')).toEqual({
      name: 'home.example.org',
      host: 'home.example.org',
      createStep: 'At the service, create an OAuth client and add this exact URL as its redirect URI:',
      clientPlace: 'the service',
      clientIdPlaceholder: '',
    });
  });
});
