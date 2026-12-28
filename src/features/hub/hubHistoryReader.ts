/** A page of a history, newest entries first. */
export interface HistoryPage {
  plays: object[];
  /** How many entries there are from where the reading began; undefined when the source does not say. */
  total?: number;
  last: boolean;
}

export interface HistoryReader {
  /** The account the history belongs to, shown in the hub. */
  user: string;
  /** Reads from `before` (ms; the entry at that time included) back in time; each call gives the next page. */
  open(before: number | null): (retrying: Retrying) => Promise<HistoryPage>;
  /** The source wants a new sign-in: trying again does not help. */
  needsSignIn(error: unknown): boolean;
}

/** Tries again after a pause when the work throws, or when `again` says so. The last answer or error stands. */
export type Retrying = <T>(work: () => Promise<T>, again?: (result: T) => boolean) => Promise<T>;
