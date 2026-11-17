import { Icon } from './Icon';
import type { IconName } from './icons';

/** The name of a page icon: the same names as every other icon (D445). */
export type TitleIconName = IconName;

/** A page icon in the text colour: beside each page title and before each side-menu name (D437). */
export function TitleIcon({ name, size = 20 }: { name: TitleIconName; size?: number }) {
  return <Icon name={name} size={size} />;
}
