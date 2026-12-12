import { tr } from "@/i18n";
import { MailIcon } from "lucide-react";
import { Toggle } from "@/components/ui/toggle";
import type { AuthMethod } from "@/lib/auth/providers";
import { ProviderIcon } from "./ProviderIcon";

export function AuthCredentialMethods({
  directories,
  selectedDirectoryId,
  disabled,
  onSelect,
}: {
  directories: readonly Pick<AuthMethod, "id" | "label">[];
  selectedDirectoryId: string | null;
  disabled: boolean;
  onSelect: (directoryId: string | null) => void;
}) {
  if (!directories.length) return null;

  return (
    <div role="group" aria-label={tr("登录方式")} className="mb-5 grid grid-cols-2 gap-2.5">
      {[{ id: null, label: tr("邮箱密码") }, ...directories].map((method) => (
        <Toggle
          key={method.id === null ? "email" : `ldap:${method.id}`}
          type="button"
          variant="selection"
          size="lg"
          className="h-11 min-w-0 gap-2 bg-base-100 shadow-none data-[state=on]:font-semibold"
          pressed={method.id === selectedDirectoryId}
          disabled={disabled}
          onPressedChange={(pressed) => {
            if (pressed) onSelect(method.id);
          }}
        >
          {method.id === null ? <MailIcon aria-hidden="true" /> : <ProviderIcon kind="ldap" />}
          <span className="truncate">{method.label}</span>
        </Toggle>
      ))}
    </div>
  );
}
