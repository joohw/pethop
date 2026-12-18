import { useSyncExternalStore } from 'react';
import { toast } from '../lib/toast';

export default function ToastHost() {
  const message = useSyncExternalStore(toast.subscribe, toast.getSnapshot);

  return (
    <div className="toast-region" aria-live="polite" aria-atomic="true">
      {message ? (
        <p className={`global-toast${message.kind === 'error' ? ' error' : ''}`} role={message.kind === 'error' ? 'alert' : 'status'}>
          {message.message}
        </p>
      ) : null}
    </div>
  );
}
