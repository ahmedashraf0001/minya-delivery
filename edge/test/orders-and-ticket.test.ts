import { describe, expect, it, vi } from "vitest";
import { issueRealtimeTicket } from "../src/modules/identity/application/issue-ticket.js";
import type {
  RealtimeAccessReader,
  TicketSigner,
  TicketSignerPayload,
} from "../src/modules/identity/application/ports.js";
import {
  createOrderBodySchema,
  orderCommandBodySchema,
} from "../src/modules/orders/domain/commands.js";
import { mapPgError } from "../src/modules/orders/domain/pg-error.js";

describe("W3 Orders domain: Zod strict schemas and Postgres error mapping", () => {
  it("rejects unknown keys on createOrder and orderCommand payloads", () => {
    const validCreate = createOrderBodySchema.safeParse({
      city_id: "10000000-0000-4000-8000-000000000001",
      address_id: "40000000-0000-4000-8000-000000000001",
      request_text: "2 bottles of water",
      budget_piastres: 5000,
      payment_method: "cash",
    });
    expect(validCreate.success).toBe(true);

    const extraKeyCreate = createOrderBodySchema.safeParse({
      city_id: "10000000-0000-4000-8000-000000000001",
      address_id: "40000000-0000-4000-8000-000000000001",
      request_text: "2 bottles of water",
      budget_piastres: 5000,
      payment_method: "cash",
      injected_field: true,
    });
    expect(extraKeyCreate.success).toBe(false);

    const extraKeyCmd = orderCommandBodySchema.safeParse({
      action: "start_review",
      expected_version: 1,
      extra: "nope",
    });
    expect(extraKeyCmd.success).toBe(false);
  });

  it("maps stable Postgres SQLSTATE codes to exact HTTP statuses and hides unknown errors behind 500 internal", () => {
    expect(
      mapPgError({ code: "PT400", message: "invalid_payload:budget_piastres" }, "cid-1"),
    ).toEqual({
      status: 400,
      code: "invalid_payload:budget_piastres",
      detail: null,
    });

    expect(mapPgError({ code: "PT401", message: "unauthenticated" }, "cid-1")).toEqual({
      status: 401,
      code: "unauthenticated",
      detail: null,
    });

    expect(
      mapPgError({ code: "PT403", message: "transition_not_allowed" }, "cid-1"),
    ).toEqual({
      status: 403,
      code: "transition_not_allowed",
      detail: null,
    });

    expect(mapPgError({ code: "PT404", message: "not_found" }, "cid-1")).toEqual({
      status: 404,
      code: "not_found",
      detail: null,
    });

    expect(
      mapPgError(
        {
          code: "PT409",
          message: "version_conflict",
          details: '{"current_version":4,"current_state":"offered"}',
        },
        "cid-1",
      ),
    ).toEqual({
      status: 409,
      code: "version_conflict",
      detail: { current_version: 4, current_state: "offered" },
    });

    expect(
      mapPgError({ code: "P0409", message: "idempotency_mismatch" }, "cid-1"),
    ).toEqual({
      status: 409,
      code: "idempotency_mismatch",
      detail: null,
    });

    expect(
      mapPgError({ code: "PT422", message: "guard_failed:outside_zone" }, "cid-1"),
    ).toEqual({
      status: 422,
      code: "guard_failed:outside_zone",
      detail: null,
    });

    // Unknown DB error MUST NOT leak raw message
    const unknown = mapPgError(
      { code: "42P01", message: 'relation "app.secret_table" does not exist' },
      "cid-secret-1",
    );
    expect(unknown).toEqual({
      status: 500,
      code: "internal",
      detail: { correlation_id: "cid-secret-1" },
    });
    expect(JSON.stringify(unknown)).not.toContain("secret_table");
  });
});

describe("W4 Realtime ticket issuance use case", () => {
  it("issues 60s exp and 3h sessionExp for customer, 12h sessionExp for courier and admin (with optional dev)", async () => {
    const nowMs = 1_750_000_000_000;
    const nowSec = 1_750_000_000;
    const signedPayloads: TicketSignerPayload[] = [];
    const signer: TicketSigner = {
      sign: vi.fn(async (p: TicketSignerPayload) => {
        signedPayloads.push(p);
        return `signed-${p.role}`;
      }),
    };

    const custReader: RealtimeAccessReader = {
      getAccess: async () => ({
        role: "customer",
        cityId: "city-1",
        courierId: "cour-1",
        orderId: "ord-1",
      }),
    };
    const custRes = await issueRealtimeTicket(
      { userId: "cust-1", accessToken: "tok", orderId: "ord-1" },
      { accessReader: custReader, signer },
      nowMs,
    );
    expect(custRes).toEqual({
      ticket: "signed-customer",
      city_id: "city-1",
      role: "customer",
      exp: nowSec + 60,
      session_exp: nowSec + 3 * 3600,
    });
    expect(signedPayloads[0]).toEqual({
      role: "customer",
      sub: "cust-1",
      city: "city-1",
      courierId: "cour-1",
      orderId: "ord-1",
      exp: nowSec + 60,
      sessionExp: nowSec + 3 * 3600,
    });

    const adminReader: RealtimeAccessReader = {
      getAccess: async () => ({
        role: "admin",
        cityId: "city-1",
        courierId: null,
        orderId: null,
      }),
    };
    const adminRes = await issueRealtimeTicket(
      { userId: "adm-1", accessToken: "tok", dev: "tab-7" },
      { accessReader: adminReader, signer },
      nowMs,
    );
    expect(adminRes.exp).toBe(nowSec + 60);
    expect(adminRes.session_exp).toBe(nowSec + 12 * 3600);
    expect(signedPayloads[1]).toEqual({
      role: "admin",
      sub: "adm-1",
      city: "city-1",
      dev: "tab-7",
      exp: nowSec + 60,
      sessionExp: nowSec + 12 * 3600,
    });

    const courierReader: RealtimeAccessReader = {
      getAccess: async () => ({
        role: "courier",
        cityId: "city-1",
        courierId: "cour-1",
        orderId: null,
      }),
    };
    const courierRes = await issueRealtimeTicket(
      { userId: "cour-1", accessToken: "tok" },
      { accessReader: courierReader, signer },
      nowMs,
    );
    expect(courierRes.exp).toBe(nowSec + 60);
    expect(courierRes.session_exp).toBe(nowSec + 12 * 3600);
    expect(signedPayloads[2]).toEqual({
      role: "courier",
      sub: "cour-1",
      city: "city-1",
      exp: nowSec + 60,
      sessionExp: nowSec + 12 * 3600,
    });
  });
});
