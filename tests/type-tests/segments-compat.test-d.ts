import { betterAuth } from "better-auth";
import { describe, expectTypeOf, it } from "vitest";
import type {
  CrmQueryFilter,
  CrmSegment,
  CrmSegmentCondition,
  CrmSegmentFilter,
  CrmSegmentOperator,
} from "../../src";
import { crm } from "../../src";

/*
 * 0.1.1 published `CrmSegmentOperator`, `CrmSegmentCondition` and
 * `CrmSegmentFilter` from the package root. 0.1.2 keeps them, deprecated and
 * unchanged (ADR 0033, "Compatibility with the 0.1.1 draft types"). The
 * expected shapes below are copied from the 0.1.1 package's `.d.ts`.
 */

type Operator011 =
  | "eq"
  | "ne"
  | "lt"
  | "lte"
  | "gt"
  | "gte"
  | "in"
  | "not_in"
  | "contains"
  | "starts_with"
  | "ends_with";

interface Condition011 {
  field: string;
  operator: Operator011;
  value: string | number | boolean | Date | readonly (string | number)[];
}

interface Filter011 {
  connector: "AND" | "OR";
  conditions: readonly Condition011[];
}

describe("0.1.1 segment draft types (deprecated compatibility exports)", () => {
  it("keeps CrmSegmentOperator exactly", () => {
    expectTypeOf<CrmSegmentOperator>().toEqualTypeOf<Operator011>();
  });

  it("keeps CrmSegmentCondition exactly", () => {
    expectTypeOf<CrmSegmentCondition>().toEqualTypeOf<Condition011>();
    expectTypeOf<CrmSegmentCondition["operator"]>().toEqualTypeOf<CrmSegmentOperator>();
  });

  it("keeps CrmSegmentFilter exactly", () => {
    expectTypeOf<CrmSegmentFilter>().toEqualTypeOf<Filter011>();
    expectTypeOf<CrmSegmentFilter["conditions"]>().toEqualTypeOf<readonly CrmSegmentCondition[]>();
  });

  it("still compiles code written against 0.1.1", () => {
    const operator: CrmSegmentOperator = "starts_with";
    const conditions: CrmSegmentCondition[] = [
      { field: "email", operator, value: "@acme.test" },
      { field: "stage", operator: "in", value: ["lead", "customer"] as const },
      { field: "createdAt", operator: "gte", value: new Date(0) },
    ];
    const filter: CrmSegmentFilter = { connector: "OR", conditions };
    expectTypeOf(filter).toEqualTypeOf<CrmSegmentFilter>();

    // @ts-expect-error the 0.1.1 operator set is closed
    const unknown: CrmSegmentOperator = "regex";
    // @ts-expect-error the 0.1.1 connector is AND or OR
    const badConnector: CrmSegmentFilter = { connector: "NOT", conditions: [] };
    void unknown;
    void badConnector;
  });
});

describe("current segments API is independent of the deprecated types", () => {
  it("stores query-model filters", () => {
    expectTypeOf<CrmSegment["filter"]>().toEqualTypeOf<CrmQueryFilter>();
    expectTypeOf<CrmSegmentFilter>().not.toEqualTypeOf<CrmQueryFilter>();
  });

  it("exposes the segment endpoints when the module is enabled", () => {
    const auth = betterAuth({ plugins: [crm({ contacts: true, segments: true })] });
    expectTypeOf(auth.api).toHaveProperty("crmCreateSegment");
    expectTypeOf(auth.api).toHaveProperty("crmListSegmentMembers");
  });
});
