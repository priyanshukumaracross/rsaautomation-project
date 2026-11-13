import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'leaflet/dist/leaflet.css';
import '@rsa/shared/map.css';
import './styles/prototype.css';
import './styles/app.css';
import App from './App.jsx';
import { useV } from './store.js';

if (import.meta.env.DEV) window.__v = useV; // debugging aid in dev builds only

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
