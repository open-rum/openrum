import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { ConsoleErrorPage } from "./app/ConsoleErrorPage";
import { queryClient } from "./app/queryClient";
import { router } from "./app/routes";
import { ThemeProvider } from "./components/theme/ThemeProvider";
import { Toaster } from "./components/ui/sonner";
import { RenderErrorBoundary } from "./components/ui/RenderErrorBoundary";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <RenderErrorBoundary
      fallback={() => <ConsoleErrorPage onRetry={() => window.location.reload()} />}
    >
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
          <Toaster />
        </QueryClientProvider>
      </ThemeProvider>
    </RenderErrorBoundary>
  </React.StrictMode>,
);
