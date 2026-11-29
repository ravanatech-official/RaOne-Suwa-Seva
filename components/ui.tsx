"use client";

import React, { useEffect, useRef } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Clock, X } from "lucide-react";
import { clsx } from "@/lib/clsx";

export function Card({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={clsx(
        "rounded-xl border border-[#163d73] bg-[#071a36]/90 shadow-[0_12px_32px_-16px_rgba(0,120,212,0.35)] backdrop-blur-sm",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-sky-50">
          {title}
        </h1>
        {subtitle && <p className="mt-1 text-sm text-sky-200/75">{subtitle}</p>}
      </div>
      {action && <div className="flex items-center gap-2">{action}</div>}
    </div>
  );
}

const buttonStyles = {
  primary:
    "bg-brand-600 text-white hover:bg-brand-500 border border-brand-400/30 shadow-[0_6px_20px_-6px_rgba(40,168,234,0.55)]",
  secondary:
    "bg-[#0b254b] text-sky-100 border border-[#1e4f91] hover:bg-[#113161] hover:border-brand-400/50",
  danger:
    "bg-rose-600 text-white hover:bg-rose-500 border border-rose-400/30",
  ghost:
    "text-sky-200/80 hover:bg-[#0d2a54] hover:text-white border border-transparent",
};

export function Button({
  variant = "primary",
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof buttonStyles;
}) {
  return (
    <button
      className={clsx(
        "inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-lg px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50",
        buttonStyles[variant],
        className,
      )}
      {...props}
    />
  );
}

export function LinkButton({
  variant = "primary",
  className,
  ...props
}: React.ComponentProps<typeof Link> & {
  variant?: keyof typeof buttonStyles;
}) {
  return (
    <Link
      className={clsx(
        "inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-lg px-4 py-2 text-sm font-medium transition",
        buttonStyles[variant],
        className,
      )}
      {...props}
    />
  );
}

export function Input({
  label,
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label?: string }) {
  return (
    <label className="block">
      {label && (
        <span className="mb-1.5 block text-xs font-medium text-sky-200/85">
          {label}
        </span>
      )}
      <input
        className={clsx(
          "w-full rounded-lg border border-[#1a4885] bg-[#04142b] px-3 py-2 text-sm text-sky-50 placeholder:text-sky-400/50 outline-none transition focus:border-brand-400 focus:ring-2 focus:ring-brand-500/30",
          className,
        )}
        {...props}
      />
    </label>
  );
}

export function Select({
  label,
  className,
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & { label?: string }) {
  return (
    <label className="block">
      {label && (
        <span className="mb-1.5 block text-xs font-medium text-sky-200/85">
          {label}
        </span>
      )}
      <select
        className={clsx(
          "w-full rounded-lg border border-[#1a4885] bg-[#04142b] px-3 py-2 text-sm text-sky-50 outline-none transition focus:border-brand-400 focus:ring-2 focus:ring-brand-500/30",
          className,
        )}
        {...props}
      >
        {children}
      </select>
    </label>
  );
}

export function StatusText({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "success" | "warning" | "danger";
  children: React.ReactNode;
}) {
  const styles = {
    neutral: "text-sky-200/80",
    success: "text-brand-300",
    warning: "text-amber-300",
    danger: "text-rose-300",
  };
  const Icon =
    tone === "success"
      ? CheckCircle2
      : tone === "warning"
        ? Clock
        : tone === "danger"
          ? AlertCircle
          : null;

  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap",
        styles[tone],
      )}
    >
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
      {children}
    </span>
  );
}

export function Table({ children }: { children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">{children}</table>
    </div>
  );
}

export function Th({
  children,
  className,
}: {
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <th
      className={clsx(
        "border-b border-[#163d73] bg-[#05152c] px-4 py-2.5 text-xs font-semibold text-sky-300/80",
        className,
      )}
    >
      {children}
    </th>
  );
}

export function Td({
  children,
  className,
}: {
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <td
      className={clsx(
        "border-b border-[#11305c] px-4 py-3 text-sky-100",
        className,
      )}
    >
      {children}
    </td>
  );
}

export function EmptyState({
  message,
  action,
}: {
  message: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
      <p className="text-sm text-sky-200/70">{message}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function DialogModal({
  open,
  onClose,
  title,
  children,
  maxWidth = "max-w-md",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  const backdropRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      ref={backdropRef}
      onClick={(e) => {
        if (e.target === backdropRef.current) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#010814]/75 p-4 backdrop-blur-xs"
    >
      <div
        className={clsx(
          "flex max-h-[90vh] w-full flex-col rounded-xl border border-[#1a4885] bg-[#071a36] shadow-[0_24px_60px_-15px_rgba(0,120,212,0.5)]",
          maxWidth,
        )}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[#14396b] px-5 py-4">
          <h3 className="text-base font-semibold text-sky-50">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1 text-sky-300/70 transition hover:bg-[#0d2a54] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  pending = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  pending?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <DialogModal open={open} onClose={onCancel} title={title} maxWidth="max-w-sm">
      <p className="text-sm leading-relaxed text-sky-100/80">{description}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="button" variant="danger" onClick={onConfirm} disabled={pending}>
          {pending ? "Working..." : confirmLabel}
        </Button>
      </div>
    </DialogModal>
  );
}
