import { AlertCircle, Clock3, Gift, MailCheck, Send, ShoppingBag, TicketCheck, TicketPercent, UserCheck, UserPlus, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { referralApi } from '../../api/referralApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import InviteFriendForm from '../../components/referral/InviteFriendForm.tsx';
import ReferralHistory from '../../components/referral/ReferralHistory.tsx';
import ReferralRewards from '../../components/referral/ReferralRewards.tsx';
import type { ReferralDashboard, ReferralProgram, ReferralReward } from '../../types/referral.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { couponAmount } from '../../utils/coupon.ts';
import { formatPrice } from '../../utils/format.js';
import { qualifyingText, rewardText } from '../../utils/referral.ts';

// /account/refer-a-friend (docs/REFERRALS.md): invite by email or with a personal link, the rewards, the
// numbers and what became of every invitation.
export default function ReferFriendPage() {
  const [data, setData] = useState<ReferralDashboard | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    document.title = 'Refer a friend | ShopSphere';
    return () => {
      document.title = 'ShopSphere | Online Shopping in Bangladesh';
    };
  }, []);

  const load = useCallback(() => {
    setError('');
    return referralApi
      .dashboard()
      .then(setData)
      .catch((err) => setError(readApiError(err).message));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  if (error && !data) {
    return (
      <AccountPanel title="Refer a friend">
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your referrals"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      </AccountPanel>
    );
  }

  const stats = data?.stats;
  return (
    <div className="acc-stack">
      <section className="acc-panel ref-hero">
        <div className="ref-hero__top">
          <div className="ref-hero__text">
            <p className="ref-hero__eyebrow">Invite Friends. Shop Together. Earn Rewards!</p>
            <h1>Refer a Friend &amp; Earn Rewards!</h1>
            <p>
              Invite your friends to ShopSphere. When they join and complete their first qualifying purchase, you and your friend can both receive exclusive discount
              coupons!
            </p>
          </div>
          <div className="ref-hero__rewards">
            <RewardTicket title="You get" reward={data?.program.referrerReward} />
            <RewardTicket title="Your friend gets" reward={data?.program.friendReward} />
          </div>
        </div>
        {data ? (
          <InviteFriendForm
            dashboard={data}
            onSent={(limit) => {
              setData((d) => d && { ...d, limit });
              setVersion((v) => v + 1);
              load();
            }}
            onStale={load}
          />
        ) : (
          <div className="ref-invite" aria-busy="true" aria-label="Loading">
            <span className="skeleton ref-invite__skeleton" />
          </div>
        )}
      </section>

      {data && <HowItWorks program={data.program} />}

      <section aria-label="Your referral numbers" className="dash-stats ref-stats">
        <StatisticsCard title="Invitations sent" value={stats?.invitationsSent} icon={Send} loading={!stats} />
        <StatisticsCard title="Registered friends" value={stats?.registeredFriends} icon={UserCheck} tone="info" loading={!stats} />
        <StatisticsCard title="Successful referrals" value={stats?.successful} icon={ShoppingBag} tone="success" loading={!stats} />
        <StatisticsCard title="Pending referrals" value={stats?.pending} icon={Clock3} tone="warning" loading={!stats} />
        <StatisticsCard title="Rewards earned" value={stats?.rewardsEarned} icon={TicketPercent} tone="accent" loading={!stats} />
        <StatisticsCard title="Available rewards" value={stats?.rewardsAvailable} icon={TicketCheck} tone="success" loading={!stats} />
      </section>

      <ReferralRewards />
      <ReferralHistory version={version} />
    </div>
  );
}

function RewardTicket({ title, reward }: { title: string; reward?: ReferralReward }) {
  const terms = reward ? [reward.maxDiscount && `Up to ${formatPrice(reward.maxDiscount)}`, reward.minPurchase && `min. order ${formatPrice(reward.minPurchase)}`].filter(Boolean) : [];
  return (
    <div className="ref-ticket">
      <Gift size={18} aria-hidden="true" />
      <span>{title}</span>
      {reward ? (
        <>
          <strong>{couponAmount(reward)} OFF</strong>
          <small>{terms.length ? terms.join(' · ') : 'On one order'}</small>
        </>
      ) : (
        <span className="skeleton ref-ticket__skeleton" />
      )}
    </div>
  );
}

function HowItWorks({ program }: { program: ReferralProgram }) {
  const { friendReward, referrerReward, minQualifyingPurchase, attributionDays, couponValidityDays } = program;
  const minimum = minQualifyingPurchase ? ` with products for ${formatPrice(minQualifyingPurchase)} or more` : '';
  const steps: [LucideIcon, string, string][] = [
    [MailCheck, 'Invite a friend', `Send an invitation or share your link. It works for ${attributionDays} days.`],
    [UserPlus, 'They join', `They create a new account through your link and get a coupon for ${rewardText(friendReward)}.`],
    [ShoppingBag, 'They shop', `Their first order${minimum} counts once it is ${qualifyingText(program)}.`],
    [Gift, 'You earn', `You get a coupon for ${rewardText(referrerReward)}, valid for ${couponValidityDays} days.`],
  ];
  return (
    <AccountPanel title="How it works" description="If that order is cancelled or refunded, the referral no longer counts and an unused reward is taken back.">
      <ol className="ref-steps">
        {steps.map(([Icon, title, text]) => (
          <li key={title}>
            <span aria-hidden="true">
              <Icon size={20} />
            </span>
            <div>
              <strong>{title}</strong>
              <p>{text}</p>
            </div>
          </li>
        ))}
      </ol>
    </AccountPanel>
  );
}
