import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './chat.css';
import App from './App.jsx';

// Messenger behaviour: when the keyboard opens, the chat shrinks to the visible area (header stays on top,
// composer sits on the keyboard) instead of the browser scrolling or zooming the whole page.
const vv = window.visualViewport;
if (vv) {
  const fit = () => {
    document.documentElement.style.setProperty('--app-h', `${Math.round(vv.height)}px`);
    if (window.scrollY) window.scrollTo(0, 0);
  };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
  fit();
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
