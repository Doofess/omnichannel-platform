import { useLocale } from '../i18n/LocaleProvider';
import { Segmented } from '../ui/Segmented';
import type { CalendarView } from './viewPref';

/** Day, week, month or list: one row of worded choices, the same for every role. */
export function ViewSwitch({ value, onChange }: { value: CalendarView; onChange: (v: CalendarView) => void }) {
  const { t } = useLocale();
  return (
    <Segmented<CalendarView>
      testID="calendar-view"
      value={value}
      onChange={onChange}
      options={[
        { value: 'day', label: t('calendar.view.day') },
        { value: 'week', label: t('calendar.view.week') },
        { value: 'month', label: t('calendar.view.month') },
        { value: 'list', label: t('calendar.view.list') },
      ]}
    />
  );
}
