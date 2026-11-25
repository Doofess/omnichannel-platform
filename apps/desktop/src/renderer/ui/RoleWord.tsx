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

/**
 * The roles as role words with the separator between them. The separator's mark stays with the word before it and
 * only the space after the mark may break, so a long line wraps between roles and no line starts with a separator.
 */
export function RoleLine({ roles, word, separator = ' · ' }: { roles: readonly string[]; word: (role: string) => string; separator?: string }) {
  const mark = separator.trimEnd();
  const gap = separator.slice(mark.length);
  return (
    <>
      {roles.map((r, i) => (
        <Fragment key={r}>
          <span className="role-item">
            <RoleWord role={r}>{word(r)}</RoleWord>
            {i < roles.length - 1 ? mark : null}
          </span>
          {i < roles.length - 1 ? gap : null}
        </Fragment>
      ))}
    </>
  );
}
