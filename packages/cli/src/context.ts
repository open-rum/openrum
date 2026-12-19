import type {
  OpenRUMDSYMOptions,
  OpenRUMProGuardOptions,
  OpenRUMSourceMapOptions,
  SourceMapUploadResult,
} from "@openrum/sourcemap";

/** Everything the commands touch outside their own logic, so tests can replace it. */
export type Context = {
  env: Record<string, string | undefined>;
  cwd: string;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  upload: (options: OpenRUMSourceMapOptions) => Promise<SourceMapUploadResult>;
  uploadProGuard?: (options: OpenRUMProGuardOptions) => Promise<SourceMapUploadResult>;
  uploadDSYM?: (options: OpenRUMDSYMOptions) => Promise<SourceMapUploadResult>;
  /** Runs the Go development-stack tool from the repository root; resolves to its exit code. */
  forward: (root: string, args: string[]) => Promise<number>;
};
