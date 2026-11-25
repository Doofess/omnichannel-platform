/** A role's word with its icon before it (S08, D514). The icon is display only and has the word's colour. */
import { Fragment, type ReactNode } from 'react';
import { Icon } from './Icon';
import { roleIcon } from './roleIcon';
import './ui.css';

/**
 * One element: the icon (when the role has one) and then the word; the two never break apart. `wrap` lets the word
 * take a second line in a narrow box (the remembered tile); the icon stays beside the first line.
 */
export function RoleWord({ role, children, size = 20, wrap = false }: { role: string; children: ReactNode; size?: number; wrap?: boolean }) {
  const icon = roleIcon(role);
  return (
    <span className={wrap ? 'role-word role-word-wrap' : 'role-word'} data-role-word={role}>
      {icon ? <Icon name={icon} size={size} /> : null}
      {children}
    </span>
  );
}

/** The roles as role words with the separator as plain text between them, so a long line wraps between roles. */
export function RoleLine({ roles, word, separator = ' · ' }: { roles: readonly string[]; word: (role: string) => string; separator?: string }) {
  return (
    <>
      {roles.map((r, i) => (
        <Fragment key={r}>
          {i > 0 ? separator : null}
          <RoleWord role={r}>{word(r)}</RoleWord>
        </Fragment>
      ))}
    </>
  );
}
