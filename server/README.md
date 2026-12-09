# Abhedya server

Node.js API and realtime gateway. Express 5 handles HTTP. Socket.IO is attached to the same HTTP server so live updates can share one port later.

This phase only exposes `GET /health`. There is no database access and no invented business routes.

## Why `app.ts` and `index.ts` are split

`app.ts` builds the Express application so tests can import it without opening a port. `index.ts` is the process entry: it loads config, creates an HTTP server, attaches Socket.IO, and listens.

TypeScript compiles to ESM (`"type": "module"` + `NodeNext`). Relative imports use the `.js` suffix because that is what Node will load after `tsc`.

## Run

Copy values from the repo-root `.env.example` into a root `.env` if you want local overrides. `dotenv` reads `.env` from the current working directory.

```bash
npm install
npm run dev
```

Health check: http://localhost:4000/health

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Watch mode via `tsx` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run build` | Emit `dist/` |
| `npm start` | Run the compiled server |
