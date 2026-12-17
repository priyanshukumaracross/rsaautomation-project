import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'leaflet/dist/leaflet.css';
import '@rsa/shared/map.css';
import './styles/prototype.css';
import './styles/app.css';
import App from './App.jsx';
import { primeRinger } from '@rsa/shared/ringer';
import { useV } from './store.js';

if (import.meta.env.DEV) window.__v = useV; // debugging aid in dev builds only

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
