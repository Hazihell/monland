import * as crypto from "node:crypto";
import * as fs from "node:fs";

const KIND = "aes-256-gcm";
const IV = 12;
const TAG = 16;

export function write_sealed(file: string, key: Buffer, value: unknown): void {
  const iv = crypto.randomBytes(IV);
  const lock = crypto.createCipheriv(KIND, key, iv);
  const text = Buffer.concat([lock.update(JSON.stringify(value)), lock.final()]);
  fs.writeFileSync(file + ".new", Buffer.concat([iv, lock.getAuthTag(), text]), { mode: 0o600 });
  fs.renameSync(file + ".new", file);
}

export function read_sealed(file: string, key: Buffer): unknown {
  if (!fs.existsSync(file)) {
    return null;
  }
  const box = fs.readFileSync(file);
  const lock = crypto.createDecipheriv(KIND, key, box.subarray(0, IV), { authTagLength: TAG }).setAuthTag(box.subarray(IV, IV + TAG));
  return JSON.parse(Buffer.concat([lock.update(box.subarray(IV + TAG)), lock.final()]).toString());
}
