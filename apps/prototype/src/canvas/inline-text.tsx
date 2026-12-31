import { useEffect, useRef, useState } from 'react';

export function requestEdit(id: string, field: 'title' | 'body') {
  document.dispatchEvent(new CustomEvent('unfold:edit', { detail: { id, field } }));
}
export function InlineText({ id, field, value, onCommit, className = '', multiline = false, placeholder = '双击编辑' }: {
  id: string; field: 'title' | 'body'; value: string; onCommit: (value: string) => void;
  className?: string; multiline?: boolean; placeholder?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const cancelled = useRef(false);
  const begin = () => { cancelled.current = false; setDraft(value); setEditing(true); };
  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; field: string }>).detail;
      if (detail.id === id && detail.field === field) { cancelled.current = false; setDraft(value); setEditing(true); }
    };
    document.addEventListener('unfold:edit', listener);
    return () => document.removeEventListener('unfold:edit', listener);
  }, [id, field, value]);
  const finish = () => { if (!cancelled.current && draft !== value) onCommit(draft); setEditing(false); };
  if (editing) return <textarea
    aria-label={field === 'title' ? '编辑标题' : '编辑正文'} autoFocus
    className={`inline-editor nodrag nopan nowheel ${className}`} value={draft} rows={multiline ? 5 : 1}
    onFocus={(event) => { if (!multiline) event.currentTarget.select(); }}
    onChange={(event) => setDraft(event.target.value)} onBlur={finish}
    onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key === 'Escape') { cancelled.current = true; setEditing(false); }
      if (event.key === 'Enter' && (!multiline || event.metaKey || event.ctrlKey)) { event.preventDefault(); event.currentTarget.blur(); }
    }}
  />;
  return <div className={`inline-text ${className}`} data-field={field} title="双击编辑"
    onDoubleClick={(event) => { event.stopPropagation(); begin(); }}>
    {value || <span className="placeholder">{placeholder}</span>}
  </div>;
}
