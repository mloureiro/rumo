import '../shared/tokens.css';
import '@phosphor-icons/web/bold';
import '@phosphor-icons/web/fill';
import { mountList } from './page.js';
import './list.css';

const root = document.getElementById('root');
if (root) void mountList(root);
