import { cn } from "cn";
import { useId, type CSSProperties, type ReactNode } from "react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle, Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle, Switch, ToggleGroup, ToggleGroupItem,
} from "./kit/kit.ts";

// the page's groups, one under the other
export const GROUPS = "grid grid-cols-1 gap-4 px-3 md:px-5.5";

export function Group({ title, about, action, children }: { title?: string; about?: ReactNode; action?: ReactNode; children?: ReactNode }): ReactNode {
  return (
    <Card className="max-md:[--card-spacing:--spacing(4)] **:[code]:font-mono **:[code]:text-[0.84em] pointer-coarse:**:data-[slot=input]:h-11 pointer-coarse:**:data-[slot=native-select]:h-11">
      {title === undefined ? null : (
        <CardHeader>
          <CardTitle role="heading" aria-level={2}>{title}</CardTitle>
          {about === undefined ? null : <CardDescription>{about}</CardDescription>}
          {action === undefined ? null : <CardAction>{action}</CardAction>}
        </CardHeader>
      )}
      {children === undefined ? null : <CardContent><FieldGroup className="gap-6">{children}</FieldGroup></CardContent>}
    </Card>
  );
}

// a setting: what it is, what goes beside that, its control (label: its id,
// when there is one), and why it was refused
export function Row({ name, about, label, end, why, children }: { name?: ReactNode; about?: ReactNode; label?: string; end?: ReactNode; why?: string; children?: ReactNode }): ReactNode {
  const id = useId();
  return (
    <Field aria-labelledby={name === undefined || label !== undefined ? undefined : id}>
      <div className="flex items-center gap-4">
        <FieldContent>
          {name === undefined ? null : label === undefined ? <FieldTitle id={id}>{name}</FieldTitle> : <FieldLabel id={id} htmlFor={label}>{name}</FieldLabel>}
          {about === undefined ? null : <FieldDescription>{about}</FieldDescription>}
        </FieldContent>
        {end}
      </div>
      {children}
      {why === undefined ? null : <FieldError>{why}</FieldError>}
    </Field>
  );
}

// a setting turned on and off, by a tap anywhere on it
export function OnOff({ name, about, on, disabled, why, turn }: { name: string; about?: string; on: boolean; disabled?: boolean; why?: string; turn: (on: boolean) => void }): ReactNode {
  const id = useId();
  return (
    <Field orientation="horizontal" className="relative min-h-6 gap-6 has-[>[data-slot=field-content]]:items-center">
      <FieldContent>
        <FieldLabel htmlFor={id} className="after:absolute after:-inset-y-2.5 after:inset-x-0">{name}</FieldLabel>
        {about === undefined ? null : <FieldDescription>{about}</FieldDescription>}
        {why === undefined ? null : <FieldError>{why}</FieldError>}
      </FieldContent>
      <Switch id={id} checked={on} disabled={disabled} onCheckedChange={turn} />
    </Field>
  );
}

// one of a few, side by side in one outline, or apart when loose
export function Choices<T extends string>({ label, list, on, pick, loose = false, className }: { label: string; list: Array<[T, string]>; on: T; pick: (to: T) => void; loose?: boolean; className?: string }): ReactNode {
  return (
    <ToggleGroup
      aria-label={label}
      {...(loose ? {} : { spacing: 0, variant: "outline" })}
      className={cn("w-full", className)}
      value={[on]}
      onValueChange={([to]) => list.filter(([value]) => value === to).forEach(([value]) => pick(value))}
    >
      {list.map(([value, text]) => <ToggleGroupItem key={value} value={value} className={loose ? undefined : "flex-1"}>{text}</ToggleGroupItem>)}
    </ToggleGroup>
  );
}

type Swatch = CSSProperties & { "--s": string };

export const SWATCH = "size-7.5 rounded-full bg-(image:--s) shadow-[inset_0_0_0_1px_var(--border)] in-data-pressed:shadow-[inset_0_0_0_2px_var(--foreground),inset_0_0_0_4.5px_var(--background)]";

export function swatch(paint: string): Swatch {
  return { "--s": paint.startsWith("#") ? "linear-gradient(" + paint + "," + paint + ")" : paint };
}

// one color of a list, each named label and its hex; children: what else
// is among them
export function Swatches({ label, list, on, pick, className, children }: { label: string; list: string[]; on: string; pick: (hex: string) => void; className?: string; children?: ReactNode }): ReactNode {
  return (
    <ToggleGroup aria-label={label} className={cn("grid w-full grid-cols-5 justify-items-center gap-y-1", className)} value={[on]} onValueChange={([hex]) => hex !== undefined && pick(hex)}>
      {list.map((hex) => <ToggleGroupItem key={hex} value={hex} aria-label={label + " #" + hex} className="size-11 rounded-full p-0 aria-pressed:bg-transparent"><i className={SWATCH} style={swatch("#" + hex)} /></ToggleGroupItem>)}
      {children}
    </ToggleGroup>
  );
}

// a question before what can't be, or isn't lightly, taken back
export function Confirm({ open, shut, title, about, verb, bad = false, yes }: { open: boolean; shut: () => void; title: string; about: ReactNode; verb: string; bad?: boolean; yes: () => void }): ReactNode {
  return (
    <AlertDialog open={open} onOpenChange={(on) => on || shut()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">{about}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={bad ? "destructive" : "default"} onClick={() => { shut(); yes(); }}>{verb}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
