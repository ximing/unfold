import { describe, expect, it } from 'vitest';
import mainSource from './main.tsx?raw';

describe('product routes', () => {
  it('mounts the canvas library and board and omits the retired graph routes', () => {
    const retiredRoute = ['paste', 'bench'].join('-');
    expect(mainSource).toContain('path="/boards"');
    expect(mainSource).toContain('path="/b/:id"');
    expect(mainSource).toContain('path="/login"');
    expect(mainSource).toContain('path="/register"');
    expect(mainSource).toContain('<BoardsPage />');
    expect(mainSource).toContain('<BoardPage />');
    expect(mainSource).toContain('<CanvasShell />');
    expect(mainSource).not.toContain('path="/library"');
    expect(mainSource).not.toContain('path="/c/:id"');
    expect(mainSource).not.toContain('<LibraryPage />');
    expect(mainSource).not.toContain('<CollectionPage />');
    expect(mainSource).not.toContain(retiredRoute);
    expect(mainSource).not.toContain(['Paste', 'Bench'].join(''));
  });
});
