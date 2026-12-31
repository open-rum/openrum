import {
  captureEvent,
  captureException,
  flush,
  logger,
  markScreenInteractive,
  setUser,
} from "@openrum/wechat-miniprogram";

Page({
  data: {
    status: "Ready",
  },

  onReady() {
    setUser("demo-wx-user");
    markScreenInteractive();
  },

  onSendEvent() {
    captureEvent("demo_button_tapped", {
      attributes: { screen: "index" },
      measurements: { amount: 49.9 },
    });
    logger.info("Triggered demo custom event");
    this.setData({ status: "Custom event queued" });
  },

  onSendRequest() {
    wx.request({
      url: "https://httpbin.org/get",
      success: (res) => {
        this.setData({ status: `Request succeeded (${res.statusCode})` });
      },
      fail: () => {
        this.setData({ status: "Request failed (recorded by SDK)" });
      },
    });
  },

  onTriggerError() {
    captureException(new Error("Manual demo error from WeChat Mini Program"));
    this.setData({ status: "Handled error captured" });
  },

  async onFlush() {
    await flush();
    this.setData({ status: "Flushed queue" });
  },
});
