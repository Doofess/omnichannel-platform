import { normalizeSocialLink, SOCIAL_PLATFORMS, type SocialPlatform } from '@omni/booking-domain/profile';
import type { StringKey } from '@omni/strings';
import { useState } from 'react';
import { useT } from '../app/Providers';
import { TextField } from '../ui/TextField';

/** True when `value` is empty or a link the platform accepts (the same check the server makes). */
export const linkValid = (platform: SocialPlatform, value: string) =>
  value.trim() === '' || normalizeSocialLink(platform, value.trim()).ok;

/**
 * One address field per network (the phone's links block). A bad address is flagged once the field loses focus; the
 * server's own LINK_INVALID marks fields through `serverErrors`, and editing a field clears its mark.
 */
export function SocialLinksField({
  values,
  onChange,
  serverErrors,
}: {
  values: Record<string, string>;
  onChange: (platform: SocialPlatform, value: string) => void;
  serverErrors: Record<string, boolean>;
}) {
  const t = useT();
  const [blurred, setBlurred] = useState<Record<string, boolean>>({});
  return (
    <div className="ce-links">
      {SOCIAL_PLATFORMS.map((p) => {
        const value = values[p] ?? '';
        const bad = (blurred[p] === true && !linkValid(p, value)) || serverErrors[p] === true;
        return (
          <TextField
            key={p}
            label={t(`card.platform.${p}` as StringKey)}
            value={value}
            dir="ltr"
            inputMode="url"
            data-testid={`link-${p}`}
            onChange={(e) => {
              onChange(p, e.target.value);
              setBlurred((b) => ({ ...b, [p]: false }));
            }}
            onBlur={() => setBlurred((b) => ({ ...b, [p]: true }))}
            error={bad ? t('cardEdit.linkInvalid') : undefined}
          />
        );
      })}
    </div>
  );
}
