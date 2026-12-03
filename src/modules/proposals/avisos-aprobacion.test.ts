import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const notify = vi.fn(async () => undefined);
const notifyByRoles = vi.fn(async () => undefined);
vi.mock("@/modules/notifications/notifier", () => ({ notify, notifyByRoles }));

const {
  avisarPropuestaPendiente,
  avisarPropuestaResuelta,
  textoAvisoResuelta,
  ROLES_APRUEBAN_PROPUESTAS,
} = await import("./avisos-aprobacion");

const ID = "11111111-2222-3333-4444-555555555555";

describe("avisos de aprobación de propuestas (B2)", () => {
  beforeEach(() => {
    notify.mockClear();
    notifyByRoles.mockClear();
  });

  it("pendiente: avisa a admin y director comercial con enlace a la propuesta", async () => {
    await avisarPropuestaPendiente("emp", ID, "P-2026-0007");
    expect(notifyByRoles).toHaveBeenCalledTimes(1);
    const [empresa, roles, payload] = notifyByRoles.mock.calls[0] as unknown as [string, string[], Record<string, unknown>];
    expect(empresa).toBe("emp");
    expect(roles).toEqual([...ROLES_APRUEBAN_PROPUESTAS]);
    expect(payload).toMatchObject({
      kind: "proposal.pending_approval",
      subject_type: "proposal",
      subject_id: ID,
      action_url: `/propuestas/${ID}`,
    });
    expect(String(payload.title)).toContain("P-2026-0007");
  });

  it("aprobada o rechazada: avisa al comercial que la creó", async () => {
    await avisarPropuestaResuelta({
      companyId: "emp",
      proposalId: ID,
      referencia: null,
      creadaPor: "comercial",
      actorId: "admin",
      resultado: "aprobada",
    });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]?.[0 as never]).toMatchObject({
      recipient_user_id: "comercial",
      kind: "proposal.approved",
      action_url: `/propuestas/${ID}`,
    });
  });

  it("no avisa si la resuelve quien la creó o si no hay creador", async () => {
    await avisarPropuestaResuelta({
      companyId: "emp",
      proposalId: ID,
      referencia: null,
      creadaPor: "admin",
      actorId: "admin",
      resultado: "rechazada",
    });
    await avisarPropuestaResuelta({
      companyId: "emp",
      proposalId: ID,
      referencia: null,
      creadaPor: null,
      actorId: "admin",
      resultado: "aprobada",
    });
    expect(notify).not.toHaveBeenCalled();
  });

  it("un fallo del aviso no tumba el flujo", async () => {
    notifyByRoles.mockRejectedValueOnce(new Error("caído"));
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(avisarPropuestaPendiente("emp", ID, null)).resolves.toBeUndefined();
    err.mockRestore();
  });

  it("el rechazo incluye el motivo", () => {
    expect(textoAvisoResuelta("rechazada", "P-1", ID, "muy barato").body).toContain("muy barato");
    expect(textoAvisoResuelta("aprobada", null, ID).title).toContain(`#${ID.slice(0, 8)}`);
  });
});
