import React from 'react';
import { createRoot } from 'react-dom/client';
import { AppRoot } from './App';
import './styles.css';

const container = document.getElementById('root');
if (container) {
  createRoot(container).render(
    <React.StrictMode>
      <AppRoot />
    </React.StrictMode>,
  );
}
