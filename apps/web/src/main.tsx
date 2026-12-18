import '@mantine/core/styles.css';
import './theme/tokens.css';
import './theme/focus.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';

import { App, appRoutes } from './app/index.js';
import { paintFromMirror } from './theme/index.js';

paintFromMirror();

const router = createBrowserRouter(appRoutes);

const container = document.getElementById('root');
if (container === null) throw new Error('index.html has no #root element');

createRoot(container).render(
  <StrictMode>
    <App router={router} />
  </StrictMode>,
);
