import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useT } from '../app/Providers';
import { Button } from './Button';
import { Dialog } from './Dialog';
import './ui.css';

type Message = { title: string; lines: string[] };
type Feedback = { success: (title: string, lines?: string[]) => void };

/**
 * The window that ends a finished action (D238, the phone's feedback sheet): what was done and when, and one large
 * Close button. There is no other control: it closes with that button or Esc, never on its own and never on a click
 * outside it. Mount it only while there is something to say.
 */
export function FeedbackDialog({ title, lines, onClose }: { title: string; lines: readonly string[]; onClose: () => void }) {
  const t = useT();
  return (
    <Dialog open title={title} onClose={onClose} showClose={false} className="feedback">
      <div className="feedback-body">
        <div className="feedback-summary">
          <span className="feedback-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="26" height="26">
              <path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <div className="feedback-lines">
            {lines.map((line, i) => (
              <p key={i} className="feedback-line">
                {line}
              </p>
            ))}
          </div>
        </div>
        <Button variant="primary" className="feedback-close" onClick={onClose}>
          {t('feedback.close')}
        </Button>
      </div>
    </Dialog>
  );
}

const FeedbackContext = createContext<Feedback | null>(null);

/**
 * One summary window for the whole app, so it outlives the dialog that finished the action. It belongs to the
 * signed-in session: a new `sessionKey` (sign-out, idle sign-out, another account) closes it, so the next person at a
 * shared desk never sees the last member's appointment.
 */
export function FeedbackProvider({ sessionKey, children }: { sessionKey?: string | null | undefined; children?: ReactNode }) {
  const [message, setMessage] = useState<Message | null>(null);
  useEffect(() => setMessage(null), [sessionKey]);
  const success = useCallback((title: string, lines: string[] = []) => setMessage({ title, lines }), []);
  const value = useMemo(() => ({ success }), [success]);
  return (
    <FeedbackContext.Provider value={value}>
      {children}
      {message ? <FeedbackDialog title={message.title} lines={message.lines} onClose={() => setMessage(null)} /> : null}
    </FeedbackContext.Provider>
  );
}

export function useFeedback(): Feedback {
  const ctx = useContext(FeedbackContext);
  if (!ctx) throw new Error('useFeedback needs a FeedbackProvider');
  return ctx;
}
