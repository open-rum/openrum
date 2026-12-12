import { tr } from "@/i18n/admin";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ReauthenticationCredentials } from "@/lib/api/admin";
import { HTTPError, sessionQueryOptions } from "@/lib/auth/session";

export function useReauthenticationCredentials(open: boolean) {
  const { data: user } = useQuery({ ...sessionQueryOptions(), enabled: open });
  const [useLocal, setUseLocal] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const hasLDAP = Boolean(user?.ldapReauthentication);
  const ldap = hasLDAP && !useLocal;
  const credentials: ReauthenticationCredentials | null = !password
    ? null
    : ldap
      ? username.trim()
        ? { ldap: { username: username.trim(), password } }
        : null
      : { currentPassword: password };

  function clear() {
    setUsername("");
    setPassword("");
  }

  return {
    credentials,
    reset: () => {
      clear();
      setUseLocal(false);
    },
    fields: {
      ldap,
      canSwitch: hasLDAP && Boolean(user?.hasPassword),
      username,
      password,
      setUsername,
      setPassword,
      switchMethod: () => {
        clear();
        setUseLocal(!useLocal);
      },
    },
  };
}

export function reauthenticationErrorMessage(error: Error, ldap: boolean) {
  if (error instanceof HTTPError) {
    if (error.code === "REAUTHENTICATION_FAILED") {
      return ldap
        ? tr("LDAP 验证失败，请输入当前账号绑定的目录凭证。")
        : tr("OpenRUM 密码不正确。");
    }
    if (error.code === "REAUTHENTICATION_PROVIDER_UNAVAILABLE")
      return tr("目录服务暂不可用，请稍后重试。");
    if (error.code === "REAUTHENTICATION_RATE_LIMITED") return tr("验证尝试次数过多，请稍后重试。");
  }
  return error.message;
}
