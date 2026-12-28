import type { Storage } from "@visora/storage";

/** For a file that has to be there, because a row in the database points at it. */
export async function readFile(storage: Storage, key: string) {
  const bytes = await storage.read(key);
  if (!bytes) throw new Error(`The file ${key} is missing in storage`);
  return bytes;
}
