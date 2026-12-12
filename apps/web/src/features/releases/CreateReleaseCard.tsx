import { tr } from "@/i18n/releases";
import { useState } from "react";
import { PlusIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export type ReleaseInput = { version: string; dist: string; commitSha: string };

/**
 * Registering a release is idempotent: the parent selects the existing release when the same
 * version and dist were registered before. Remount with a new `key` to apply a new prefill.
 */
export function CreateReleaseCard({
  initialVersion = "",
  initialDist = "",
  hint,
  pending,
  error,
  onCreate,
  onCancel,
}: {
  initialVersion?: string;
  initialDist?: string;
  hint?: string;
  pending: boolean;
  error?: string;
  onCreate: (input: ReleaseInput) => Promise<unknown> | void;
  /** Closes the form without registering. */
  onCancel?: () => void;
}) {
  const [version, setVersion] = useState(initialVersion);
  const [dist, setDist] = useState(initialDist);
  const [commitSha, setCommitSha] = useState("");
  return (
    <Card>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const input = {
            version: version.trim(),
            dist: dist.trim(),
            commitSha: commitSha.trim(),
          };
          if (!input.version) return;
          void Promise.resolve(onCreate(input)).then(
            () => setCommitSha(""),
            () => undefined,
          );
        }}
      >
        <CardHeader>
          <CardTitle>{tr("登记版本")}</CardTitle>
          <CardDescription>
            {tr("release 与 dist 必须和 SDK 上报的完全一致；重复登记会直接选中已有版本。")}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 pt-(--card-spacing)">
          {hint ? (
            <Alert variant="info">
              <AlertDescription>{hint}</AlertDescription>
            </Alert>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field>
              <FieldLabel htmlFor="release-version">Release *</FieldLabel>
              <Input
                id="release-version"
                required
                autoFocus
                name="version"
                maxLength={128}
                placeholder="web@2026.09.03"
                value={version}
                onChange={(event) => setVersion(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="release-dist">Dist</FieldLabel>
              <Input
                id="release-dist"
                name="dist"
                maxLength={64}
                placeholder={tr("留空表示默认")}
                value={dist}
                onChange={(event) => setDist(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="release-commit-sha">Commit SHA</FieldLabel>
              <Input
                id="release-commit-sha"
                name="commitSha"
                maxLength={64}
                placeholder="a1b2c3d"
                value={commitSha}
                onChange={(event) => setCommitSha(event.target.value)}
              />
            </Field>
          </div>
          {error ? (
            <p className="text-sm text-error" role="alert">
              {error}
            </p>
          ) : null}
        </CardContent>
        <CardFooter className="mt-(--card-spacing) justify-end gap-2">
          {onCancel ? (
            <Button type="button" variant="ghost" onClick={onCancel}>
              {tr("取消")}
            </Button>
          ) : null}
          <Button type="submit" disabled={pending || !version.trim()}>
            <PlusIcon />
            {pending ? tr("登记中…") : tr("登记")}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
