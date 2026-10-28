import { useEffect, useRef, useState } from 'react';
import { useT } from '../app/Providers';
import { Button } from '../ui/Button';

const SHOWN_MS = 2000;

/** The clipboard fallback for a window the platform will not let write it: select the text and copy the selection. */
function copyBySelection(text: string): boolean {
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
  }
}

/** Copies `text` and says so for two seconds. Phone numbers are shown as text with this beside them (no `tel:` link). */
export function CopyButton({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = copyBySelection(text);
    }
    if (!ok) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), SHOWN_MS);
  };

  return (
    <Button variant="quiet" onClick={() => void copy()} aria-live="polite">
      {copied ? t('common.copied') : t('common.copy')}
    </Button>
  );
}
