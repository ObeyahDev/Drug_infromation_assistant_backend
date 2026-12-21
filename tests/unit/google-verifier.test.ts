import { describe, expect, it } from "vitest";
import { GoogleIdTokenVerifier } from "../../src/modules/auth/google.js";

const CLIENT_ID = "abc.apps.googleusercontent.com";

function fakeClient(
    payload: Record<string, unknown> | undefined,
    fail = false,
) {
    const calls: unknown[] = [];
    return {
        calls,
        client: {
            verifyIdToken: async (opts: unknown) => {
                calls.push(opts);
                if (fail)
                    throw new Error(
                        "Wrong recipient, payload audience != requiredAudience",
                    );
                return { getPayload: () => payload };
            },
        } as never,
    };
}

describe("GoogleIdTokenVerifier", () => {
    it("passes our client ID as the required audience and maps the payload", async () => {
        const { client, calls } = fakeClient({
            sub: "1",
            email: " Mona@Example.COM ",
            email_verified: true,
            name: "Mona",
            picture: "p",
        });
        const profile = await new GoogleIdTokenVerifier(
            CLIENT_ID,
            client,
        ).verify("tok");
        expect(calls).toEqual([{ idToken: "tok", audience: CLIENT_ID }]);
        expect(profile).toEqual({
            sub: "1",
            email: "mona@example.com",
            emailVerified: true,
            name: "Mona",
            picture: "p",
        });
    });

    it("treats a missing email_verified as unverified", async () => {
        const { client } = fakeClient({ sub: "1", email: "a@b.c" });
        expect(
            (await new GoogleIdTokenVerifier(CLIENT_ID, client).verify("tok"))
                .emailVerified,
        ).toBe(false);
    });

    it.each([
        [
            "library rejection (bad signature / audience / expiry)",
            fakeClient(undefined, true),
        ],
        ["missing payload", fakeClient(undefined)],
        ["missing email", fakeClient({ sub: "1" })],
    ])("throws GOOGLE_TOKEN_INVALID on %s", async (_label, { client }) => {
        await expect(
            new GoogleIdTokenVerifier(CLIENT_ID, client).verify("tok"),
        ).rejects.toMatchObject({ code: "GOOGLE_TOKEN_INVALID" });
    });
});
