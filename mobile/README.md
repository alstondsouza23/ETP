# Abhedya mobile

Citizen-facing React Native app, scaffolded with Expo SDK 58 and Expo Router.

## Why this layout exists

Expo Router treats the `app/` directory as the navigation tree. File names become routes. The official `tabs` template was used so we start with a working file-based navigator instead of wiring React Navigation by hand.

Folders such as `services/`, `store/`, `types/`, and `utils/` are empty on purpose. Offline SQLite, SOS, and auth belong in later phases.

## Run

From this directory:

```bash
npm start
```

Then press `i` for iOS Simulator, `a` for Android emulator, or `w` for web.

Requires Node 22 (already used by this repo) and, for a device/simulator, Xcode and/or Android Studio.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm start` | Expo dev server |
| `npm run ios` | Open iOS |
| `npm run android` | Open Android |
| `npm run web` | Open web |
| `npm run typecheck` | TypeScript check without emitting files |
