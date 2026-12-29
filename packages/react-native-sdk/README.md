# `@openrum/react-native`

Pure TypeScript Real User Monitoring (RUM) SDK for **React Native** and **Expo** (Managed & Bare workflows) targeting self-hosted [OpenRUM](https://openrum.dev).

## Install

```sh
pnpm add @openrum/react-native
```

## Quick Start

```tsx
import { Platform, Dimensions, AppState } from "react-native";
import { init, OpenRUMErrorBoundary } from "@openrum/react-native";

init({
  dsn: "https://YOUR_PUBLIC_KEY@rum.example.com/ingest/v1/envelope",
  environment: "production",
  release: "2.4.0",
  dist: Platform.OS === "ios" ? "ios-20400" : "android-20400",
  packageName: "com.example.shop",
  tracePropagationTargets: ["api.example.com"],
  runtime: {
    platformOS: Platform.OS,
    platformVersion: Platform.Version,
    screen: Dimensions.get("window"),
    currentAppState: AppState.currentState,
    addAppStateListener: (listener) => AppState.addEventListener("change", listener),
  },
});
```

See the full guide in [React Native SDK documentation](https://openrum.dev/docs/sdk/react-native/).
