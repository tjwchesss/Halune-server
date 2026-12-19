import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

createRoot(document.getElementById('root')).render(<App />);

// The service worker lets phones install Halune as an app from the browser.
// The desktop app does not need it.
if ('serviceWorker' in navigator && !window.rovlo?.isElectron) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
