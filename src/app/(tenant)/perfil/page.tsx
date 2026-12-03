import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { Badge } from "@/shared/ui/badge";
import { getMyEmailSettings } from "@/modules/mailing/actions";
import { EmailSettingsForm } from "@/modules/mailing/email-settings-form";
import { HomeLocationEditor } from "@/modules/users/home-location-editor";
import { PushSubscribeButton } from "@/modules/notifications/push-subscribe-button";
import { SegundoFactorPanel } from "@/modules/auth/segundo-factor-panel";
import { CambiarContrasenaForm } from "@/modules/auth/cambiar-contrasena-form";

export const dynamic = "force-dynamic";

export default async function PerfilPage() {
  const session = await requireSession();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  // Defensivo: home_latitude/home_longitude pueden no estar en schema
  type ProfileRow = {
    full_name: string | null;
    phone: string | null;
    job_title: string | null;
    avatar_url: string | null;
    home_latitude?: number | null;
    home_longitude?: number | null;
  };
  let profile: ProfileRow | null = null;
  try {
    const { data, error } = await admin
      .from("user_profiles")
      .select(
        // home_address_label no existe en user_profiles.
        "full_name, phone, job_title, avatar_url, home_latitude, home_longitude",
      )
      .eq("user_id", session.user_id)
      .maybeSingle();
    if (error) throw error;
    profile = (data as ProfileRow | null) ?? null;
  } catch {
    const { data } = await admin
      .from("user_profiles")
      .select("full_name, phone, job_title, avatar_url")
      .eq("user_id", session.user_id)
      .maybeSingle();
    profile = (data as ProfileRow | null) ?? null;
  }

  const emailSettings = await getMyEmailSettings();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Mi perfil</h1>
        <p className="text-sm text-muted-foreground">
          Configura tus datos personales y tu email de empresa.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Datos básicos</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1.5 text-sm">
          <div>
            <strong>Nombre:</strong> {profile?.full_name ?? "—"}
          </div>
          <div>
            <strong>Email cuenta:</strong> {session.email ?? "—"}
          </div>
          {profile?.job_title && (
            <div>
              <strong>Cargo:</strong> {profile.job_title}
            </div>
          )}
          {profile?.phone && (
            <div>
              <strong>Teléfono:</strong> {profile.phone}
            </div>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            Estos datos los gestiona el admin desde Configuración → Usuarios.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Contraseña</CardTitle>
        </CardHeader>
        <CardContent>
          <CambiarContrasenaForm />
        </CardContent>
      </Card>

      {/* Segundo factor (auditoría 2026-12-03, I6): para quien ve datos de
          todas las fichas (superadmin y administradores de empresa). */}
      {(session.is_superadmin || session.roles.includes("company_admin")) && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Verificación en dos pasos</CardTitle>
          </CardHeader>
          <CardContent>
            <SegundoFactorPanel />
          </CardContent>
        </Card>
      )}

      <HomeLocationEditor
        isOwn
        initialLat={profile?.home_latitude ?? null}
        initialLng={profile?.home_longitude ?? null}
        initialLabel={null}
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Notificaciones push</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-sm text-muted-foreground">
            Recibe avisos del CRM directamente en este dispositivo (aunque
            no tengas el CRM abierto). Solo lo que requiere que hagas algo:
            asignaciones, incidencias y cambios de agenda. Tendrás que dar
            permiso la primera vez.
          </p>
          <PushSubscribeButton />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            Email empresa para envíos
            {emailSettings?.from_email ? (
              emailSettings.smtp_configured ? (
                <Badge variant="success">SMTP propio</Badge>
              ) : (
                <Badge variant="secondary">Usa SMTP de la empresa</Badge>
              )
            ) : (
              <Badge variant="secondary">Sin configurar</Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <EmailSettingsForm
            initial={{
              from_email: emailSettings?.from_email ?? "",
              from_name: emailSettings?.from_name ?? profile?.full_name ?? "",
              signature_html: emailSettings?.signature_html ?? "",
              full_name: profile?.full_name ?? "",
              job_title: profile?.job_title ?? "",
              phone: profile?.phone ?? "",
            }}
            domainVerified={emailSettings?.smtp_configured ?? false}
          />
        </CardContent>
      </Card>
    </div>
  );
}
