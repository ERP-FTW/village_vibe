import '@testing-library/jest-dom';
import { vi } from 'vitest';

// Browser mocks, skipped for tests that opt into the node environment.
if (typeof window !== 'undefined') {
  // Under jsdom, TextEncoder returns Node's Uint8Array while the global Uint8Array is
  // jsdom's, so the signing library rejects it. Re-wrapping the bytes lets component tests
  // sign with real (throwaway) keys instead of mocking the signer.
  const NativeTextEncoder = globalThis.TextEncoder;
  globalThis.TextEncoder = class extends NativeTextEncoder {
    encode(input?: string): Uint8Array<ArrayBuffer> {
      return new Uint8Array(super.encode(input));
    }
  };

  // Mock window.matchMedia
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(), // deprecated
      removeListener: vi.fn(), // deprecated
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });

  // Mock window.scrollTo
  Object.defineProperty(window, 'scrollTo', {
    writable: true,
    value: vi.fn(),
  });
}

// Mock IntersectionObserver
global.IntersectionObserver = vi.fn().mockImplementation((_callback) => ({
  observe: vi.fn(),
  unobserve: vi.fn(),
  disconnect: vi.fn(),
  root: null,
  rootMargin: '',
  thresholds: [],
}));

// Mock ResizeObserver
global.ResizeObserver = vi.fn().mockImplementation((_callback) => ({
  observe: vi.fn(),
  unobserve: vi.fn(),
  disconnect: vi.fn(),
}));