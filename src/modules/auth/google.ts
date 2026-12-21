import { OAuth2Client } from "google-auth-library";
import { AppError } from "../../lib/errors.js";

export interface GoogleProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string | undefined;
  picture: string | undefined;
}

/** Verifies a Google ID token and returns the profile, or throws GOOGLE_TOKEN_INVALID. */
export interface GoogleVerifier {
  verify(idToken: string): Promise<GoogleProfile>;
}

type TicketSource = Pick<OAuth2Client, "verifyIdToken">;

export class GoogleIdTokenVerifier implements GoogleVerifier {
  constructor(
    private readonly clientId: string,
    private readonly client: TicketSource = new OAuth2Client(),
  ) {}

  async verify(idToken: string): Promise<GoogleProfile> {
    let payload;
    try {
      // Checks signature (Google's rotating keys), aud === clientId, iss and exp.
      const ticket = await this.client.verifyIdToken({
        idToken,
        audience: this.clientId,
      });
      payload = ticket.getPayload();
    } catch {
      throw new AppError(
        "GOOGLE_TOKEN_INVALID",
        "Google sign-in could not be verified",
      );
    }
    if (!payload?.sub || !payload.email) {
      throw new AppError(
        "GOOGLE_TOKEN_INVALID",
        "Google sign-in could not be verified",
      );
    }
    return {
      sub: payload.sub,
      email: payload.email.trim().toLowerCase(),
      emailVerified: payload.email_verified === true,
      name: payload.name,
      picture: payload.picture,
    };
  }
}

/** Used when GOOGLE_CLIENT_ID is not configured yet. */
export class DisabledGoogleVerifier implements GoogleVerifier {
  verify(): Promise<GoogleProfile> {
    return Promise.reject(
      new AppError(
        "GOOGLE_AUTH_DISABLED",
        "Google sign-in is not configured on this server",
      ),
    );
  }
}
