import { ArchiveIcon, BrainIcon, GearSixIcon, ListChecksIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/kit/ui/alert-dialog";
import { Button } from "@/kit/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/kit/ui/dialog";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle, DrawerTrigger } from "@/kit/ui/drawer";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator,
  DropdownMenuShortcut, DropdownMenuTrigger,
} from "@/kit/ui/dropdown-menu";
import { Field, FieldLabel } from "@/kit/ui/field";
import { Input } from "@/kit/ui/input";
import { toast } from "@/kit/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/kit/ui/tooltip";
import { Line, Piece } from "./Piece.tsx";

export function Overlays(): ReactNode {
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
        <Dialog>
          <DialogTrigger render={<Button variant="outline" />}>Open dialog</DialogTrigger>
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
        <Drawer showSwipeHandle>
          <DrawerTrigger render={<Button variant="outline" />}>Open drawer</DrawerTrigger>
          <DrawerContent>
            <DrawerHeader><DrawerTitle>Edit the item</DrawerTitle><DrawerDescription>It stays on the list until it is done.</DrawerDescription></DrawerHeader>
            <Field className="p-4"><FieldLabel htmlFor="drawer-item">Item</FieldLabel><Input id="drawer-item" defaultValue="Book the flights" /></Field>
            <DrawerFooter><Button>Save</Button><DrawerClose render={<Button variant="outline" />}>Cancel</DrawerClose></DrawerFooter>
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
          <Button variant="outline" onClick={() => toast.add({ title: "Could not tick it.", type: "error" })}>Error</Button>
          <Button variant="outline" onClick={() => toast.add({ title: "Saved", description: "It counts from the next turn.", type: "success" })}>Success</Button>
          <Button variant="outline" onClick={() => toast.add({ title: "A new version is out", timeout: 0, actionProps: { children: "Reload" } })}>With an action</Button>
        </Line>
      </Piece>
    </>
  );
}
