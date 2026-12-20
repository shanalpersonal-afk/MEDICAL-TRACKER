import NextAuth, { type DefaultSession } from "next-auth";
import Google from "next-auth/providers/google";
import { prisma } from "@/lib/db/prisma";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      phone?: string;
    } & DefaultSession["user"];
  }
}

// Keep existing user IDs so family memberships and health records stay linked.
async function findOrCreateGoogleUser(email: string, name: string) {
  const normalizedEmail = email.trim().toLowerCase();
  const existingUsers = await prisma.user.findMany({
    where: { email: { equals: normalizedEmail, mode: "insensitive" } },
    take: 2,
  });

  if (existingUsers.length > 1) {
    throw new Error("Multiple user accounts match this email");
  }
  if (existingUsers.length === 1) return existingUsers[0];

  // The unique email constraint also handles concurrent first sign-ins.
  return prisma.user.upsert({
    where: { email: normalizedEmail },
    create: {
      email: normalizedEmail,
      name,
      password_hash: "google-oauth",
    },
    update: {},
  });
}

// Google verifies identity; Prisma supplies the application's permanent user ID.
export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: process.env.AUTH_SECRET,
  providers: [
    Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
      authorization: { params: { prompt: "select_account" } },
    }),
  ],
  pages: { signIn: "/login", error: "/login" },
  session: { strategy: "jwt", maxAge: 7 * 24 * 60 * 60 },
  callbacks: {
    async signIn({ account, profile }) {
      // Only Google's verified email addresses can be matched to existing users.
      // Gmail and Google Workspace addresses are managed by Google.
      return (
        account?.provider === "google" &&
        profile?.email_verified === true &&
        typeof profile.email === "string" &&
        (profile.email.toLowerCase().endsWith("@gmail.com") ||
          typeof profile.hd === "string")
      );
    },
    async jwt({ token, account, user }) {
      if (account?.provider === "google") {
        if (!user.email) throw new Error("Google account has no email");
        const databaseUser = await findOrCreateGoogleUser(
          user.email,
          user.name || user.email.split("@")[0]
        );
        token.sub = databaseUser.id;
        token.email = databaseUser.email;
        token.name = databaseUser.name;
        token.phone = databaseUser.phone || undefined;
      }
      return token;
    },
    async session({ session, token }) {
      if (token.sub) session.user.id = token.sub;
      session.user.phone = typeof token.phone === "string" ? token.phone : undefined;
      return session;
    },
  },
});
