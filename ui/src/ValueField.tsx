import { EyeIcon, EyeSlashIcon } from "@phosphor-icons/react";
import { useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { Field, Value } from "../../protocol/addon.ts";
import { OnOff, Row, told } from "./Form.tsx";
import { Input, InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, NativeSelect, NativeSelectOption } from "./kit/kit.ts";

export type Draft = string | boolean;

export function draft_of(field: Field, value: Value): Draft {
  return field.$ === "toggle" ? value === true : value === null ? "" : String(value);
}

export function value_of(field: Field, draft: Draft): Value {
  return draft === "" && field.$ !== "text" ? null : field.$ === "number" ? Number(draft) : draft;
}

function SecretInput({ name, value, set, left, ...props }: Omit<ComponentProps<"input">, "name" | "value"> & { name: string; value: string; set: (value: string) => void; left?: () => void }): ReactNode {
  const [shown, setShown] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  if (shown && value === "") {
    setShown(false);
  }
  const turn = () => {
    const el = input.current;
    if (el === null) {
      return;
    }
    const { selectionStart, selectionEnd } = el;
    flushSync(() => setShown(!shown));
    if (el === document.activeElement) {
      // Android moves the caret to the start in the layout after the type changes, so that comes first
      el.getBoundingClientRect();
      el.setSelectionRange(selectionStart, selectionEnd);
    }
  };
  return (
    <InputGroup
      className="pointer-coarse:h-11"
      onMouseDown={(ev) => ev.target !== input.current && ev.preventDefault()}
      onBlur={(ev) => !ev.currentTarget.contains(ev.relatedTarget) && left?.()}
    >
      <InputGroupInput
        {...props}
        ref={input}
        type={shown ? "text" : "password"}
        autoComplete={shown ? "off" : "new-password"}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        onChange={(ev) => set(ev.target.value)}
      />
      <InputGroupAddon align="inline-end" className="pr-2 has-[>button]:mr-0">
        <InputGroupButton size="icon-sm" aria-label={`Show what you typed in ${name}`} aria-pressed={shown} aria-controls={props.id} disabled={value === ""} onClick={turn}>
          {shown ? <EyeSlashIcon /> : <EyeIcon />}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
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
      ) : field.$ === "secret" ? (
        <SecretInput {...props} name={field.label} placeholder={note} set={set} left={left} />
      ) : (
        <Input
          {...props}
          {...(field.$ === "number" ? { type: "number", inputMode: "decimal", step: "any" } : { autoComplete: "off" })}
          placeholder={note}
          onChange={(ev) => set(ev.target.value)}
          onBlur={left}
        />
      )}
    </Row>
  );
}
