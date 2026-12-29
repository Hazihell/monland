import type { DeviceName, MonId, SubmonId, TimerId } from "../lib/ids.ts";
import type { AddonId } from "../protocol/addon.ts";

export function mon_id(id: string): MonId {
  return id as MonId;
}

export function submon_id(id: string): SubmonId {
  return id as SubmonId;
}

export function timer_id(id: string): TimerId {
  return id as TimerId;
}

export function device_name(name: string): DeviceName {
  return name as DeviceName;
}

export function addon_id(id: string): AddonId {
  return id as AddonId;
}
