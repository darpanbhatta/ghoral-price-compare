// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { Popup } from './Popup';

/**
 * The switch here decides whether the Google reader — and therefore Chrome's
 * "started debugging this browser" banner — ever runs. Chrome will not let
 * `debugger` be an optional permission, so this is a stored preference rather
 * than a permission request (see docs/PERMISSIONS.md). These tests pin that,
 * and pin that a failure is always shown rather than swallowed: a switch that
 * silently does nothing is exactly the bug this replaced.
 */
let prefs: Record<string, unknown>;
let chromeStub: {
  permissions: { contains: ReturnType<typeof vi.fn> };
  storage: { local: { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> } };
  tabs: { query: ReturnType<typeof vi.fn> };
  runtime: { sendMessage: ReturnType<typeof vi.fn>; lastError: undefined };
};

beforeEach(() => {
  prefs = {};
  chromeStub = {
    permissions: { contains: vi.fn().mockResolvedValue(true) },
    storage: {
      local: {
        get: vi.fn().mockImplementation(() => Promise.resolve({ 'ghoral.prefs': prefs })),
        set: vi.fn().mockImplementation((patch: Record<string, unknown>) => {
          prefs = patch['ghoral.prefs'] as Record<string, unknown>;
          return Promise.resolve();
        }),
      },
    },
    tabs: { query: vi.fn().mockResolvedValue([{ id: 7 }]) },
    runtime: { sendMessage: vi.fn(), lastError: undefined },
  };
  vi.stubGlobal('chrome', chromeStub);
});

const toggle = () => screen.getByRole('switch', { name: 'Compare across sellers' });

test('the reader is off until it is switched on', async () => {
  render(<Popup />);
  await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('false'));
});

test('switching it on persists the preference', async () => {
  render(<Popup />);
  await waitFor(() => expect(toggle().hasAttribute('disabled')).toBe(false));

  toggle().click();

  await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('true'));
  expect(prefs).toMatchObject({ readerEnabled: true });
});

test('switching it back off persists that too', async () => {
  prefs = { readerEnabled: true };
  render(<Popup />);
  await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('true'));

  toggle().click();

  await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('false'));
  expect(prefs).toMatchObject({ readerEnabled: false });
});

test('a storage failure is surfaced, never swallowed', async () => {
  render(<Popup />);
  await waitFor(() => expect(toggle().hasAttribute('disabled')).toBe(false));
  chromeStub.storage.local.set.mockRejectedValueOnce(new Error('Quota exceeded'));

  toggle().click();

  await waitFor(() => expect(screen.getByText('Quota exceeded')).toBeDefined());
});

test('a policy-stripped permission disables the switch and says why', async () => {
  chromeStub.permissions.contains.mockResolvedValue(false);
  render(<Popup />);
  await waitFor(() => expect(toggle().hasAttribute('disabled')).toBe(true));
  expect(screen.getByText(/enterprise policy blocks it/)).toBeDefined();
});

test('“Compare this page” asks the worker to start on the active tab', async () => {
  render(<Popup />);
  screen.getByText('Compare this page').click();

  await waitFor(() =>
    expect(chromeStub.runtime.sendMessage).toHaveBeenCalledWith(
      { type: 'GHORAL_POPUP_COMPARE', tabId: 7 },
      expect.any(Function),
    ),
  );
});
