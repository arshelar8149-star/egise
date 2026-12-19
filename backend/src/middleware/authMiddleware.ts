import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { UserModel } from "../models/user.js";
import { verifyToken } from "../utils/auth.js";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

export async function requireAuth(
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = request.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    response.status(401).json({
      message:
        "Authentication required. Missing or malformed authorization header.",
    });
    return;
  }

  const token = authHeader.substring(7).trim();

  if (!token) {
    response.status(401).json({
      message: "Authentication token missing.",
    });
    return;
  }

  try {
    const payload = verifyToken(token);

    if (!/^[0-9a-fA-F]{24}$/.test(payload.userId)) {
      response.status(401).json({
        message: "Invalid authentication token.",
      });
      return;
    }

    const user = await UserModel.findById(payload.userId)
      .select("_id name email createdAt updatedAt")
      .lean();

    if (!user) {
      response.status(401).json({
        message: "User account no longer exists.",
      });
      return;
    }

    request.user = {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };

    next();
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      response.status(401).json({
        message: "Authentication token has expired. Please log in again.",
      });
      return;
    }

    if (error instanceof jwt.JsonWebTokenError) {
      response.status(401).json({
        message: "Invalid authentication token.",
      });
      return;
    }

    console.error(
      "Authentication middleware error:",
      error instanceof Error ? error.message : "Unknown authentication error",
    );
    response.status(401).json({
      message: "Authentication failed.",
    });
  }
}
