import { CaretRightIcon, CloudSlashIcon, HandPalmIcon, PushPinIcon, StopIcon, TerminalWindowIcon, WarningIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/kit/ui/alert";
import { Avatar, AvatarBadge, AvatarFallback, AvatarGroup, AvatarGroupCount, AvatarImage } from "@/kit/ui/avatar";
import { Badge } from "@/kit/ui/badge";
import { Button } from "@/kit/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/kit/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/kit/ui/collapsible";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/kit/ui/empty";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemSeparator, ItemTitle } from "@/kit/ui/item";
import { Kbd, KbdGroup } from "@/kit/ui/kbd";
import { Progress, ProgressLabel, ProgressValue } from "@/kit/ui/progress";
import { Separator } from "@/kit/ui/separator";
import { Spinner } from "@/kit/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/kit/ui/table";
import { Line, Piece } from "./Piece.tsx";

export function Surfaces(): ReactNode {
  return (
    <>
      <Piece name="card">
        <Card>
          <CardHeader>
            <CardTitle>Which color for the header?</CardTitle>
            <CardDescription>Atlas, 2h ago</CardDescription>
            <CardAction><Badge variant="secondary"><HandPalmIcon />Waiting</Badge></CardAction>
          </CardHeader>
          <CardContent>The draft has both, side by side.</CardContent>
          <CardFooter className="gap-2"><Button variant="outline">Blue</Button><Button variant="outline">Green</Button></CardFooter>
        </Card>
        <Card size="sm"><CardHeader><CardTitle>Small</CardTitle></CardHeader><CardContent>Less room around it.</CardContent></Card>
      </Piece>
      <Piece name="item">
        <ItemGroup>
          <Item>
            <ItemMedia><Avatar size="lg"><AvatarFallback>A</AvatarFallback></Avatar></ItemMedia>
            <ItemContent><ItemTitle>Atlas</ItemTitle><ItemDescription>The flights are booked, the hotel is next.</ItemDescription></ItemContent>
            <ItemActions><Badge>3</Badge></ItemActions>
          </Item>
          <ItemSeparator />
          <Item variant="outline">
            <ItemMedia variant="icon"><TerminalWindowIcon /></ItemMedia>
            <ItemContent><ItemTitle>Outline</ItemTitle><ItemDescription>Running, 4m</ItemDescription></ItemContent>
            <ItemActions><Button size="icon-sm" variant="ghost" aria-label="Stop"><StopIcon weight="fill" /></Button></ItemActions>
          </Item>
          <Item variant="muted" size="sm">
            <ItemMedia variant="icon"><PushPinIcon /></ItemMedia>
            <ItemContent><ItemTitle>Muted, small</ItemTitle></ItemContent>
            <ItemActions><CaretRightIcon /></ItemActions>
          </Item>
          <Item size="xs"><ItemContent><ItemTitle>Extra small</ItemTitle></ItemContent></Item>
        </ItemGroup>
      </Piece>
      <Piece name="empty">
        <Empty>
          <EmptyHeader><EmptyMedia variant="icon"><HandPalmIcon /></EmptyMedia><EmptyTitle>Nothing waits on you</EmptyTitle><EmptyDescription>An answer, a decision or an approval a mon needs shows here.</EmptyDescription></EmptyHeader>
          <EmptyContent><Button variant="outline">Back to your mons</Button></EmptyContent>
        </Empty>
      </Piece>
      <Piece name="alert">
        <Alert><CloudSlashIcon /><AlertTitle>Offline</AlertTitle><AlertDescription>What you send goes out once you are back.</AlertDescription></Alert>
        <Alert variant="destructive"><WarningIcon /><AlertTitle>Could not read the pins</AlertTitle><AlertDescription>The server did not answer.</AlertDescription><AlertAction><Button size="sm" variant="outline">Try again</Button></AlertAction></Alert>
      </Piece>
      <Piece name="badge">
        <Line>{(["default", "secondary", "outline", "ghost", "destructive", "link"] as const).map((v) => <Badge key={v} variant={v}>{v}</Badge>)}<Badge>99+</Badge></Line>
      </Piece>
      <Piece name="avatar">
        <Line>
          <Avatar size="sm"><AvatarFallback>A</AvatarFallback></Avatar>
          <Avatar><AvatarImage src="/mark.svg" alt="" /><AvatarFallback>M</AvatarFallback></Avatar>
          <Avatar size="lg"><AvatarFallback>A</AvatarFallback><AvatarBadge /></Avatar>
          <AvatarGroup><Avatar><AvatarFallback>B</AvatarFallback></Avatar><Avatar><AvatarFallback>C</AvatarFallback></Avatar><AvatarGroupCount>+2</AvatarGroupCount></AvatarGroup>
        </Line>
      </Piece>
      <Piece name="progress">
        <Progress value={42}><ProgressLabel>Context</ProgressLabel><ProgressValue /></Progress>
        <Progress value={100} aria-label="Done" />
      </Piece>
      <Piece name="spinner"><Line><Spinner /><Spinner className="size-6" /></Line></Piece>
      <Piece name="kbd"><Line><Kbd>Esc</Kbd><KbdGroup><Kbd>⌘</Kbd><Kbd>B</Kbd></KbdGroup></Line></Piece>
      <Piece name="separator"><Separator /><div className="flex h-5 items-center gap-3">Pins<Separator orientation="vertical" />Tree</div></Piece>
      <Piece name="collapsible">
        <Collapsible defaultOpen>
          <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>Done<Badge variant="secondary">2</Badge></CollapsibleTrigger>
          <CollapsibleContent className="px-3 py-2 text-muted-foreground">Book the flights</CollapsibleContent>
        </Collapsible>
      </Piece>
      <Piece name="table">
        <Table>
          <TableHeader><TableRow><TableHead>Day</TableHead><TableHead>Place</TableHead><TableHead className="text-right">Nights</TableHead></TableRow></TableHeader>
          <TableBody>
            <TableRow><TableCell>Monday</TableCell><TableCell>Lisbon</TableCell><TableCell className="text-right">2</TableCell></TableRow>
            <TableRow data-state="selected"><TableCell>Wednesday</TableCell><TableCell>Porto</TableCell><TableCell className="text-right">3</TableCell></TableRow>
          </TableBody>
        </Table>
      </Piece>
    </>
  );
}
