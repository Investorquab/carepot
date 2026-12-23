import { type ReactNode, useEffect, useRef } from "react";

/**
 * A panel over the page. The browser keeps the focus inside it, and closes it
 * with Esc or the phone's back gesture, except while there is no `onClose`.
 */
export function Sheet({
  title,
  onClose,
  children,
}: {
  /** The id of the heading that names it. */
  title: string;
  onClose?: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="sheet stack"
      aria-labelledby={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose?.();
      }}
      // Pressing Esc twice closes a dialog whatever the page says; while something is being sent, show it again.
      onClose={() => {
        if (ref.current?.open) return;
        if (onClose) onClose();
        else ref.current?.showModal();
      }}
    >
      {children}
    </dialog>
  );
}
