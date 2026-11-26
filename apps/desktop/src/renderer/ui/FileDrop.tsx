import { useId, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { failureOf, type Failure } from '../app/failure';
import { useBridge, useT } from '../app/Providers';
import { MAX_INPUT_BYTES, type Chosen, type FileKind } from '../../shared/bridge';
import { Banner } from './Banner';
import { Button } from './Button';
import { RequiredMark } from './RequiredMark';
import { useMediaFailureText } from './useUpload';
import './ui.css';

const tooLarge: Failure = { kind: 'problem', code: 'MEDIA_TOO_LARGE', problem: { status: 413, code: 'MEDIA_TOO_LARGE', fieldErrors: [] } };

/**
 * A "Choose file" button plus a drop area. Main opens the Windows file window or takes the dropped bytes, checks and
 * shrinks them, and answers a token (D262); this component never sees a path. A drop of several files takes the first
 * and says so. Keyboard users use the button.
 */
export function FileDrop({
  kind,
  label,
  current,
  onChosen,
  disabled = false,
  required = false,
  overlay,
}: {
  kind: FileKind;
  label: string;
  /** What is stored now (a picture, a file name), shown above the control. */
  current?: ReactNode;
  onChosen(chosen: Chosen): void;
  disabled?: boolean;
  /** The red star on the label (D503); none while the drop is disabled. */
  required?: boolean;
  /**
   * Draws this in the drop area instead of `current`, the "Choose file" button and the hint (the picture with its controls over it). The
   * owner gets `choose` (opens the Windows file window) and `busy` (a file is being read). A drop on it still replaces the file.
   */
  overlay?: (api: { choose: () => void; busy: boolean }) => ReactNode;
}) {
  const bridge = useBridge();
  const t = useT();
  const failureText = useMediaFailureText();
  const labelId = useId();
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const [firstOnly, setFirstOnly] = useState(false);
  const working = useRef(false);

  /** One file at a time; the result goes to `onChosen` or becomes the error line. */
  async function run(start: () => Promise<Chosen | Failure | null>): Promise<void> {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      const out = await start();
      if (out === null) return;
      if ('kind' in out) setError(out);
      else onChosen(out);
    } catch {
      setError({ kind: 'other' });
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const choose = () => {
    if (kind === 'preview') return; // a preview is never picked by hand
    setFirstOnly(false);
    void run(async () => {
      const result = await bridge.media.choose(kind);
      return result.ok ? result.data : failureOf(result);
    });
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setOver(false);
    if (disabled || busy) return;
    const files = Array.from(event.dataTransfer?.files ?? []);
    const file = files[0];
    if (!file) return;
    setFirstOnly(files.length > 1);
    void run(async () => {
      // The size is known without reading; a file over the limit is refused before its bytes are read.
      if (file.size > MAX_INPUT_BYTES) return tooLarge;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = await bridge.media.fromBytes(kind, bytes);
      return result.ok ? result.data : failureOf(result);
    });
  };

  return (
    <div className="filedrop" role="group" aria-labelledby={labelId}>
      <span id={labelId} className="filedrop-label">
        {label}
        {required && !disabled ? <RequiredMark /> : null}
      </span>
      {overlay ? null : current ? <div className="filedrop-current">{current}</div> : null}
      <div
        className={overlay ? 'filedrop-frame' : 'filedrop-zone'}
        data-testid="file-drop"
        data-over={over || undefined}
        aria-disabled={disabled || undefined}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled && !busy) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        {overlay ? (
          overlay({ choose, busy })
        ) : (
          <>
            <Button variant="secondary" onClick={choose} disabled={disabled} busy={busy}>
              {t('media.chooseFile')}
            </Button>
            <span className="filedrop-hint">{t('media.dropHint')}</span>
          </>
        )}
      </div>
      {firstOnly && !error ? <Banner onDismiss={() => setFirstOnly(false)}>{t('media.firstOnly')}</Banner> : null}
      {error ? <Banner tone="danger">{failureText(error)}</Banner> : null}
    </div>
  );
}
