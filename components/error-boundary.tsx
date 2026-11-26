"use client";

import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  detail?: string;
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let message = error.message || "An unexpected error occurred.";
    let detail: string | undefined;
    try {
      const parsed = JSON.parse(error.message);
      if (parsed && parsed.operationType && parsed.error) {
        message = `Database ${parsed.operationType} error on ${parsed.path || "collection"}: ${parsed.error}`;
        detail = JSON.stringify(parsed, null, 2);
      }
    } catch {
      // Non-JSON error
    }
    return { hasError: true, message, detail };
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6">
          <div className="mb-3 flex items-center gap-3 text-red-600">
            <AlertTriangle className="h-6 w-6 shrink-0" />
            <h2 className="text-lg font-semibold text-slate-900">
              Application Error
            </h2>
          </div>
          <p className="mb-4 text-sm leading-relaxed text-slate-600">
            {this.state.message}
          </p>
          {this.state.detail && (
            <pre className="mb-4 max-h-48 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-700">
              {this.state.detail}
            </pre>
          )}
          <button
            onClick={() => {
              this.setState({ hasError: false, message: "", detail: undefined });
              window.location.reload();
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-700"
          >
            <RotateCcw className="h-4 w-4" />
            Reload RaOne Suwa Seva
          </button>
        </div>
      </div>
    );
  }
}
