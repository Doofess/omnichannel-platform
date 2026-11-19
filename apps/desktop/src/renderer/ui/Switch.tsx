import type { ReactNode } from 'react';
import './ui.css';

/**
 * An on/off switch with its label, the Windows counterpart of the phone's `SwitchRow` (D431): the whole row toggles, the
 * track and thumb only show the state. It is a native button, so Space and Enter toggle it and it takes keyboard focus;
 * the label is its accessible name and the track and thumb are decoration.
 */
export function Switch({
  checked,
  onChange,
  disabled,
  children,
  testId,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} className="switch" data-testid={testId} onClick={() => onChange(!checked)}>
      <span className="switch-label">{children}</span>
      <span className="switch-track" aria-hidden="true">
        <span className="switch-thumb" aria-hidden="true" />
      </span>
    </button>
  );
}
