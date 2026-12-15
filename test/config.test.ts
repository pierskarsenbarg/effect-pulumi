import { describe, expect } from "vitest";
import { it } from "@effect/vitest";
import * as pulumi from "@pulumi/pulumi";
import { Effect, Exit, Schema } from "effect";
import {
  ConfigError,
  fromOutput,
  getConfig,
  getSecret,
  requireConfig,
  requireSecret,
} from "../src/index.js";

pulumi.runtime.setMocks(
  {
    newResource: (args: pulumi.runtime.MockResourceArgs) => ({
      id: `${args.name}-id`,
      state: args.inputs,
    }),
    call: (args: pulumi.runtime.MockCallArgs) => args.inputs,
  },
  "config-test"
);

pulumi.runtime.setConfig("config-test:name", "web");
pulumi.runtime.setConfig("config-test:port", "8080");
pulumi.runtime.setConfig("config-test:badPort", "eighty");
pulumi.runtime.setConfig("config-test:tags", '{"env":"dev"}');
pulumi.runtime.setConfig("other:region", "eu-west-1");

const Tags = Schema.fromJsonString(Schema.Struct({ env: Schema.String }));

const expectConfigError = <A>(
  exit: Exit.Exit<A, ConfigError>,
  key: string,
  reason: ConfigError["reason"]
) => {
  expect(Exit.isFailure(exit)).toBe(true);
  if (Exit.isFailure(exit)) {
    const error = exit.cause.reasons[0];
    expect(error?._tag).toBe("Fail");
    if (error?._tag === "Fail") {
      expect(error.error).toBeInstanceOf(ConfigError);
      expect(error.error.key).toBe(key);
      expect(error.error.reason).toBe(reason);
    }
  }
};

describe("getConfig", () => {
  it.effect("returns the raw string without a schema", () =>
    Effect.gen(function* () {
      const name: string | undefined = yield* getConfig("name");
      expect(name).toBe("web");
    })
  );

  it.effect("returns undefined for a missing key", () =>
    Effect.gen(function* () {
      expect(yield* getConfig("absent")).toBeUndefined();
      expect(
        yield* getConfig("absent", Schema.FiniteFromString)
      ).toBeUndefined();
    })
  );

  it.effect("decodes with a schema", () =>
    Effect.gen(function* () {
      const port: number | undefined = yield* getConfig(
        "port",
        Schema.FiniteFromString
      );
      expect(port).toBe(8080);
      expect(yield* getConfig("tags", Tags)).toEqual({ env: "dev" });
    })
  );

  it.effect("fails as invalid when the value doesn't decode", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        getConfig("badPort", Schema.FiniteFromString)
      );
      expectConfigError(exit, "config-test:badPort", "invalid");
    })
  );

  it.effect("reads from another namespace", () =>
    Effect.gen(function* () {
      expect(
        yield* getConfig("region", undefined, { namespace: "other" })
      ).toBe("eu-west-1");
    })
  );
});

describe("requireConfig", () => {
  it.effect("returns the decoded value", () =>
    Effect.gen(function* () {
      const port: number = yield* requireConfig(
        "port",
        Schema.FiniteFromString
      );
      expect(port).toBe(8080);
    })
  );

  it.effect("fails as missing when the key is unset", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(requireConfig("absent"));
      expectConfigError(exit, "config-test:absent", "missing");
    })
  );

  it.effect("fails as invalid when the value doesn't decode", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        requireConfig("badPort", Schema.FiniteFromString)
      );
      expectConfigError(exit, "config-test:badPort", "invalid");
    })
  );
});

const isSecret = (output: pulumi.Output<unknown>) =>
  Effect.promise(
    () => (output as unknown as { isSecret: Promise<boolean> }).isSecret
  );

describe("getSecret / requireSecret", () => {
  it.effect("wrap the decoded value as a secret Output", () =>
    Effect.gen(function* () {
      const optional = yield* getSecret("port", Schema.FiniteFromString);
      expect(optional).toBeDefined();
      if (optional) {
        expect(yield* isSecret(optional)).toBe(true);
        expect(yield* fromOutput(optional)).toBe(8080);
      }

      const req: pulumi.Output<string> = yield* requireSecret("name");
      expect(yield* isSecret(req)).toBe(true);
      expect(yield* fromOutput(req)).toBe("web");
    })
  );

  it.effect("getSecret returns undefined for a missing key", () =>
    Effect.gen(function* () {
      expect(yield* getSecret("absent")).toBeUndefined();
    })
  );

  it.effect("requireSecret fails as missing when the key is unset", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(requireSecret("absent"));
      expectConfigError(exit, "config-test:absent", "missing");
    })
  );

  it.effect("fail as invalid when the value doesn't decode", () =>
    Effect.gen(function* () {
      expectConfigError(
        yield* Effect.exit(getSecret("badPort", Schema.FiniteFromString)),
        "config-test:badPort",
        "invalid"
      );
      expectConfigError(
        yield* Effect.exit(requireSecret("badPort", Schema.FiniteFromString)),
        "config-test:badPort",
        "invalid"
      );
    })
  );
});

describe("ConfigError", () => {
  it("names the key and reason in its message", () => {
    expect(new ConfigError({ key: "p:port", reason: "missing" }).message).toBe(
      'config "p:port" is missing'
    );
    expect(
      new ConfigError({
        key: "p:port",
        reason: "invalid",
        cause: new Error("bad"),
      }).message
    ).toBe('config "p:port" is invalid: bad');
  });
});
