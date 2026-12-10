import { z } from "zod";

export const uuidSchema = z.string().uuid();

export const createOrderBodySchema = z
  .object({
    city_id: uuidSchema,
    address_id: uuidSchema,
    request_text: z.string().min(1).max(1000),
    budget_piastres: z.number().int().positive(),
    payment_method: z.enum(["cash", "vodafone_cash", "instapay"]),
    purchase_place_text: z.string().max(300).optional(),
    purchase_lng: z.number().min(-180).max(180).optional(),
    purchase_lat: z.number().min(-90).max(90).optional(),
    request_attachment_paths: z.array(z.string().min(1).max(300)).max(10).optional(),
    customer_id: uuidSchema.optional(),
  })
  .strict();

export type CreateOrderInput = z.infer<typeof createOrderBodySchema>;

export const orderCommandBodySchema = z
  .object({
    action: z.string().min(1).max(64),
    expected_version: z.number().int().positive(),
    payload: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export type OrderCommandInput = z.infer<typeof orderCommandBodySchema>;

export const createAddressBodySchema = z
  .object({
    city_id: uuidSchema,
    lng: z.number().min(-180).max(180),
    lat: z.number().min(-90).max(90),
    street: z.string().min(1).max(300),
    landmark: z.string().max(300).optional(),
    customer_id: uuidSchema.optional(),
  })
  .strict();

export type CreateAddressInput = z.infer<typeof createAddressBodySchema>;

export const emptyBodySchema = z.object({}).strict();
