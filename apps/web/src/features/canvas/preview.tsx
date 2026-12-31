import { useMemo } from 'react';
import katex from 'katex';
import type { Content } from '@unfold/dto';
import { canvasAssetUrl } from '../workspace/api.js';

export function ContentPreview({ content, display }: { content: Content; display: 'compact' | 'summary' | 'full' }) {
  if (display === 'compact') return null;
  if (display === 'summary') {
    return <p className="content-body">{content.summary || kindExcerpt(content) || '还没有摘要'}</p>;
  }
  if (content.kind === 'code') {
    return <pre className="content-body code-preview"><code>{content.payload.source || '还没有代码'}</code></pre>;
  }
  if (content.kind === 'formula') return <FormulaPreview latex={content.payload.latex} />;
  if (content.kind === 'image') {
    return (
      <img
        className="canvas-image"
        draggable={false}
        alt={content.payload.caption || content.title}
        src={canvasAssetUrl(content.payload.assetId)}
      />
    );
  }
  const plain = content.payload.plain;
  return <p className="content-body">{plain || '正文预览。完整编辑器由内容面板接入。'}</p>;
}

function kindExcerpt(content: Content): string {
  if (content.kind === 'code') return content.payload.source.slice(0, 180);
  if (content.kind === 'formula') return content.payload.latex.slice(0, 180);
  if (content.kind === 'image') return content.payload.caption;
  return content.payload.plain.slice(0, 180);
}

export function FormulaPreview({ latex }: { latex: string }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(latex || '\\,', { throwOnError: false, displayMode: true });
    } catch {
      return '';
    }
  }, [latex]);
  return <div className="formula-preview" dangerouslySetInnerHTML={{ __html: html }} />;
}
