# CityHub load test, 2026-12-10

Real Cloudflare deployment (edge location MRS), simulator on a home connection in Egypt. The test Worker was deleted afterwards.

| Run | Customer p95 | Delivery ratio | Recovery after dropping everyone |
|---|---|---|---|
| 100 couriers, 60 s, no drop | 59 ms | 1 | - |
| 100 couriers (2 runs) | 158, 120 ms | 1, 1 | 6.1, 5.7 s |
| 300 couriers | 85 ms | 0.9986 | 5.6 s |
| 1,000 couriers (4 runs) | 78, 80, 8697, 52 ms | 0.9996, 1, 0.933, 0.968 | 15.7, 34.7, 35.6, 14.4 s |

- Busiest minute with 1,000 couriers: 3.1 s of CPU, about 5%. No CPU or memory limit errors.
- Duration was about 7.5 GB-s per active minute, which matches the plan's estimate of about 324,000 GB-s a month for one hub.
- The two slow recoveries came with 558 to 670 `ETIMEDOUT` handshakes. In two runs 670 and 844 open sockets broke at once while the hub still counted them as open. Both point to the home network carrying 1,600 sockets through one router, not to the hub. This is an inference; it was not tested from a second network.
- Local runs under `wrangler dev` recovered in 18.8, 30.6 and 31.4 s.

## Not done

- The one-hour run was stopped early and has no result.
- Recovery under 30 s at 1,000 couriers is not proven from a clean network.

## Found

A client whose network vanishes leaves a ghost socket on the hub until the session expires. Couriers are replaced on reconnect (4001); customers and admins are not. Fix in P1-worker-auth: one socket per customer and order, one per admin device, and close courier sockets that are silent for 15 minutes.
