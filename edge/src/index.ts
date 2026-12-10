import type { Env } from "./env.js";
import { CityHub } from "./modules/tracking/adapters/city-hub.js";
import {
  handleMetricsRequest,
  handleRealtimeUpgrade,
} from "./modules/tracking/http/upgrade-route.js";

const REALTIME_RE = /^\/v1\/realtime\/([^/]+)$/;
const METRICS_RE = /^\/v1\/metrics\/([^/]+)$/;

export { CityHub };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "GET") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    const { pathname } = new URL(request.url);

    const realtimeMatch = REALTIME_RE.exec(pathname);
    if (realtimeMatch?.[1]) {
      return handleRealtimeUpgrade(request, env, decodeURIComponent(realtimeMatch[1]));
    }

    const metricsMatch = METRICS_RE.exec(pathname);
    if (metricsMatch?.[1]) {
      return handleMetricsRequest(request, env, decodeURIComponent(metricsMatch[1]));
    }

    return new Response("Not Found", { status: 404 });
  },
};
