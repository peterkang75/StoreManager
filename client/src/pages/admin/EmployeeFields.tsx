// Settings → Employee fields (owner, 2026-12-07): two switches per field of a staff record. "Required" — staff must fill
// it on the joining form and in their portal profile. "Only me" — managers are not sent it (the server leaves it out;
// see shared/employeeFields.ts). The owner alone opens this page; each switch saves as it is tapped.
import { useQuery } from "@tanstack/react-query";
import { AdminLayout } from "@/components/layouts/AdminLayout";
import { AppHeader, goBack } from "@/components/AppHeader";
import { Switch } from "@/components/ui/switch";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { FIELD_SECTIONS } from "@shared/employeeFields";

export const FIELD_RULES = "/api/admin/employee-field-requirements";
export type FieldRules = { requiredFields: string[]; ownerOnlyFields: string[] };
// always asked for on the joining form, whatever is set here (the form and the server both insist)
const ALWAYS = ["firstName", "lastName", "selfieUrl", "passportUrl"];

export function AdminEmployeeFields() {
  const { toast } = useToast();
  const { data } = useQuery<FieldRules>({ queryKey: [FIELD_RULES] });

  const flip = async (list: keyof FieldRules, name: string, on: boolean) => {
    if (!data) return;
    const next = { ...data, [list]: on ? [...data[list], name] : data[list].filter(n => n !== name) };
    queryClient.setQueryData([FIELD_RULES], next); // the switch moves at once; a failed save puts it back
    try { queryClient.setQueryData([FIELD_RULES], await (await apiRequest("PUT", FIELD_RULES, next)).json()); }
    catch { queryClient.setQueryData([FIELD_RULES], data); toast({ title: "That did not save", variant: "destructive" }); }
  };

  return (
    <AdminLayout title="Employee fields">
      <AppHeader barOnly title="Employee fields" onBack={() => goBack("/admin/employees")} />
      <div className="mx-auto w-full max-w-xl px-1 pb-8 pt-1 md:px-5 md:pt-6" data-testid="page-employee-fields">
        <p className="text-[15px] leading-snug text-[#6a6a6a]"><b className="font-semibold text-[#222222]">Required</b>: staff must fill it in. <b className="font-semibold text-[#222222]">Only me</b>: managers do not see it. The staff member always sees their own.</p>

        {data && FIELD_SECTIONS.map(s => (
          <section key={s.id}>
            <div className="mb-1.5 mt-6 flex items-end text-[13px] text-[#6a6a6a]">
              <span className="flex-1">{s.title}</span><span className="w-[76px] text-center">Required</span><span className="w-[76px] text-center">Only me</span>
            </div>
            <div className="overflow-hidden rounded-2xl bg-white">
              {s.fields.map(d => (
                <div key={d.name} className="flex min-h-[52px] items-center border-b border-[#eeeeee] py-1.5 pl-3.5 last:border-0" data-testid={`row-field-${d.name}`}>
                  <span className="min-w-0 flex-1 text-[15.5px] text-[#222222]">{d.label}</span>
                  <span className="flex w-[76px] justify-center">
                    {d.office ? <span className="text-[#c4c4c4]" aria-hidden>–</span>
                      : ALWAYS.includes(d.name) ? <span className="text-[12.5px] text-[#6a6a6a]">Always</span>
                      : <Switch checked={data.requiredFields.includes(d.name)} onCheckedChange={on => flip("requiredFields", d.name, on)} aria-label={`${d.label}: required`} data-testid={`switch-required-${d.name}`} />}
                  </span>
                  <span className="flex w-[76px] justify-center">
                    {d.fixed ? <span className="text-[#c4c4c4]" aria-hidden>–</span>
                      : <Switch checked={data.ownerOnlyFields.includes(d.name)} onCheckedChange={on => flip("ownerOnlyFields", d.name, on)} aria-label={`${d.label}: only me`} data-testid={`switch-only-me-${d.name}`} />}
                  </span>
                </div>
              ))}
            </div>
          </section>
        ))}
        <p className="mt-5 text-[13px] leading-snug text-[#6a6a6a]">The selfie, passport photo, signature and agreeing to the house rules are always asked for on the joining form.</p>
      </div>
    </AdminLayout>
  );
}
