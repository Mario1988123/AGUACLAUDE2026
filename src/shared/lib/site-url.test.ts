import { describe, expect, it } from "vitest";
import { URL_CRM_PRODUCCION, urlBaseCorreosAuth } from "./site-url";

describe("urlBaseCorreosAuth", () => {
  it("en local deja localhost", () => {
    expect(urlBaseCorreosAuth("http://localhost:3000")).toBe("http://localhost:3000");
  });
  it("fuera de local siempre el dominio del CRM", () => {
    expect(urlBaseCorreosAuth("https://aguaclaude2026-vercomi.vercel.app")).toBe(URL_CRM_PRODUCCION);
    expect(urlBaseCorreosAuth("capacitor://localhost-no")).toBe(URL_CRM_PRODUCCION);
    expect(urlBaseCorreosAuth("https://crm.hidromanager.es")).toBe(URL_CRM_PRODUCCION);
    expect(urlBaseCorreosAuth("basura")).toBe(URL_CRM_PRODUCCION);
  });
});
