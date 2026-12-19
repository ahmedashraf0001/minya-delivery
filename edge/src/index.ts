import type { Env } from "./env.js";
import {
  CachedJwksProvider,
  SmsRateLimiter,
  WebCryptoJwtSignatureVerifier,
  handleGetMeRoute,
  handleRealtimeTicketRoute,
  handleSendSmsRoute,
  handleStartPhoneCheck,
  handleWhatsAppWebhook,
  handleAppOpenPage,
  handleAssetLinks,
  verifySupabaseToken,
} from "./modules/identity/index.js";
import {
  runOutboxRelayForEnv,
  runScheduledForEnv,
} from "./modules/notifications/index.js";
import {
  CityHubDispatchTrigger,
  PostgrestOrderRepository,
  SupabaseOrderPhotoStorage,
  handleCheckServiceZone,
  handleCollectFine,
  handleCourierFines,
  handleMyFines,
  handleNotReceived,
  handleCreateAddress,
  handleCreateOrder,
  handleCreateCourierUpload,
  handleRateOrder,
  handleGetOrderRating,
  handleDeleteMyAccount,
  handleGetAppConfig,
  handleDevice,
  handleNotifications,
  handleCreateUpload,
  handleEndShift,
  handleGetAdminCouriers,
  handleGetAdminQueue,
  handleGetCourierCurrent,
  handleGetCustomerService,
  handleGetOrder,
  handleListCustomerAddresses,
  handleListOrders,
  handleOrderCommand,
  handleStartShift,
  type CommandRateLimiter,
  type OutboxTrigger,
} from "./modules/orders/index.js";
import {
  EdgeSuggestionCache,
  OpenRouterShopModel,
  PostgrestPlacesRepository,
  SupabaseAvatarStorage,
  handleAvatarUpload,
  handleCourierCurrentWithPhotos,
  handleMyAvatar,
  handleShops,
  handleSuggestShops,
  handlePurchaseShop,
  type PlacesDeps,
} from "./modules/places/index.js";
import {
  PostgrestReportsRepository,
  SupabaseOrderPhotoSigner,
  handleAdminBlockCustomer,
  handleAdminCloseDay,
  handleAdminCourierStats,
  handleAdminDayCount,
  handleAdminDayReport,
  handleAdminFines,
  handleAdminMergeShop,
  handleAdminNumbers,
  handleAdminOrderTimeline,
  handleAdminOrders,
  handleAdminResolveFlag,
  handleAdminReviewTick,
  handleAdminSetShare,
  handleAdminSettleFine,
  handleAdminShops,
  handleAdminUpdateShop,
  type ReportsDeps,
} from "./modules/reports/index.js";
import {
  CityHub,
  handleMetricsRequest,
  handleRealtimeUpgrade,
  setAfterDispatch,
} from "./modules/tracking/index.js";
import {
  applyCorsHeaders,
  buildCorsPreflightResponse,
  extractBearerToken,
  isOriginAllowed,
  jsonError,
  logServerError,
  unexpectedError,
  parseAllowedOrigins,
  resolveCorrelationId,
  safeDecodePathParam,
} from "./shared/http.js";

const REALTIME_RE = /^\/v1\/realtime\/([^/]+)$/;
const METRICS_RE = /^\/v1\/metrics\/([^/]+)$/;
const ORDER_COMMANDS_RE = /^\/v1\/orders\/([^/]+)\/commands$/;
const ORDER_BY_ID_RE = /^\/v1\/orders\/([^/]+)$/;
const ORDER_UPLOADS_RE = /^\/v1\/orders\/([^/]+)\/uploads$/;
const ORDER_RATING_RE = /^\/v1\/orders\/([^/]+)\/rating$/;
const ORDER_NOT_RECEIVED_RE = /^\/v1\/orders\/([^/]+)\/not-received$/;
const ADMIN_FLAG_RESOLVE_RE = /^\/v1\/admin\/flags\/([^/]+)\/resolve$/;
const COURIER_ORDER_SHOPS_RE = /^\/v1\/courier\/orders\/([^/]+)\/shops$/;
const COURIER_ORDER_SHOP_RE = /^\/v1\/courier\/orders\/([^/]+)\/shop$/;
const COURIER_ORDER_FINE_RE = /^\/v1\/courier\/orders\/([^/]+)\/fine$/;
const ADMIN_FINE_RE = /^\/v1\/admin\/fines\/([^/]+)$/;
const ADMIN_CUSTOMER_BLOCK_RE = /^\/v1\/admin\/customers\/([^/]+)\/block$/;
const ADMIN_ORDER_TIMELINE_RE = /^\/v1\/admin\/orders\/([^/]+)\/timeline$/;
const ADMIN_SHOP_RE = /^\/v1\/admin\/shops\/([^/]+)$/;
const ADMIN_SHOP_MERGE_RE = /^\/v1\/admin\/shops\/([^/]+)\/merge$/;

const jwksProviders = new Map<string, CachedJwksProvider>();
const jwtVerifier = new WebCryptoJwtSignatureVerifier();

function getJwksProvider(env: Env): CachedJwksProvider {
  const url =
    env.SUPABASE_JWKS_URL ||
    `${env.SUPABASE_URL.replace(/\/+$/, "")}/auth/v1/.well-known/jwks.json`;
  const parsedStaleSec = env.JWKS_MAX_STALE_SECONDS
    ? Number(env.JWKS_MAX_STALE_SECONDS)
    : Number.NaN;
  const maxStaleMs =
    Number.isFinite(parsedStaleSec) && parsedStaleSec > 0
      ? parsedStaleSec * 1000
      : undefined;
  const cacheKey = `${url}|${maxStaleMs ?? "default"}`;
  let provider = jwksProviders.get(cacheKey);
  if (!provider) {
    provider = new CachedJwksProvider(url, { maxStaleMs });
    jwksProviders.set(cacheKey, provider);
  }
  return provider;
}

async function authenticateRequest(
  request: Request,
  env: Env,
): Promise<{ ok: true; userId: string; accessToken: string } | { ok: false }> {
  const token = extractBearerToken(request.headers);
  if (!token) {
    return { ok: false };
  }
  const issuer =
    env.SUPABASE_JWT_ISSUER || `${env.SUPABASE_URL.replace(/\/+$/, "")}/auth/v1`;
  const audience = env.SUPABASE_JWT_AUDIENCE || "authenticated";

  const result = await verifySupabaseToken(
    token,
    { jwks: getJwksProvider(env), verifier: jwtVerifier },
    { expectedIssuer: issuer, expectedAudience: audience },
    Date.now(),
  );
  if (!result.ok) {
    return { ok: false };
  }
  return { ok: true, userId: result.userId, accessToken: result.token };
}

function buildOrderDeps(env: Env, ctx: ExecutionContext) {
  const repo = new PostgrestOrderRepository(env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  const photoStorage = new SupabaseOrderPhotoStorage(
    env.SUPABASE_URL,
    env.SUPABASE_SERVICE_ROLE_KEY,
  );
  const rateLimiter: CommandRateLimiter = {
    async checkLimit(userId: string): Promise<boolean> {
      const outcome = await env.COMMAND_RATE_LIMITER.limit({ key: userId });
      return outcome.success;
    },
  };
  const uploadRateLimiter: CommandRateLimiter = {
    async checkLimit(userId: string): Promise<boolean> {
      const outcome = await env.UPLOAD_RATE_LIMITER.limit({ key: userId });
      return outcome.success;
    },
  };
  const outboxTrigger: OutboxTrigger = {
    triggerAfterCommand(): void {
      ctx.waitUntil(
        runOutboxRelayForEnv(env).catch((err) => {
          console.error(
            JSON.stringify({
              level: "error",
              event: "outbox_relay_failed",
              error: err instanceof Error ? err.message : "unknown",
            }),
          );
        }),
      );
    },
  };
  const dispatchTrigger = new CityHubDispatchTrigger(env.CITY_HUB, (work) => ctx.waitUntil(work));
  return { repo, rateLimiter, outboxTrigger, photoStorage, uploadRateLimiter, dispatchTrigger };
}

function buildPlacesDeps(env: Env): PlacesDeps {
  const cache = typeof caches !== "undefined" ? new EdgeSuggestionCache(caches.default) : null;
  return {
    repo: new PostgrestPlacesRepository(env.SUPABASE_URL, env.SUPABASE_ANON_KEY),
    avatars: new SupabaseAvatarStorage(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY),
    model: env.OPENROUTER_API_KEY
      ? new OpenRouterShopModel(env.OPENROUTER_API_KEY, env.OPENROUTER_MODEL || undefined)
      : null,
    cache,
  };
}

function buildReportsDeps(env: Env): ReportsDeps {
  return {
    repo: new PostgrestReportsRepository(env.SUPABASE_URL, env.SUPABASE_ANON_KEY),
    photos: new SupabaseOrderPhotoSigner(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY),
  };
}

function finalizeResponse(
  response: Response,
  correlationId: string,
  requestOrigin: string | null,
  allowedOrigins: ReadonlySet<string>,
): Response {
  if (response.status === 101) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Correlation-Id", correlationId);
  applyCorsHeaders(headers, requestOrigin, allowedOrigins);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function checkRateLimit(
  limiter: RateLimit,
  userId: string,
): Promise<Response | null> {
  const outcome = await limiter.limit({ key: userId });
  if (!outcome.success) {
    return jsonError(
      429,
      "rate_limited",
      { retry_after_seconds: 60 },
      { "Retry-After": "60" },
    );
  }
  return null;
}

// An offer the city hub makes goes out at once, not at the next minute job.
setAfterDispatch((env) => runOutboxRelayForEnv(env));

export { CityHub, SmsRateLimiter };

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const startMs = Date.now();
    const correlationId = resolveCorrelationId(request.headers);
    const { pathname } = new URL(request.url);
    const method = request.method;
    const requestOrigin = request.headers.get("Origin");
    const allowedOrigins = parseAllowedOrigins(env.CORS_ALLOWED_ORIGINS);

    let routePattern = "unmatched";
    let userId: string | null = null;
    let status = 500;

    try {
      let response: Response;

      if (method === "OPTIONS") {
        routePattern = "cors_preflight";
        const preflight = buildCorsPreflightResponse(request, allowedOrigins);
        const headers = new Headers(preflight.headers);
        headers.set("X-Correlation-Id", correlationId);
        status = preflight.status;
        return new Response(null, { status: preflight.status, headers });
      }

      const realtimeMatch = REALTIME_RE.exec(pathname);
      const metricsMatch = METRICS_RE.exec(pathname);
      const orderCmdMatch = ORDER_COMMANDS_RE.exec(pathname);
      const orderByIdMatch = ORDER_BY_ID_RE.exec(pathname);
      const orderUploadsMatch = ORDER_UPLOADS_RE.exec(pathname);
      const orderRatingMatch = ORDER_RATING_RE.exec(pathname);
      const orderNotReceivedMatch = ORDER_NOT_RECEIVED_RE.exec(pathname);
      const adminFlagResolveMatch = ADMIN_FLAG_RESOLVE_RE.exec(pathname);
      const courierOrderShopsMatch = COURIER_ORDER_SHOPS_RE.exec(pathname);
      const courierOrderShopMatch = COURIER_ORDER_SHOP_RE.exec(pathname);
      const adminOrderTimelineMatch = ADMIN_ORDER_TIMELINE_RE.exec(pathname);
      const adminShopMatch = ADMIN_SHOP_RE.exec(pathname);
      const adminShopMergeMatch = ADMIN_SHOP_MERGE_RE.exec(pathname);
      const courierOrderFineMatch = COURIER_ORDER_FINE_RE.exec(pathname);
      const adminFineMatch = ADMIN_FINE_RE.exec(pathname);
      const adminCustomerBlockMatch = ADMIN_CUSTOMER_BLOCK_RE.exec(pathname);

      if (pathname === "/v1/me" && method === "DELETE") {
        // Deleting the customer's own account (Google Play requires it in the app).
        routePattern = "/v1/me";
        const auth = await authenticateRequest(request, env);
        if (!auth.ok) {
          response = jsonError(401, "unauthenticated");
        } else {
          userId = auth.userId;
          response = await handleDeleteMyAccount(auth, buildOrderDeps(env, ctx), correlationId);
        }
      } else if (pathname === "/v1/devices") {
        routePattern = "/v1/devices";
        if (method !== "POST" && method !== "DELETE") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(env.COMMAND_RATE_LIMITER, auth.userId);
            response = limited ?? (await handleDevice(request, auth, buildOrderDeps(env, ctx), correlationId));
          }
        }
      } else if (pathname === "/v1/notifications" || pathname === "/v1/notifications/read") {
        const read = pathname.endsWith("/read");
        routePattern = pathname;
        if (method !== (read ? "POST" : "GET")) {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(read ? env.COMMAND_RATE_LIMITER : env.READ_RATE_LIMITER, auth.userId);
            response = limited ?? (await handleNotifications(read, auth, buildOrderDeps(env, ctx), correlationId));
          }
        }
      } else if (pathname === "/v1/app") {
        // Before sign-in: minimum versions and opening hours. Read with the service key, limited per address.
        routePattern = "/v1/app";
        if (method !== "GET") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
          const limited = await checkRateLimit(env.READ_RATE_LIMITER, `app:${ip}`);
          response =
            limited ?? (await handleGetAppConfig(env.SUPABASE_SERVICE_ROLE_KEY, buildOrderDeps(env, ctx), correlationId));
        }
      } else if (orderNotReceivedMatch?.[1]) {
        routePattern = "/v1/orders/:id/not-received";
        const orderId = safeDecodePathParam(orderNotReceivedMatch[1]);
        if (method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else if (orderId === null) {
          response = jsonError(400, "invalid_payload:path");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            response = await handleNotReceived(request, orderId, auth, buildOrderDeps(env, ctx), correlationId);
          }
        }
      } else if (adminFlagResolveMatch?.[1]) {
        // The office has dealt with a flag; the database checks the admin and the city.
        routePattern = "/v1/admin/flags/:id/resolve";
        const flagId = safeDecodePathParam(adminFlagResolveMatch[1]);
        if (method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else if (flagId === null) {
          response = jsonError(400, "invalid_payload:path");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(env.COMMAND_RATE_LIMITER, auth.userId);
            response = limited ?? (await handleAdminResolveFlag(request, flagId, auth, buildReportsDeps(env), correlationId));
          }
        }
      } else if (orderRatingMatch?.[1]) {
        routePattern = "/v1/orders/:id/rating";
        const orderId = safeDecodePathParam(orderRatingMatch[1]);
        if (method !== "GET" && method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else if (orderId === null) {
          response = jsonError(400, "invalid_payload:path");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            response =
              method === "POST"
                ? await handleRateOrder(request, orderId, auth, buildOrderDeps(env, ctx), correlationId)
                : await handleGetOrderRating(orderId, auth, buildOrderDeps(env, ctx), correlationId);
          }
        }
      } else if (pathname === "/v1/me") {
        routePattern = "/v1/me";
        if (method !== "GET") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(
              env.READ_RATE_LIMITER,
              auth.userId,
            );
            response =
              limited ?? (await handleGetMeRoute(auth, env, correlationId));
          }
        }
      } else if (pathname === "/v1/realtime/ticket") {
        routePattern = "/v1/realtime/ticket";
        if (method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(
              env.TICKET_RATE_LIMITER,
              auth.userId,
            );
            response =
              limited ??
              (await handleRealtimeTicketRoute(
                request,
                auth,
                env,
                correlationId,
              ));
          }
        }
      } else if (realtimeMatch?.[1]) {
        routePattern = "/v1/realtime/:cityId";
        if (method !== "GET") {
          response = new Response("Method Not Allowed", { status: 405 });
        } else if (
          requestOrigin !== null &&
          !isOriginAllowed(requestOrigin, allowedOrigins)
        ) {
          response = new Response("Forbidden", { status: 403 });
        } else {
          const cityId = safeDecodePathParam(realtimeMatch[1]);
          if (cityId === null) {
            response = jsonError(400, "invalid_payload:path");
          } else {
            response = await handleRealtimeUpgrade(request, env, cityId);
          }
        }
      } else if (metricsMatch?.[1]) {
        routePattern = "/v1/metrics/:cityId";
        if (method !== "GET") {
          response = new Response("Method Not Allowed", { status: 405 });
        } else {
          const cityId = safeDecodePathParam(metricsMatch[1]);
          if (cityId === null) {
            response = jsonError(400, "invalid_payload:path");
          } else {
            response = await handleMetricsRequest(request, env, cityId);
          }
        }
      } else if (pathname === "/v1/hooks/whatsapp") {
        routePattern = "/v1/hooks/whatsapp";
        if (method !== "GET" && method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else {
          response = await handleWhatsAppWebhook(request, env, correlationId);
        }
      } else if (pathname === "/v1/me/phone") {
        routePattern = "/v1/me/phone";
        if (method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(env.COMMAND_RATE_LIMITER, auth.userId);
            response = limited ?? (await handleStartPhoneCheck(request, auth, env, correlationId));
          }
        }
      } else if (pathname === "/v1/me/fines" || pathname === "/v1/courier/fines") {
        // Fines still due: the customer's own, or those the courier has to collect.
        routePattern = pathname;
        if (method !== "GET") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(env.READ_RATE_LIMITER, auth.userId);
            const deps = buildOrderDeps(env, ctx);
            response =
              limited ??
              (pathname === "/v1/me/fines"
                ? await handleMyFines(auth, deps, correlationId)
                : await handleCourierFines(auth, deps, correlationId));
          }
        }
      } else if (courierOrderFineMatch?.[1]) {
        // The order's courier collected the customer's fine.
        routePattern = "/v1/courier/orders/:id/fine";
        const orderId = safeDecodePathParam(courierOrderFineMatch[1]);
        if (method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else if (orderId === null) {
          response = jsonError(400, "invalid_payload:path");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            response = await handleCollectFine(request, orderId, auth, buildOrderDeps(env, ctx), correlationId);
          }
        }
      } else if (pathname === "/v1/admin/fines") {
        routePattern = "/v1/admin/fines";
        if (method !== "GET") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(env.READ_RATE_LIMITER, auth.userId);
            response = limited ?? (await handleAdminFines(request, auth, buildReportsDeps(env), correlationId));
          }
        }
      } else if (adminFineMatch?.[1] || adminCustomerBlockMatch?.[1]) {
        // The office settles a fine or blocks a customer; the database checks the admin and the city.
        const block = Boolean(adminCustomerBlockMatch?.[1]);
        routePattern = block ? "/v1/admin/customers/:id/block" : "/v1/admin/fines/:id";
        const targetId = safeDecodePathParam((adminCustomerBlockMatch?.[1] ?? adminFineMatch?.[1]) as string);
        if (method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else if (targetId === null) {
          response = jsonError(400, "invalid_payload:path");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(env.COMMAND_RATE_LIMITER, auth.userId);
            const deps = buildReportsDeps(env);
            response =
              limited ??
              (block
                ? await handleAdminBlockCustomer(request, targetId, auth, deps, correlationId)
                : await handleAdminSettleFine(request, targetId, auth, deps, correlationId));
          }
        }
      } else if (pathname === "/v1/admin/day-count" || pathname === "/v1/admin/day-report") {
        // The end-of-day count and its saved report; the database checks the admin and the city.
        routePattern = pathname;
        if (method !== "GET") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(env.READ_RATE_LIMITER, auth.userId);
            const deps = buildReportsDeps(env);
            response =
              limited ??
              (pathname === "/v1/admin/day-count"
                ? await handleAdminDayCount(request, auth, deps, correlationId)
                : await handleAdminDayReport(request, auth, deps, correlationId));
          }
        }
      } else if (
        pathname === "/v1/admin/day-count/close" ||
        pathname === "/v1/admin/share" ||
        pathname === "/v1/admin/review-tick"
      ) {
        // Closing the day, the office's share of the fee, and the review ticks.
        routePattern = pathname;
        if (method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(env.COMMAND_RATE_LIMITER, auth.userId);
            const deps = buildReportsDeps(env);
            if (limited) {
              response = limited;
            } else if (pathname === "/v1/admin/day-count/close") {
              response = await handleAdminCloseDay(request, auth, deps, correlationId);
            } else if (pathname === "/v1/admin/share") {
              response = await handleAdminSetShare(request, auth, deps, correlationId);
            } else {
              response = await handleAdminReviewTick(request, auth, deps, correlationId);
            }
          }
        }
      } else if (pathname === "/v1/hooks/send-sms") {
        routePattern = "/v1/hooks/send-sms";
        if (method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else {
          response = await handleSendSmsRoute(request, env);
        }
      } else if (pathname === "/v1/orders") {
        routePattern = "/v1/orders";
        if (method !== "POST" && method !== "GET") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const deps = buildOrderDeps(env, ctx);
            if (method === "POST") {
              response = await handleCreateOrder(request, auth, deps, correlationId);
            } else {
              const limited = await checkRateLimit(
                env.READ_RATE_LIMITER,
                auth.userId,
              );
              response =
                limited ?? (await handleListOrders(auth, deps, correlationId));
            }
          }
        }
      } else if (orderCmdMatch?.[1]) {
        routePattern = "/v1/orders/:id/commands";
        if (method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const orderId = safeDecodePathParam(orderCmdMatch[1]);
          if (orderId === null) {
            response = jsonError(400, "invalid_payload:path");
          } else {
            const auth = await authenticateRequest(request, env);
            if (!auth.ok) {
              response = jsonError(401, "unauthenticated");
            } else {
              userId = auth.userId;
              const deps = buildOrderDeps(env, ctx);
              response = await handleOrderCommand(
                request,
                orderId,
                auth,
                deps,
                correlationId,
              );
            }
          }
        }
      } else if (orderUploadsMatch?.[1]) {
        routePattern = "/v1/orders/:id/uploads";
        if (method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const orderId = safeDecodePathParam(orderUploadsMatch[1]);
          if (orderId === null) {
            response = jsonError(400, "invalid_payload:path");
          } else {
            const auth = await authenticateRequest(request, env);
            if (!auth.ok) {
              response = jsonError(401, "unauthenticated");
            } else {
              userId = auth.userId;
              response = await handleCreateCourierUpload(
                request,
                orderId,
                auth,
                buildOrderDeps(env, ctx),
                correlationId,
              );
            }
          }
        }
      } else if (orderByIdMatch?.[1]) {
        routePattern = "/v1/orders/:id";
        if (method !== "GET") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const orderId = safeDecodePathParam(orderByIdMatch[1]);
          if (orderId === null) {
            response = jsonError(400, "invalid_payload:path");
          } else {
            const auth = await authenticateRequest(request, env);
            if (!auth.ok) {
              response = jsonError(401, "unauthenticated");
            } else {
              userId = auth.userId;
              const limited = await checkRateLimit(
                env.READ_RATE_LIMITER,
                auth.userId,
              );
              if (limited) {
                response = limited;
              } else {
                const deps = buildOrderDeps(env, ctx);
                response = await handleGetOrder(
                  orderId,
                  auth,
                  deps,
                  correlationId,
                );
              }
            }
          }
        }
      } else if (pathname === "/v1/shifts/start") {
        routePattern = "/v1/shifts/start";
        if (method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            response = await handleStartShift(
              request,
              auth,
              buildOrderDeps(env, ctx),
              correlationId,
            );
          }
        }
      } else if (pathname === "/v1/shifts/end") {
        routePattern = "/v1/shifts/end";
        if (method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            response = await handleEndShift(
              request,
              auth,
              buildOrderDeps(env, ctx),
              correlationId,
            );
          }
        }
      } else if (pathname === "/v1/service") {
        routePattern = "/v1/service";
        if (method !== "GET") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(
              env.READ_RATE_LIMITER,
              auth.userId,
            );
            response =
              limited ??
              (await handleGetCustomerService(
                auth,
                buildOrderDeps(env, ctx),
                correlationId,
              ));
          }
        }
      } else if (pathname === "/v1/service/check") {
        routePattern = "/v1/service/check";
        if (method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(
              env.READ_RATE_LIMITER,
              auth.userId,
            );
            response =
              limited ??
              (await handleCheckServiceZone(
                request,
                auth,
                buildOrderDeps(env, ctx),
                correlationId,
              ));
          }
        }
      } else if (pathname === "/v1/uploads") {
        routePattern = "/v1/uploads";
        if (method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            response = await handleCreateUpload(
              request,
              auth,
              buildOrderDeps(env, ctx),
              correlationId,
            );
          }
        }
      } else if (pathname === "/v1/addresses") {
        routePattern = "/v1/addresses";
        if (method !== "POST" && method !== "GET") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            if (method === "POST") {
              response = await handleCreateAddress(
                request,
                auth,
                buildOrderDeps(env, ctx),
                correlationId,
              );
            } else {
              const limited = await checkRateLimit(
                env.READ_RATE_LIMITER,
                auth.userId,
              );
              response =
                limited ??
                (await handleListCustomerAddresses(
                  auth,
                  buildOrderDeps(env, ctx),
                  correlationId,
                ));
            }
          }
        }
      } else if (courierOrderShopsMatch?.[1]) {
        // Where the courier can buy what the order asks for: model picks, or keyword picks without one.
        routePattern = "/v1/courier/orders/:id/shops";
        const orderId = safeDecodePathParam(courierOrderShopsMatch[1]);
        if (method !== "GET") {
          response = jsonError(405, "method_not_allowed");
        } else if (orderId === null) {
          response = jsonError(400, "invalid_payload:path");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(env.READ_RATE_LIMITER, auth.userId);
            response = limited ?? (await handleSuggestShops(orderId, auth, buildPlacesDeps(env), correlationId));
          }
        }
      } else if (courierOrderShopMatch?.[1]) {
        // Where the courier bought: the shop list learns from it.
        routePattern = "/v1/courier/orders/:id/shop";
        const orderId = safeDecodePathParam(courierOrderShopMatch[1]);
        if (method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else if (orderId === null) {
          response = jsonError(400, "invalid_payload:path");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(env.COMMAND_RATE_LIMITER, auth.userId);
            response = limited ?? (await handlePurchaseShop(request, orderId, auth, buildPlacesDeps(env), correlationId));
          }
        }
      } else if (pathname === "/v1/courier/shops") {
        routePattern = "/v1/courier/shops";
        if (method !== "GET" && method !== "POST") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(
              method === "GET" ? env.READ_RATE_LIMITER : env.COMMAND_RATE_LIMITER,
              auth.userId,
            );
            response = limited ?? (await handleShops(request, auth, buildPlacesDeps(env), correlationId));
          }
        }
      } else if (pathname === "/v1/me/avatar" || pathname === "/v1/me/avatar/upload") {
        const upload = pathname.endsWith("/upload");
        routePattern = pathname;
        const allowed = upload ? method === "POST" : method === "GET" || method === "PUT";
        if (!allowed) {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limiter = upload
              ? env.UPLOAD_RATE_LIMITER
              : method === "GET"
                ? env.READ_RATE_LIMITER
                : env.COMMAND_RATE_LIMITER;
            const limited = await checkRateLimit(limiter, auth.userId);
            const deps = buildPlacesDeps(env);
            response =
              limited ??
              (upload
                ? await handleAvatarUpload(request, auth, deps, correlationId)
                : await handleMyAvatar(request, auth, deps, correlationId));
          }
        }
      } else if (pathname === "/v1/courier/current") {
        routePattern = "/v1/courier/current";
        if (method !== "GET") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(
              env.READ_RATE_LIMITER,
              auth.userId,
            );
            response =
              limited ??
              (await handleCourierCurrentWithPhotos(
                () => handleGetCourierCurrent(auth, buildOrderDeps(env, ctx), correlationId),
                buildPlacesDeps(env),
              ));
          }
        }
      } else if (
        pathname === "/v1/admin/orders" ||
        pathname === "/v1/admin/couriers/stats" ||
        pathname === "/v1/admin/shops" ||
        pathname === "/v1/admin/numbers" ||
        adminOrderTimelineMatch?.[1]
      ) {
        // The dashboard sections: reads for the office, only for an admin of the city (the database checks).
        routePattern = adminOrderTimelineMatch ? "/v1/admin/orders/:id/timeline" : pathname;
        const orderId = adminOrderTimelineMatch?.[1] ? safeDecodePathParam(adminOrderTimelineMatch[1]) : null;
        if (method !== "GET") {
          response = jsonError(405, "method_not_allowed");
        } else if (adminOrderTimelineMatch && orderId === null) {
          response = jsonError(400, "invalid_payload:path");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(env.READ_RATE_LIMITER, auth.userId);
            const deps = buildReportsDeps(env);
            if (limited) {
              response = limited;
            } else if (orderId !== null) {
              response = await handleAdminOrderTimeline(orderId, auth, deps, correlationId);
            } else if (pathname === "/v1/admin/orders") {
              response = await handleAdminOrders(request, auth, deps, correlationId);
            } else if (pathname === "/v1/admin/couriers/stats") {
              response = await handleAdminCourierStats(request, auth, deps, correlationId);
            } else if (pathname === "/v1/admin/shops") {
              response = await handleAdminShops(request, auth, deps, correlationId);
            } else {
              response = await handleAdminNumbers(request, auth, deps, correlationId);
            }
          }
        }
      } else if (adminShopMergeMatch?.[1] || adminShopMatch?.[1]) {
        const merge = Boolean(adminShopMergeMatch?.[1]);
        routePattern = merge ? "/v1/admin/shops/:id/merge" : "/v1/admin/shops/:id";
        const shopId = safeDecodePathParam((adminShopMergeMatch?.[1] ?? adminShopMatch?.[1]) as string);
        if (method !== (merge ? "POST" : "PATCH")) {
          response = jsonError(405, "method_not_allowed");
        } else if (shopId === null) {
          response = jsonError(400, "invalid_payload:path");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(env.COMMAND_RATE_LIMITER, auth.userId);
            const deps = buildReportsDeps(env);
            response =
              limited ??
              (merge
                ? await handleAdminMergeShop(request, shopId, auth, deps, correlationId)
                : await handleAdminUpdateShop(request, shopId, auth, deps, correlationId));
          }
        }
      } else if (pathname === "/v1/admin/queue") {
        routePattern = "/v1/admin/queue";
        if (method !== "GET") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(
              env.READ_RATE_LIMITER,
              auth.userId,
            );
            response =
              limited ??
              (await handleGetAdminQueue(
                auth,
                buildOrderDeps(env, ctx),
                correlationId,
              ));
          }
        }
      } else if (pathname === "/v1/admin/couriers") {
        routePattern = "/v1/admin/couriers";
        if (method !== "GET") {
          response = jsonError(405, "method_not_allowed");
        } else {
          const auth = await authenticateRequest(request, env);
          if (!auth.ok) {
            response = jsonError(401, "unauthenticated");
          } else {
            userId = auth.userId;
            const limited = await checkRateLimit(
              env.READ_RATE_LIMITER,
              auth.userId,
            );
            response =
              limited ??
              (await handleGetAdminCouriers(
                auth,
                buildOrderDeps(env, ctx),
                correlationId,
              ));
          }
        }
      } else if (pathname === "/privacy" && method === "GET") {
        routePattern = "/privacy";
        response = new Response(
          `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>سياسة الخصوصية - مشوار</title></head><body style="font-family:sans-serif;max-width:680px;margin:40px auto;padding:0 16px;line-height:1.7"><h1>سياسة الخصوصية وحذف البيانات — تطبيق مشوار (Minya Delivery)</h1><p>نستخدم حساب Google ورقم الموبايل فقط لتأكيد الهوية وتوصيل الطلبات والتواصل أثناء التوصيل.</p><p>لحذف حسابك وبياناتك نهائياً في أي وقت: افتح التطبيق ← حسابي ← حذف الحساب.</p></body></html>`,
          { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } },
        );
      } else if (pathname === "/.well-known/assetlinks.json" && method === "GET") {
        routePattern = "/.well-known/assetlinks.json";
        response = handleAssetLinks(env);
      } else if ((pathname === "/app/open/customer" || pathname === "/app/open/courier") && method === "GET") {
        routePattern = "/app/open/:app";
        response = handleAppOpenPage(pathname.slice("/app/open/".length));
      } else {
        response = jsonError(404, "not_found");
      }

      status = response.status;
      return finalizeResponse(
        response,
        correlationId,
        requestOrigin,
        allowedOrigins,
      );
    } catch (err) {
      const failed = unexpectedError(err, correlationId);
      status = failed.status;
      return finalizeResponse(
        failed,
        correlationId,
        requestOrigin,
        allowedOrigins,
      );
    } finally {
      console.log(
        JSON.stringify({
          correlation_id: correlationId,
          route: routePattern,
          status,
          duration_ms: Math.max(0, Date.now() - startMs),
          user_id: userId,
        }),
      );
    }
  },

  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(
      runScheduledForEnv(env).catch((err) => {
        console.error(
          JSON.stringify({
            level: "error",
            event: "scheduled_maintenance_failed",
            error: err instanceof Error ? err.message : "unknown",
          }),
        );
      }),
    );
  },
};
