import { Icon } from './Icon';
import type { IconName } from './icons';

export type ButtonIconName = 'add' | 'edit';

const ICON: Record<ButtonIconName, IconName> = { add: 'plus', edit: 'pencil-simple' };

/** A plus or a pencil in the text colour, the same two marks the Android app shows (D415, D445). */
export function ButtonIcon({ name }: { name: ButtonIconName }) {
  return <Icon name={ICON[name]} size={16} />;
}
