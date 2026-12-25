import { createRoot, type Root } from 'react-dom/client';
import type { ReactNode } from 'react';
import tokensCss from './views/tokens.css?inline';

export interface ShadowMount {
  host: HTMLElement;
  render: (node: ReactNode) => void;
  destroy: () => void;
}

/**
 * Mount a React tree inside a closed-off shadow root on someone else's page.
 *
 * Two things make this safe on an arbitrary storefront:
 *   • `all:initial` on the host plus a shadow root means the site's CSS cannot
 *     reach in and ours cannot leak out;
 *   • styles are injected as <style> elements INSIDE that root. Vite's normal
 *     CSS handling appends to document.head, which the shadow root cannot see,
 *     so every view's stylesheet is imported with `?inline` and passed here.
 */
export function createShadowMount(options: {
  id: string;
  /** Inline style for the host element — position, z-index, anchoring. */
  hostStyle: string;
  /** Stylesheets, in cascade order. `tokens.css` is prepended automatically. */
  css: string[];
  /** Where to attach. `document.documentElement` survives a missing <body>. */
  parent?: ParentNode;
}): ShadowMount {
  // A previous extension build can still own a mount in an already-open tab.
  document.getElementById(options.id)?.remove();

  const host = document.createElement('div');
  host.id = options.id;
  host.style.cssText = options.hostStyle;

  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = [tokensCss, ...options.css].join('\n');
  shadow.appendChild(style);

  const container = document.createElement('div');
  container.className = 'g-wrap';
  shadow.appendChild(container);

  (options.parent ?? document.documentElement).appendChild(host);

  let root: Root | null = createRoot(container);

  return {
    host,
    render: (node) => root?.render(node),
    destroy: () => {
      // Unmount before removing the host: React must run its cleanup while its
      // container is still attached, or effects leak listeners into the page.
      root?.unmount();
      root = null;
      host.remove();
    },
  };
}
