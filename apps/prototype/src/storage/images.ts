import type { XYPosition } from '@xyflow/react';
import type { ContentBundle } from '../domain/model.js';
import { contentNode } from '../domain/model.js';

export async function imageNodes(files: File[], position: XYPosition): Promise<ContentBundle[]> {
  const nodes: ContentBundle[] = [];
  for (const file of files) {
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) throw new Error('支持 PNG、JPEG、WebP 和 GIF 图片');
    if (file.size > 8 * 1024 * 1024) throw new Error('每张图片不能超过 8 MB');
    const src = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('无法读取图片')); reader.readAsDataURL(file);
    });
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('图片格式损坏或浏览器无法读取'));
      image.src = src;
    });
    const bundle = contentNode('image', { x: position.x + nodes.length * 32, y: position.y + nodes.length * 32 }, file.name);
    const { node, content } = bundle;
    content.src = src; content.body = '';
    node.style = { width: 320, height: Math.max(200, Math.min(500, image.naturalHeight / image.naturalWidth * 288 + 100)) };
    nodes.push(bundle);
  }
  return nodes;
}
