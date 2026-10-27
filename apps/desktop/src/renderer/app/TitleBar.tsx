import type { ReactNode } from 'react';

/** The 40 px drag strip along the top of the content column. Buttons inside it are no-drag (see shell.css). */
export function TitleBar({ children }: { children?: ReactNode }) {
  return <header className="titlebar">{children}</header>;
}
