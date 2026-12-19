import { Router, Response } from "express";
import { UserModel } from "../models/user.js";
import {
  AuthenticatedRequest,
  requireAuth,
} from "../middleware/authMiddleware.js";
import {
  MIN_NAME_LENGTH,
  MAX_NAME_LENGTH,
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_BYTES,
  MAX_LOGIN_PASSWORD_BYTES,
  comparePassword,
  getPasswordByteLength,
  hashPassword,
  signToken,
} from "../utils/auth.js";

const authRouter = Router();

const EMAIL_REGEX = /^[^\s@]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}$/;

/**
 * POST /api/auth/register
 * Registers a new user, hashes password, and returns safe user data with a JWT.
 */
authRouter.post("/register", async (request, response) => {
  try {
    const { name, email, password } = request.body ?? {};

    if (!name || typeof name !== "string" || name.trim().length < MIN_NAME_LENGTH) {
      return response.status(400).json({
        message: `Name must be at least ${MIN_NAME_LENGTH} characters long.`,
      });
    }

    const trimmedName = name.trim();

    if (trimmedName.length > MAX_NAME_LENGTH) {
      return response.status(400).json({
        message: `Name must not exceed ${MAX_NAME_LENGTH} characters.`,
      });
    }

    if (!email || typeof email !== "string" || !EMAIL_REGEX.test(email.trim())) {
      return response.status(400).json({
        message: "A valid email address is required.",
      });
    }

    if (
      !password ||
      typeof password !== "string" ||
      password.length < MIN_PASSWORD_LENGTH
    ) {
      return response.status(400).json({
        message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
      });
    }

    if (getPasswordByteLength(password) > MAX_PASSWORD_BYTES) {
      return response.status(400).json({
        message: `Password must not exceed ${MAX_PASSWORD_BYTES} bytes in length.`,
      });
    }
    const normalizedEmail = email.trim().toLowerCase();

    const existingUser = await UserModel.findOne({ email: normalizedEmail }).lean();

    if (existingUser) {
      return response.status(409).json({
        message: "An account with this email already exists.",
      });
    }

    const passwordHash = await hashPassword(password);

    const user = await UserModel.create({
      name: trimmedName,
      email: normalizedEmail,
      passwordHash,
    });

    const token = signToken({
      userId: user._id.toString(),
      email: user.email,
    });

    return response.status(201).json({
      message: "User registered successfully.",
      token,
      user: {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        createdAt: user.createdAt,
      },
    });
  } catch (error: unknown) {
    if ((error as { code?: number })?.code === 11000) {
      return response.status(409).json({
        message: "An account with this email already exists.",
      });
    }

    console.error("User registration failed:", error);
    return response.status(500).json({
      message: "Unable to complete user registration. Please try again later.",
    });
  }
});

/**
 * POST /api/auth/login
 * Verifies user credentials and returns safe user data with a JWT.
 */
authRouter.post("/login", async (request, response) => {
  try {
    const { email, password } = request.body ?? {};

    if (
      !email ||
      typeof email !== "string" ||
      !password ||
      typeof password !== "string"
    ) {
      return response.status(400).json({
        message: "Email and password are required.",
      });
    }

    if (getPasswordByteLength(password) > MAX_LOGIN_PASSWORD_BYTES) {
      return response.status(400).json({
        message: "Password exceeds maximum allowable length.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    const user = await UserModel.findOne({ email: normalizedEmail });

    if (!user) {
      return response.status(401).json({
        message: "Invalid email or password.",
      });
    }

    const isPasswordValid = await comparePassword(password, user.passwordHash);

    if (!isPasswordValid) {
      return response.status(401).json({
        message: "Invalid email or password.",
      });
    }

    const token = signToken({
      userId: user._id.toString(),
      email: user.email,
    });

    return response.json({
      message: "Login successful.",
      token,
      user: {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        createdAt: user.createdAt,
      },
    });
  } catch (error) {
    console.error("User login failed:", error);
    return response.status(500).json({
      message: "Unable to process login request. Please try again later.",
    });
  }
});

/**
 * GET /api/auth/me
 * Retrieves current authenticated user details.
 */
authRouter.get(
  "/me",
  requireAuth,
  async (request: AuthenticatedRequest, response: Response) => {
    try {
      const user = request.user;

      if (!user) {
        return response.status(401).json({
          message: "Authentication required.",
        });
      }

      return response.json({
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
        },
      });
    } catch (error) {
      console.error("Fetch current user failed:", error);
      return response.status(500).json({
        message: "Unable to fetch user profile.",
      });
    }
  },
);

/**
 * PATCH /api/auth/me
 * Updates current authenticated user's name.
 */
authRouter.patch(
  "/me",
  requireAuth,
  async (request: AuthenticatedRequest, response: Response) => {
    try {
      const authUser = request.user;

      if (!authUser) {
        return response.status(401).json({
          message: "Authentication required.",
        });
      }

      const { name } = request.body ?? {};

      if (
        name === undefined ||
        name === null ||
        typeof name !== "string"
      ) {
        return response.status(400).json({
          message: "Name must be provided as a text string.",
        });
      }

      const trimmedName = name.trim();

      if (trimmedName.length < MIN_NAME_LENGTH) {
        return response.status(400).json({
          message: `Name must be at least ${MIN_NAME_LENGTH} characters long.`,
        });
      }

      if (trimmedName.length > MAX_NAME_LENGTH) {
        return response.status(400).json({
          message: `Name must not exceed ${MAX_NAME_LENGTH} characters.`,
        });
      }

      // Update exclusively the authenticated user's name.
      // Identity derived strictly from authenticated token via requireAuth.
      const updatedUser = await UserModel.findByIdAndUpdate(
        authUser.id,
        { name: trimmedName },
        { returnDocument: "after", runValidators: true },
      )
        .select("_id name email createdAt updatedAt")
        .lean();

      if (!updatedUser) {
        return response.status(404).json({
          message: "User account no longer exists.",
        });
      }

      return response.json({
        message: "Profile updated successfully.",
        user: {
          id: updatedUser._id.toString(),
          name: updatedUser.name,
          email: updatedUser.email,
          createdAt: updatedUser.createdAt,
          updatedAt: updatedUser.updatedAt,
        },
      });
    } catch (error) {
      console.error("Update profile failed:", error);
      return response.status(500).json({
        message: "Unable to update profile. Please try again later.",
      });
    }
  },
);

export default authRouter;
