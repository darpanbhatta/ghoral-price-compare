import { afterEach } from 'vitest';

// Testing Library only auto-cleans when Vitest's globals are enabled, which they
// are not here. Without this, a second `render()` in the same file leaves the
// first tree in the document and every query finds two of everything.
afterEach(async () => {
  if (typeof document === 'undefined') return; // node-environment tests
  const { cleanup } = await import('@testing-library/react');
  cleanup();
});
