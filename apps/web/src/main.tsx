import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { register } from '@rabjs/react';
import { BrowserRouter, Route, Routes } from 'react-router';
import { SaveService } from './features/save/save.service.js';
import { SessionService } from './features/session/session.service.js';
import { HomePage } from './features/session/home-page.js';
import { LoginPage } from './features/session/login-page.js';
import { RegisterPage } from './features/session/register-page.js';
import { BoardPage } from './features/canvas/board-page.js';
import { BoardsPage } from './features/workspace/boards-page.js';
import { CanvasShell } from './features/workspace/canvas-shell.js';
import './foundation/base.css';
import './foundation/utilities.css';
import './foundation/motion.css';
import 'katex/dist/katex.min.css';

register(SessionService);
register(SaveService);

const root = document.getElementById('root');
if (!root) throw new Error('missing root');

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route element={<CanvasShell />}>
          <Route path="/boards" element={<BoardsPage />} />
          <Route path="/b/:id" element={<BoardPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
