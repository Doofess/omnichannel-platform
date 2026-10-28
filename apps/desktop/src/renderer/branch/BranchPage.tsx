import { useT } from '../app/Providers';

export function BranchPage() {
  const t = useT();
  return (
    <section aria-labelledby="branch-title">
      <h1 id="branch-title">{t('tabs.branch')}</h1>
    </section>
  );
}
