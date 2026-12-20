// One field-level problem, for example { field: "email", message: "Invalid email address" }
export interface FieldError {
  field: string;
  message: string;
}

// An error you throw on purpose when you already know the HTTP status.
// Example: throw new ApiError(404, "Tournament not found");
export class ApiError extends Error {
  statusCode: number;
  errors?: FieldError[];
  // Machine-readable reason (for example "STALE" for a bid made against an outdated auction version).
  code?: string;

  constructor(statusCode: number, message: string, errors?: FieldError[], code?: string) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.errors = errors;
    this.code = code;
  }
}
