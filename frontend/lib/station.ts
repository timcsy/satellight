export type Reading = {
  value: number | null;
  at: number | null;
  quality: "ok" | "missing" | "stale" | "invalid" | "saturated";
};
export type Snapshot = {
  id: string;
  source: string;
  replay: boolean;
  view: "received" | "converted";
  time: number;
  timeBasis: "window" | "simulation" | "receive" | "reconstructed";
  sample: number;
  packets: number;
  stats: Record<string, number>;
  values: Record<string, Reading>;
};
export type Capture = {
  id: string;
  source: string;
  start: number;
  settings: unknown;
  size: () => number;
  read: (pos: number, limit?: number) => { bytes: Uint8Array; idx: number[][] };
};
export type Station = {
  snapshot: () => Snapshot | null;
  local: () => Promise<string[]>;
  capture: (id: string) => Promise<Capture>;
  download: (
    id: string,
    bytes: Uint8Array,
    index: number[][],
    settings: unknown,
    meta: unknown,
  ) => void;
};
