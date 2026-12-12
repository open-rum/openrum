import { tr } from "@/i18n/admin";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { useReauthenticationCredentials } from "./useReauthenticationCredentials";

export function ReauthenticationFields({
  fields,
  invalid,
  disabled,
  autoFocus,
  description,
}: {
  fields: ReturnType<typeof useReauthenticationCredentials>["fields"];
  invalid: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  description?: string;
}) {
  const id = useId();
  return (
    <FieldGroup>
      {fields.ldap ? (
        <Field data-invalid={invalid}>
          <FieldLabel htmlFor={`${id}-username`}>{tr("LDAP 账号")}</FieldLabel>
          <Input
            id={`${id}-username`}
            autoComplete="username"
            maxLength={320}
            value={fields.username}
            onChange={(event) => fields.setUsername(event.target.value)}
            aria-invalid={invalid}
            disabled={disabled}
            autoFocus={autoFocus}
          />
        </Field>
      ) : null}
      <Field data-invalid={invalid}>
        <FieldLabel htmlFor={`${id}-password`}>
          {fields.ldap ? tr("LDAP 密码") : tr("当前密码")}
        </FieldLabel>
        <Input
          id={`${id}-password`}
          type="password"
          autoComplete="current-password"
          maxLength={1024}
          value={fields.password}
          onChange={(event) => fields.setPassword(event.target.value)}
          aria-invalid={invalid}
          disabled={disabled}
          autoFocus={autoFocus && !fields.ldap}
        />
        {description ? <FieldDescription>{description}</FieldDescription> : null}
      </Field>
      {fields.canSwitch ? (
        <Button
          type="button"
          size="sm"
          variant="link"
          disabled={disabled}
          onClick={fields.switchMethod}
        >
          {fields.ldap ? tr("使用 OpenRUM 密码验证") : tr("使用 LDAP 验证")}
        </Button>
      ) : null}
    </FieldGroup>
  );
}
