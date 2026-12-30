# OpenRUM React Native demo

This Expo Go app uses the local React Native SDK, including changes that may
not be on npm yet. It has an independent npm lockfile so installing the root
pnpm workspace does not install Expo.

## Run locally

Use Node 24, Expo Go for SDK 55 and a React Native project on a test OpenRUM
instance. From the repository root, install the workspace dependencies first.

```sh
pnpm --filter @openrum/react-native build
cd examples/react-native/expo
npm ci
cp .env.example .env.local
```

Set `EXPO_PUBLIC_OPENRUM_DSN` to the project's public DSN. Optionally set
`EXPO_PUBLIC_HEALTH_URL` to the server's `/health/ready` URL to test fetch.
Use a test project because events default to the production environment.
Never put private credentials in Expo public variables. Repeat the SDK build
and `npm ci` after changing the SDK because npm installs a copy.

- **Android emulator** — Start an Android virtual device. For a server on
  your Mac at port 8080, run `adb reverse tcp:8080 tcp:8080` and use
  `127.0.0.1:8080` for the host in both URLs. Run `npm run android`.
- **iOS Simulator** — With Xcode and an iOS runtime installed, boot an iPhone
  simulator. Use the Mac's loopback address or a reachable HTTPS endpoint.
  Run `npm run ios`, open the app in Expo Go and verify the checks below
  with the OS filter set to iOS.
- **Bundle only** — Run `npx expo export --platform all --output-dir dist`
  to check bundling without starting a simulator.

## Verify on each platform

1. Open the detail screen and return. Look for `/Home` and `/Detail` in
   mobile performance. Use the event, error and API buttons to check
   `demo_click`, `OpenRUM demo exception` and the response status.
2. Simulate offline delivery, send another event and restore delivery. Only
   SDK POST requests fail. Wait for the retry delay and check that the queue
   drains and `offline_check` appears in the project.
3. Simulate a JS stall, wait ten seconds and check the frozen frame metric.
   Background the app for over ten seconds and resume to check the session ID.
4. Optionally enable `EXPO_PUBLIC_ENABLE_FATAL_TEST=1` and restart Metro.
   The fatal button calls the host JS error handler and may close the app.
   Check for `OpenRUM fatal probe` with mechanism `rn.fatal_error`. Expo Go
   can show an error overlay instead of terminating the process. This does
   not verify native crash recovery.
