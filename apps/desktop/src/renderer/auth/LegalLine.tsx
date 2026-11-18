import { Fragment } from 'react';
import { legalLinks } from '@omni/client-core/legal';
import { useLocale } from '../app/Providers';
import './auth.css';

/**
 * One sentence under "Send code" (D453): `legal.agree` filled with the two real names, cut at each name so only the
 * names are links (not the Hebrew prefix letters), whichever order the language puts them in.
 */
export function LegalLine() {
  const { t } = useLocale();
  const terms = t('legal.terms');
  const privacy = t('legal.privacy');
  const sentence = t('legal.agree', { terms, privacy });
  const found = [
    { name: terms, href: legalLinks.terms, at: sentence.indexOf(terms) },
    { name: privacy, href: legalLinks.privacy, at: sentence.indexOf(privacy) },
  ]
    .filter((p) => p.at >= 0)
    .sort((a, b) => a.at - b.at);
  const parts: Array<string | { name: string; href: string }> = [];
  let from = 0;
  for (const p of found) {
    parts.push(sentence.slice(from, p.at), p);
    from = p.at + p.name.length;
  }
  parts.push(sentence.slice(from));
  return (
    <p className="auth-legal">
      {parts.map((p, i) =>
        typeof p === 'string' ? (
          <Fragment key={i}>{p}</Fragment>
        ) : (
          <a key={i} href={p.href} target="_blank" rel="noreferrer">
            {p.name}
          </a>
        ),
      )}
    </p>
  );
}
