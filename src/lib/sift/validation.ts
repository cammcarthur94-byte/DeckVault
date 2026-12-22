import { z } from "zod";
import type {
  SiftAction,
  SiftCondition,
  SiftConditionGroup,
  SiftConditionNode,
} from "@/lib/sift/types";

const conditionFieldSchema = z.enum([
  "market_value",
  "card_name",
  "game",
  "rarity",
  "set",
  "language",
  "finish",
  "is_holo_or_reverse",
  "condition",
  "edition",
  "confidence",
  "inventory_quantity",
]);

const operatorSchema = z.enum([
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "contains",
  "in",
  "not_in",
  "between",
]);

const conditionValueSchema = z.union([z.string(), z.number(), z.boolean()]);

export const siftConditionSchema: z.ZodType<SiftCondition> = z.object({
  field: conditionFieldSchema,
  operator: operatorSchema,
  value: conditionValueSchema,
  values: z
    .array(z.union([z.string(), z.number()]))
    .max(60)
    .optional(),
  valueTo: z.number().optional(),
});

export const siftConditionGroupSchema: z.ZodType<SiftConditionGroup> = z.lazy(
  () =>
    z.object({
      kind: z.literal("group"),
      logic: z.enum(["AND", "OR"]),
      conditions: z.array(siftConditionNodeSchema).min(1).max(25),
    })
);

export const siftConditionNodeSchema: z.ZodType<SiftConditionNode> = z.lazy(
  () => z.union([siftConditionSchema, siftConditionGroupSchema])
);

export const siftActionSchema: z.ZodType<SiftAction> = z.object({
  type: z.enum([
    "keep",
    "flag_for_review",
    "mark_as_bulk",
    "assign_location",
    "assign_category",
    "exclude_from_listing",
    "assign_priority",
  ]),
  value: z.string().max(120).nullable().optional(),
});

export const siftRulePayloadSchema = z.object({
  name: z.string().trim().min(2, "Rule name is required").max(120),
  description: z.string().trim().max(300).nullable().optional(),
  is_active: z.boolean().default(true),
  is_template: z.boolean().default(false),
  priority: z.number().int().min(1).max(9999).default(100),
  logic_operator: z.enum(["AND", "OR"]).default("AND"),
  conditions: z
    .array(siftConditionNodeSchema)
    .min(1, "Add at least one condition")
    .max(40),
  actions: z
    .array(siftActionSchema)
    .min(1, "Add at least one action")
    .max(8),
});

export const siftRuleDraftSchema = siftRulePayloadSchema.extend({
  id: z.string().trim().max(80).optional(),
});

export type SiftRulePayload = z.infer<typeof siftRulePayloadSchema>;
export type SiftRuleDraftPayload = z.infer<typeof siftRuleDraftSchema>;
