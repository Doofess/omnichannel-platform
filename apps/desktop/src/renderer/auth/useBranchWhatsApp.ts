import { useEffect, useState } from 'react';
import { publicBranch } from '../branch/api';

/**
 * The branch's WhatsApp chat link from the public branch page, readable before sign-in (as on the phone). Null while
 * loading, when the read fails, when the branch has no link or it is not https, and for an empty branch id: the
 * sign-in screens then simply show no button, never an error.
 */
export function useBranchWhatsApp(branchId: string): string | null {
  const [link, setLink] = useState<string | null>(null);

  useEffect(() => {
    setLink(null);
    if (branchId === '') return;
    let current = true;
    publicBranch(branchId).then(
      (r) => {
        if (!current || !r.ok) return;
        const url = r.data.whatsapp_url;
        if (typeof url === 'string' && url.startsWith('https://')) setLink(url);
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [branchId]);

  return link;
}
