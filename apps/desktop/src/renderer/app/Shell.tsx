import { useCallback, type ReactNode } from "react";
import { Sidebar } from "./Sidebar";
import { TitleBar } from "./TitleBar";
import { OpenMemberContext } from "./openMember";
import type { Section } from "./routes";
import "./shell.css";

export function Shell({
  section,
  onSection,
  unread,
  requestsOpen,
  requests,
  sales,
  desk,
  staff,
  role,
  onOpenMember,
  children,
}: {
  section: Section;
  onSection: (s: Section) => void;
  unread?: number | undefined;
  requestsOpen?: number | undefined;
  requests?: boolean | undefined;
  sales?: boolean | undefined;
  desk?: boolean | undefined;
  staff?: boolean | undefined;
  role?: string | null | undefined;
  /** Called with the member id when anything inside opens a member; the Shell itself switches to Members. */
  onOpenMember?: ((memberId: string) => void) | undefined;
  children: ReactNode;
}) {
  // The sidebar is the first flex child: the row follows <html dir>, so it sits on the right in Hebrew and the left in English.
  const openMember = useCallback(
    (memberId: string) => {
      onOpenMember?.(memberId);
      onSection("members");
    },
    [onOpenMember, onSection],
  );
  return (
    <OpenMemberContext.Provider value={openMember}>
      <div className="shell">
        <Sidebar
          section={section}
          onSection={onSection}
          unread={unread}
          requestsOpen={requestsOpen}
          requests={requests}
          sales={sales}
          desk={desk}
          staff={staff}
          role={role}
        />
        <div className="content">
          <TitleBar />
          <main className="main">{children}</main>
        </div>
      </div>
    </OpenMemberContext.Provider>
  );
}
