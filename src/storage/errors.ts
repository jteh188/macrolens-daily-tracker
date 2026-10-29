/** Rejected input; safe messages never contain saved data. */
export class ValidationError extends Error {
  override name = "ValidationError";
}
/** Malformed storage is never automatically reset. */
export class IntegrityError extends Error {
  override name = "IntegrityError";
}
export class RecipeMissingError extends Error {
  override name = "RecipeMissingError";
}
export class RecipeConflictError extends Error {
  override name = "RecipeConflictError";
}
