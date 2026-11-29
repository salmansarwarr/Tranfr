/** A Tranfr cell the demo keeps in local storage, by out point. */
export interface TrackedCell {
  txHash: string;
  index: number;
  /** Inactivity window this cell was created or renewed with, used for the progress bar. */
  durationEpochs?: number;
  /** Set when this page's own claim or reclaim spent the cell. */
  spent?: SpentRecord;
}

/** A spend this page sent and saw committed. */
export interface SpentRecord {
  by: "claim" | "reclaim";
  txHash: string;
  /** The cell's capacity in CKB, as shown before it was spent. */
  ckb?: string;
}

export interface LogEntry {
  id: number;
  time: Date;
  message: string;
  txHash?: string;
}

export const cellKey = (cell: TrackedCell): string => `${cell.txHash}:${cell.index}`;
