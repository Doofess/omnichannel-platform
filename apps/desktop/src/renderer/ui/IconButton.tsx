import type { ButtonHTMLAttributes } from 'react';
import { Icon } from './Icon';
import type { IconName } from './icons';
import './ui.css';

/**
 * A round button whose only content is an icon (S14): the ✓ and ✗ on a request card. It shows no text and has no tooltip:
 * `label` is only the screen-reader name. The icon draws its outline alone, as on `EditButton`.
 */
export function IconButton({
  icon,
  label,
  variant = 'secondary',
  onClick,
  disabled,
  ...rest
}: {
  icon: IconName;
  label: string;
  variant?: 'primary' | 'secondary';
  onClick: () => void;
  disabled?: boolean;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'title' | 'onClick'>) {
  return (
    <button {...rest} type="button" className={`btn btn-${variant} btn-round`} aria-label={label} disabled={disabled} onClick={onClick}>
      <Icon name={icon} size={20} tone={false} />
    </button>
  );
}
