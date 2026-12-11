# Dashboard

React and Vite. Copy `.env.example` to `.env.local` and fill in the publishable key (`npx supabase status` shows the local one).

| Command | What it does |
|---|---|
| `npm run dev` | Dashboard at http://127.0.0.1:5173. The Worker's `CORS_ALLOWED_ORIGINS` must contain that address. |
| `npm run typecheck`, `lint`, `test`, `build` | Quick checks and the production build |
| `npm run test:ui` | Screens, camera and drawing speed on a test page with made-up data (Chrome) |
| `npm run test:live` | The real dashboard against the local Supabase stack and a local Worker. Closes the orders it makes. |

- `src/App.tsx` is the screen: state comes in as props, decisions leave through `onCommand`.
- `src/features/live/LiveDashboard.tsx` connects it to the server. Positions go from the socket into the map store and never re-render React.
- A decision that got no answer is sent again with the same key, so it cannot happen twice (`commandSender.ts`).
