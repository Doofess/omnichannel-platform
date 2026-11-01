import { useT } from '../app/Providers';
import './ui.css';

export function Spinner({ size = 20 }: { size?: number }) {
  const t = useT();
  return (
    <span
      className="spinner"
      role="status"
      aria-label={t('common.loading')}
      style={{ inlineSize: size, blockSize: size }}
    />
  );
}
