import { Icon } from './Icon';
import type { IconName } from './icons';

export type ButtonIconName = 'add' | 'edit' | 'save';

const ICON: Record<ButtonIconName, IconName> = { add: 'plus', edit: 'pencil-simple', save: 'floppy-disk' };

/**
 * A plus, a pencil or a floppy disk (Save) in the text colour, the same marks the Android app shows (D415, D445). `filled` is a button on
 * the accent or danger fill: the icon draws its outline only there, as a tone layer would show as a darker patch.
 */
export function ButtonIcon({ name, filled = false }: { name: ButtonIconName; filled?: boolean }) {
  return <Icon name={ICON[name]} size={16} tone={!filled} />;
}
