export type DriveErrorCode =
  | "offline"
  | "unavailable"
  | "bad-request"
  | "slow-down"
  | "too-large"
  | "storage-full"
  /** A contract said no. `contractCode` holds its own number. */
  | "refused"
  /** The account turned down the key that signed: it ended, was removed, or may not do this. */
  | "key-refused"
  | "stale"
  | "no-access"
  | "not-found"
  | "no-such-person"
  | "name-taken"
  | "signed-out"
  | "wrong-keys"
  | "too-little"
  | "cancelled";

export class DriveError extends Error {
  readonly code: DriveErrorCode;
  readonly contractCode: number | undefined;

  constructor(code: DriveErrorCode, detail: string = code, contractCode?: number) {
    super(detail);
    this.name = "DriveError";
    this.code = code;
    this.contractCode = contractCode;
  }
}

export const isDriveError = (error: unknown): error is DriveError => error instanceof DriveError;
