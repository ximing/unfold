import type { Editor, JSONContent } from '@tiptap/core';
import type { EditorProps, EditorView } from '@tiptap/pm/view';
import { pickLiveEditor } from './editor-pick.js';
import { EditorContent, useEditor } from '@tiptap/react';
import { observer, useService } from '@rabjs/react';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import { takeServerText } from '../../shared/save/server-text.js';
import { createRichExtensions } from '../cards/rich/extensions.js';
import { htmlHasFormatting, preparePastedHtml } from '../cards/rich/paste-html.js';
import { insertPasted, markdownFromClipboard } from '../cards/rich/paste-insert.js';
import { sanitizeDoc } from '../cards/rich/sanitize.js';
import { RichToolbar } from '../cards/rich/toolbar.js';
import { docHasUploading, filesFromTransfer, isFileDrag, placeImages } from '../cards/rich/upload.js';
import '../cards/rich/rich-editor.css';
import { CanvasApi } from '../workspace/api.js';
import { ContentService } from '../workspace/content.service.js';
import { uploadCanvasFile } from './assets.js';

function savedText(value: unknown): string {
  return JSON.stringify(sanitizeDoc(value));
}

export const TextSurface = observer(function TextSurface({ contentId }: { contentId: string }) {
  const contents = useService(ContentService);
  const content = contents.view(contentId);
  const mark = contents.externalMark(contentId);
  const doc = content?.kind === 'text' ? content.payload.doc : null;
  const api = useRef(new CanvasApi()).current;
  const editorRef = useRef<Editor | null>(null);
  const saved = useRef('');
  const idRef = useRef(contentId);
  const markRef = useRef(mark);
  const contentsRef = useRef(contents);
  const contentIdRef = useRef(contentId);
  contentsRef.current = contents;
  contentIdRef.current = contentId;
  const [focused, setFocused] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const extensions = useMemo(() => createRichExtensions(), []);
  const handlers = useRef<{ onPaste: (view: EditorView, event: ClipboardEvent) => boolean }>({
    onPaste: () => false,
  });

  const editorProps = useMemo<EditorProps>(
    () => ({
      attributes: { class: 'rich-prose', 'aria-label': '富文本' },
      transformPastedHTML(html) {
        return preparePastedHtml(html);
      },
      handlePaste(view, event) {
        return handlers.current.onPaste(view, event);
      },
    }),
    [],
  );

  function publish(current: Editor) {
    if (current.isDestroyed) return;
    const json = current.getJSON();
    // 占位不是正文。先写进去会把已保存的图片冲成空段落。
    if (docHasUploading(json)) return;
    contentsRef.current.edit(contentIdRef.current, { doc: sanitizeDoc(json) });
  }
  const publishRef = useRef(publish);
  publishRef.current = publish;

  const editor = useEditor({
    extensions,
    content: (doc ?? { type: 'doc', content: [{ type: 'paragraph' }] }) as JSONContent,
    editorProps,
    onCreate({ editor: current }) {
      editorRef.current = current;
      saved.current = savedText(current.getJSON());
    },
    onUpdate({ editor: current }) {
      publishRef.current(current);
    },
    onBlur({ editor: current }) {
      publishRef.current(current);
      void contentsRef.current.flush(contentIdRef.current);
    },
  });

  editorRef.current = editor;

  useEffect(() => {
    const current = editorRef.current;
    if (!current || current.isDestroyed || !doc) return;
    const incoming = savedText(doc);
    const local = savedText(current.getJSON());
    const switched = idRef.current !== contentId || markRef.current !== mark;
    idRef.current = contentId;
    markRef.current = mark;
    const decision = takeServerText(local, saved.current, incoming, switched);
    if (decision === 'keep') return;
    if (decision === 'echo') {
      saved.current = incoming;
      return;
    }
    current.commands.setContent(sanitizeDoc(doc) as JSONContent, { emitUpdate: false });
    saved.current = savedText(current.getJSON());
  }, [contentId, doc, mark]);

  useEffect(() => {
    return () => {
      void contents.flush(contentId);
    };
  }, [contentId, contents]);

  async function upload(file: File): Promise<string> {
    const result = await uploadCanvasFile(api, file);
    if ('error' in result) throw new Error(result.error);
    return result.id;
  }

  function report(message: string) {
    setUploadError(message);
  }

  function place(current: Editor, files: File[], pos?: number) {
    if (current.isDestroyed) return;
    const id = contentIdRef.current;
    const stamp = contentsRef.current.stamp();
    void placeImages(current, id, files, pos, report, (file) => upload(file), () => (
      contentIdRef.current === id && contentsRef.current.stamp() === stamp
    ));
  }

  handlers.current.onPaste = (view, event) => {
    const current = pickLiveEditor(editor, editorRef.current, view);
    if (!current) return false;
    let html = '';
    try {
      html = event.clipboardData?.getData('text/html') ?? '';
    } catch {
      html = '';
    }
    const files = filesFromTransfer(event.clipboardData);
    if (files.length > 0 && !htmlHasFormatting(html)) {
      event.preventDefault();
      event.stopPropagation();
      place(current, files);
      return true;
    }
    if (current.isActive('codeBlock')) return false;
    const pasted = markdownFromClipboard(event.clipboardData);
    if (!pasted) return false;
    if (!insertPasted(current, pasted)) return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  };

  function blockFileDrag(event: DragEvent) {
    if (!isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === 'dragover') event.dataTransfer.dropEffect = 'copy';
  }

  function onDrop(event: DragEvent) {
    const current = pickLiveEditor(editor, editorRef.current, editor?.view ?? null);
    if (!current || !isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    const files = filesFromTransfer(event.dataTransfer);
    let pos: number | undefined;
    try {
      pos = current.view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
    } catch {
      pos = undefined;
    }
    place(current, files, pos);
  }

  if (!doc || !editor) return null;

  const body = (
    <div className={focused ? 'content-focus' : 'text-surface'} onKeyDown={(event) => event.stopPropagation()}>
      <div className="text-surface-bar">
        <button type="button" onClick={() => setFocused((value) => !value)}>
          {focused ? '回到画布' : '专注编辑'}
        </button>
      </div>
      <div className="rich-editor" onDragEnterCapture={blockFileDrag} onDragOverCapture={blockFileDrag} onDropCapture={onDrop}>
        <div className="rich-sticky">
          <RichToolbar
            editor={editor}
            onImages={(files) => {
              const current = pickLiveEditor(editor, editorRef.current, editor.view);
              if (current) place(current, files);
            }}
          />
          {uploadError !== '' ? <p className="rich-error" role="alert">{uploadError}</p> : null}
        </div>
        <EditorContent editor={editor} />
      </div>
    </div>
  );

  return focused ? createPortal(body, document.body) : body;
});
