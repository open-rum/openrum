# OpenRUM WeChat Mini Program Example

Minimal native WeChat Mini Program demonstrating `@openrum/wechat-miniprogram`.

## Run in WeChat DevTools

1. Install dependencies from the repository root (`pnpm install`) and build the SDK (`pnpm --filter @openrum/wechat-miniprogram build`).
2. Update the `dsn` in `app.js` with your OpenRUM Project DSN.
3. Open `examples/wechat-miniprogram` in WeChat DevTools and run **Tools -> Build npm** (**工具 -> 构建 npm**).
4. For production or device testing, add your OpenRUM ingest origin to **request legal domains** (**request 合法域名**) in WeChat MP Admin.
