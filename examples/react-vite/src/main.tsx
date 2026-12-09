import { captureEvent, init, setTag, setUser } from "@openrum/browser";
import { ErrorBoundary, reactErrorHandler } from "@openrum/browser/react";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

const dsn =
  import.meta.env.VITE_OPENRUM_DSN ||
  "http://orr_pk_replace_me@127.0.0.1:4173/ingest/v1/envelope";
const release = import.meta.env.VITE_APP_RELEASE || "react-example@0.1.0";

init({
  dsn,
  environment: "development",
  release,
});
setUser("example-user-1042");
setTag("example", "react-vite");

// Throws while rendering. In a production build React hands this error to the
// boundary and console.error only; ErrorBoundary reports it.
function BrokenWidget(): never {
  throw new Error("OpenRUM example render error");
}

function App() {
  const [renderBroken, setRenderBroken] = useState(false);
  const reportCustomEvent = () => {
    captureEvent("demo_checkout", {
      attributes: { plan: "self-hosted", source: "example" },
      measurements: { cart_value: 499.5 },
    });
  };

  const runAPIRequest = async () => {
    await fetch("/demo-api?private-query-is-removed=true").catch(() => undefined);
  };

  const reportError = () => {
    setTimeout(() => {
      throw new Error("OpenRUM example error");
    });
  };

  return (
    <main>
      <p className="eyebrow">OpenRUM SDK example</p>
      <h1>在一分钟内验证五类前端事件</h1>
      <p>
        页面打开会产生 Page View 和 Web Vital。下面的操作分别产生 Custom Event、API Request 和
        Error。
      </p>
      <div className="actions">
        <button onClick={reportCustomEvent}>上报 Custom Event</button>
        <button onClick={() => void runAPIRequest()}>发起 API Request</button>
        <button className="danger" onClick={reportError}>
          触发 Error
        </button>
        <button className="danger" onClick={() => setRenderBroken(true)}>
          触发渲染 Error
        </button>
      </div>
      <ErrorBoundary fallback={<small>组件渲染失败，已上报。</small>}>
        {renderBroken && <BrokenWidget />}
      </ErrorBoundary>
      {dsn.includes("orr_pk_replace_me") && <small>请先设置 VITE_OPENRUM_DSN。</small>}
    </main>
  );
}

createRoot(document.getElementById("root")!, {
  onCaughtError: reactErrorHandler(),
  onUncaughtError: reactErrorHandler(),
  onRecoverableError: reactErrorHandler(),
}).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
