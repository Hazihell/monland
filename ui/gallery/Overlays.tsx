import { ArchiveIcon, BrainIcon, GearSixIcon, ListChecksIcon } from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle, AlertDialogTrigger, Button, Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
  Drawer, DrawerContent, DrawerFooter, DrawerTitle, DropdownMenu,
  DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator,
  DropdownMenuShortcut, DropdownMenuTrigger, Field, FieldLabel, Input, Tooltip, TooltipContent, TooltipTrigger, toast,
} from "../src/kit/kit.ts";
import { Line, Piece } from "./Piece.tsx";

export function Overlays(): ReactNode {
  const [dialog, setDialog] = useState(false);
  const [drawer, setDrawer] = useState(false);
  return (
    <>
      <Piece name="dropdown-menu">
        <Line>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" />}>Mon menu</DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Atlas</DropdownMenuLabel>
                <DropdownMenuItem><ListChecksIcon />Todo<DropdownMenuShortcut>3 open</DropdownMenuShortcut></DropdownMenuItem>
                <DropdownMenuItem><BrainIcon />Memory<DropdownMenuShortcut>42%</DropdownMenuShortcut></DropdownMenuItem>
                <DropdownMenuItem disabled><GearSixIcon />Disabled</DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive"><ArchiveIcon />Archive</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" />}>Opus, high</DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuRadioGroup defaultValue="high">
                <DropdownMenuLabel>Effort</DropdownMenuLabel>
                <DropdownMenuRadioItem value="low">Low</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="high">High</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </Line>
      </Piece>
      <Piece name="dialog">
        <Button variant="outline" onClick={() => setDialog(true)}>Open dialog</Button>
        <Dialog open={dialog} onOpenChange={setDialog}>
          <DialogContent>
            <DialogHeader><DialogTitle>An earlier version</DialogTitle><DialogDescription>From 3 December, before the last change.</DialogDescription></DialogHeader>
            <p>Answer in short sentences.</p>
            <DialogFooter><DialogClose render={<Button variant="outline" />}>Close</DialogClose><Button>Put it back</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      </Piece>
      <Piece name="alert-dialog">
        <AlertDialog>
          <AlertDialogTrigger render={<Button variant="destructive" />}>Open alert dialog</AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader><AlertDialogTitle>Archive Atlas?</AlertDialogTitle><AlertDialogDescription>It leaves the team and its timers pause. Settings can restore it.</AlertDialogDescription></AlertDialogHeader>
            <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction variant="destructive">Archive</AlertDialogAction></AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Piece>
      <Piece name="drawer">
        <Button variant="outline" onClick={() => setDrawer(true)}>Open drawer</Button>
        <Drawer showSwipeHandle open={drawer} onOpenChange={setDrawer}>
          <DrawerContent>
            <DrawerTitle className="px-4 pt-4">Edit the item</DrawerTitle>
            <Field className="p-4"><FieldLabel htmlFor="drawer-item">Item</FieldLabel><Input id="drawer-item" defaultValue="Book the flights" /></Field>
            <DrawerFooter><Button>Save</Button><Button variant="outline" onClick={() => setDrawer(false)}>Cancel</Button></DrawerFooter>
          </DrawerContent>
        </Drawer>
      </Piece>
      <Piece name="tooltip">
        <Line>
          <Tooltip><TooltipTrigger render={<Button size="icon" variant="outline" aria-label="Settings" />}><GearSixIcon /></TooltipTrigger><TooltipContent>Settings</TooltipContent></Tooltip>
          <Tooltip defaultOpen><TooltipTrigger render={<Button variant="outline" />}>Shown</TooltipTrigger><TooltipContent side="right">Hide the mons</TooltipContent></Tooltip>
        </Line>
      </Piece>
      <Piece name="toast">
        <Line>
          {["success", "info", "warning", "error", "loading"].map((type) => (
            <Button key={type} variant="outline" className="capitalize" onClick={() => toast.add({ title: "Saved", description: "It counts from the next turn.", type })}>{type}</Button>
          ))}
          <Button variant="outline" onClick={() => toast.add({ title: "A new version is out", timeout: 0, actionProps: { children: "Reload" } })}>With an action</Button>
        </Line>
      </Piece>
    </>
  );
}
