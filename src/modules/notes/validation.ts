import * as z from "zod";

/** Upper bound keeps notes portable across adapters with TEXT limits. */
export const NOTE_MAX_LENGTH = 10_000;

export const noteContentSchema = z.string().trim().min(1).max(NOTE_MAX_LENGTH);
