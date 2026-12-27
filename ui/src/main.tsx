import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles/studio.css';

const standalone =
  window.parent === window ||
  new URLSearchParams(window.location.search).has('standalone');

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {standalone ? <App mode="standalone" /> : <App mode="hosted" />}
  </React.StrictMode>
);
