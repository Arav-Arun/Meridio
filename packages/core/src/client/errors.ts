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
  /** The assistant only changes a person's own folders. */
  | "not-yours"
  | "not-found"
  | "no-such-person"
  | "name-taken"
  | "signed-out"
  | "wrong-keys"
  | "too-little"
  | "already-open"
  | "checkout-busy"
  | "duplicate-payee"
  /** The address doesn't exist on Stellar, or hasn't agreed to hold this token. */
  | "cannot-receive"
  | "already-linked"
  | "too-many-owners"
  /** It already opens a drive of its own. */
  | "has-own-drive"
  /** It can't remove itself. */
  | "in-use"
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
