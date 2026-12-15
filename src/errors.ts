import { Data } from "effect";

const describeCause = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/**
 * Any synchronous failure constructing a resource (bad args, provider
 * validation, etc.), or a failure resolving an Output's promise.
 *
 * Tagged `"PulumiError"`, so it can be matched by tag rather than by
 * `instanceof`:
 *
 * @example
 * ```ts
 * program.pipe(
 *   Effect.catchTag("PulumiError", (e) => Effect.logError(e.message))
 * );
 * ```
 */
export class PulumiError extends Data.TaggedError("PulumiError")<{
  /** The original thrown value or rejection reason, unwrapped and unmodified.
   * Not necessarily an `Error`. */
  readonly cause: unknown;
  /** Set when a wrapped resource constructor threw: the Pulumi type token
   * (e.g. `"aws:s3/bucket:Bucket"`), or the class name for a component. */
  readonly resourceType?: string;
  /** Set alongside `resourceType`: the name the resource was given. */
  readonly resourceName?: string;
}> {
  /** Derived so anything reading `.message` - plain logging, test failure
   * output, non-Effect error handling - sees the underlying failure instead
   * of an empty string. Prefixed with the resource when known. */
  get message(): string {
    const cause = describeCause(this.cause);
    return this.resourceType === undefined
      ? cause
      : `${this.resourceType} "${this.resourceName}": ${cause}`;
  }
}

/**
 * Failure from an Automation API lifecycle call (up/preview/destroy/select).
 *
 * `stage` says which call failed, which matters most in the composite
 * operations: a failed `deploy` could have died selecting the stack, applying
 * config, or running the update, and the three want different responses.
 *
 * @example
 * ```ts
 * deploy(opts).pipe(
 *   Effect.catchTag("AutomationError", (e) =>
 *     e.stage === "createOrSelectStack"
 *       ? Effect.fail(new BackendUnreachable())
 *       : Effect.logError(e.message)
 *   )
 * );
 * ```
 */
export class AutomationError extends Data.TaggedError("AutomationError")<{
  /** Which Automation API call failed. Named for the wrapper that raised it,
   * so `deploy`'s failures still report the underlying stage. */
  readonly stage:
    | "createOrSelectStack"
    | "setConfig"
    | "up"
    | "preview"
    | "refresh"
    | "outputs"
    | "destroy"
    | "removeStack";
  /** The rejection reason from the Automation API. For a failed update this is
   * usually a `CommandError` carrying the CLI's stdout and stderr. */
  readonly cause: unknown;
}> {
  /** `"<stage> failed: <cause>"` - the stage is included because the cause
   * alone rarely says which operation produced it. */
  get message(): string {
    return `${this.stage} failed: ${describeCause(this.cause)}`;
  }
}

/** A config value was missing (from a `require*` reader) or failed to decode
 * against its schema. `key` is fully qualified, e.g. `"my-project:port"`. */
export class ConfigError extends Data.TaggedError("ConfigError")<{
  readonly key: string;
  readonly reason: "missing" | "invalid";
  readonly cause?: unknown;
}> {
  get message(): string {
    const base = `config "${this.key}" is ${this.reason}`;
    return this.cause === undefined
      ? base
      : `${base}: ${describeCause(this.cause)}`;
  }
}
