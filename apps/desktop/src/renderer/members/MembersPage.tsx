import { useT } from '../app/Providers';

/** Task 4 builds the list and the member page; `selectedId` is the member opened through `useOpenMember`. */
export function MembersPage({ selectedId }: { selectedId?: string | null | undefined }) {
  const t = useT();
  return (
    <section aria-labelledby="members-title" data-selected={selectedId ?? undefined}>
      <h1 id="members-title">{t('members.title')}</h1>
    </section>
  );
}
