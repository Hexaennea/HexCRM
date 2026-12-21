import { AlertTriangle } from "lucide-react";

interface SessionExpiredModalProps {
  onContinue: () => void;
  onCancel?: () => void;
}

/**
 * Modal shown when the 7-day login session token expires.
 * Prompts the user to sign in again without exposing token lifetime details.
 */
export function SessionExpiredModal({ onContinue, onCancel }: SessionExpiredModalProps) {
  return (
    <div className="sessOverlay" role="dialog" aria-modal="true" aria-labelledby="sessExpTitle" aria-describedby="sessExpDesc">
      <div className="sessCard">
        <div className="sessWarnIcon" aria-hidden>
          <AlertTriangle />
        </div>
        <h2 id="sessExpTitle">Session Expired</h2>
        <p id="sessExpDesc">The session has expired. Please login again to continue.</p>
        <div className="sessActions">
          <button type="button" className="sessPrimaryBtn" onClick={onContinue} autoFocus>
            Continue Login
          </button>
          <button type="button" className="sessCancelBtn" onClick={onCancel || onContinue}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
