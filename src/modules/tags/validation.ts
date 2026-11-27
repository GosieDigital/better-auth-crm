import * as z from "zod";

export const tagNameSchema = z.string().trim().min(1).max(64);

/** `#rgb` or `#rrggbb`. Presentation hint only; the plugin never renders it. */
export const tagColorSchema = z.string().regex(/^#(?:[0-9a-fA-F]{3}){1,2}$/, "Invalid color");
