import type { IconName } from './icons';

/** The icon drawn before a staff role's word (display only; no behaviour may depend on it, D335). A member or an unknown word has none. */
const ROLE_ICONS: Readonly<Record<string, IconName>> = {
  trainer: 'barbell',
  consultant: 'clipboard-text',
  receptionist: 'waiter',
  manager: 'briefcase',
  vice_manager: 'shield-check',
  fitness_manager: 'medal',
  area_manager: 'globe-hemisphere-east',
  chain_admin: 'crown',
};

export function roleIcon(role: string): IconName | null {
  return Object.hasOwn(ROLE_ICONS, role) ? ROLE_ICONS[role]! : null;
}
