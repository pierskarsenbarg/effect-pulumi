import * as pulumi from "@pulumi/pulumi";
import { Effect, Schema } from "effect";
import { ConfigError } from "./errors.js";

/** A schema that decodes a raw config string - e.g. `Schema.FiniteFromString`,
 * or `Schema.fromJsonString(...)` for structured values. */
export type ConfigSchema<A> = Schema.Codec<A, string>;

/** Options shared by every config reader. */
export interface ConfigOptions {
  /** Config namespace, as for `new pulumi.Config(name)`. Defaults to the
   * current project. */
  readonly namespace?: string;
}

const read = (key: string, opts?: ConfigOptions) => {
  const config = new pulumi.Config(opts?.namespace);
  return { fullKey: `${config.name}:${key}`, raw: config.get(key) };
};

const decode = <A>(
  fullKey: string,
  raw: string,
  schema: ConfigSchema<A> | undefined
): Effect.Effect<A, ConfigError> =>
  schema
    ? Effect.mapError(
        Schema.decodeUnknownEffect(schema)(raw),
        (cause) => new ConfigError({ key: fullKey, reason: "invalid", cause })
      )
    : Effect.succeed(raw as A);

const required = <A>(
  key: string,
  schema: ConfigSchema<A> | undefined,
  opts: ConfigOptions | undefined
): Effect.Effect<A, ConfigError> =>
  Effect.suspend(() => {
    const { fullKey, raw } = read(key, opts);
    return raw === undefined
      ? Effect.fail(new ConfigError({ key: fullKey, reason: "missing" }))
      : decode(fullKey, raw, schema);
  });

const optional = <A>(
  key: string,
  schema: ConfigSchema<A> | undefined,
  opts: ConfigOptions | undefined
): Effect.Effect<A | undefined, ConfigError> =>
  Effect.suspend(() => {
    const { fullKey, raw } = read(key, opts);
    return raw === undefined
      ? Effect.succeed(undefined)
      : decode(fullKey, raw, schema);
  });

/**
 * Read an optional config value, decoding it with `schema` when given.
 *
 * A missing key yields `undefined`, as `pulumi.Config.get` does; a present
 * value that doesn't match the schema fails with `ConfigError` (`"invalid"`).
 *
 * @example
 * ```ts
 * const port = yield* getConfig("port", Schema.FiniteFromString); // number | undefined
 * ```
 */
export function getConfig(
  key: string,
  schema?: undefined,
  opts?: ConfigOptions
): Effect.Effect<string | undefined, ConfigError>;
export function getConfig<A>(
  key: string,
  schema: ConfigSchema<A>,
  opts?: ConfigOptions
): Effect.Effect<A | undefined, ConfigError>;
export function getConfig<A>(
  key: string,
  schema?: ConfigSchema<A>,
  opts?: ConfigOptions
): Effect.Effect<A | undefined, ConfigError> {
  return optional(key, schema, opts);
}

/**
 * Read a required config value. Fails with `ConfigError` - `"missing"` if the
 * key is unset, `"invalid"` if it doesn't match `schema`.
 */
export function requireConfig(
  key: string,
  schema?: undefined,
  opts?: ConfigOptions
): Effect.Effect<string, ConfigError>;
export function requireConfig<A>(
  key: string,
  schema: ConfigSchema<A>,
  opts?: ConfigOptions
): Effect.Effect<A, ConfigError>;
export function requireConfig<A>(
  key: string,
  schema?: ConfigSchema<A>,
  opts?: ConfigOptions
): Effect.Effect<A, ConfigError> {
  return required(key, schema, opts);
}

/**
 * {@link getConfig} for secrets: the decoded value comes back as a secret
 * `Output`, so it stays encrypted in state.
 */
export function getSecret(
  key: string,
  schema?: undefined,
  opts?: ConfigOptions
): Effect.Effect<pulumi.Output<string> | undefined, ConfigError>;
export function getSecret<A>(
  key: string,
  schema: ConfigSchema<A>,
  opts?: ConfigOptions
): Effect.Effect<pulumi.Output<A> | undefined, ConfigError>;
export function getSecret<A>(
  key: string,
  schema?: ConfigSchema<A>,
  opts?: ConfigOptions
): Effect.Effect<pulumi.Output<A> | undefined, ConfigError> {
  return Effect.map(optional(key, schema, opts), (value) =>
    value === undefined ? undefined : (pulumi.secret(value) as pulumi.Output<A>)
  );
}

/**
 * {@link requireConfig} for secrets: the decoded value comes back as a secret
 * `Output`, so it stays encrypted in state.
 */
export function requireSecret(
  key: string,
  schema?: undefined,
  opts?: ConfigOptions
): Effect.Effect<pulumi.Output<string>, ConfigError>;
export function requireSecret<A>(
  key: string,
  schema: ConfigSchema<A>,
  opts?: ConfigOptions
): Effect.Effect<pulumi.Output<A>, ConfigError>;
export function requireSecret<A>(
  key: string,
  schema?: ConfigSchema<A>,
  opts?: ConfigOptions
): Effect.Effect<pulumi.Output<A>, ConfigError> {
  return Effect.map(
    required(key, schema, opts),
    (value) => pulumi.secret(value) as pulumi.Output<A>
  );
}
