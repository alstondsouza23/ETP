# Abhedya admin web

Coordinator dashboard, scaffolded with Vite, React, TypeScript, and Tailwind CSS v4.

shadcn/ui is intentionally not installed yet. It can be added after the design system is chosen.

## Why Tailwind v4 is configured this way

Vite 8 works with Tailwind’s official Vite plugin (`@tailwindcss/vite`). That plugin replaces the older PostCSS + `tailwind.config.js` setup. Styles are enabled with a single CSS import:

```css
@import "tailwindcss";
```

## Run

```bash
npm install
npm run dev
```

The app listens on http://localhost:5173 by default.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Vite development server |
| `npm run build` | Typecheck and production bundle |
| `npm run typecheck` | TypeScript project references check |
| `npm run preview` | Serve the production build |
