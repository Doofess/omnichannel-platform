import type { UpdateState } from '../../shared/bridge';
import { useT } from '../app/Providers';
import { Banner } from '../ui/Banner';
import './update.css';

/** What the update is doing now: a bar and the percent while downloading, a line while installing or after a failure. */
export function UpdateProgress({ state }: { state: UpdateState }) {
  const t = useT();
  if (state.kind === 'downloading') {
    const line = t('update.downloading', { percent: state.percent });
    return (
      <div className="update-progress">
        <p className="update-line">{line}</p>
        <progress className="update-bar" max={100} value={state.percent} aria-label={line} />
      </div>
    );
  }
  if (state.kind === 'installing') {
    const line = t('update.installing');
    return (
      <div className="update-progress">
        <p className="update-line">{line}</p>
        <progress className="update-bar" aria-label={line} />
      </div>
    );
  }
  if (state.kind === 'failed') return <Banner tone="danger">{t('update.failed')}</Banner>;
  return null;
}
