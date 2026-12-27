import type { Op } from '@/ask/plan';
import type { CloudTransaction } from '@/cloud/api';
import { WriteRefusedError } from '@/data/writeIntent';
import type { useToast } from '@/ui/Toast';
import { matchesEdit } from './txDraft';
import type { TxFields } from './txPlan';

type Undo = {
  text: string;
  op: Op;
  edit?: TxFields;
  read: () => Promise<CloudTransaction | null>;
  write: (op: Op) => Promise<string>;
  toast: ReturnType<typeof useToast>;
};

/** This closure stays with the root toast after navigation. Retry uses the very same write intent. */
export function offerTransactionUndo({ text, op, edit, read, write, toast }: Undo) {
  let locked = false;
  const undo = async () => {
    if (locked) return;
    locked = true;
    try {
      if (edit) {
        const current = await read();
        if (!current || !matchesEdit(current, edit)) {
          toast({ text: 'This transaction changed again. Undo stopped.' });
          return;
        }
      }
      await write(op);
      toast({ text: edit ? 'Edit undone' : 'Transaction restored' });
    } catch (error) {
      if (error instanceof WriteRefusedError && error.reason !== 'offline') {
        toast({ text: 'Your account or space changed. Undo stopped.' });
        return;
      }
      locked = false;
      const offline = error instanceof WriteRefusedError;
      toast({ text: offline ? 'Reconnect to undo this change.' : 'Couldn’t confirm Undo.', action: { label: 'Retry', onPress: undo } });
    }
  };
  toast({ text, action: { label: 'Undo', onPress: undo } });
}
