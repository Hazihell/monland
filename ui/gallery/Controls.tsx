import { ArrowUpIcon, GearSixIcon, MicrophoneIcon, PlusIcon, TrashIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Button } from "@/kit/ui/button";
import { Checkbox } from "@/kit/ui/checkbox";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/kit/ui/field";
import { Input } from "@/kit/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupText, InputGroupTextarea } from "@/kit/ui/input-group";
import { Label } from "@/kit/ui/label";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/kit/ui/native-select";
import { Slider } from "@/kit/ui/slider";
import { Spinner } from "@/kit/ui/spinner";
import { Switch } from "@/kit/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/kit/ui/tabs";
import { Textarea } from "@/kit/ui/textarea";
import { Toggle } from "@/kit/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/kit/ui/toggle-group";
import { Line, Piece } from "./Piece.tsx";

const VARIANTS = ["default", "secondary", "outline", "ghost", "destructive", "link"] as const;

export function Controls(): ReactNode {
  return (
    <>
      <Piece name="button">
        <Line>{VARIANTS.map((v) => <Button key={v} variant={v}>{v}</Button>)}</Line>
        <Line>{(["xs", "sm", "default", "lg"] as const).map((s) => <Button key={s} size={s}>{s}</Button>)}</Line>
        <Line>
          {(["icon-xs", "icon-sm", "icon", "icon-lg"] as const).map((s) => <Button key={s} size={s} variant="secondary" aria-label={"Settings, " + s}><GearSixIcon /></Button>)}
          <Button size="icon-lg" aria-label="Send"><ArrowUpIcon weight="bold" /></Button>
          <Button size="icon-lg" variant="outline" aria-label="New mon"><PlusIcon weight="bold" /></Button>
          <Button size="icon-lg" variant="destructive" aria-label="Remove"><TrashIcon /></Button>
        </Line>
        <Line>
          <Button><PlusIcon data-icon="inline-start" />New mon</Button>
          <Button disabled>Disabled</Button>
          <Button disabled variant="secondary"><Spinner data-icon="inline-start" />Saving</Button>
          <Button variant="outline" aria-expanded>Expanded</Button>
        </Line>
      </Piece>
      <Piece name="input">
        <Input aria-label="Name" defaultValue="Atlas" />
        <Input aria-label="Topic" placeholder="Placeholder" />
        <Input aria-label="Code" aria-invalid defaultValue="Invalid" />
        <Input aria-label="Locked" disabled defaultValue="Disabled" />
      </Piece>
      <Piece name="textarea">
        <Textarea aria-label="Instructions" defaultValue={"Answer in short sentences.\nAsk before you delete anything."} />
        <Textarea aria-label="More" placeholder="Placeholder" aria-invalid />
      </Piece>
      <Piece name="input-group">
        <InputGroup>
          <InputGroupTextarea aria-label="Message" placeholder="Message Atlas" />
          <InputGroupAddon align="block-end">
            <InputGroupButton size="icon-sm" aria-label="Attach files"><PlusIcon /></InputGroupButton>
            <InputGroupText>Opus, high</InputGroupText>
            <InputGroupButton size="icon-sm" className="ml-auto" aria-label="Dictate"><MicrophoneIcon /></InputGroupButton>
            <InputGroupButton size="icon-sm" variant="default" aria-label="Send"><ArrowUpIcon weight="bold" /></InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        <InputGroup>
          <InputGroupInput aria-label="Add an item" placeholder="Add an item" />
          <InputGroupAddon align="inline-end"><InputGroupButton size="icon-xs" variant="default" aria-label="Add"><PlusIcon weight="bold" /></InputGroupButton></InputGroupAddon>
        </InputGroup>
        <InputGroup data-disabled="true">
          <InputGroupInput aria-label="Token" disabled defaultValue="Disabled" />
          <InputGroupAddon align="inline-end"><InputGroupText>offline</InputGroupText></InputGroupAddon>
        </InputGroup>
      </Piece>
      <Piece name="native-select">
        <Line>
          <NativeSelect aria-label="Model" defaultValue="opus">
            <NativeSelectOptGroup label="Claude"><NativeSelectOption value="opus">Opus</NativeSelectOption><NativeSelectOption value="sonnet">Sonnet</NativeSelectOption></NativeSelectOptGroup>
            <NativeSelectOptGroup label="GPT"><NativeSelectOption value="gpt">GPT</NativeSelectOption></NativeSelectOptGroup>
          </NativeSelect>
          <NativeSelect aria-label="Effort" size="sm"><NativeSelectOption>Small</NativeSelectOption></NativeSelect>
          <NativeSelect aria-label="Account" disabled><NativeSelectOption>Disabled</NativeSelectOption></NativeSelect>
          <NativeSelect aria-label="Speed" aria-invalid><NativeSelectOption>Invalid</NativeSelectOption></NativeSelect>
        </Line>
      </Piece>
      <Piece name="checkbox">
        <Line>
          <Label><Checkbox />Off</Label>
          <Label><Checkbox defaultChecked />On</Label>
          <Label><Checkbox disabled />Disabled</Label>
          <Label><Checkbox disabled defaultChecked />Disabled, on</Label>
          <Label><Checkbox aria-invalid />Invalid</Label>
        </Line>
      </Piece>
      <Piece name="switch">
        <Line>
          <Switch aria-label="Off" />
          <Switch aria-label="On" defaultChecked />
          <Switch aria-label="Disabled" disabled />
          <Switch aria-label="Disabled, on" disabled defaultChecked />
          <Switch aria-label="Small" size="sm" />
          <Switch aria-label="Small, on" size="sm" defaultChecked />
        </Line>
      </Piece>
      <Piece name="slider">
        <Slider aria-label="Since" defaultValue={[60]} />
        <Slider aria-label="Locked" disabled defaultValue={[30]} />
      </Piece>
      <Piece name="field">
        <FieldSet>
          <FieldLegend>A mon</FieldLegend>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="field-name">Name</FieldLabel>
              <Input id="field-name" defaultValue="Atlas" />
              <FieldDescription>Shown on the list and over the chat.</FieldDescription>
            </Field>
            <Field data-invalid>
              <FieldLabel htmlFor="field-lines">Overview lines</FieldLabel>
              <Input id="field-lines" type="number" defaultValue="900" aria-invalid />
              <FieldError>At most 200.</FieldError>
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="field-manage">Manages other mons</FieldLabel>
                <FieldDescription>It can add, change and archive them.</FieldDescription>
              </FieldContent>
              <Switch id="field-manage" defaultChecked />
            </Field>
          </FieldGroup>
        </FieldSet>
      </Piece>
      <Piece name="toggle">
        <Line>
          <Toggle>Off</Toggle>
          <Toggle defaultPressed>On</Toggle>
          <Toggle variant="outline">Outline</Toggle>
          <Toggle variant="outline" defaultPressed>Outline, on</Toggle>
          <Toggle disabled>Disabled</Toggle>
        </Line>
      </Piece>
      <Piece name="toggle-group">
        <ToggleGroup aria-label="When to send" defaultValue={["steer"]}>
          <ToggleGroupItem value="steer">Steer</ToggleGroupItem>
          <ToggleGroupItem value="queue">Queue</ToggleGroupItem>
        </ToggleGroup>
        <ToggleGroup aria-label="Theme" variant="outline" spacing={0} defaultValue={["dark"]}>
          <ToggleGroupItem value="system">System</ToggleGroupItem>
          <ToggleGroupItem value="light">Light</ToggleGroupItem>
          <ToggleGroupItem value="dark">Dark</ToggleGroupItem>
        </ToggleGroup>
      </Piece>
      <Piece name="tabs">
        <Tabs defaultValue="pins">
          <TabsList><TabsTrigger value="pins">Pins</TabsTrigger><TabsTrigger value="view">View</TabsTrigger><TabsTrigger value="tree">Tree</TabsTrigger><TabsTrigger value="off" disabled>Disabled</TabsTrigger></TabsList>
          <TabsContent value="pins">What the mon keeps for good.</TabsContent>
          <TabsContent value="view">What it reads at each turn.</TabsContent>
          <TabsContent value="tree">All it remembers.</TabsContent>
        </Tabs>
        <Tabs defaultValue="pins">
          <TabsList variant="line"><TabsTrigger value="pins">Pins</TabsTrigger><TabsTrigger value="view">View</TabsTrigger></TabsList>
        </Tabs>
      </Piece>
    </>
  );
}
