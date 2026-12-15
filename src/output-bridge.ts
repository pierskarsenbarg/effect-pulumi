import * as pulumi from "@pulumi/pulumi";
import { Effect, Option } from "effect";
import { PulumiError } from "./errors.js";

/** `Output.promise()` is how the Pulumi runtime itself gets a settled value out
 * of an Output, but it is not part of the public `Output<T>` surface. */
interface PromisableOutput<T> {
  promise(withUnknowns?: boolean): Promise<T>;
  /** Also internal. A resource output that doesn't exist yet during preview
   * has `isKnown` false and a plain `undefined` value - not the sentinel. */
  readonly isKnown: Promise<boolean>;
}

/** Pulumi derives `isKnown`, `isSecret` and `allResources` from the value's
 * promise, so when the value rejects they reject too - unobserved, which
 * surfaces as unhandled rejections even though the caller gets a
 * `PulumiError`. Mark them handled before reading. */
const internalOf = <T>(output: pulumi.Output<T>): PromisableOutput<T> => {
  const fields = output as unknown as Record<string, unknown>;
  for (const key of ["isKnown", "isSecret", "allResources"]) {
    const derived = fields[key];
    if (derived instanceof Promise) derived.catch(() => {});
  }
  return output as unknown as PromisableOutput<T>;
};

/**
 * Lift a single Output into an Effect.
 *
 * `withUnknowns: true` matters during `pulumi preview`, where a not-yet-created
 * resource's outputs have no value: it resolves to Pulumi's unknown sentinel
 * instead of throwing, so a program that reads outputs still previews cleanly.
 *
 * @param output - The Output to resolve.
 * @returns An Effect yielding the settled value, failing with
 * {@link PulumiError} if the underlying promise rejects.
 *
 * @example
 * ```ts
 * const bucket = yield* eaws.s3.Bucket("assets", {});
 * const id = yield* fromOutput(bucket.id); // string
 * ```
 *
 * @remarks Reading an Output only makes sense inside a running Pulumi program.
 * During `preview` the value may be `undefined` or the unknown sentinel,
 * so don't branch on it to decide what to create - or use
 * {@link fromOutputOption}, which makes that case explicit.
 */
export const fromOutput = <T>(
  output: pulumi.Output<T>
): Effect.Effect<T, PulumiError> =>
  Effect.tryPromise({
    try: () => internalOf(output).promise(true),
    catch: (cause) => new PulumiError({ cause }),
  });

/**
 * Lift a record of Outputs into a single Effect of the resolved record - use
 * this right after constructing a resource to grab several fields at once.
 *
 * Resolves them together via `pulumi.all`, so it costs one await rather than
 * one per field.
 *
 * @param outputs - A record whose values are all Outputs. Interfaces work as
 * well as object literals; the constraint is self-referential rather than
 * `Record<string, Output<any>>` precisely so interface-typed bags are accepted.
 * @returns An Effect yielding the same record with each value unwrapped.
 *
 * @example
 * ```ts
 * const bucket = yield* eaws.s3.Bucket("assets", {});
 * const { id, arn } = yield* fromOutputs({ id: bucket.id, arn: bucket.arn });
 * ```
 */
export const fromOutputs = <T extends { [K in keyof T]: pulumi.Output<any> }>(
  outputs: T
): Effect.Effect<{ [K in keyof T]: pulumi.Unwrap<T[K]> }, PulumiError> =>
  fromOutput(pulumi.all(outputs) as pulumi.Output<any>);

const known = <T>(value: T): Option.Option<T> =>
  pulumi.containsUnknowns(value) ? Option.none() : Option.some(value);

/**
 * {@link fromOutput} for code that may run during `preview`: `None` when the
 * value is not yet known (or contains an unknown anywhere inside it), instead
 * of Pulumi's unknown sentinel typed as `T`.
 *
 * @example
 * ```ts
 * const ip = yield* fromOutputOption(server.publicIp);
 * if (Option.isSome(ip)) yield* Effect.log(`server at ${ip.value}`);
 * ```
 */
export const fromOutputOption = <T>(
  output: pulumi.Output<T>
): Effect.Effect<Option.Option<T>, PulumiError> =>
  Effect.tryPromise({
    try: async () => {
      const internal = internalOf(output);
      const [value, isKnown] = await Promise.all([
        internal.promise(true),
        internal.isKnown,
      ]);
      return isKnown ? known(value) : Option.none<T>();
    },
    catch: (cause) => new PulumiError({ cause }),
  });

/**
 * {@link fromOutputs} with each field as its own `Option`: during `preview`,
 * fields that are already known stay usable and only the unknown ones are
 * `None`.
 *
 * @example
 * ```ts
 * const { id, arn } = yield* fromOutputsOption({ id: bucket.id, arn: bucket.arn });
 * ```
 */
export const fromOutputsOption = <
  T extends { [K in keyof T]: pulumi.Output<any> },
>(
  outputs: T
): Effect.Effect<
  { [K in keyof T]: Option.Option<pulumi.Unwrap<T[K]>> },
  PulumiError
> =>
  Effect.map(fromOutputs(outputs), (resolved) => {
    // pulumi.all keeps known fields and marks only unknown ones, but guard
    // against the whole record coming back as the sentinel.
    const record = pulumi.isUnknown(resolved)
      ? ({} as Record<string, unknown>)
      : (resolved as Record<string, unknown>);
    return Object.fromEntries(
      Object.keys(outputs).map((key) => [
        key,
        key in record ? known(record[key]) : Option.none(),
      ])
    ) as { [K in keyof T]: Option.Option<pulumi.Unwrap<T[K]>> };
  });
