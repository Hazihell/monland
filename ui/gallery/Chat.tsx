import { CheckCircleIcon, FileTextIcon, PencilSimpleLineIcon, SpinnerIcon, TerminalWindowIcon, XIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentDescription, AttachmentGroup, AttachmentMedia, AttachmentTitle } from "@/kit/ui/attachment";
import { Avatar, AvatarFallback } from "@/kit/ui/avatar";
import { Badge } from "@/kit/ui/badge";
import { Bubble, BubbleContent } from "@/kit/ui/bubble";
import { Button } from "@/kit/ui/button";
import { CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton, CodeBlockHeader, CodeBlockLine, CodeBlockTitle } from "@/kit/ui/code-block";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/kit/ui/item";
import { Marker, MarkerContent, MarkerIcon } from "@/kit/ui/marker";
import { Message, MessageAvatar, MessageContent, MessageFooter, MessageHeader } from "@/kit/ui/message";
import { MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerItem, MessageScrollerProvider, MessageScrollerViewport } from "@/kit/ui/message-scroller";
import { Spinner } from "@/kit/ui/spinner";
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceDescription, TraceIcon, TraceLine, TraceTitle } from "@/kit/ui/trace";
import { useHighlightedCode } from "@/kit/ui/use-highlighted-code";
import { Line, Piece } from "./Piece.tsx";

const CODE = 'const trip = await book("Lisbon", { nights: 2 });\nconsole.log(trip.total);';

function Highlighted(): ReactNode {
  return <CodeBlockContent>{useHighlightedCode(CODE, "ts").map((line, k) => <CodeBlockLine key={k}>{line}</CodeBlockLine>)}</CodeBlockContent>;
}

function Tool({ title, icon, note, status, open = false, children }: { title: string; icon: ReactNode; note?: string; status?: "running" | "error"; open?: boolean; children: ReactNode }): ReactNode {
  return (
    <TraceCollapsible defaultOpen={open}>
      <TraceCollapsibleTrigger><TraceLine status={status}><TraceIcon>{icon}</TraceIcon><TraceTitle>{title}</TraceTitle>{note === undefined ? null : <TraceDescription>{note}</TraceDescription>}</TraceLine></TraceCollapsibleTrigger>
      <TraceCollapsibleContent>{children}</TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function Output({ children }: { children: string }): ReactNode {
  return <CodeBlock size="sm"><CodeBlockContent wrap>{children}</CodeBlockContent></CodeBlock>;
}

export function Chat(): ReactNode {
  return (
    <>
      <Piece name="message-scroller">
        <div className="h-96 rounded-3xl border border-border p-4">
          <MessageScrollerProvider>
            <MessageScroller>
              <MessageScrollerViewport>
                <MessageScrollerContent>
                  {["Book the flights for Monday.", "And a hotel near the river.", "What does it all cost?"].map((said, k) => (
                    <MessageScrollerItem key={said} messageId={String(k)} scrollAnchor>
                      <Message align="end"><MessageContent><Bubble align="end"><BubbleContent>{said}</BubbleContent></Bubble></MessageContent></Message>
                      <Message className="mt-4">
                        <MessageContent className="gap-3">
                          <Trace><Tool title="Thought" note="12s" icon={<CheckCircleIcon />}>The dates are free. I compare two airlines first.</Tool></Trace>
                          <p>Done. The morning flight was cheaper by 40 euros, so I took that one and kept the seats together.</p>
                        </MessageContent>
                      </Message>
                    </MessageScrollerItem>
                  ))}
                </MessageScrollerContent>
              </MessageScrollerViewport>
              <MessageScrollerButton />
            </MessageScroller>
          </MessageScrollerProvider>
        </div>
      </Piece>
      <Piece name="message">
        <Message>
          <MessageAvatar><Avatar><AvatarFallback>A</AvatarFallback></Avatar></MessageAvatar>
          <MessageContent><MessageHeader>Atlas</MessageHeader><Bubble variant="muted"><BubbleContent>The hotel answered.</BubbleContent></Bubble><MessageFooter>14:02</MessageFooter></MessageContent>
        </Message>
        <Message align="end"><MessageContent><Bubble align="end"><BubbleContent>Good, go ahead.</BubbleContent></Bubble><MessageFooter>Queued</MessageFooter></MessageContent></Message>
      </Piece>
      <Piece name="bubble">
        {(["default", "secondary", "muted", "tinted", "outline", "ghost", "destructive"] as const).map((v) => <Bubble key={v} variant={v}><BubbleContent>{v}</BubbleContent></Bubble>)}
      </Piece>
      <Piece name="marker">
        <Marker><MarkerIcon><CheckCircleIcon /></MarkerIcon><MarkerContent>Finished in 4m</MarkerContent></Marker>
        <Marker role="status"><MarkerIcon><Spinner /></MarkerIcon><MarkerContent className="shimmer">Compacting the memory</MarkerContent></Marker>
        <Marker variant="separator"><MarkerContent>Today</MarkerContent></Marker>
        <Marker variant="border"><MarkerContent>128 earlier messages</MarkerContent></Marker>
      </Piece>
      <Piece name="trace">
        <Trace>
          <Tool title="Thinking" status="running" icon={<SpinnerIcon className="animate-spin" />} open>The dates are free, so I compare the airlines.</Tool>
          <Tool title="Thought" note="12s" icon={<CheckCircleIcon />}>The dates are free.</Tool>
          <Tool title="Ran git status --short" icon={<TerminalWindowIcon />} open><Output>{" M trip.md\n M hotels.md"}</Output></Tool>
          <Tool title="Failed to run bun test" status="error" icon={<TerminalWindowIcon />} open><Output>1 test failed</Output></Tool>
          <TraceLine status="running"><TraceIcon><TerminalWindowIcon /></TraceIcon><TraceTitle>Running bun run check</TraceTitle></TraceLine>
          <TraceLine status="pending"><TraceIcon><PencilSimpleLineIcon /></TraceIcon><TraceTitle>Edit trip.md</TraceTitle></TraceLine>
          <Tool title="Ran the hotel finder" note="48s" icon={<CheckCircleIcon />} open>
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-1.5"><Badge variant="secondary">Opus</Badge><Badge variant="outline">high</Badge></div>
              <Trace><TraceLine><TraceIcon><CheckCircleIcon /></TraceIcon><TraceTitle>Read hotels.md</TraceTitle></TraceLine></Trace>
              <p>Two hotels near the river have rooms.</p>
            </div>
          </Tool>
        </Trace>
        <Item variant="outline" size="sm">
          <ItemMedia variant="icon"><TerminalWindowIcon /></ItemMedia>
          <ItemContent><ItemTitle>Run rm -r drafts?</ItemTitle><ItemDescription>It runs on the laptop.</ItemDescription></ItemContent>
          <ItemActions><Button size="sm" variant="outline">Deny</Button><Button size="sm">Approve</Button></ItemActions>
        </Item>
      </Piece>
      <Piece name="code-block">
        <CodeBlock><CodeBlockHeader><CodeBlockTitle>trip.ts</CodeBlockTitle><CodeBlockActions><CodeBlockCopyButton value={CODE} /></CodeBlockActions></CodeBlockHeader><Highlighted /></CodeBlock>
        <CodeBlock size="sm"><CodeBlockContent><CodeBlockLine>Lisbon</CodeBlockLine><CodeBlockLine variant="removed">Hotel: none</CodeBlockLine><CodeBlockLine variant="added">Hotel: by the river</CodeBlockLine></CodeBlockContent></CodeBlock>
        <CodeBlock size="sm"><CodeBlockContent lineNumbers startLine={41}>{"Monday\nWednesday"}</CodeBlockContent></CodeBlock>
        <CodeBlock variant="destructive" size="sm"><CodeBlockContent wrap>Error: the server did not answer</CodeBlockContent></CodeBlock>
      </Piece>
      <Piece name="attachment">
        <Line>
          {(["done", "uploading", "processing", "error", "idle"] as const).map((state) => (
            <Attachment key={state} state={state}>
              <AttachmentMedia>{state === "uploading" ? <Spinner /> : <FileTextIcon />}</AttachmentMedia>
              <AttachmentContent><AttachmentTitle>tickets.pdf</AttachmentTitle><AttachmentDescription>{state}</AttachmentDescription></AttachmentContent>
              <AttachmentActions><AttachmentAction aria-label="Remove tickets.pdf"><XIcon /></AttachmentAction></AttachmentActions>
            </Attachment>
          ))}
        </Line>
        <AttachmentGroup>
          <Attachment orientation="vertical"><AttachmentMedia variant="image"><img src="/mark.svg" alt="" /></AttachmentMedia><AttachmentContent><AttachmentTitle>mark.svg</AttachmentTitle></AttachmentContent></Attachment>
          <Attachment size="sm"><AttachmentMedia><FileTextIcon /></AttachmentMedia><AttachmentContent><AttachmentTitle>Small</AttachmentTitle></AttachmentContent></Attachment>
          <Attachment size="xs"><AttachmentMedia><FileTextIcon /></AttachmentMedia><AttachmentContent><AttachmentTitle>Extra small</AttachmentTitle></AttachmentContent></Attachment>
        </AttachmentGroup>
      </Piece>
    </>
  );
}
