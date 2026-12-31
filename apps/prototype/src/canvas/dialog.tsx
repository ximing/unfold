import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="app-dialog" aria-label={title} onClose={onClose} onCancel={onClose}>
    <header><h2>{title}</h2><button aria-label="关闭" onClick={onClose}><X size={20} /></button></header>{children}
  </dialog>;
}
