import { useState } from 'react';
import { isManagerFamily } from '@omni/booking-domain';
import type { StaffPowers } from '@omni/client-core/staff';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import type { StaffRole } from '../app/actingRole';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { ChainLogo } from '../ui/ChainLogo';
import { EditButton } from '../ui/EditButton';
import { RemoteImage } from '../ui/RemoteImage';
import { Spinner } from '../ui/Spinner';
import { BranchDialogs, type BranchAction } from './BranchDialogs';
import { ContactActions } from './ContactActions';
import { ImportApproval } from './ImportApproval';
import { Gallery } from './Gallery';
import { StaffCard, type CardViewer } from './StaffCard';
import { TeamList } from './TeamList';
import { useBranch, useCard, useExpiryReload, useOwnCard, useTeam } from './useBranch';
import './branch.css';
import { TitleIcon } from '../ui/TitleIcon';

/**
 * Branch (D261, as Members): the team list on one side and, beside it, the branch page, or the card of the person
 * chosen (the phone's Branch tab and team card screen). Hours are left out (D257). The header row is the phone's title
 * bar (D540, D541): the branch's name with its address under it, then the company's badge and, for an editor once the
 * branch has loaded, the round pencil. Edit buttons only set the open action; `BranchDialogs` is the seam the editors
 * fill. The server stays the authority on who may edit.
 */
export function BranchPage({ branchId, role, staff }: { branchId: string; role: StaffRole | null; staff: StaffPowers }) {
  const { t, lang } = useLocale();
  const failureText = useFailureText();
  const [picked, setPicked] = useState<string | null>(null);
  const [action, setAction] = useState<BranchAction | null>(null);
  const branch = useBranch(branchId);
  const team = useTeam(branchId, role);
  const card = useCard(branchId, picked, role);
  const own = useOwnCard(branchId, role);
  const branchExpired = useExpiryReload(branch.reload);
  const teamExpired = useExpiryReload(team.reload);
  const cardExpired = useExpiryReload(card.reload);

  const he = lang === 'he';
  const info = branch.info;
  // Edit buttons follow branch.hours_and_info; the card viewer is the manager family, as the server keys cards (ruling 2, D335).
  const canEditInfo = staff.editBranchInfo;
  const cardManager = role !== null && isManagerFamily(role);
  const viewer: CardViewer = picked !== null && own.staffId === picked ? 'owner' : cardManager ? 'manager' : 'other';
  const retryCard = () => {
    if (card.failure) card.reload();
    if (own.failure) own.reload();
  };
  const notFound = card.failure?.kind === 'problem' && card.failure.code === 'NOT_FOUND';

  let pane;
  if (picked !== null) {
    pane =
      card.card && own.status === 'ready' ? (
        <StaffCard
          card={card.card}
          viewer={viewer}
          onBack={() => setPicked(null)}
          onEdit={() => setAction({ kind: 'editCard', staffId: picked })}
          onManage={() => setAction({ kind: 'manageVisibility', staffId: picked })}
          onOpenCertificate={(certificate) => setAction({ kind: 'certificate', staffId: picked, certificate })}
          onImageExpired={cardExpired}
        >
          {card.failure || own.failure ? (
            <Banner tone="danger">
              {failureText((card.failure ?? own.failure)!)} <Button variant="quiet" onClick={retryCard}>{t('common.retry')}</Button>
            </Banner>
          ) : null}
        </StaffCard>
      ) : (
        <article className="sc" data-testid="staff-card" aria-busy={!card.failure && !own.failure}>
          <header className="sc-head">
            <Button variant="quiet" onClick={() => setPicked(null)}>
              {t('branch.title')}
            </Button>
          </header>
          {notFound ? (
            <p className="appt-note">{t('card.notFound')}</p>
          ) : card.failure || own.failure ? (
            <>
              <Banner tone="danger">{failureText((card.failure ?? own.failure)!)}</Banner>
              <Button onClick={retryCard}>{t('common.retry')}</Button>
            </>
          ) : (
            <Spinner />
          )}
        </article>
      );
  } else if (info) {
    pane = (
      <article className="bp" data-testid="branch-page">
        <div className="bp-hero" data-testid="branch-hero">
          {/* Decoration, as on the phone: the heading above already names the branch. */}
          <RemoteImage media={info.background} keep alt="" fallback={null} onExpired={branchExpired} />
        </div>
        {canEditInfo ? (
          <div className="bp-edit">
            <Button icon="edit" onClick={() => setAction({ kind: 'editGallery' })}>{t('branchEdit.gallery')}</Button>
            <Button icon="edit" onClick={() => setAction({ kind: 'editLocation' })}>{t('branchEdit.location')}</Button>
          </div>
        ) : null}
        <ContactActions info={info} />
        <Gallery items={info.gallery} onImageExpired={branchExpired} />
      </article>
    );
  } else {
    pane = (
      <article className="bp" aria-busy={!branch.failure}>
        {branch.failure ? (
          <>
            <Banner tone="danger">{t('branch.loadFailed')}</Banner>
            <Button onClick={branch.reload}>{t('common.retry')}</Button>
          </>
        ) : (
          <Spinner />
        )}
      </article>
    );
  }

  return (
    <section className="branch" aria-labelledby="branch-title">
      <header className="branch-head">
        <div className="branch-head-title">
          <h1 id="branch-title" className="branch-title page-title">
            <TitleIcon name="map-pin" />
            {info ? (he ? info.name_he : info.name_en) : t('tabs.branch')}
          </h1>
          {info ? <p className="branch-address">{he ? info.address_he : info.address_en}</p> : null}
        </div>
        <div className="branch-head-end">
          <ChainLogo />
          {/* Only beside the branch page: an open card has its own pencil, and two identical pencils would read as one. */}
          {info && canEditInfo && picked === null ? (
            <EditButton label={t('branch.edit')} onClick={() => setAction({ kind: 'editInfo' })} />
          ) : null}
        </div>
      </header>
      <div className="branch-body">
        {role ? (
          <div className="branch-side">
            {staff.approvesImport ? <ImportApproval branchId={branchId} role={role} /> : null}
            {team.failure ? (
              <Banner tone="danger">
                {failureText(team.failure)} <Button variant="quiet" onClick={team.reload}>{t('common.retry')}</Button>
              </Banner>
            ) : null}
            {team.members === null && !team.failure ? <Spinner /> : null}
            {team.members ? <TeamList members={team.members} selectedId={picked} onOpen={setPicked} onImageExpired={teamExpired} /> : null}
          </div>
        ) : null}
        <div className="branch-pane">{pane}</div>
      </div>
      {role ? (
        <BranchDialogs
          action={action}
          branchId={branchId}
          role={role}
          staff={staff}
          info={info}
          card={card.card}
          viewer={viewer}
          reload={{ branch: branch.reload, team: team.reload, card: card.reload }}
          close={() => setAction(null)}
        />
      ) : null}
    </section>
  );
}
