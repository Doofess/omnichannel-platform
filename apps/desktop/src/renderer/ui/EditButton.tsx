import type { ButtonHTMLAttributes } from 'react';
import { Icon } from './Icon';
import './ui.css';

/**
 * The round yellow pencil for editing a page, a card or one value (D496). It shows no text and has no tooltip: `label`,
 * the old button's words, is only the screen-reader name. The icon draws its outline alone, as on any accent fill.
 */
export function EditButton({
  label,
  onClick,
  disabled,
  ...rest
}: { label: string; onClick: () => void; disabled?: boolean } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'title' | 'onClick'>) {
  return (
    <button {...rest} type="button" className="btn btn-primary btn-round" aria-label={label} disabled={disabled} onClick={onClick}>
      <Icon name="pencil-simple" size={20} tone={false} />
    </button>
  );
}
