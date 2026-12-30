import type { z } from "zod";

type Id<K extends string> = string & z.core.$brand<K>;

export type MonId = Id<"MonId">;

export type SubmonId = Id<"SubmonId">;

export type TokenId = Id<"TokenId">;

export type TimerId = Id<"TimerId">;

export type DeviceName = Id<"DeviceName">;

export type LoginHash = Id<"LoginHash">;

export const MON_ID = "[a-z0-9]{1,16}";

export const SUBMON_ID = "[0-9a-f]{8}";

export function short_id(length: number): string {
  return crypto.randomUUID().slice(0, length);
}

export function random_token(bytes = 32): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url");
}
