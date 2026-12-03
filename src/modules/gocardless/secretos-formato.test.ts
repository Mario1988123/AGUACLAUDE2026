import { describe, expect, it } from "vitest";
import { esSecretoCifrado } from "./secretos-formato";

describe("esSecretoCifrado", () => {
  it("reconoce el formato de encryptSecret", () => {
    expect(esSecretoCifrado("v1:AAAAAAAAAAAAAAAA:BBBBBBBBBBBBBBBBBBBBBB==:Q2lmcmFkbw==")).toBe(true);
  });
  it("un token de GoCardless en claro no lo es", () => {
    expect(esSecretoCifrado("sandbox_AbCdEf1234567890-xyz")).toBe(false);
    expect(esSecretoCifrado("live_AbCdEf1234567890")).toBe(false);
    expect(esSecretoCifrado(null)).toBe(false);
    expect(esSecretoCifrado("")).toBe(false);
  });
});
