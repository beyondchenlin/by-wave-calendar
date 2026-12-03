import { env } from "../env.js";

export function warnOperationFailed(message: string, error: unknown): void {
  if (env.TANGYOU_PRODUCTION) {
    console.warn(message);
    return;
  }
  console.warn(message, error instanceof Error ? error.message : String(error));
}
