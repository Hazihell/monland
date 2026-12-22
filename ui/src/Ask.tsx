import { useState, type ReactElement, type ReactNode } from "react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "./kit/kit.ts";
import { Hint } from "./Hint.tsx";

type Question = {
  hint?: string;
  title: string;
  about?: string;
  verb: string;
  no?: string;
  bad?: boolean;
  before_open?: (() => void) | (() => Promise<void>);
  yes: (() => void) | (() => Promise<boolean>);
  children: ReactElement;
};

export function Ask({ hint, title, about, verb, no = "Cancel", bad = true, before_open, yes, children }: Question): ReactNode {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const turn = async (on: boolean) => {
    on && (await before_open?.());
    setOpen(on);
  };
  const answer = async () => {
    setBusy(true);
    const stays = (await yes()) === false;
    setBusy(false);
    setOpen(stays);
  };
  const trigger = <AlertDialogTrigger render={children} />;
  return (
    <AlertDialog open={open} onOpenChange={(on) => void turn(on)}>
      {hint === undefined ? trigger : <Hint text={hint}>{trigger}</Hint>}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">{title}</AlertDialogTitle>
          {about === undefined ? null : <AlertDialogDescription className="wrap-anywhere">{about}</AlertDialogDescription>}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{no}</AlertDialogCancel>
          <AlertDialogAction variant={bad ? "destructive" : "default"} disabled={busy || !open} onClick={() => void answer()}>{verb}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
