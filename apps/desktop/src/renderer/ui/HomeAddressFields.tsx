import { HOUSE_NUMBER_MAX, STREET_MAX, houseNumberInput, requiredAddressFields, type Locality } from '@omni/api-contract';
import { localityName } from '@omni/client-core/localities';
import { useId } from 'react';
import { valuesOf, type AddressDraft, type AddressErrors } from '../account/address';
import { useLocale } from '../app/Providers';
import { CityCombobox } from './CityCombobox';
import { TextField } from './TextField';
import './ui.css';

/**
 * A staff member's home address (D507): a group under the "Home address" heading with the country (always Israel, read-only,
 * never starred), the city (a combobox over `localities`), the street and the house number. The stars follow the tree
 * (D503): the city while the street or the house number holds text, the street while the house number does. `localities` is
 * null while the list loads or when loading failed; the fields stay usable and the address can still be cleared. `errors` is
 * `addressErrors`. Test ids: `<testIdPrefix>-country`, `-city` (with `-city-option-<code>`, `-city-none`), `-street`, `-house-number`.
 */
export function HomeAddressFields({
  value,
  onChange,
  localities,
  errors,
  disabled,
  testIdPrefix,
}: {
  value: AddressDraft;
  onChange: (next: AddressDraft) => void;
  localities: readonly Locality[] | null;
  errors: AddressErrors;
  disabled?: boolean | undefined;
  testIdPrefix: string;
}) {
  const { lang, t } = useLocale();
  const headingId = useId();
  const required = requiredAddressFields(valuesOf(value));
  const err = (field: keyof AddressErrors) => (errors[field] ? t(errors[field]) : undefined);
  return (
    <div className="field" role="group" aria-labelledby={headingId}>
      <span id={headingId} className="field-label">
        {t('details.homeAddress')}
      </span>
      <div className="address-fields">
        <TextField label={t('details.country')} data-testid={`${testIdPrefix}-country`} value={t('details.countryIsrael')} disabled />
        <CityCombobox
          label={t('details.city')}
          value={value.cityText}
          cityCode={value.cityCode}
          localities={localities}
          onText={(cityText) => onChange({ ...value, cityText, cityCode: null })}
          onPick={(l) => onChange({ ...value, cityText: localityName(l, lang), cityCode: l.code })}
          required={required.includes('city_code')}
          error={err('city_code')}
          disabled={disabled}
          testId={`${testIdPrefix}-city`}
        />
        <TextField
          label={t('details.street')}
          data-testid={`${testIdPrefix}-street`}
          autoComplete="off"
          maxLength={STREET_MAX + 1}
          value={value.street}
          disabled={disabled}
          required={required.includes('street')}
          onChange={(e) => onChange({ ...value, street: e.target.value })}
          error={err('street')}
        />
        <TextField
          label={t('details.houseNumber')}
          data-testid={`${testIdPrefix}-house-number`}
          autoComplete="off"
          maxLength={HOUSE_NUMBER_MAX}
          value={value.houseNumber}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, houseNumber: houseNumberInput(e.target.value) })}
          error={err('house_number')}
        />
      </div>
    </div>
  );
}
