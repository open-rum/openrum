# React + Vite SDK example

This app demonstrates OpenRUM page views, governed custom events, API timing, error capture and
Source Map uploads.

Start the OpenRUM stack first, copy the Project DSN under **项目设置 → 接入指引**, and configure
the example with a local environment file (never commit real keys). From the repository root:

```sh
# First time in this repository, build the workspace SDK packages once:
pnpm --filter @openrum/browser build
pnpm --filter @openrum/sourcemap build

cp examples/react-vite/.env.example examples/react-vite/.env.local
pnpm --filter @openrum/example-react-vite dev
```

Open the URL printed by Vite and use the controls to emit data. The example is deliberately small
and is not a production SDK configuration template.

The buttons exercise the shipped singleton APIs and default automatic integrations. In the
Console, open **用户行为** to find `demo_checkout`, **API 监控** for `/demo-api`, and **错误** for
`OpenRUM example error`; the same `session_id` connects them in **会话**.

**触发渲染 Error** throws while a component renders. `ErrorBoundary` from
`@openrum/browser/react` shows its fallback and reports `OpenRUM example render error`, with the
component stack as a breadcrumb; the `reactErrorHandler()` root options cover errors no
boundary catches.

## Trying Source Maps with a production build

1. Create an upload token under **项目设置 → Source Map**.
2. Build and upload Source Maps with the same release passed to both the SDK and the Vite plugin:

```sh
export OPENRUM_BASE_URL=http://127.0.0.1:4173
export OPENRUM_PROJECT_ID=<your-project-id>
export OPENRUM_RELEASE=react-example@0.1.0
export VITE_APP_RELEASE="$OPENRUM_RELEASE"
export OPENRUM_UPLOAD_TOKEN=<your-orut-token>
pnpm --filter @openrum/example-react-vite build
```

3. Serve the production build locally and trigger an error:

```sh
pnpm --filter @openrum/example-react-vite preview
```
