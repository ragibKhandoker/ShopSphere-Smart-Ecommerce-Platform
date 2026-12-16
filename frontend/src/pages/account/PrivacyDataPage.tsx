import { AlertTriangle, ShieldAlert, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import CloseAccountDialog from '../../components/account/CloseAccountDialog.tsx';
import DataExportPanel from '../../components/account/DataExportPanel.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { closedAccount } from '../../utils/pendingRestore.ts';

// Settings → Privacy & data (/account/privacy): download a copy of the account's data, and close the
// account (docs/ACCOUNT_DATA.md).
export default function PrivacyDataPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [closing, setClosing] = useState(false);
  const isAdmin = user?.role === 'admin';

  const downloadFirst = () => {
    setClosing(false);
    document.getElementById('download-data')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // The server has ended every session already. The "account closed" page signs this tab (and the others)
  // out; the saved date also sends any redirect from the signed-in area there instead of to the sign-in form.
  const finished = (scheduledDeletionAt: string) => {
    closedAccount.save(scheduledDeletionAt);
    setClosing(false);
    navigate('/account-closed', { replace: true });
  };

  return (
    <div className="acc-stack">
      <DataExportPanel />

      <AccountPanel
        title={
          <span className="pd-danger-title">
            <ShieldAlert size={20} aria-hidden="true" /> Close account
          </span>
        }
        description="Permanently delete your ShopSphere account and personal data."
        className="pd-danger"
      >
        <div className="pd-danger__body">
          <ul className="pd-danger__list">
            <li>You’ll be signed out on every device straight away, and can’t sign in to shop.</li>
            <li>Your account is deleted for good after a grace period. Sign in before then to keep it.</li>
            <li>Orders on their way, refunds and payments must be finished first: nothing is cancelled for you.</li>
            <li>Order and payment records are kept for accounting, without your phone number or notes.</li>
          </ul>
          {isAdmin ? (
            <p className="pd-danger__note">
              <AlertTriangle size={16} aria-hidden="true" /> Admin accounts can’t be closed here. Ask another admin to remove your admin access first.
            </p>
          ) : (
            <button type="button" className="btn btn--danger" onClick={() => setClosing(true)}>
              <Trash2 size={16} aria-hidden="true" /> Close my account
            </button>
          )}
        </div>
      </AccountPanel>

      {closing && <CloseAccountDialog onClose={() => setClosing(false)} onDownloadFirst={downloadFirst} onFinished={finished} />}
    </div>
  );
}
