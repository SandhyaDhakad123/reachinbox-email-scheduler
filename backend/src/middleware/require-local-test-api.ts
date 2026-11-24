import type { NextFunction, Request, Response } from "express";
import { isLocalTestApiEnabled } from "../config/runtime";

function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) {
    return false;
  }

  const normalized = address.toLowerCase().replace(/^::ffff:/, "");
  return (
    normalized === "::1" ||
    normalized === "127.0.0.1" ||
    normalized.startsWith("127.")
  );
}

function isLoopbackHost(host: string | undefined): boolean {
  if (!host) {
    return false;
  }
  try {
    const hostname = new URL(`http://${host}`).hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, "");
    return (
      hostname === "localhost" ||
      hostname === "::1" ||
      hostname === "127.0.0.1" ||
      hostname.startsWith("127.")
    );
  } catch {
    return false;
  }
}

function hasProxyForwardingHeaders(request: Request): boolean {
  return Object.keys(request.headers).some(
    (name) =>
      name.toLowerCase() === "forwarded" ||
      name.toLowerCase().startsWith("x-forwarded-"),
  );
}

export function requireLocalTestApi(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  if (!isLocalTestApiEnabled()) {
    response.status(404).json({
      success: false,
      message: "Route not found",
    });
    return;
  }

  if (!isLoopbackAddress(request.socket.remoteAddress)) {
    response.status(403).json({
      success: false,
      message: "Local test routes are only available from this machine.",
    });
    return;
  }

  if (
    !isLoopbackHost(request.get("host")) ||
    hasProxyForwardingHeaders(request)
  ) {
    response.status(403).json({
      success: false,
      message: "Local test routes do not accept proxied requests.",
    });
    return;
  }

  next();
}
