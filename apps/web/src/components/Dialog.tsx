import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog ref={dialog} aria-label={title} onCancel={onClose}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="dialog-body">
        <div className="dialog-title">
          <h2>{title}</h2>
          <button className="icon-button" aria-label="Close" type="button" onClick={onClose}><X size={20}/></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
