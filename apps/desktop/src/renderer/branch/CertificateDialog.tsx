import type { Certificate } from '@omni/api-contract';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useT } from '../app/Providers';
import { PdfViewer } from '../pdf/PdfViewer';
import { ZoomBar } from '../pdf/ZoomBar';
import { Banner } from '../ui/Banner';
import { Dialog } from '../ui/Dialog';
import { RemoteImage } from '../ui/RemoteImage';
import { Spinner } from '../ui/Spinner';
import { useRemoteFile } from '../ui/useRemoteFile';
import '../pdf/pdf.css';

/**
 * One certificate in a wide dialog (the phone's certificate screen). An image zooms; a PDF opens in the viewer. A signed
 * link that Storage no longer honours reads the card once (`onExpired`) and tries the new link; a second failure shows
 * `certificate.pdfUnreadable`, so a dead file never loops.
 */
export function CertificateDialog({
  certificate,
  onClose,
  onExpired,
}: {
  certificate: Certificate;
  onClose: () => void;
  onExpired: () => void;
}) {
  const isPdf = certificate.file.content_type === 'application/pdf';
  return (
    <Dialog open size="wide" title={certificate.title} onClose={onClose}>
      {isPdf ? <PdfBody certificate={certificate} onExpired={onExpired} /> : <ImageBody certificate={certificate} onExpired={onExpired} />}
    </Dialog>
  );
}

function ImageBody({ certificate, onExpired }: { certificate: Certificate; onExpired: () => void }) {
  const [zoom, setZoom] = useState(1);
  return (
    <div className="zoomimg">
      <ZoomBar zoom={zoom} onChange={setZoom} />
      <div className="zoomimg-stage" data-testid="certificate-image" style={{ '--zoom': zoom } as CSSProperties}>
        <RemoteImage media={certificate.file} alt={certificate.title} fallback={<Spinner />} onExpired={onExpired} />
      </div>
    </div>
  );
}

function PdfBody({ certificate, onExpired }: { certificate: Certificate; onExpired: () => void }) {
  const t = useT();
  const file = useRemoteFile(certificate.file);
  const retried = useRef(false);
  const expiredRef = useRef(onExpired);
  expiredRef.current = onExpired;
  useEffect(() => {
    if (file.status !== 'failed' || retried.current) return;
    retried.current = true;
    expiredRef.current();
  }, [file.status]);
  if (file.status === 'loading') return <p className="appt-note">{t('certificate.loading')}</p>;
  if (file.status === 'failed' || !file.bytes) return <Banner tone="danger">{t('certificate.pdfUnreadable')}</Banner>;
  return <PdfViewer bytes={file.bytes} />;
}
