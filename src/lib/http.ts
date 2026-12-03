import "server-only";
import { ApiError } from "./coingecko";

/** Turn any thrown error into a friendly JSON response. */
export function fail(err: unknown) {
  if (err instanceof ApiError) {
    const msg =
      err.status === 429
        ? "Too many requests right now. Please wait a few seconds and try again."
        : err.status >= 500 && !err.message.includes(" ")
          ? "A price service is having trouble. Please try again."
          : err.message;
    return Response.json({ error: msg }, { status: err.status >= 400 && err.status < 600 ? err.status : 500 });
  }
  console.error(err);
  return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}
