import type { SyncProfil } from "../spieltag/sync";
import { parseNdrSpieltag } from "./parser";
import { spieltagPfad, vollUrl } from "./urls";

export const NDR_QUELLE = "ndr";
export const NDR_VERBAND = "NDR";

export function ndrSyncProfil(): SyncProfil {
  return { quelle: NDR_QUELLE, verband: NDR_VERBAND, spieltagPfad, vollUrl, parse: parseNdrSpieltag };
}
