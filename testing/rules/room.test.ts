import { expect, test } from "bun:test";
import { room_next, shift_for } from "../../ui/src/room.ts";

function goes(...views: Array<[width: number, height: number, typing: boolean]>): boolean[] {
  let room: Parameters<typeof room_next>[0] = null;
  return views.map(([width, height, typing]) => (room = room_next(room, { width, height, typing })).keyboard);
}

test("a view that gets much lower at one width has the phone's keyboard under it, until it is high again; an address bar that comes and goes isn't one", () => {
  expect(goes([390, 844, false], [390, 460, true], [390, 844, true])).toEqual([false, true, false]);
  expect(goes([390, 788, false], [390, 844, false], [390, 788, false])).toEqual([false, false, false]);
});

test("a keyboard that comes and goes in two steps, its bar of passwords first, is open from the first to the last", () => {
  expect(goes([411, 813, false], [411, 813, true], [411, 749, true], [411, 427, true], [411, 491, true], [411, 813, true])).toEqual([false, false, true, true, true, false]);
});

test("a phone turned is no keyboard; one turned with its keyboard open has it open until the view is high or the field is left", () => {
  expect(goes([390, 844, false], [844, 390, false], [390, 844, false])).toEqual([false, false, false]);
  expect(goes([390, 844, false], [390, 460, true], [844, 190, true], [844, 180, true], [844, 390, true])).toEqual([false, true, true, true, false]);
  expect(goes([390, 844, false], [390, 460, true], [844, 190, true], [844, 390, false])).toEqual([false, true, true, false]);
});

test("a phone that closes its keyboard as it is turned has none, though the field is still the one typed in", () => {
  expect(goes([411, 813, false], [411, 427, true], [914, 310, true], [411, 813, true])).toEqual([false, true, false, false]);
});

test("a picture moves up as little as shows its field, and never past its own end or the field's top", () => {
  expect(shift_for(null, 795, 400)).toBe(0);
  expect(shift_for({ top: 100, bottom: 250 }, 795, 400)).toBe(0);
  expect(shift_for({ top: 400, bottom: 550 }, 795, 400)).toBe(150);
  expect(shift_for({ top: 700, bottom: 850 }, 795, 400)).toBe(395);
  expect(shift_for({ top: 100, bottom: 700 }, 795, 400)).toBe(100);
  expect(shift_for({ top: 100, bottom: 700 }, 300, 400)).toBe(0);
});

test("a picture shown from further down stays there while its field is in view, and else moves only as far as shows the field", () => {
  expect(shift_for(null, 795, 400, 200)).toBe(200);
  expect(shift_for({ top: 250, bottom: 300 }, 795, 400, 200)).toBe(200);
  expect(shift_for({ top: 700, bottom: 750 }, 795, 400, 200)).toBe(350);
  expect(shift_for({ top: 150, bottom: 180 }, 795, 400, 200)).toBe(150);
  expect(shift_for(null, 795, 400, 600)).toBe(395);
});
