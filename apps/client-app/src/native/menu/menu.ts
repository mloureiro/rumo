import '../shared/tokens.css';
import '@phosphor-icons/web/bold';
import '@phosphor-icons/web/fill';
import { tauriBackend } from './backend.js';
import './menu.css';
import { mountMenu } from './page.js';

const root = document.getElementById('root');
if (root) void mountMenu(root, tauriBackend);
