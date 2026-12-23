import { useId, type ReactNode } from "react";
import type { Field, Value } from "../../protocol/extension.ts";
import { OnOff, Row, told } from "./Form.tsx";
import { Input, NativeSelect, NativeSelectOption } from "./kit/kit.ts";

// what the user left in a field, not yet a value: a number half typed is text
export type Draft = string | boolean;

export function draft_of(field: Field, value: Value): Draft {
  return field.$ === "toggle" ? value === true : value === null ? "" : String(value);
}

// null: left empty
export function value_of(field: Field, draft: Draft): Value {
  return draft === "" && field.$ !== "text" ? null : field.$ === "number" ? Number(draft) : draft;
}

export function ValueField({ field, draft, note, end, why, set, left }: { field: Field; draft: Draft; note?: string; end?: ReactNode; why?: string; set: (draft: Draft) => void; left?: () => void }): ReactNode {
  const id = useId();
  if (field.$ === "toggle") {
    return <OnOff name={field.label} about={field.info} why={why} on={draft === true} turn={set} />;
  }
  const props = { ...told(id), "aria-invalid": why !== undefined, value: String(draft) };
  return (
    <Row name={field.label} about={field.info} control={id} end={end} why={why}>
      {field.$ === "choice" ? (
        <NativeSelect {...props} className="w-full" onChange={(ev) => set(ev.target.value)}>
          {draft === "" ? <NativeSelectOption value="">Pick one</NativeSelectOption> : null}
          {field.options.map((o) => <NativeSelectOption key={o} value={o}>{o}</NativeSelectOption>)}
        </NativeSelect>
      ) : (
        <Input
          {...props}
          {...(field.$ === "number" ? { type: "number", inputMode: "decimal", step: "any" } : field.$ === "secret" ? { type: "password", autoComplete: "new-password", autoCapitalize: "off", spellCheck: false } : { autoComplete: "off" })}
          placeholder={note}
          onChange={(ev) => set(ev.target.value)}
          onBlur={left}
        />
      )}
    </Row>
  );
}
