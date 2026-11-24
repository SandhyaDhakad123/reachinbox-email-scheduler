import type { NextFunction, Request, Response } from "express";
import { findUserProfile, type PublicUserProfile } from "../services/user-account.service";

export interface AuthenticatedLocals extends Record<string, unknown> {
  authUser: PublicUserProfile;
}

export async function requireAuthenticatedUser(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  const userId = request.session.userId;
  if (!userId) {
    response.status(401).json({
      success: false,
      message: "Authentication is required.",
    });
    return;
  }

  const user = await findUserProfile(userId);
  if (!user) {
    await new Promise<void>((resolve, reject) => {
      request.session.destroy((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
    response.status(401).json({
      success: false,
      message: "Authentication is required.",
    });
    return;
  }

  response.locals.authUser = user;
  next();
}
