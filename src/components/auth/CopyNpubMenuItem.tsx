import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useToast } from '@/hooks/useToast';
import { npubOf, shortNpub } from '@/lib/npub';

/** A menu entry that copies an account's full public key (npub). The menu stays open. */
export function CopyNpubMenuItem({ pubkey }: { pubkey: string }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    const npub = npubOf(pubkey);
    try {
      await navigator.clipboard.writeText(npub);
      setCopied(true);
      toast({ title: 'Public key copied', description: shortNpub(pubkey) });
    } catch {
      // No clipboard access (for example an insecure page): show it so it can be selected.
      toast({ title: 'Could not copy automatically', description: npub, variant: 'destructive' });
    }
  };

  return (
    <DropdownMenuItem
      onSelect={(event) => { event.preventDefault(); void copy(); }}
      className='flex items-center gap-2 cursor-pointer p-2 rounded-md'
    >
      {copied ? <Check className='w-4 h-4' /> : <Copy className='w-4 h-4' />}
      <span>{copied ? 'Public key copied' : 'Copy my public key (npub)'}</span>
    </DropdownMenuItem>
  );
}
