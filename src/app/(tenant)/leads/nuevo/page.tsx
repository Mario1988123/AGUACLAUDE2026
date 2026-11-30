import { LeadCreateForm } from "@/modules/leads/create-form";
import { listarOrigenesPropios } from "@/modules/leads/origenes-actions";

export default async function NuevoLeadPage() {
  const origenesPropios = await listarOrigenesPropios();
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Nuevo lead</h1>
        <p className="text-sm text-muted-foreground">
          Particular o empresa. Si eres nivel 3, el lead queda asignado a ti automáticamente.
        </p>
      </div>
      <LeadCreateForm origenesPropios={origenesPropios} />
    </div>
  );
}
