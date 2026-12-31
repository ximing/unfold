import { describe, expect, it } from 'vitest';
import { moveMaterial } from './ordering.js';

describe('moveMaterial', () => {
  it('交换相邻材料，端点不再移动', () => {
    expect(moveMaterial(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(moveMaterial(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b']);
    expect(moveMaterial(['a', 'b', 'c'], 'a', -1)).toBeNull();
    expect(moveMaterial(['a', 'b', 'c'], 'c', 1)).toBeNull();
    expect(moveMaterial(['a'], 'missing', 1)).toBeNull();
  });
});
