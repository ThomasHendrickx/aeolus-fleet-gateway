import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import '../../../app/globals.css';
import { CopyField } from './copy-field';

// Copy says at once whether the callback URL was copied, also where the browser offers no Clipboard API (a non-local HTTP origin).

const CALLBACK = 'https://gateway.example.org/outside-parties/sign-in/done';
const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

function withClipboard(clipboard: unknown): void {
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
}

afterEach(() => {
  if (original === undefined) {
    Reflect.deleteProperty(navigator, 'clipboard');
  } else {
    Object.defineProperty(navigator, 'clipboard', original);
  }
});

describe('copying the callback URL', () => {
  it('says Copied once the browser copied it', async () => {
    withClipboard({ writeText: () => Promise.resolve() });
    await render(<CopyField value={CALLBACK} testId="add-server-callback-copy" />);

    await page.getByTestId('add-server-callback-copy').click();

    await expect.element(page.getByTestId('add-server-callback-copy')).toHaveAttribute('data-state', 'success');
    await expect.element(page.getByTestId('add-server-callback-copy')).toHaveTextContent('Copied');
  });

  it('says to copy it by hand where the browser refuses', async () => {
    withClipboard({ writeText: () => Promise.reject(new Error('Not allowed')) });
    await render(<CopyField value={CALLBACK} testId="add-server-callback-copy" />);

    await page.getByTestId('add-server-callback-copy').click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('Copying failed: select the URL and copy it.');
  });

  it('says to copy it by hand where the browser offers no Clipboard API', async () => {
    withClipboard(undefined);
    await render(<CopyField value={CALLBACK} testId="add-server-callback-copy" />);

    await page.getByTestId('add-server-callback-copy').click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('Copying failed: select the URL and copy it.');
    await expect.element(page.getByTestId('add-server-callback-copy')).toHaveAttribute('data-state', 'failure');
  });
});
