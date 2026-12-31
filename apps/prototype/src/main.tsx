import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlowProvider } from '@xyflow/react';
import { WorkspaceView } from './canvas/workspace-view.js';
import '@xyflow/react/dist/style.css';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing root element');
createRoot(root).render(<StrictMode><ReactFlowProvider><WorkspaceView /></ReactFlowProvider></StrictMode>);
