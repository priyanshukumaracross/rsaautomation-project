import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './chat.css';
import App from './App.jsx';
import { primeRinger } from '@rsa/shared/ringer';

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

// New deploy → reload once so an installed app never keeps running an old version (iPhone home-screen apps
// otherwise stay on the cached build). Also checks for an update whenever the app comes back to the foreground.
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {});
  });
}

primeRinger(); // unlock the incoming-call ringtone on the first tap

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
