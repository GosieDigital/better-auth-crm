import * as z from "zod";
import { queryFilterSchema, querySortSchema } from "../../core/query/schema";
import { CRM_PAGINATION, idSchema, paginationSchema } from "../../validation/primitives";
import { CRM_SEGMENT_ENTITIES } from "./types";

/** Limits of segments (ADR 0033). */
export const CRM_SEGMENT_LIMITS = {
  /** Segments per scope. */
  maxSegments: 200,
  maxNameLength: 200,
  maxDescriptionLength: 2000,
} as const;

const nameSchema = z.string().trim().min(1).max(CRM_SEGMENT_LIMITS.maxNameLength);
const descriptionSchema = z.string().max(CRM_SEGMENT_LIMITS.maxDescriptionLength);
const entitySchema = z.enum(CRM_SEGMENT_ENTITIES);

export const createSegmentInputSchema = z.object({
  entityType: entitySchema,
  name: nameSchema,
  description: descriptionSchema.optional(),
  filter: queryFilterSchema,
});

/** `entityType` is immutable: not accepted here. */
export const updateSegmentInputSchema = z.object({
  segmentId: idSchema,
  name: nameSchema.optional(),
  description: descriptionSchema.nullable().optional(),
  filter: queryFilterSchema.optional(),
});

export const getSegmentInputSchema = z.object({ segmentId: idSchema });

export const deleteSegmentInputSchema = z.object({ segmentId: idSchema });

export const listSegmentsInputSchema = paginationSchema.extend({
  entityType: entitySchema.optional(),
});

/** The query body without a filter (the segment's is used), plus the segment. */
export const listSegmentMembersInputSchema = z.object({
  segmentId: idSchema,
  sortBy: querySortSchema.optional(),
  limit: paginationSchema.shape.limit,
  cursor: z.string().min(1).max(CRM_PAGINATION.maxCursorLength).optional(),
});
