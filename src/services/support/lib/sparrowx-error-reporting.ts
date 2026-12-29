import { emitDiscordTelemetry } from "@/services/infra/lib/discord-telemetry";

type SparrowxErrorOptions = {
  mechanism?: "manual" | "onerror" | "unhandledrejection" | "react_error_boundary";
  handled?: boolean;
  severity?: "error" | "warning" | "info";
};

type SparrowxEvents = {
  track?: (event: string, properties?: Record<string, unknown>) => string | null;
  captureException?: (
    error: unknown,
    context?: Record<string, unknown>,
    options?: SparrowxErrorOptions,
  ) => void;
};

declare global {
  interface Window {
    __sparrowxEvents?: SparrowxEvents;
    __sparrowxReportRuntimeError?: (payload: {
      message: string;
      stack?: string;
      filename?: string;
    }) => void;
  }
}

const BENIGN_CLIENT_ERROR_RE =
  /ResizeObserver loop (?:completed with undelivered notifications|limit exceeded)|^Script error\.?$|^(?:AbortError|TimeoutError):|The operation was aborted|The user aborted a request|(?:chrome|moz|safari-web)-extension:\/\//i;

const reportedSignatures = new Map<string, number>();
const SIGNATURE_COOLDOWN_MS = 5 * 60_000;

export function reportSparrowxError(error: unknown, context: Record<string, unknown> = {}) {
  if (typeof window === "undefined") return;

  const message = describeThrown(error);
  const stack = error instanceof Error ? error.stack : undefined;
  const filename = typeof context.Filename === "string" ? context.Filename : "";
  if (BENIGN_CLIENT_ERROR_RE.test(`${message}\n${stack || ""}\n${filename}`)) {
    return;
  }

  const route = window.location.pathname;
  const sig = `${route}:${message.slice(0, 120)}`;
  const now = Date.now();
  const prev = reportedSignatures.get(sig);
  if (prev && now - prev < SIGNATURE_COOLDOWN_MS) {
    return;
  }
  reportedSignatures.set(sig, now);

  window.__sparrowxEvents?.captureException?.(
    error,
    {
      source: "react_error_boundary",
      route,
      ...context,
    },
    {
      mechanism: "react_error_boundary",
      handled: false,
      severity: "error",
    },
  );
  window.__sparrowxReportRuntimeError?.({
    message,
    ...(stack !== undefined && { stack }),
    filename: route,
  });

  const mechanism =
    typeof context.mechanism === "string"
      ? context.mechanism
      : typeof context.boundary === "string"
        ? context.boundary
        : "react_error_boundary";
  const line = context.Line ? `:${String(context.Line)}` : "";
  const sourceFile = filename ? `${filename}${line}` : route;

  void emitDiscordTelemetry({
    category: "error",
    severity: "high",
    service: "SparrowX Web Client",
    title: message.slice(0, 140),
    stackTrace: stack ? stack.slice(0, 1200) : undefined,
    location: `Browser Route ${route} (${sourceFile}) · Mechanism: ${mechanism}`,
    whyShown: `Uncaught client-side exception captured via ${mechanism} while rendering ${route}.`,
    meaning:
      "A visitor's browser tab hit a runtime UI exception. Other users and backend APIs remain unaffected.",
    howToFix:
      "Check the stack trace component/file line above. If triggered right after a new build deploy, stale browser bundle chunks clear automatically on reload.",
    errorCode: "SPX_CLIENT_UI_EXCEPTION",
    dedupeKey: `client-err:${route}:${message.slice(0, 100)}`,
    fields: {
      Route: route,
      ...context,
    },
  });
}

const MAX_SERIALIZED_LENGTH = 2000;

function describeThrown(error: unknown): string {
  if (error instanceof Response) {
    return `Response ${error.status}${error.url ? ` at ${error.url}` : ""}`;
  }
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  const { message } = (error ?? {}) as { message?: unknown };
  if (typeof message === "string" && message.length > 0) return message;
  try {
    return JSON.stringify(error)?.slice(0, MAX_SERIALIZED_LENGTH) ?? String(error);
  } catch {
    return String(error);
  }
}
