/** Thrown from handlers; the error handler in app.ts turns it into `{error, message}`. */
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message = code,
  ) {
    super(message)
  }
}
