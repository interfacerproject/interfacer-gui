// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2022-2023 Dyne.org foundation <foundation@dyne.org>.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as
// published by the Free Software Foundation, either version 3 of the
// License, or (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

import { clearInstanceVariablesCache, InterfacerClient, createConfig } from "@dyne/interfacer-client";
import { setFileUploadClient } from "lib/fileUpload";
import { restoreSession, SESSION_KEYS } from "lib/sessionRestore";
import { registerViaSignupApi, SignupInput } from "lib/signup";
import useStorage from "hooks/useStorage";
import { PersonWithFileEssential } from "lib/types/extensions";
import { useRouter } from "next/router";
import { createContext, useEffect, useRef, useState } from "react";
import { EmailTemplate } from "../lib/types";

/* Definitions */

export interface User extends PersonWithFileEssential {
  ulid: string;
  username: string;
  publicKey: string;
  privateKey: string;
  profileUrl: string;
}

type LoginFn = (props: { email: string }) => Promise<void>;
type LogoutFn = (redirect?: string) => void;
type RegisterFn = (email: string, firstRegistration: boolean) => Promise<any>;

interface KeypairFnProps {
  question1: string;
  question2: string;
  question3: string;
  question4: string;
  question5: string;
  email: string;
  HMAC: string;
}
type KeypairFn = (props: KeypairFnProps) => Promise<void>;

type SignupFn = (props: SignupInput) => Promise<void>;

export interface AuthContextValue {
  user: User | null;
  authenticated: boolean;
  loading: boolean;
  /** Signed in, but Zenflows could not be reached to confirm it yet (retrying). */
  offline: boolean;
  isAuthenticationProcess: () => boolean;
  login: LoginFn;
  logout: LogoutFn;
  register: RegisterFn;
  keypair: KeypairFn;
  signup: SignupFn;
  sendEmailVerification: () => Promise<void>;
  /** Direct access to the SDK client */
  client: InterfacerClient | null;
}

/* Context */

export const AuthContext = createContext<AuthContextValue>({} as AuthContextValue);

/** Create the Interfacer client from environment variables */
function createClient() {
  return new InterfacerClient(
    createConfig({
      zenflowsUrl: process.env.NEXT_PUBLIC_ZENFLOWS_URL || "",
      zenflowsFileUrl: process.env.NEXT_PUBLIC_ZENFLOWS_FILE_URL || "",
      dppUrl: process.env.NEXT_PUBLIC_DPP_URL || "",
      feedbackUrl: process.env.NEXT_PUBLIC_FEEDBACK_URL || "",
      inbox: {
        send: process.env.NEXT_PUBLIC_INBOX_SEND || "",
        read: process.env.NEXT_PUBLIC_INBOX_READ || "",
        countUnread: process.env.NEXT_PUBLIC_INBOX_COUNT_UNREAD || "",
        setRead: process.env.NEXT_PUBLIC_INBOX_SET_READ || "",
      },
      walletUrl: process.env.NEXT_PUBLIC_WALLET || "",
      social: {
        personBase: process.env.NEXT_PUBLIC_SOCIAL_PERSON || "",
        economicResourceBase: process.env.NEXT_PUBLIC_SOCIAL_ECONOMIC_RESOURCE || "",
      },
      oshUrl: process.env.NEXT_PUBLIC_OSH || "",
      loshId: process.env.NEXT_PUBLIC_LOSH_ID || "",
      specs: {
        machine: process.env.NEXT_PUBLIC_SPEC_MACHINE || "",
        dpp: process.env.NEXT_PUBLIC_SPEC_DPP || "",
      },
    })
  );
}

export const AuthProvider = ({ children, publicPage = false }: any) => {
  const { getItem, setItem, removeItem, clear } = useStorage();
  const router = useRouter();

  const [authenticated, setAuthenticated] = useState<AuthContextValue["authenticated"]>(false);
  const [user, setUser] = useState<AuthContextValue["user"]>(null);
  const [loading, setLoading] = useState<AuthContextValue["loading"]>(true);
  const [offline, setOffline] = useState<AuthContextValue["offline"]>(false);
  const restoring = useRef<ReturnType<typeof restoreSession> | null>(null);
  const [client, setClient] = useState<InterfacerClient | null>(null);

  const isAuthenticationProcess = () => {
    const path = router.asPath;
    const paths = ["/sign_in", "/sign_up", "/sign_out", "/keyring_generation", "/verify_seed"];
    return paths.includes(path) || (!authenticated && path === "/");
  };

  // Initialize client
  useEffect(() => {
    const c = createClient();
    setClient(c);
    setFileUploadClient(c);
    return () => setFileUploadClient(null);
  }, []);

  // Restore session from localStorage
  useEffect(() => {
    if (!client) return;

    const privateKey = getItem("eddsaPrivateKey");
    const email = getItem("authEmail");

    if (Boolean(privateKey) && Boolean(email)) {
      setAuthenticated(true);
      clearInstanceVariablesCache();

      const publicKey = getItem("eddsaPublicKey");
      // The question "is this email + key somebody?" is asked unsigned, as the
      // SDK's login does; once pages show, everything else is signed.
      const verifier = createClient();

      const session = restoreSession({
        // verifyUser, not login: login writes to storage, also after a sign-out.
        verify: () => verifier.auth.verifyUser(email, publicKey),
        isCurrent: () => getItem("authEmail") === email && getItem("eddsaPrivateKey") === privateKey,
        onRestored: profile => {
          client.graphql.setSigningEnabled(true);
          setItem("authId", profile.id);
          setItem("authName", profile.name);
          setItem("authUsername", profile.username);
          setUser({
            id: profile.id,
            ulid: profile.id,
            email,
            user: profile.username,
            username: profile.username,
            name: profile.name,
            privateKey,
            publicKey: client.getPublicKey() || "",
            profileUrl: `/profile/${profile.id}`,
            note: profile.note || "",
            images: profile.image
              ? [
                  {
                    mimeType: profile.image.split(";")[0]?.replace("data:", "") || "image/jpeg",
                    bin: profile.image.split(",")[1] || "",
                  },
                ]
              : [],
            primaryLocation: profile.location
              ? {
                  id: profile.location.id || "",
                  name: profile.location.name,
                  mappableAddress: profile.location.address || "",
                  lat: profile.location.lat || 0,
                  long: profile.location.lng || 0,
                }
              : undefined,
            isVerified: profile.isVerified,
          });
          setAuthenticated(true);
          setOffline(false);
          setLoading(false);
        },
        onRejected: () => {
          SESSION_KEYS.forEach(removeItem);
          client.graphql.setSigningEnabled(false);
          setUser(null);
          setAuthenticated(false);
          setOffline(false);
          setLoading(false);
        },
        onOffline: () => {
          client.graphql.setSigningEnabled(true);
          // Who they were at the last sign-in, until Zenflows answers.
          const id = getItem("authId");
          const name = getItem("authName") || "";
          const username = getItem("authUsername") || "";
          if (id)
            setUser(
              current =>
                current ?? {
                  id,
                  ulid: id,
                  email,
                  user: username,
                  username,
                  name,
                  privateKey,
                  publicKey,
                  profileUrl: `/profile/${id}`,
                  note: "",
                  images: [],
                  isVerified: false,
                }
            );
          setAuthenticated(Boolean(id));
          setOffline(true);
          setLoading(false);
        },
      });
      restoring.current = session;
      window.addEventListener("online", session.retryNow);
      return () => {
        session.stop();
        window.removeEventListener("online", session.retryNow);
      };
    } else {
      if (!publicPage) {
        router.push("/sign_in");
        window.location.href = "/sign_in";
      }
      setLoading(false);
    }
  }, [client, publicPage]);

  const login: LoginFn = async ({ email }) => {
    if (authenticated || !client) return;
    restoring.current?.stop();

    const profile = await client.auth.login({ email });
    setOffline(false);
    setItem("authId", profile.id);
    setItem("authName", profile.name);
    setItem("authUsername", profile.username);
    setItem("authEmail", profile.email);
    setUser({
      id: profile.id,
      ulid: profile.id,
      email,
      user: profile.username,
      username: profile.username,
      name: profile.name,
      privateKey: getItem("eddsaPrivateKey") as string,
      publicKey: client.getPublicKey() || "",
      profileUrl: `/profile/${profile.id}`,
      note: profile.note || "",
      images: profile.image ? [{ mimeType: "image/jpeg", bin: profile.image.split(",")[1] || "" }] : [],
      primaryLocation: profile.location
        ? {
            id: profile.location.id || "",
            name: profile.location.name,
            mappableAddress: profile.location.address || "",
            lat: profile.location.lat || 0,
            long: profile.location.lng || 0,
          }
        : undefined,
      isVerified: profile.isVerified,
    });
    setAuthenticated(true);
  };

  const register: RegisterFn = async (email, firstRegistration) => {
    if (!client) return "Client not ready";
    try {
      const hmac = await client.auth.requestHmac(email, firstRegistration);
      return { keypairoomServer: hmac };
    } catch (error) {
      if (`${error}`.includes("email doesn't exists")) {
        return "email doesn't exists";
      } else if (`${error}`.includes("email exists")) {
        return "email has already been registered";
      } else {
        return "unknow error";
      }
    }
  };

  const keypair: KeypairFn = async props => {
    if (!client) return;
    const { question1, question2, question3, question4, question5, email, HMAC } = props;

    await client.auth.deriveKeys(
      {
        whereParentsMet: question1,
        nameFirstPet: question2,
        nameFirstTeacher: question3,
        whereHomeTown: question4,
        nameMotherMaid: question5,
      },
      email,
      HMAC
    );

    // Sync SDK store back to localStorage (the GUI's useStorage reads from localStorage)
    setItem("eddsaPrivateKey", client.store.getItem("eddsaPrivateKey") || "");
    setItem("ethereumPrivateKey", client.store.getItem("ethereumPrivateKey") || "");
    setItem("reflowPrivateKey", client.store.getItem("reflowPrivateKey") || "");
    setItem("bitcoinPrivateKey", client.store.getItem("bitcoinPrivateKey") || "");
    setItem("ecdhPrivateKey", client.store.getItem("ecdhPrivateKey") || "");
    setItem("seed", client.store.getItem("seed") || "");
    setItem("ecdhPublicKey", client.store.getItem("ecdhPublicKey") || "");
    setItem("bitcoinPublicKey", client.store.getItem("bitcoinPublicKey") || "");
    setItem("eddsaPublicKey", client.store.getItem("eddsaPublicKey") || "");
    setItem("reflowPublicKey", client.store.getItem("reflowPublicKey") || "");
    setItem("ethereumAddress", client.store.getItem("ethereumAddress") || "");
  };

  const signup: SignupFn = async props => {
    if (!client) throw new Error("Client not ready");
    await registerViaSignupApi(props, client.store);
    setItem("authId", client.store.getItem("authId") || "");
    setItem("authName", client.store.getItem("authName") || "");
    setItem("authUsername", client.store.getItem("authUsername") || "");
    setItem("authEmail", client.store.getItem("authEmail") || "");
  };

  const logout: LogoutFn = (redirect = "/sign_in") => {
    restoring.current?.stop();
    setOffline(false);
    if (client) client.auth.logout();
    clear();
    clearInstanceVariablesCache();
    setUser(null);
    setAuthenticated(false);
    router.push(redirect);
  };

  /* Email verification */

  const EMAIL_TEMPLATES: Record<string, EmailTemplate> = {
    "https://interfacer.dyne.org": EmailTemplate.InterfacerDeployment,
    "https://interfacer-gui-staging.dyne.org": EmailTemplate.InterfacerStaging,
    "http://localhost:3000": EmailTemplate.InterfacerTesting,
    "https://beta.interfacer.dyne.org": EmailTemplate.InterfacerBeta,
  };

  function getEmailTemplate() {
    if (typeof window !== "undefined" && window.location.origin)
      return EMAIL_TEMPLATES[window.location.origin] || EmailTemplate.InterfacerSelf;
    else return EmailTemplate.InterfacerTesting;
  }

  async function sendEmailVerification() {
    if (!client) return;
    await client.auth.sendEmailVerification();
  }

  //

  return (
    <AuthContext.Provider
      value={{
        authenticated,
        user,
        loading,
        offline,
        logout,
        login,
        isAuthenticationProcess,
        register,
        signup,
        keypair,
        sendEmailVerification,
        client,
      }}
    >
      {loading ? <div>Loading...</div> : children}
    </AuthContext.Provider>
  );
};
