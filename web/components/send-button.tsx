'use client';

import { Button } from './ui/button';
import { buttonLabel, canTap, isBusy } from '@/lib/send/machine';
import { useNow } from '@/lib/use-now';
import type { useSend } from '@/lib/send/use-send';

type Send = ReturnType<typeof useSend>;

/** The tap target. It only calls the wallet through `send.tap`, which holds an already prepared transaction. */
export function SendButton({
  send,
  label,
  variant = 'primary',
  size,
  disabled,
  testId,
  doneLabel,
}: {
  send: Send;
  label: string;
  variant?: 'primary' | 'ghost' | 'default';
  size?: 'block' | 'row';
  disabled?: boolean;
  testId?: string;
  doneLabel?: string;
}) {
  const now = useNow();
  const ready = canTap(send.state, now);
  const text = send.state.phase === 'done' && doneLabel ? doneLabel : buttonLabel(send.state, now, label);
  return (
    <Button variant={variant} size={size} onClick={send.tap} disabled={disabled || !ready} data-testid={testId} data-phase={send.state.phase}>
      {text}
    </Button>
  );
}

export function SendStatus({ send, doneText }: { send: Send; doneText?: string }) {
  const { state, error } = send;
  return (
    <div aria-live="polite">
      {isBusy(state) ? <p className="wait" style={{ margin: '4px 0 0' }}>{state.phase === 'signing' ? 'waiting for your wallet' : 'confirming on chain'}</p> : null}
      {state.phase === 'done' && doneText ? <p className="okmsg" style={{ margin: '4px 0 0' }} data-testid="send-done">{doneText}</p> : null}
      {error ? <p className="err" role="alert" style={{ margin: '4px 0 0' }} data-testid="send-error" data-kind={error.kind}>{error.message}</p> : null}
    </div>
  );
}
