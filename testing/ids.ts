// ids a test makes up

import type { DeviceName, MonId, SubmonId, TimerId } from "../lib/ids.ts";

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
