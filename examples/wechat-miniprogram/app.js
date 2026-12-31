import { init } from "@openrum/wechat-miniprogram";

// Replace with your Project DSN from OpenRUM Console -> Onboarding.
init({
  dsn: "https://<public_key>@rum.example.com/ingest/v1/envelope",
  release: "0.1.0",
  debug: true,
});

App({
  onLaunch() {
    // Pages, wx.request, global errors, and startup vitals are captured automatically.
  },
});
