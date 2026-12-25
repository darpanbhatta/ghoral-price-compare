import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Popup } from './views/Popup/Popup';
import './views/Popup/Popup.css';

// The popup is a normal extension page, so Vite's usual CSS handling applies —
// unlike the content-script views, which have to inject their styles into a
// shadow root (see content/mount.tsx).
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Popup />
  </StrictMode>,
);
