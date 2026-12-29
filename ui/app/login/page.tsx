import { signIn } from "@/auth";
import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import {
  Button,
  Form,
  InlineNotification,
  PasswordInput,
  TextInput,
  Theme,
  Tile,
} from "@carbon/react";
import { ClearSessionState } from "@/components/layout/ClearSessionState";
import { LanguageSwitcher } from "@/components/layout/LanguageSwitcher";
import styles from "./login.module.scss";

interface LoginPageProps {
  searchParams: Promise<{ error?: string; callbackUrl?: string }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const { error, callbackUrl } = await searchParams;
  const t = await getTranslations("login");

  async function handleSignIn(formData: FormData) {
    "use server";
    const username = formData.get("username") as string;
    const password = formData.get("password") as string;
    const destination = (formData.get("callbackUrl") as string) || "/";
    try {
      await signIn("credentials", { username, password, redirectTo: destination });
    } catch (err) {
      if (err instanceof AuthError) {
        redirect(
          `/login?error=CredentialsSignin&callbackUrl=${encodeURIComponent(destination)}`
        );
      }
      throw err;
    }
  }

  return (
    <Theme theme="white">
      <div className={styles.page}>
        <ClearSessionState />
        <div className={styles.languageSwitcher}>
          <LanguageSwitcher />
        </div>
        <Tile className={styles.tile}>
          <h1 className={`cds--productive-heading-03 ${styles.heading}`}>
            {t("title")}
          </h1>
          <p className={styles.description}>{t("description")}</p>
          <Form action={handleSignIn} className={styles.form}>
            <input type="hidden" name="callbackUrl" value={callbackUrl ?? "/"} />

            {error === "CredentialsSignin" && (
              <InlineNotification
                kind="error"
                title={t("invalidCredentials")}
                lowContrast
                hideCloseButton
              />
            )}

            <TextInput
              id="username"
              name="username"
              labelText={t("username")}
              type="text"
              autoComplete="username"
              required
            />

            <PasswordInput
              id="password"
              name="password"
              labelText={t("password")}
              autoComplete="current-password"
              required
            />

            <div className={styles.submitButton}>
              <Button type="submit" kind="primary">
                {t("submit")}
              </Button>
            </div>
          </Form>
        </Tile>
      </div>
    </Theme>
  );
}
