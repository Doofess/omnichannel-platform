import { useLocale } from '../app/Providers';
import './ui.css';

/** The red star after a required field's label (D503). Screen readers skip the star and read "Required field". */
export function RequiredMark() {
  const { t } = useLocale();
  return (
    <>
      <span className="field-required" aria-hidden="true">
        *
      </span>
      <span className="visually-hidden">{t('common.requiredField')}</span>
    </>
  );
}
