import { useCallback, useEffect, useState } from 'react';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import CopiedPhotos from '../../components/moderation/CopiedPhotos.tsx';
import HashMaintenance from '../../components/moderation/HashMaintenance.tsx';
import ListingReview from '../../components/moderation/ListingReview.tsx';
import ModerationAuditLog from '../../components/moderation/ModerationAuditLog.tsx';
import ModerationOverview from '../../components/moderation/ModerationOverview.tsx';
import ModerationQueue from '../../components/moderation/ModerationQueue.tsx';
import RuleManager from '../../components/moderation/RuleManager.tsx';

// /admin/listing-moderation (docs/LISTING_MODERATION.md): sellers' new and edited listings are checked for spam, abuse,
// banned and restricted items before they go live. Here admins review what was held, tune the rules and see how it goes.

type Tab = 'overview' | 'queue' | 'photos' | 'index' | 'rules' | 'audit';

const TABS: ReadonlyArray<readonly [Tab, string]> = [
  ['queue', 'Review queue'],
  ['photos', 'Copied photos'],
  ['overview', 'Overview'],
  ['rules', 'Rules'],
  ['audit', 'Audit log'],
  ['index', 'Photo index'],
];

export default function AdminListingModerationPage() {
  const [tab, setTab] = useState<Tab>('queue');
  const [open, setOpen] = useState<{ productId: string; from: Tab } | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    document.title = 'Listing moderation | ShopSphere Admin';
  }, []);

  const changed = useCallback(() => setVersion((n) => n + 1), []);
  const openListing = (from: Tab) => (productId: string) => setOpen({ productId, from });

  return (
    <AccountPanel
      title="Listing moderation"
      description="Sellers’ new and edited listings are checked for spam, abuse, banned and restricted items before they go live. Review what was held, decide, and tune the rules."
    >
      <div className="aia sa mod">
        <div className="hlp-tabs" role="tablist" aria-label="Sections">
          {TABS.map(([value, text]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value && !open}
              className={tab === value ? 'is-active' : ''}
              onClick={() => {
                setTab(value);
                setOpen(null);
              }}
            >
              {text}
            </button>
          ))}
        </div>

        {open ? (
          <ListingReview key={open.productId} productId={open.productId} onBack={() => setOpen(null)} onChanged={changed} />
        ) : (
          <>
            {tab === 'overview' && <ModerationOverview key={version} />}
            {tab === 'queue' && <ModerationQueue onOpen={openListing('queue')} version={version} />}
            {tab === 'photos' && <CopiedPhotos version={version} onChanged={changed} onOpenListing={openListing('photos')} />}
            {tab === 'index' && <HashMaintenance />}
            {tab === 'rules' && <RuleManager />}
            {tab === 'audit' && <ModerationAuditLog key={version} onOpen={openListing('audit')} />}
          </>
        )}
      </div>
    </AccountPanel>
  );
}
