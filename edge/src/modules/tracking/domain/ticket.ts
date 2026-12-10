import { z } from "zod";

export type Role = "courier" | "admin" | "customer";

const ticketIdSchema = z.string().min(1).max(128);

const baseFields = {
  sub: ticketIdSchema,
  city: z.string().min(1).max(64),
  exp: z.number().int().positive(),
  sessionExp: z.number().int().positive(),
};

const courierTicketSchema = z
  .object({
    role: z.literal("courier"),
    ...baseFields,
  })
  .strict();

const adminTicketSchema = z
  .object({
    role: z.literal("admin"),
    dev: ticketIdSchema.optional(),
    ...baseFields,
  })
  .strict();

const customerTicketSchema = z
  .object({
    role: z.literal("customer"),
    courierId: ticketIdSchema,
    orderId: ticketIdSchema,
    ...baseFields,
  })
  .strict();

const ticketPayloadSchema = z.discriminatedUnion("role", [
  courierTicketSchema,
  adminTicketSchema,
  customerTicketSchema,
]);

export type TicketPayload = z.infer<typeof ticketPayloadSchema>;

type TicketClaimError = "expired" | "city_mismatch";

export function parseTicketPayload(raw: unknown): TicketPayload | null {
  const result = ticketPayloadSchema.safeParse(raw);
  return result.success ? result.data : null;
}

export function validateTicketClaims(
  payload: TicketPayload,
  expectedCity: string,
  nowMs: number,
): { ok: true } | { ok: false; reason: TicketClaimError } {
  if (nowMs > payload.exp * 1000 || nowMs >= payload.sessionExp * 1000) {
    return { ok: false, reason: "expired" };
  }
  if (payload.city !== expectedCity) {
    return { ok: false, reason: "city_mismatch" };
  }
  return { ok: true };
}
