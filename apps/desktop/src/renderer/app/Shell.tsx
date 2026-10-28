import type { ReactNode } from 'react';
import { Sidebar } from './Sidebar';
import { TitleBar } from './TitleBar';
import type { Section } from './routes';
import './shell.css';

export function Shell({
  section,
  onSection,
  unread,
  role,
  children,
}: {
  section: Section;
  onSection: (s: Section) => void;
  unread?: number | undefined;
  role?: string | null | undefined;
  children: ReactNode;
}) {
  // The sidebar is the first flex child: the row follows <html dir>, so it sits on the right in Hebrew and the left in English.
  return (
    <div className="shell">
      <Sidebar section={section} onSection={onSection} unread={unread} role={role} />
      <div className="content">
        <TitleBar />
        <main className="main">{children}</main>
      </div>
    </div>
  );
}
