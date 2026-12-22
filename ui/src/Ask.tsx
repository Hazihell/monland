import { useState, type ReactElement, type ReactNode } from "react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "./kit/kit.ts";
import { Hint } from "./Hint.tsx";

// a button (children) that asks before it does what it says
export function Ask({ hint, title, about, verb, no = "Cancel", yes, children }: { hint: string; title: string; about?: string; verb: string; no?: string; yes: () => void; children: ReactElement }): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <Hint text={hint}><AlertDialogTrigger render={children} /></Hint>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">{title}</AlertDialogTitle>
          {about === undefined ? null : <AlertDialogDescription>{about}</AlertDialogDescription>}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{no}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => { setOpen(false); yes(); }}>{verb}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
