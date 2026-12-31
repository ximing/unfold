import { observer, useService } from '@rabjs/react';
import { useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { UTextInput } from '../../shared/ui/field/field.js';
import { USelect } from '../../shared/ui/select/select.js';
import { codeLanguageOptions, codeLanguageValue } from '../cards/code-language.js';
import { CodeEditor } from '../cards/code-editor.js';
import '../cards/code-card.css';
import { FormulaPreview } from '../canvas/preview.js';
import { filesFromTransfer, isFileDrag } from '../cards/rich/upload.js';
import { canvasAssetUrl, CanvasApi } from '../workspace/api.js';
import { ContentService } from '../workspace/content.service.js';
import { imageFileIssue, uploadCanvasFile } from './assets.js';

export const CodeSurface = observer(function CodeSurface({ contentId }: { contentId: string }) {
  const contents = useService(ContentService);
  const content = contents.view(contentId);
  const [copied, setCopied] = useState('');
  if (!content || content.kind !== 'code') return null;
  const shown = content.payload.language === 'text' ? '' : content.payload.language;
  return (
    <div className="code-surface" onKeyDown={(event) => event.stopPropagation()}>
      <div className="code-surface-bar">
        <USelect
          ariaLabel="语言"
          value={codeLanguageValue(shown)}
          options={codeLanguageOptions(shown)}
          searchable
          searchLabel="搜索语言"
          holdFocus
          onChange={(next) => {
            contents.edit(contentId, { codeLanguage: next === '' ? 'text' : next });
            void contents.flush(contentId);
          }}
        />
        <button
          type="button"
          aria-label="复制代码"
          onClick={() => {
            void navigator.clipboard.writeText(content.payload.source).then(
              () => setCopied('已复制'),
              () => setCopied('没有复制成'),
            );
          }}
        >
          复制
        </button>
        {copied !== '' ? <span role="status">{copied}</span> : null}
      </div>
      <CodeEditor
        source={content.payload.source}
        language={shown}
        autoFocus
        onChange={(source) => contents.edit(contentId, { code: source })}
        onBlur={() => void contents.flush(contentId)}
      />
    </div>
  );
});

export const FormulaSurface = observer(function FormulaSurface({ contentId }: { contentId: string }) {
  const contents = useService(ContentService);
  const content = contents.view(contentId);
  if (!content || content.kind !== 'formula') return null;
  return (
    <div className="formula-surface" onKeyDown={(event) => event.stopPropagation()}>
      <UTextInput
        aria-label="公式"
        placeholder="LaTeX"
        value={content.payload.latex}
        onChange={(event) => contents.edit(contentId, { formula: event.target.value })}
        onBlur={() => void contents.flush(contentId)}
      />
      <FormulaPreview latex={content.payload.latex} />
    </div>
  );
});

export const ImageSurface = observer(function ImageSurface({ contentId }: { contentId: string }) {
  const contents = useService(ContentService);
  const content = contents.view(contentId);
  const api = useRef(new CanvasApi()).current;
  const [error, setError] = useState('');
  if (!content || content.kind !== 'image') return null;

  async function replace(file: File) {
    const issue = imageFileIssue(file);
    if (issue) {
      setError(issue);
      return;
    }
    const stamp = contents.stamp();
    const targetId = contentId;
    const uploaded = await uploadCanvasFile(api, file);
    if (contents.stamp() !== stamp) return;
    if ('error' in uploaded) {
      setError(uploaded.error);
      return;
    }
    setError('');
    contents.edit(targetId, { assetId: uploaded.id });
    void contents.flush(targetId);
  }

  function takeFiles(files: File[]) {
    const image = files.find((file) => file.type === '' || file.type.startsWith('image/'));
    if (image) void replace(image);
  }

  function onPaste(event: ClipboardEvent) {
    const files = filesFromTransfer(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    takeFiles(files);
  }

  function onDrop(event: DragEvent) {
    if (!isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    takeFiles(filesFromTransfer(event.dataTransfer));
  }

  return (
    <div className="image-surface" onKeyDown={(event) => event.stopPropagation()} onPaste={onPaste} onDragOver={(event) => event.preventDefault()} onDrop={onDrop}>
      <img src={canvasAssetUrl(content.payload.assetId)} alt={content.payload.caption || content.title} />
      <UTextInput
        aria-label="图片说明"
        placeholder="说明"
        value={content.payload.caption}
        onChange={(event) => contents.edit(contentId, { caption: event.target.value })}
        onBlur={() => void contents.flush(contentId)}
      />
      <label className="image-replace">
        更换图片
        <input
          aria-label="更换图片"
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void replace(file);
            event.target.value = '';
          }}
        />
      </label>
      <p className="panel-empty">也可以把图片拖进来或粘贴。</p>
      {error !== '' ? <p className="rich-error" role="alert">{error}</p> : null}
    </div>
  );
});
