import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// jsdom has no layout, so it has no scrollIntoView; the Coach chat scrolls to its newest message.
// Current Chromium returns a Promise from it, so the stub does too: an effect that
// accidentally returns that value then fails here instead of only in the browser.
Element.prototype.scrollIntoView = () => Promise.resolve() as unknown as void;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});
