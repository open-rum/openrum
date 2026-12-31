# @openrum/wechat-miniprogram

Lightweight, zero-runtime-dependency OpenRUM SDK for native WeChat Mini Programs.

## Installation

```bash
npm install @openrum/wechat-miniprogram
```

In WeChat DevTools, run **Tools -> Build npm** (**工具 -> 构建 npm**) after installing dependencies, and add your OpenRUM ingest origin to **request legal domains** (**request 合法域名**) in WeChat MP Admin.

## Quick start

Call `init()` at the top of `app.js` before registering pages or making requests:

```js
import { init } from "@openrum/wechat-miniprogram";

init({
  dsn: "https://<public_key>@rum.example.com/ingest/v1/envelope",
  release: "1.0.0",
});

App({});
```

By default, the SDK automatically instruments:

- Global runtime errors (`wx.onError`, `wx.onUnhandledRejection`, `wx.onPageNotFound`)
- Page views and route transitions (`Page` and page-style `Component` lifecycle hooks)
- Network requests (`wx.request`, preserving the returned `RequestTask`)
- Startup and render vitals (`wx.getPerformance()` -> `APP_START_COLD` and `TTID`)
- Background persistence and delivery (`wx.onAppHide` synchronous `wx.setStorageSync` checkpoint + best-effort flush)

Every automatic integration can be disabled individually (`captureGlobalErrors`, `capturePages`, `captureNetwork`, `captureAppState`, `captureVitals`).

## Documentation

See the full WeChat Mini Program SDK guide at [openrum.dev/docs/sdk/wechat-miniprogram/](https://openrum.dev/docs/sdk/wechat-miniprogram/).
