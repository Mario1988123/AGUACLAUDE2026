import { describe, expect, it } from "vitest";
import { claseVista, vistaDesdeCookie } from "./vista-dispositivo";

describe("vista del dispositivo", () => {
  it("cookie ausente o rara → automática", () => {
    expect(vistaDesdeCookie(undefined)).toBe("auto");
    expect(vistaDesdeCookie("")).toBe("auto");
    expect(vistaDesdeCookie("AS")).toBe("auto");
  });

  it("lee as y default", () => {
    expect(vistaDesdeCookie("as")).toBe("as");
    expect(vistaDesdeCookie("default")).toBe("default");
  });

  it("solo pone clase si hay menú táctil", () => {
    expect(claseVista("as", false)).toBe("");
    expect(claseVista("as", true)).toBe("vista-as");
    expect(claseVista("default", true)).toBe("vista-clasica");
    expect(claseVista("auto", true)).toBe("");
  });
});
